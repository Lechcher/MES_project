# Proposal

## Why

The 2026-12-15 security audit (`docs/bug-hunting/2026-12-15_1202-security-audit.md`) recorded 32 findings — 4 High, 11 Medium, 13 Low, and 4 Informational — across authentication/session handling, GraphQL authorization and the new department RBAC layer, attachments/exports/imports, Shopify/Telegram/MCP integrations, and frontend/deployment hardening. Several prior "fixed" controls regressed or were never wired: login throttling never runs, password recovery crashes for anonymous callers, and role grants can still mint or overwrite `SUPER_ADMIN`. This change plans the remediation of all 32 findings together, with tests and a type-check gate, before the next release.

## What Changes

- **Authentication and sessions (N1, N2, N5, N6, N7, N8, N15, N25, N29):** wire durable throttling to a real client IP on the web login, reset, password-change, email-change, and Telegram `/login` paths; fix throttle re-lock and identity normalization; fix the anonymous `requestPasswordReset` crash; revoke existing sessions on self-service and administrative password resets; close the unguarded `/api/auth/change-email` bypass; return a generic reset-delivery failure without transport detail; redact URL query tokens from backend/frontend Sentry events; restore the documented user-code login contract.
- **Authorization and RBAC (N3, N4, N10, N11, N16, N17, N23, N30, N31):** apply one shared role-grant guard to user creation, user edit, and RBAC person save; refuse self-role changes; check the last-`SUPER_ADMIN` guard against the target; deny self-review of task extension requests; enforce `authorize` on Telegram AI tools; make department grants act only at department scope and reject admin permission codes in department grants; scope the new RBAC/audit list reads and cap their pagination; correct the operation-policy lookup and store read-back normalization.
- **Attachments, exports, and imports (N9, N19, N21, N27, N28, N32):** verify uploader ownership and source state on every attachment adoption; keep `DRAFT` violation tickets private from non-issuers on download; require format-consistent bytes for media/audio uploads; neutralize CSV formulas in every writer; bound proxy request bodies before parsing/auth; bound XLSX decompressed size and rows on import; harden secret/config/schema leftovers.
- **Integrations (N12, N13, N14, N18, N20, N22, N24):** bind Telegram session-bridge messages to the configured origin and frame in both directions; require the Shopify webhook signature to authenticate store, topic, and replay metadata; validate notification webhook URLs against SSRF; restrict pre-login/link commands and push delivery to private chats; fail closed when Telegram encryption is missing and encrypt legacy tokens; remove the self-derived MCP "human confirmation" pretense in favor of permission + audit attribution (or a non-derivable challenge).
- **Frontend and deployment hardening (N26, N27, N32):** apply baseline security headers on every serving path, tighten CSP beyond `unsafe-inline`/`unsafe-eval`, remove tokens from browser history/telemetry, and add a type-check gate so the compiler-visible N1/N5 defects cannot recur.
- **Tests and verification:** add focused backend/frontend tests for each fix, including regression tests for the audit scenarios, and keep existing tests green.

## Capabilities

### New Capabilities
- `tooling/type-checking`: Both packages expose a type-check command, exit clean on authored sources, and CI blocks changes when type checking fails.

### Modified Capabilities
- `backend/authentication-security`: source-IP throttle wiring and trusted proxies, email-change endpoint guard, password-reset session revocation, email-change password throttling, generic delivery failure behavior, and reset-flow reliability.
- `core/authorization`: shared role-grant guards across every write path, target-based last-admin guard, self-approval for task requests, department-grant scope confinement and admin-code prohibition, surface parity for Telegram AI tools, and operation-policy correctness.
- `backend/attachment-storage`: ownership-checked attachment adoption and draft violation-ticket privacy, plus byte-consistent media/audio validation.
- `backend/shoptify-commerce`: webhook authentication binds store/topic/replay metadata to the verified material.
- `backend/graphql-api`: redaction of URL query tokens in error telemetry, contract-consistent login/viewer/Telegram operations, bounded list paging, and decompressed-size bounds for task imports.
- `core/audit-notifications`: notification webhook destinations are validated against SSRF and internal endpoints.
- `core/email-delivery`: reset delivery failures return a generic failure with correlation metadata instead of raw transport detail.
- `core/report-exports`: CSV formula neutralization applies to every CSV writer (tasks, audit, commerce).
- `core/telegram-bot`: private-chat-only pre-login/link commands and push delivery, and fail-closed encryption for stored Telegram secrets.
- `core/telegram-web-client`: inbound and outbound embedded-client messages are bound to exact configured origins and frame source.
- `frontend/browser-security`: baseline headers and strict CSP on every serving path, bounded proxy bodies before parsing/auth.
- `frontend/password-reset`: reset tokens are stripped from browser history and client telemetry.
- `mcp/bug-report-server`: mutation confirmation is no longer a self-derived token presented as human approval; authorization and audit attribution are explicit.
- `deployment/container-stack`: reverse proxy applies security headers and request-body limits on every site path.

## Impact

Affected code: `backend/src/graphql/resolvers/auth.ts`, `backend/src/auth/*`, `backend/src/index.ts`, `backend/src/domain/{settings,tasks,notifications,planning,shoptify/*}.ts`, `backend/src/graphql/{access,resolvers/*,schema}.ts`, `backend/src/files/attachments.ts`, `backend/src/telegram/**`, `backend/src/lib/sentry.ts`, `backend/src/reports/schedule.ts`, `backend/src/db/*`; `frontend/src/lib/telegram/session-bridge.ts`, `frontend/src/app/api/mes/**`, `frontend/sentry.client.config.ts`, `frontend/next.config.ts`, `frontend/src/components/auth/*`; `mcp/src/tools.ts`; `docker/Caddyfile`, CI/package scripts. No new runtime dependencies expected. Database migration may be needed only if webhook/Telegram secret storage changes schema; existing columns are reused where possible. Overlaps with the uncommitted `refactor-rbac-department-personal` change for department RBAC (N10/N23/N30) — apply that change first or fold those fixes into the same branch before applying this change.
