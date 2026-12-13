# Design

## Context

See proposal.md for motivation. Current remediation-relevant state:

- Upload validation is denylist-based and trusts client-declared MIME types; download is owner-unchecked and can read orphan object-storage keys.
- Export download matches only `exportArtifacts.id`, never `userId`; generated artifacts persist forever.
- Sentry `beforeSend` scrubs `event.request.headers` but not `event.contexts.request.headers`, so bearer tokens escape on error events.
- Authentication flows use better-auth dispatch directly, bypassing its router-level limiter; there is no MES-side counter.
- `updateUser` accepts any existing role code for any user, including itself; `deactivateUser` has no last-admin guard.
- Task, leave, overtime, and completion-review approvals only check state/scope, not whether the actor is also the requester/assignee.
- `/api/auth/*` is mounted unguarded with sign-up enabled; sign-up comment claims MES never calls it.
- Telegram MTProto session material is plaintext in `localStorage`; bot settings are plaintext text columns.
- Shopify accepts arbitrary `shopDomain`, webhook HMAC is verified before store lookup failure differentiation but after no lookup differentiation, state has no TTL/dedup, and HMAC is compared without constant-time.
- GraphQL introspection is open; unbounded lists exist; unexpected errors carry raw messages; `x-forwarded-for` is trusted everywhere.
- Production Compose publishes Postgres/Garage/Mailpit on `0.0.0.0`; Caddy allows HTTP without forced HTTPS.

## Goals / Non-Goals

**Goals:**

- Remove every remediated source-proven path from H1, H2, H3, M1–M8, L1–L15, I1–I4 where source change is the correct control.
- Preserve existing GraphQL authorization shape, ticket codes, leave codes, and bug-report states; no protocol behavior changes except explicit ones.
- Keep development workflows usable; restrict only production network exposure and hardened runtime controls.
- Every change is testable by unit/integration test and by the runtime checks in audit §7 once servers are restored.

**Non-Goals:**

- Do not redesign the role model, permission matrix, or GraphQL schema beyond what finding remediation forces.
- Do not migrate PostgreSQL to another engine, rewrite telemetry, or add new third-party services.
- Do not patch dependencies unless audit §4 demonstrates a reachable path (none do).
- Do not perform runtime PoC against production; runtime verification uses local fixtures and sanitized canaries only.

## Decisions

