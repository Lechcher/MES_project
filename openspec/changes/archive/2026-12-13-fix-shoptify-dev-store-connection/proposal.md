# Proposal

## Why

Starting a Shopify connection currently returns the generic `Internal server error` when the commerce configuration is incomplete, so the Stores screen neither explains nor helps resolve the failure. Development also lacks a supported connection path: manual-token setup is coupled to the full OAuth configuration, while OAuth and webhooks need a public HTTPS callback rather than an implicit localhost URL.

## What Changes

- Return actionable, client-safe Shopify connection errors for missing or invalid configuration and rejected connection attempts instead of collapsing expected failures into `INTERNAL`.
- Support manual Custom App offline-token connections on localhost without requiring OAuth credentials or a public callback; keep token encryption mandatory and make webhook availability explicit rather than pretending local webhook registration succeeded.
- Support development OAuth through an explicitly configured public HTTPS callback (for example, an HTTPS tunnel), while preserving CSRF state, callback HMAC validation, encrypted token storage, and production behavior.
- Show OAuth success and failure outcomes on the Stores screen and provide development-oriented connection guidance in both locales.
- Document the two development setup paths and add regression coverage for configuration failures, local manual-token connection, HTTPS-tunnel OAuth, and callback outcomes.
- Preserve the existing GraphQL operation signatures and connected-store data contract; no breaking API change is intended.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `backend/shoptify-commerce`: distinguish expected connection/configuration failures from unexpected faults, support local manual-token setup without OAuth or public webhooks, and require an explicit public HTTPS callback for development OAuth.
- `frontend/shoptify`: surface actionable connection errors, OAuth callback outcomes, and development connection/webhook status guidance.

## Impact

- Shopify configuration and connection services, OAuth/webhook HTTP routes, GraphQL error normalization, and related backend tests.
- Stores connection UI, localized messages, and focused frontend/e2e tests.
- `backend/.env.example`, development documentation, and the Shopify portion of the API contract documentation where behavior needs clarification.
- No new runtime dependency or database migration is expected; a development HTTPS tunnel remains operator-provided tooling rather than a bundled service.
