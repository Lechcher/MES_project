# Tasks

## 1. P0 — attachment XSS and export IDOR

- [x] 1.1 Add byte-based attachment validation: allowlisted extensions plus magic-byte sniff for PDF/PNG/JPEG/ZIP; reject HTML, SVG, and active content regardless of declared type. Verify by unit test that SVG/HTML bytes are refused even with image/jpeg type.
- [x] 1.2 Serve stored attachments only with `X-Content-Type-Options: nosniff`; inline only for verified passive image/PDF MIME types, otherwise forced download; legacy active content is download-only. Verify by response-header unit test for inline and download paths.
- [x] 1.3 Require a persisted attachment record before any object-storage read; resolve owner and authorize the viewer's scope for ticket/violation/bug-report/pending owners; reject keys that do not exactly match the record. Verify by unit tests for missing record, key mismatch, and out-of-scope owner all returning not-found without storage read.
- [x] 1.4 Reject attachment proxy paths containing `.`, `..`, encoded traversal, empty segments, or prefixes outside `tasks/`, `violations/`, `bug-reports/`, `pending/`. Verify by route-level tests for traversal payloads.
- [x] 1.5 Add export-artifact ownership check on `GET /api/v1/exports/:id`: match `userId` to authenticated viewer (or explicit SUPER_ADMIN operator path) and return not-found otherwise. Verify by integration test creating an export as one viewer and requesting it as another.
- [x] 1.6 Add optional TTL/cleanup job for `export_artifacts` older than 7 days. Verify by unit test that the job flags old rows and does not touch recent rows.

## 2. P0 — Sentry credential redaction

- [x] 2.1 Extend backend Sentry `beforeSend` to redact `event.contexts?.request?.headers`, `event.contexts`, breadcrumbs, extras, and scopes of authorization/cookie/session values; keep only method/URL/status. Verify by unit test that a canary bearer token never appears in outgoing event payload.
- [x] 2.2 Apply the same redaction to frontend Sentry configuration. Verify by frontend unit test for nested request-context redaction.
- [x] 2.3 Add a server-side assertion/test that error events captured for authorized requests contain no header value matching a configured token pattern.

## 3. P1 — sign-up, throttling, role guards, self-approval

- [x] 3.1 Disable public sign-up (`disableSignUp: true`) and guard `/api/auth/*` so only documented public endpoints remain reachable without session. Verify that anonymous sign-up is rejected and sign-out remains available.
- [x] 3.2 Add durable `auth_attempts` table and Elysia middleware throttling login, change-password, password-reset, and Telegram credential linking per identity + IP with secondary IP window, exponential backoff, and temporary lockout. Verify by unit/repo test that attempts beyond budget return `RATE_LIMITED` and survive simulated restart state.
- [x] 3.3 Restrict `updateUser` role grants: only `SUPER_ADMIN` may grant `SUPER_ADMIN`/`TECH_LEAD`; no actor may change its own roles; audit action `user.role_escalation`. Verify by GraphQL resolver tests for self-escalation and unauthorized grant.
- [x] 3.4 Add last-super-admin protection to `deactivateUser` and block self-deactivation. Verify by domain tests.
- [x] 3.5 Reject self-approval in `approveTask`, `reviewLeave`, `reviewOvertime`, and `reviewTaskCompletionRequest` when actor is requester/assignee/issuer/completer. Verify by domain tests mirroring existing `cancelTask` asymmetry.
- [x] 3.6 Collision-safe user-code allocation: allocate from max existing `V0000000`–`V9999999` rather than COUNT+1, with insert-boundary conflict retry. Verify by repository tests with gaps and concurrent inserts.

## 4. P1 — secrets, GraphQL hardening, CSV, audit IP

- [x] 4.1 Add production startup validation: reject missing/placeholder/weak `BETTER_AUTH_SECRET` and invalid `TOKEN_ENCRYPTION_KEY` without printing values. Verify by config load tests for weak and valid secrets.
- [x] 4.2 Disable GraphQL introspection in production and add depth/node/alias/complexity limits plus shared max page size for users/audit-log/notifications lists. Verify by validation tests rejecting deep/introspection/unbounded documents.
- [x] 4.3 Mask unexpected GraphQL errors: static client message, correlation ID, detail only in access-controlled logs; keep `DomainError` safe messages. Verify by error-format tests.
- [x] 4.4 Neutralize CSV formula-leading cells with apostrophe prefix before quoting; preserve XLSX string type. Verify by export unit tests for `=`, `+`, `-`, `@`, tab, CR, and quoted dangerous values.
- [x] 4.5 Gate `x-forwarded-for` audit/IP attribution to configured trusted proxies; otherwise record direct connection address. Verify by middleware tests with trusted/untrusted proxies.
- [x] 4.6 Remove unnecessary `viewer.session.token` echo from viewer/auth responses. Verify by contract tests that viewer responses carry no bearer token.

## 5. P2 — Telegram isolation and bot hardening

- [x] 5.1 Configure isolated Telegram Web origin; module embeds client only from that origin and fails closed when absent. Verify by frontend config tests for missing origin and exact-origin matching.
- [x] 5.2 Remove MTProto session material from `localStorage`; receive session once over authenticated session and write to viewer's encrypted server-side account record; mask phone numbers. Verify by frontend storage test that no session material remains after link.
- [x] 5.3 Migrate legacy plaintext bot settings to AES-256-GCM ciphertext on first read when encryption is configured; fail startup without key before reading secrets. Verify by settings migration tests.
- [x] 5.4 Restrict Telegram bot commands and AI chat to private chats or allowlisted chats; throttle `/link` credential attempts per chat/identity. Verify by bot handler tests.
- [x] 5.5 Make notification delivery recipient-specific; remove broadcast-to-every-linked-chat behavior; keep failure isolation. Verify by notification domain tests.

## 6. P2 — Shopify, deployment, MCP, docs

- [x] 6.1 Validate Shopify `shopDomain` to valid Shopify-hosted domains; reject IP/literal/port; HTTPS-only fetch; private-IP block. Verify by resolver unit tests.
- [x] 6.2 Reorder Shopify webhook handling: verify HMAC before store lookup/disclosure; uniform failure for invalid signatures; durable `shopify_webhook_id` dedup; timestamp window rejection. Verify by webhook handler tests.
- [x] 6.3 Make OAuth state single-use, time-limited, and HMAC-verified before secret exchange. Verify by OAuth callback tests.
- [x] 6.4 Production Caddy: HTTPS-only ingress, redirect/refuse HTTP; bind Postgres/Garage/Mailpit to loopback/internal network only; keep development local inspector behavior. Verify by compose/Caddy config review and local dev stack still starts.
- [x] 6.5 Add MCP explicit confirmation input for claim/resolve; unconfirmed calls rejected without mutation; document human-approval step. Verify by MCP tool tests.
- [x] 6.6 Update deployment documentation for HTTPS domain, certificates, isolated Telegram origin, and production secret requirements. Verify by documentation build/link check.
- [x] 6.7 Add regression tests covering every remediated finding from audit report; integrate into backend/frontend unit suites. Verify `bun test` passes at root and in `backend/`.

## Workflow follow-up

- After implementation, run backend and frontend unit tests; all must pass.
- Restore local dev servers (backend 3001, frontend 3000, `mes-dev` pod) and perform audit §7 runtime checks with sanitized canary credentials and local fixtures.
- When implementation and verification are complete, archive this OpenSpec change.