| Decision | Rationale / alternatives |
|---|---|
| Attachment validation from bytes + allowlisted extensions | Denylist + client MIME fails for polyglots and extension spoofing; magic-byte sniff is cheaper than AV for this scope. Alternative content-only sandbox was rejected because MES needs inline preview for images/PDFs. |
| Legacy active content download-only + `nosniff` | Preserves access to existing evidence without creating new inline XSS sinks. |
| Owner-checked export download returning 404 | 404 avoids confirming artifact existence to unauthorized viewers; SUPER_ADMIN may be added later as an explicit operator path. |
| Durable `auth_attempts` table + Elysia middleware | Memory counters are lost on restart and cannot survive multi-instance deploys. Redis was considered but the stack already requires Postgres; one table keeps deployments uniform. |
| Throttle key = identity + IP, secondary window per IP | Stops credential stuffing against one account and IP-based flooding without blocking legitimate NAT users permanently. Alternative single key was rejected because it either over-blocks shared IPs or under-blocks distributed guessing. |
| Role grant matrix + self-change/self-deactivation blocks + last-super-admin guard | HR_MANAGER manages users but must not grant itself SUPER_ADMIN; violation-ticket code already documents role asymmetry, so this extends the same pattern to account management. |
| Reject self-approval explicitly in domain functions | `cancelTask` already shows the intended asymmetry; make it symmetric for all approve/review mutations. |
| `disableSignUp: true` + mount guard | One config line closes the undocumented surface; keep route mount only if future public provisioning is explicitly desired. |
| Telegram MTProto material out of browser storage | `localStorage` is reachable by any same-origin script; moving backup to server-side encrypted per-viewer records matches how Telegram accounts are already documented as viewer-personal and encrypted at rest. Isolated cross-origin iframe is the compatible path: same-origin embedding would still expose material to MES scripts. |
| Shopify domain regex `<name>.myshopify.com` + HTTPS-only + private-IP block | Prevents SSRF/probing while allowing the two documented connect flows (OAuth + manual token). |
| Webhook HMAC verified before store lookup failure differentiation | Eliminates the store-existence oracle; uniform 401 for invalid signatures prevents connected-store enumeration. |
| `shopify_webhook_id` unique index + timestamp window | Durable replay rejection across restarts; Shopify already signs with timestamps, so rejection is safe. |
| GraphQL production introspection disabled + depth/complexity limits + max page size | Introspection is a development aid; production disclosure of the full schema aids attackers. Bounded execution stops alias/node amplification. |
| Unexpected-error masking + static message + correlation ID | Operators get the detail in logs; clients never receive SQL paths or stack traces. |
| Trusted-proxy gating for `x-forwarded-for` | Audit IP must not be forgeable by any caller; direct address is the safe default. |
| CSV formula prefix `'`; XLSX stays string type | Excel evaluates leading `=`/`+`/`-`/`@` in CSV; prefix is the standard inert marker. exceljs writes strings as strings, so no XLSX fix is needed (false positive confirmed). |
| Production HTTPS-only Caddy + internal backing-service ports | Defense-in-depth: backing services should not be reachable from the host network, and browsers should not receive mixed-content HTTP. |
| MCP confirmation input for claim/resolve | Protocol receipt is not human approval; the confirmation input makes the human-in-the-loop step explicit in audit evidence. |

## Risks / Trade-offs

- [Blocking legacy active content uploads may break existing ticket workflows that rely on SVG/HTML evidence] → Provide a documented one-time migration route: admins can re-upload as PDF or request support to convert evidence outside the app.
- [Owner-only export download may break shared export links used by operators] → Intentional; sharing should use the generating viewer's own session. SUPER_ADMIN export access can be added as a later explicit feature.
- [Durable throttling adds one table and one middleware hop to every protected request] → Accepted latency cost is small; indexes on identity + window keep lookups bounded.
- [Telegram cross-origin isolation requires configuration and a second public origin] → Deployments that cannot host the isolated origin should disable the Telegram module until configured; same-origin fallback is not offered because it reproduces M6.
- [Shopify domain validation rejects non-myshopify private/Enterprise hostnames] → Documented Shopify custom domains through the OAuth flow still work; manual offline tokens are scoped to Shopify-hosted shops.
- [Production HTTPS-only ingress changes local operator bookmarks] → Development stack keeps local HTTP; production DNS and certificate provisioning are operator responsibilities outside this change.

## Migration Plan

1. Apply database migrations in this order: throttling counters, encrypted settings compatibility, OAuth state rows, webhook deduplication, attachment metadata if needed. Migrations are additive and idempotent.
2. Deploy backend with new validation, authz, throttling, GraphQL limits, error masking, and Sentry scrubbing. `BETTER_AUTH_SECRET` and `TOKEN_ENCRYPTION_KEY` must meet strength requirements before startup.
3. Migrate legacy plaintext bot settings to ciphertext on first read with encryption configured; without an encryption key, startup fails before sensitive settings are read.
4. Deploy frontend with security headers and isolated Telegram origin configuration.
5. Rollback: revert the change commit; migrations are additive so data is not destroyed, but new throttling rows and encrypted settings persist. Disable Telegram module if isolated origin is unavailable.
6. Run unit + integration tests, then audit §7 runtime checks with local fixtures and sanitized canaries before declaring P0 complete.

## Open Questions

None that change specs, approach, or task breakdown. Deployment certificate and DNS values for the production HTTPS-only ingress are operator-supplied and intentionally not encoded in planning artifacts.
