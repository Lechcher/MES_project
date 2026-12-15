# Design

## Context

See `proposal.md` for the audit findings and motivation. The codebase already contains partial building blocks that the fixes should reuse rather than reinvent: `backend/src/auth/throttle.ts` (persistent counters), `backend/src/db/permission-matrix.ts` and `backend/src/graphql/access.ts` (operation policies and `resolveScope`), `backend/src/domain/bugReports.ts` (`assertOwnedPendingImages`), `backend/src/reports/exports.ts` (`neutralizeFormula`), `backend/src/domain/notifications.ts` and `backend/src/domain/core.ts` (`isLocalOrPrivateHostname`), and `clampPageArgs` in the GraphQL resolvers.

Two constraints shape sequencing. First, the RBAC department/personal feature is uncommitted working-tree code (`refactor-rbac-department-personal`); findings N10/N23/N30 live inside that layer, so the shared authorization helper changes should build on that branch and not conflict with its spec deltas. Second, the backend already has `typecheck` script (`tsc --noEmit`) but the frontend does not, and the current CI workflow only runs Playwright e2e; the compiler already reports the N1/N5 defects.

## Goals / Non-Goals

**Goals:**
- Close all 32 findings from `docs/bug-hunting/2026-12-15_1202-security-audit.md` while keeping changes minimal and consistent with existing domain helpers.
- Make every spec scenario in this change testable through backend unit tests, frontend unit tests, or response-level tests.
- Prevent recurrence of compiler-visible auth defects through a type-check CI gate.

**Non-Goals:**
- Redesigning the authentication library integration or replacing better-auth/grammY/exceljs.
- Implementing the deployment-dependent validations (live Sentry DSN project check, actual CDN/edge configuration) beyond code-level guards; those stay documented as needs-validation in the audit report.
- Changing unrelated RBAC UX behavior from `refactor-rbac-department-personal` except where needed to enforce the new security constraints.
- Adding new product features beyond the hardening explicitly listed in the audit.

## Decisions

### 1. Resolve trusted client IP once and pass it through context
Compute `clientIp` in the Elysia request handler from `server.requestIP(request)?.address`, honoring `x-forwarded-for` only when the immediate peer matches `config.trustedProxies` (first/last-hop rules documented in one helper). Expose it as `ctx.request.ipAddress` in the GraphQL context instead of reading `ctx.session?.ipAddress`, which is null on public operations. Use the same resolved address in `login`, `requestPasswordReset`, `changePassword`, `requestEmailChange`, and audit attribution; also keep the direct address for audit records per the existing spec.

Throttle fixes in `auth/throttle.ts`: normalize identities with `.trim().toLowerCase()`, treat `lockedUntil <= now` as expired so a new failure can lock again, and ensure the Telegram `/login` path calls `checkThrottle`/`recordFailure`/`recordSuccess` using a chat-scoped identity (the schema comment already allows a chat id as identity) plus the resolved source. Alternative considered: only trusting `Bun.serve`'s default `requestIP` and ignoring proxies; rejected because production runs behind Caddy and trusted-proxy config already exists.

### 2. Close bypasses in the auth HTTP and reset flows
- **`/api/auth/change-email` (N6):** keep the better-auth catch-all but allowlist the library paths the app legitimately uses, or disable the library's `changeEmail` endpoint and ensure only `requestEmailChange`/confirm can change an email. Prefer path allowlist because other better-auth endpoints (`sign-out`, `get-session`, verification) are already used; add an explicit deny for `change-email` and return a neutral refusal.
- **Reset crash (N5):** pass `ctx.request.ipAddress ?? null`; never dereference `ctx.session` on public operations.
- **Password reset revocation (N7):** set `revokeSessionsOnPasswordReset: true` in the better-auth config and delete all `session` rows for the target user in `setUserPassword`; also remove linked Telegram records if that is the chosen account-takeover mitigation for N2. The reset flow's existing neutral response is preserved.
- **Email-change throttling (N8):** throttle on the viewer's normalized email + client IP before `verifyPassword`, record failure/success, and return `RATE_LIMITED` without sending mail when blocked.
- **Generic reset failure (N25):** catch delivery errors at the domain boundary, record the raw transport error only in the notification/delivery row, and throw a generic `INTERNAL`/failure with a correlation id to the caller.
- **Sentry query tokens (N15):** in `backend/src/lib/sentry.ts` and `frontend/sentry.client.config.ts`, sanitize `event.request.url` to origin + pathname (drop query/hash), drop or scrub HTTP/navigation breadcrumb URLs and data, and in the reset/confirm pages call `history.replaceState` immediately after reading the token so the visible URL/history no longer retains it.

