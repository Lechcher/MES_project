# Proposal

## Why

The 2026-12-08 source audit identified exploitable trust-boundary failures, including same-origin stored XSS, cross-user export downloads, session-token disclosure to Sentry, privilege escalation, missing authentication throttles, and cross-scope attachment reads. These controls need to be corrected as one coordinated remediation so that fixes at adjacent HTTP, GraphQL, browser, Telegram, Shopify, MCP, and deployment boundaries do not leave bypass paths or regress existing authorization contracts.

## What Changes

- **P0 — close the demonstrated critical chains:** validate attachment formats from file bytes, reject active-content uploads, serve legacy active content only as downloads with `nosniff`, enforce owner-scope on every attachment read, require export-artifact ownership, and remove raw request headers and credentials from Sentry events.
- **P1 — restore identity and approval boundaries:** disable public sign-up, add durable throttling to web and Telegram credential/recovery flows, constrain role grants and protect the last super administrator, prevent self-approval, and apply the same scope checks to attachment downloads as uploads.
- **P2 — harden integration and platform boundaries:** isolate Telegram Web storage on a separate origin, encrypt Telegram bot secrets, make pushes recipient-specific and bot interactions private, constrain Shopify domains and OAuth state, reject replayed webhooks without disclosing connected stores, bound GraphQL execution, mask unexpected errors, neutralize CSV formulas, and add browser security headers.
- Correct supporting weaknesses: collision-safe user-code allocation, production secret-strength validation, trusted-proxy handling for audit IPs, neutral deactivated-account failures, removal of unnecessary session-token echo, and implementation of the documented email-or-user-code login contract.
- Require explicit confirmation for MCP bug-report mutations and document the client-side human-approval step; do not represent protocol confirmation alone as proof of human approval.
- **BREAKING:** SVG/HTML and other active-content attachments are no longer accepted for upload; existing active content is download-only. Inline preview is limited to a safe allowlist.
- **BREAKING:** production GraphQL introspection is disabled, and unexpectedly large or expensive operations are rejected rather than executed.
- **BREAKING:** users can no longer approve their own task, completion, leave, or overtime requests; existing violation-ticket approval rules remain unchanged.
- **BREAKING:** Telegram Web requires a configured isolated web origin; same-origin session storage is no longer used.
- **BREAKING:** Shopify connections accept only valid Shopify-hosted shop domains and OAuth callbacks require valid, expiring, single-use state and HMAC.
- **BREAKING:** the production proxy requires a public HTTPS domain, and Postgres, Garage, and Mailpit are no longer published on all host interfaces. Development-only service exposure remains available through the development stack.
- **BREAKING:** MCP claim/resolve calls require the new explicit confirmation input.
- Add regression tests for every remediated finding, then perform the runtime checks documented in the audit with sanitized canary credentials and local fixtures. Dependency advisories already shown to be unreachable and rejected false positives are not product fixes in this change.

## Capabilities

### New Capabilities

- `backend/authentication-security`: administrative-only provisioning, durable credential/recovery throttles, production secret validation, collision-safe user-code allocation, neutral authentication failures, and safe session responses.
- `frontend/browser-security`: browser response protections, framing policy, referrer policy, content sniffing prevention, and compatibility with the isolated Telegram origin.

### Modified Capabilities

- `backend/attachment-storage`: byte-based upload validation, safe response disposition, mandatory stored-record lookup, owner-scoped downloads, and strict storage-key validation.
- `core/report-exports`: owner-only artifact retrieval and spreadsheet-formula neutralization for CSV output.
- `backend/graphql-api`: bounded production execution, safe unexpected-error responses, redacted operational telemetry, and conformance of login/session responses to the documented contract.
- `core/authorization`: constrained role administration, last-administrator protection, and independent review of one's own work and planning requests.
- `core/telegram-bot`: throttled credential linking, private-chat-only interaction, encrypted configuration secrets, and recipient-bound delivery.
- `core/telegram-web-client`: cross-origin isolation of MTProto session storage while preserving viewer-scoped backup and restore.
- `backend/shoptify-commerce`: Shopify-only connection targets, verified expiring OAuth state, uniform webhook authentication failures, and durable replay rejection.
- `core/audit-notifications`: recipient-specific notification delivery and trustworthy source-IP attribution.
- `deployment/container-stack`: HTTPS-only production ingress and non-public backing-service ports without weakening development workflows.
- `mcp/bug-report-server`: explicit, action-bound confirmation before claim and resolve mutations.

## Impact

- **Backend:** authentication routes and resolvers, role administration, task/planning review domains, attachment storage, exports, GraphQL validation/errors, Sentry integration, Telegram bots/settings/notifications, Shopify connection/OAuth/webhooks, Drizzle schema and migrations.
- **Frontend:** attachment proxy, Telegram Web embedding/session bridge, security-header configuration, and any consumers of the removed viewer session-token echo.
- **MCP:** bug-report mutation tool schemas, confirmation flow, tests, and usage documentation.
- **Deployment/data:** production Compose/Caddy configuration, tracked environment examples and deployment documentation, isolated Telegram origin configuration, and migrations for throttling, encrypted settings compatibility, OAuth state, and webhook deduplication.
- **Compatibility:** no ticket-state, leave-code, or bug-report-state token changes. Existing encrypted Telegram account backups and Shopify credentials remain readable; legacy plaintext bot settings require a controlled migration. Runtime verification is separate from source-level completion evidence.
