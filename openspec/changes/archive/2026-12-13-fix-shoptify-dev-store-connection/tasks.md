# Tasks

## 1. Method-specific Shopify configuration

- [x] 1.1 Refactor Shopify configuration so development/test can resolve encryption-only manual-token settings while OAuth credentials remain explicit and production stays fail-fast; add configuration tests for absent, partial, encryption-only, complete, and invalid-key combinations and verify them with `bun test src/config.test.ts`.
- [x] 1.2 Add centralized OAuth callback/public URL validation, including exact callback path, HTTPS/public-host rules, and safe webhook-base derivation; cover malformed, credentialed, local, non-HTTPS, valid tunnel, and test-only URLs in focused config/domain tests.
- [x] 1.3 Update `backend/.env.example` with the distinct manual-token and OAuth requirements, an HTTPS callback example, and the local-only webhook limitation; verify only placeholder values are present and every referenced variable matches `loadConfig`.

## 2. Store connection and OAuth behavior

- [x] 2.1 Split token-storage, OAuth, and webhook guards; validate shop domains before OAuth state creation and verify missing setup or invalid input returns a non-`INTERNAL` error without writing nonce or store rows in `store-connect.test.ts` and resolver tests.
- [x] 2.2 Implement local-only manual-token persistence with encrypted access tokens, no localhost webhook attempt, and `webhookSecret = null`; test token verification, skipped registration, reconnect with public HTTPS, reconnect back to local-only, and secret redaction with injected fetch.
- [x] 2.3 Implement development OAuth through the exact configured HTTPS tunnel callback while preserving nonce TTL/single-use, shop binding, HMAC, token exchange, encrypted persistence, and webhook registration; verify success and every rejection path in `store-connect.test.ts` and `oauth.routes.test.ts`.
- [x] 2.4 Normalize expected `ConfigurationError`/domain failures to safe stable GraphQL errors, keep unexpected faults as generic `INTERNAL`, and add correlated sanitized server diagnostics; verify public messages, error codes, redaction, and diagnostic logging in GraphQL tests.
- [x] 2.5 Make OAuth callback redirects emit only safe success/error outcomes and a generic outcome for unknown faults; verify redirect locations, safe encoding, no raw exception or credential leakage, and no store mutation after rejected callbacks in route tests.

## 3. Stores connection UI

- [x] 3.1 Update `StoresPanel` with semantic named/required connection forms, persistent localized manual-token and HTTPS-tunnel guidance linked through `aria-describedby`, and actionable form errors; add English/Vietnamese messages and component tests for labels, helper text, busy/retry state, and token non-disclosure.
- [x] 3.2 Consume OAuth `connected`/`error` outcomes with accessible status/alert regions, refetch after success, and clear only consumed query parameters; verify both outcomes, unrelated-parameter preservation, refresh behavior, and stale-outcome cleanup in component tests.
- [x] 3.3 Add focused Playwright coverage for actionable setup failure, local manual-token guidance, OAuth success, and OAuth failure using mocked GraphQL/navigation; verify the new shoptify e2e scenarios in chromium without real Shopify credentials.

## 4. Development guide and integration verification

- [x] 4.1 Document both development setup paths in `docs/DEVELOPMENT.md`, including Custom App token scopes, encryption-key generation, operator-provided HTTPS tunnel callback registration, local-only webhook limitations, and safe troubleshooting; update relevant Shopify notes in `API_CONTACT_SPECIFICATION.md` and verify every command/URL matches the implementation.
- [x] 4.2 Run focused backend Shopify/config/GraphQL tests, frontend unit tests, the shoptify chromium e2e tests, and Biome on changed files; record results and investigate any regression rather than attributing it to the known baseline without comparison.
- [x] 4.3 Verify with a real development store when credentials are available: manual token connects on localhost without webhook calls, and OAuth completes through the registered HTTPS tunnel with encrypted credentials and registered webhooks; confirm no secret appears in browser URLs, UI, API responses, audit events, or logs.
- [x] 4.4 Run `openspec validate fix-shoptify-dev-store-connection --strict` and `graphify update .`; verify the change is strict-valid and the code graph includes the implementation changes.

## Workflow follow-up

- Archive the change only after implementation review and explicit user confirmation.
- Sync both delta specs during archive, then verify the archived change and resulting main specs.