### 3. Centralize role-grant and target checks
Add a shared `assertMayGrantRoles(ctx, targetUserId, roleCodes)` helper (near the existing `updateUser` guard) that:
1. rejects `SUPER_ADMIN`/`TECH_LEAD` grants unless the actor is `SUPER_ADMIN`;
2. rejects any actor changing its own role assignment (including `createUser` for self is impossible, but `updateUser`/`updateUserPermissions` must check `actor.id === targetUserId`);
3. checks the **target account's** current roles before removing/demoting the last active `SUPER_ADMIN`, and applies the same last-admin check to deactivation.

Call it from `createUser`, `updateUser`, and `updateUserPermissions` (when `roleCodes` is supplied). Keep the guard checks before any write transaction and throw `FORBIDDEN` without partial writes. For N30, change the `updateUserPermissions` resolver's `authorize` argument to its own operation name.

### 4. Department grants are a scope ceiling, not an escalation
Track the source of each effective capability in `resolveScope`/effective permission resolution. If a capability comes only from the department layer, its scope must resolve to `DEPARTMENT_ONLY`; never fall through to `broadestScope` (`TECHNICAL_SCOPE` → `ALL`). Reject department permission sets containing codes whose operations do not support `DEPARTMENT_ONLY` (notably `settings.*`, `auditlog.*`, RBAC management) with `VALIDATION_FAILED`. Pass viewer scope into `rbacPeople`, `rbacDepartments`, `listSystemAuditLogs`, `users`, and notification list resolvers (clamp with `clampPageArgs`). Prevent a non-`SUPER_ADMIN` from changing their own `departmentId` into a department carrying grants they do not already effectively hold.

### 5. Attachment adoption and privacy
Replace the unguarded `linkAttachments` UPDATE with a shared `adoptAttachments(ctx, attachmentIds, targetOwner)` helper that selects rows `WHERE id IN (...) AND uploaded_by = viewer.id AND ((owner_type='PENDING' AND owner_id=viewer.id) OR (owner_type=target.ownerType AND owner_id=target.ownerId))`; if `rows.length !== requested.length`, throw `VALIDATION_FAILED` and leave rows unchanged. Use it from task completion/planning/ticket mutation call sites; keep the bug-report adoption path mirroring `assertOwnedPendingImages`.

Add `state === 'DRAFT' && issuedBy !== viewer.id` denial in both `mayDownload` and upload/viewer authorization for violation tickets. Add magic-byte signatures for the media/audio allowlist entries and reject mismatches before storage (consistent with existing image/document checks). Keep forced download/nosniff behavior intact.

### 6. Exports, imports, and web-tier limits
- Export `neutralizeFormula` and a shared CSV cell writer from `reports/exports.ts`; use it in shoptify customer exports and audit-log CSV export (replace or remove the two local writers), preserving XLSX string-cell behavior.
- Bound request bodies in the Next route handlers (`files`, `graphql`, `session`): reject declared oversized `content-length` with 413 before `request.formData()`/`request.json()`, and enforce the documented JSON body ceiling. Add `request_body { max_size ... }` to Caddy sites with a limit at least the configured upload ceiling.
- XLSX import: inspect the zip central directory before `exceljs` loads the workbook and reject archives whose total uncompressed size or sheet row count exceeds the configured bound; keep the existing compressed-size cap.
- Harden leftovers: reject trivial/repeated-pattern production secrets in config validation; align `viewer.session.token` schema with the resolver contract; normalize the shop domain before the connect read-back.

### 7. Shopify webhook binding and notification SSRF
For N13, verify HMAC before any store lookup as today, but also authenticate routing context: use a per-store webhook secret where the store stores one (generate/register when connecting or migrate existing stores), or verify that the signed payload's shop/topic claims match the routing headers and stored store record when the provider signs with the shared app secret. Require `X-Shopify-Webhook-Id` and `X-Shopify-Event-Time` on every request (no silent skip), and reject requests whose timestamp is outside the tolerance or whose id was already consumed. Ensure dedup lookup happens after authentication so probes cannot distinguish stores.

For N14, validate `webhookUrl` on save and immediately before fetch: parse URL, require `https:`, reject credentials/fragment, resolve hostname and reject loopback/private/link-local/metadata ranges using the same helper family as `core.ts`, set `redirect: "manual"`, and record failure without following redirects. Apply the same validator to any future notification destination.

### 8. Telegram and embedded-client boundaries
- Put the private-chat guard at the top of `/link`, `/login`, `/logout`, and `/clear` handlers before any link/identity work; store/assert `chatId` equals the private user id and make push delivery skip non-private linked chats.
- Make `saveTelegramBotSettings`/`updateTelegramWebhookConfig` call `requireTelegramEncryptionKey` and fail closed when missing; encrypt legacy `webhook_config.bot_token` before use and remove the plaintext fallback.
- In `session-bridge.ts`, pass the exact configured Telegram Web origin and the iframe element/window into `SessionWatchOptions`; reject inbound messages when `event.origin !== expectedOrigin` or `event.source !== frame.contentWindow`; send session blobs with `targetOrigin = TELEGRAM_WEB_ORIGIN` and fix theme-sync to use that exact origin too.

