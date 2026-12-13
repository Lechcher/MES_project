# Spec Delta

## ADDED Requirements

### Requirement: Connect development stores without OAuth infrastructure
In development and test, manual-token connection SHALL require only the shop domain, a valid offline token, and token-encryption configuration. It SHALL NOT require OAuth client configuration or a public callback. Development OAuth SHALL require an explicitly configured public HTTPS callback, while production SHALL retain complete credential and webhook requirements.

#### Scenario: Local development manual-token connect
- **WHEN** a permitted user registers a valid offline token in development with token encryption configured but without OAuth credentials or a public callback
- **THEN** the store becomes active after token verification, no webhook registration is attempted against localhost, and no webhook secret is persisted for the local-only connection

#### Scenario: Development OAuth requires a public callback
- **WHEN** a permitted user starts OAuth in development without an explicitly configured public HTTPS callback
- **THEN** no Shopify redirect or OAuth state is created and the response explains that an HTTPS tunnel callback must be configured

#### Scenario: Development OAuth through an HTTPS tunnel
- **WHEN** a permitted user starts OAuth with a valid public HTTPS callback configured
- **THEN** the authorization URL uses that exact callback and the normal state, HMAC, token-exchange, encryption, and webhook protections apply

#### Scenario: Production requirements remain enforced
- **WHEN** a store connection is attempted in production without the complete required credentials or public HTTPS callback
- **THEN** the connection is rejected and no credential or store data is changed

### Requirement: Actionable Shopify connection failures
Expected Shopify configuration, validation, authorization, and upstream rejection failures SHALL return stable client-safe errors that identify the corrective action without exposing credentials, SQL, stack traces, or internal paths. Unexpected faults SHALL remain generic `INTERNAL` errors and SHALL retain server-side diagnostic detail.

#### Scenario: Commerce is not configured
- **WHEN** a permitted user starts a connection without the configuration required for that connection method
- **THEN** the response names the missing setup and uses a non-`INTERNAL` stable error code

#### Scenario: Invalid shop or rejected token
- **WHEN** a user submits a non-Shopify shop domain or Shopify rejects the supplied credentials
- **THEN** the request is rejected with a safe validation or authorization message and no store credentials are persisted

#### Scenario: Unexpected connection fault
- **WHEN** an unexpected database or runtime failure interrupts a connection
- **THEN** the client receives a generic `INTERNAL` error and the server log contains diagnostic detail correlated to the request

### Requirement: Validate OAuth callback configuration
OAuth callback and webhook base URLs SHALL be absolute URLs with no embedded credentials, query, or fragment. OAuth callbacks SHALL use public HTTPS in every non-test runtime; development SHALL NOT silently derive a localhost OAuth callback from the authentication URL.

#### Scenario: Unsafe callback rejected
- **WHEN** the configured callback is malformed, contains credentials, or uses a non-HTTPS or local address where a public callback is required
- **THEN** OAuth setup fails before a state nonce is persisted and the response explains the callback requirement

#### Scenario: Existing state and signature checks preserved
- **WHEN** an OAuth callback has an unknown, expired, reused, shop-mismatched, or bad-HMAC state
- **THEN** the callback is rejected and no access token or store change is persisted
