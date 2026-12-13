# Design

## Context

`beginOAuth` calls `requireShopifySettings` before writing its nonce. Missing credentials therefore throw `ConfigurationError`, but GraphQL only restores a public error for `DomainError`; the current log confirms `ShoptifyBeginOAuth` becomes `INTERNAL`. The same all-or-nothing settings guard is reused by manual-token persistence, even though that flow does not perform OAuth. Callback/webhook URLs currently fall back to `BETTER_AUTH_URL`, which is localhost in development. The callback route returns `connected` or `error` query parameters, but `StoresPanel` does not consume them.

The existing `shoptify_stores.webhook_secret` column is nullable, so a local-only manual connection needs no schema change. OAuth already has nonce, TTL, single-use, shop-domain, callback-HMAC, and encrypted-token controls that must remain intact. See `proposal.md` for motivation and the two delta specs for observable requirements.

## Goals / Non-Goals

**Goals:**

- Make configuration requirements method-specific without weakening production validation.
- Keep local-only webhook behavior explicit and avoid outbound registration attempts to localhost.
- Preserve the GraphQL operation signatures and the existing store fields.
- Provide safe, actionable failures and accessible callback outcomes in English and Vietnamese.
- Make future unexpected failures diagnosable without exposing their details to clients.

**Non-Goals:**

- No bundled tunnel provider, Shopify CLI integration, new dependency, or automatic modification of Shopify Partner settings.
- No fake Shopify service or production fixture store.
- No periodic polling replacement for webhooks and no schema migration.
- No redesign of the Stores screen or unrelated Shopify order/catalog synchronization.

## Decisions

### 1. Split configuration by connection method

Represent absent Shopify API credentials explicitly rather than treating an encryption-only development configuration as a startup error. Keep one resolved Shopify settings object, but use separate guards for:

- **Token storage:** valid AES-256 token-encryption key, required by both methods in every runtime.
- **OAuth:** client id, client secret, scopes, and a validated public HTTPS callback.
- **Webhook registration:** client secret plus a validated public HTTPS base URL.

Development/test manual-token connections use only the token-storage guard and verify the supplied token with Shopify before persistence. Production retains fail-fast validation for the complete credential group and public callback behavior. Prefer nullable credential fields at the configuration trust boundary over empty strings so an absent credential cannot accidentally reach OAuth or HMAC code.

**Alternative considered:** retain all-or-nothing configuration and document dummy OAuth values for manual tokens. Rejected because it encourages invalid credentials and hides which values a method actually uses.

### 2. Centralize public callback validation and derive webhook URLs from it

Validate callback URLs once with the platform `URL` API: absolute HTTPS URL, no username/password, query, or fragment, and the expected `/api/v1/shoptify/oauth/callback` path. Reject localhost, loopback, private, and other non-public hosts wherever a public callback is required. In development, OAuth uses only `SHOPIFY_OAUTH_CALLBACK_URL`; it never silently derives a localhost callback from `BETTER_AUTH_URL`.

Strip the callback suffix to derive the existing webhook endpoint, avoiding a second URL setting. Test configuration may use an HTTP example URL solely for deterministic domain tests; production and development runtime paths enforce HTTPS.

**Alternative considered:** add independent `SHOPIFY_WEBHOOK_URL` and `SHOPIFY_PUBLIC_API_URL` variables. Rejected for this change because two public base settings can drift and produce OAuth/webhook registrations on different hosts.

### 3. Treat local-only manual connections as active but webhook-less

After Shopify accepts a manual token, persist the encrypted access token. If webhook prerequisites are absent in development/test, skip registration and store `webhookSecret = null`; do not call the Admin API with a localhost callback. A reconnect with public HTTPS and client secret registers webhooks and stores the encrypted secret. A reconnect back to local-only mode clears any previous webhook secret so local webhook verification cannot use stale configuration.

`connectManualToken` may return webhook-registration details internally for logging, but the existing GraphQL mutation continues returning `ShoptifyStore`. The localized manual-connection guidance carries the user-facing limitation; server logs record per-topic registration failures without tokens or secrets.

**Alternative considered:** keep attempting webhook registration and discard all errors. Rejected because it wastes API calls and makes an unconfigured local connection appear fully synchronized.

### 4. Normalize expected errors, retain opaque unexpected failures

Validate the shop domain before both OAuth state creation and manual-token work. Convert expected configuration and upstream rejection cases to stable `DomainError` responses (normally `VALIDATION_FAILED`, with authorization failures kept distinct). GraphQL normalization should also recognize `ConfigurationError` as a safe configuration failure rather than `INTERNAL`; its messages may name environment variables but must never include their values.

For unexpected resolver errors, preserve the generic client message and add server-side structured logging with the correlation/reference id and sanitized stack/detail. The OAuth redirect uses only known safe messages or a generic localized failure code; raw unknown exception text never enters the callback URL.

**Alternative considered:** expose every original exception in development. Rejected because development responses and URLs can still leak SQL, filesystem paths, access tokens, or app secrets.

### 5. Consume and clear OAuth outcomes in the existing Stores panel

Use Next.js search-parameter APIs in the existing client component. On a connected callback, render a localized `role="status"` message and refetch stores. On failure, render a localized `role="alert"` message. Remove consumed outcome parameters with client-side navigation so refresh/back navigation does not repeatedly announce stale results; preserve unrelated query parameters.

Keep existing shadcn controls and add persistent helper text linked with `aria-describedby`. Use semantic forms, named/required inputs, and submission buttons; clear the token immediately after submission as already done, and never echo it. Dynamic results use a single polite status or assertive error region rather than a new toast system.

### 6. Verify with deterministic tests plus documented real-store checks

Backend tests inject fetch and configuration, asserting which Shopify endpoints are called, whether nonce/store rows change, exact callback URLs, nullable webhook secrets, error codes, reconnect behavior, and production rejection. Resolver tests cover safe public errors and redaction; route tests cover callback success/failure redirects.

Frontend tests cover helper text, accessible outcomes, token non-disclosure, query cleanup, and refetch. Add focused e2e coverage using mocked GraphQL/navigation rather than requiring a real Shopify store in the default suite. Document manual real-store verification for both localhost token and HTTPS-tunnel OAuth paths; do not put real credentials in tests or `.env.example`.

## Risks / Trade-offs

- [A local-only store receives no new webhook data] → The UI and development guide state this limitation; reconnecting with a public HTTPS configuration enables registration without recreating the store.
- [Nullable credentials could reach a code path that expects strings] → Keep method-specific guards, explicit configuration types, and tests for every partial configuration combination.
- [Public-host validation can reject a legitimate private development tunnel hostname] → Validate URL shape and local/private addresses consistently, document the requirement, and keep test-only overrides out of production.
- [Clearing callback parameters must not lose navigation state] → Preserve unrelated parameters and test both success and error cleanup.
- [Logging original failures could leak secrets] → Log only sanitized error metadata/stacks through the existing logger; never log request bodies, access tokens, client secrets, or encryption keys.

## Migration Plan

1. Deploy configuration parsing and method-specific guards before enabling either new development path.
2. Update local `.env` from documented examples only after the new backend is running; no existing production variable needs renaming.
3. Existing stores and encrypted tokens remain untouched. No database migration is required.
4. Roll back application code and restore prior configuration together if needed. Existing rows remain readable by the prior version; local-only rows can be deactivated or reconnected after rollback because no schema change occurred.