### 9. Surfaces, MCP, headers, and CI
- Telegram AI tools call the same `authorize` function/operations as the web resolvers before returning KPI data; add a test that every tool invokes authorization with the viewer's effective permissions and personal denies.
- MCP: keep the explicit confirmation input as an accidental-call guard but remove its human-approval pretense from tool descriptions/docs; rely on API permission checks and add an audit entry identifying the principal and target. Do not introduce a fake nonce that the model can self-supply.
- Headers/CSP: move baseline headers into `frontend/next.config.ts` `headers()` for all routes (so direct `next dev`/`next start` inherits them), add nonce-based script CSP via middleware or equivalent Next-supported mechanism without `unsafe-inline`/`unsafe-eval`, add `object-src 'none'; base-uri 'none'; form-action 'self'`. Mirror headers in every Caddy site block including the `:80` fallback, while keeping HSTS HTTPS-only. **Deviation (verified 2026-12):** the nonce middleware (`src/proxy.ts`) was implemented and tested in Chromium; on the app's prerendered static/PPR shells (`cacheComponents: true`) build-time inline scripts carry no nonce, so `nonce + 'strict-dynamic'` produced 27 CSP errors/page and killed hydration on `/signin`, `/reset-password`, and `/confirm-email`. The shipped policy is therefore static via `headers()`: `script-src 'self' 'unsafe-inline'` (production `unsafe-eval` absent; development-only), `object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, with Sentry/Telegram origins derived from runtime env. Nonces require app-wide dynamic rendering first — a separate architectural change.
- Type checking: add `typecheck: "tsc --noEmit"` to `frontend/package.json` (backend already has it) and add both package type-check commands to `.github/workflows/e2e.yml` (or a dedicated workflow) before e2e runs, failing fast.

## Risks / Trade-offs

- [Misconfigured `MES_TRUSTED_PROXIES` can make throttling use the proxy IP or allow spoofed XFF] → Resolve only trusted proxies, log the resolved source at debug level, and document the setting in `.env.example`/deployment docs; untrusted headers are ignored as the spec requires.
- [Strict CSP nonce can break Next.js inline scripts/hydration] → Implement nonce propagation through the App Router middleware/response, verify all authenticated pages locally and in Playwright, and keep explicit allowlists for Telegram frame/style needs; test before enabling in production.
- [Body caps could reject valid uploads] → Derive the proxy/route limit from the existing `uploadMaxFileBytes`/`uploadMaxFilesPerRequest` configuration with headroom, and test boundary sizes.
- [Per-store webhook secret migration could invalidate existing subscriptions] → Support verifying both store-specific and legacy app-secret signatures during migration, require successful validation before rewriting the store secret, and keep rollback via config flag/migration log.
- [Revoking sessions on password reset also signs out the current session after self-service reset] → The reset flow intentionally starts from an anonymous session; the confirm page directs to sign-in afterward, matching the existing spec. Admin reset has no target session.
- [Large change touches overlapping RBAC working tree] → Apply/merge `refactor-rbac-department-personal` first (or implement on same branch), run its tests plus this change's tests, and keep the shared authorization helper changes in one place to avoid drift.
- [Existing tests may assert old behavior of headers, confirm tokens, or error messages] → Update tests alongside each fix and add regression cases for each audit finding; run backend/frontend units and Chromium e2e.

## Migration Plan

1. Land/prepare the uncommitted `refactor-rbac-department-personal` and `fix-failing-tests` changes (or work on the same branch) so N10/N23/N30 fixes apply to the RBAC code.
2. Implement P0 fixes first (N1/N2/N5, N3/N4/N11 role guards), then P1 (N6–N15), then P2 (N16–N32).
3. Add the type-check scripts/CI gate early so subsequent code is checked as it lands.
4. Add database/data migration only for any persisted webhook-secret or legacy Telegram-token encryption change; run migration in dev and verify existing records remain readable. No schema change expected otherwise.
5. Deploy order: backend first with tolerant webhook verification and headers/body caps, then frontend/Caddy; verify reset/login/email-change flows and run smoke checks.
6. Rollback: revert the change commit(s); if a data migration was applied, keep the tolerant verifier/fallback path documented so old and new records remain valid during rollback.

## Open Questions

- Which exact admin permission codes are rejected in department grants should be derived from the operation policy scope (codes with no `DEPARTMENT_ONLY`-capable operation) rather than hardcoded module prefixes; implementation will enumerate from `access.ts` and cover any future code automatically.
- Whether the deployment currently enables a Sentry DSN remains a deployment validation item, not a blocker for the code-level URL scrubbing fix.
