# Design

## Context

See proposal.md for motivation. Constraints that shape the approach, all verified in the current code:

- Sign-in is GraphQL-only: `login` → `signIn()` in `backend/src/auth/index.ts` calls `auth.api.signInEmail` without request headers, returns a bearer token once, and `resolveSession()` reads the `session` table directly. The browser never holds the token: the frontend session route (`frontend/src/app/api/mes/session/route.ts`) exchanges the login response for an httpOnly `mes_session` cookie and returns only the viewer shape.
- Better Auth 1.7.10 is installed; its `twoFactor` plugin exists but its flow is cookie-bound (`two_factor` cookie set by the HTTP handler, consumed by `/two-factor/verify-totp`). There is no passkey export in core 1.7.10 (it is the separate `@better-auth/passkey` package, not installed) and no OSS enterprise SSO plugin (only `genericOAuth`).
- The `user` table has no 2FA columns; there is no passkey/SSO table. The `verification` table (identifier/value/expiresAt) already exists and is the established home for short-lived server-side challenge state.
- Password-only surfaces exist beyond web sign-in: `verifyCredentials()` backs the Telegram bot `/login` fallback.
- Credential changes already have patterns to reuse: current-password verification + throttling (`requestEmailChange`), durable throttle helpers, audit actions in `domain/settings.ts` (`SETTINGS_AUDIT_ACTIONS`, `recordCredentialChangeAudit`), and strict all-or-nothing env settings (`MES_SMTP_URL`, Shopify settings resolver).

## Goals / Non-Goals

**Goals:**

- TOTP, passkey, and generic-OIDC SSO complete through the existing GraphQL + session-route architecture, with bearer tokens still never reaching browser JavaScript.
- Reuse existing session rows as the single session mechanism: password step 2, passkey, and SSO all end by minting a `session` row the same way `signIn` does today.
- Keep every new surface behind existing guards: authenticated self-service requires a session and acts only on the caller's own account; public ceremonies (passkey authentication, SSO completion, TOTP challenge completion) are challenge-bound and throttled.

**Non-Goals:**

- Better Auth plugin adoption (`twoFactor`, `@better-auth/passkey`, `genericOAuth`) and exposing `/api/auth/*` to the browser.
- JIT provisioning for unknown SSO emails, SAML, role-based 2FA enforcement, passwordless-only accounts. (TOTP enrollment QR rendering was added during apply at user request — see the frontend spec delta scenario; it is generated client-side from the already-returned `otpauth://` URI, so no new server surface.)

## Decisions

### D1. Implement the three factors at the MES layer over GraphQL, not via Better Auth plugins

**Choice:** New backend modules under `backend/src/auth/` (`totp.ts`, `challenge.ts` or folded into totp, `passkey.ts`, `sso.ts`) exposing domain functions called from `backend/src/graphql/resolvers/auth.ts`; the frontend reaches them only through the existing `/api/mes/graphql` proxy (authenticated account ops) and the session route (public completions, so tokens stay server-side).

**Rationale:** The plugin flows assume the HTTP handler owns cookies in the browser. Our clients never call `/api/auth/*`; sign-in runs server-to-server (`auth.api` without headers) and the token is deliberately delivered once to the frontend server, never to browser JS. Reproducing plugin cookie semantics server-side (capturing `set-cookie` from synthetic handler requests, fabricating the `two_factor` cookie header, unsigning session cookies back into bearer tokens) is fragile and would weaken the "browser never holds the token" invariant. The MES layer needs the same primitives the plugins use (RFC 6238 TOTP, WebAuthn via SimpleWebAuthn, OIDC via `jose`) but binds them to our challenge/session model directly.

**Alternatives considered:** (a) Proxy `/api/auth/*` through the frontend and adopt `createAuthClient` with `twoFactorClient`/`passkeyClient` — rejected: creates a second, cookie-based session system beside the bearer/GraphQL one and only the proxy hop would keep tokens off the browser, negating the client-plugin benefit. (b) Wrap plugin endpoints via `auth.api` with synthetic headers — rejected: cookie capture through `auth.api` is not a supported surface.

### D2. One session-minting path; `login` returns a challenge instead of a session when TOTP is enabled

**Choice:** Extract `mintSession(db, userId, ip, ua)` (inserts the `session` row, returns token/expiry) used by password sign-in after factor completion, passkey authentication, and SSO completion. GraphQL `login` keeps `AuthPayload` but `session`/`viewer` become nullable and two fields are added: `twoFactorRequired: Boolean!` and `challengeToken: String`. When TOTP is enabled and the password is correct, `signIn` verifies the password (existing throttle + dummy-hash timing), loads the viewer, mints **no** session, and returns a 5-minute HS256 JWT (`purpose: "totp-login"`, `sub: userId`, `jti`) signed with the app auth secret. New mutation `completeTotpLogin(input: { challengeToken, code })` verifies the JWT, the code (TOTP window ±1 step or an unused backup code), replay state, and throttling, then mints a session and returns the full `AuthPayload`. The frontend session route maps both steps: password step may return `{ twoFactorRequired: true, challengeToken }` to the page; completion happens in `{ action: "totp" }` POSTs that set the cookie server-side.

**Rationale:** Mirrors the existing "token delivered once to the frontend server" rule — the challenge token is not a session and cannot authenticate anything (no resolver accepts it as a bearer). Making `session`/`viewer` nullable is the single breaking contract change, called out in the proposal; password-only accounts (`twoFactorRequired: false`) behave exactly as today.

**Alternatives:** Server-side challenge rows in `verification` keyed by random ID — equivalent security, but a signed JWT needs no extra lookup races and self-expires; the throttling table remains the durable attempt record either way. Chosen: JWT via `jose` (already a transitive dependency of better-auth; becomes a direct dependency at 6.3.1).

### D3. TOTP storage: encrypted secret, hashed backup codes, replay column

**Choice:** Columns on `user`: `two_factor_enabled` (bool, default false), `two_factor_secret_encrypted` (text null — AES-256-GCM, key = SHA-256(auth secret), random IV per write, `v1:`-prefixed), `two_factor_backup_codes` (text null — JSON array of scrypt hashes via better-auth `hashPassword`), `two_factor_last_step` (bigint null). Pending enrollment reuses a `verification` row (`identifier: totp-setup:<userId>`, value = encrypted pending secret, 10-minute expiry): `setupTotp` is idempotent-restartable until verified; `verifyTotpSetup({ code })` moves pending → enabled, generates 10 backup codes returned once; `disableTotp({ currentPassword })` reuses the `requestEmailChange` pattern (throttled password check against the caller's own credential row) and clears all four columns. Verification accepts steps `current±1`, compares with `timingSafeEqual`, and rejects `step <= last_step` on success it records the step. Backup-code presentation tries `verifyPassword` against each stored hash and removes the matched hash.

**Rationale:** Plain-text secrets would repeat the exact class of finding the 2026-12 audit removed elsewhere; encryption at rest with the existing app secret keeps key management unchanged. Backup codes hashed with the same scrypt helper as passwords avoids a second KDF.

### D4. Passkeys via SimpleWebAuthn, challenges in `verification`

**Choice:** Dependencies `@simplewebauthn/server` + `@simplewebauthn/browser` 14.2.0 (latest, registry-checked). New table `passkey_credentials` (id, user_id FK cascade, credential_id unique, public_key, counter bigint, transports JSON-as-text, device_type, backed_up bool, name, last_used_at, created/updated). Registration: `passkeyRegistrationOptions({ name })` (session required) generates options with `user.id` = account id (raw bytes via the account's UUID string), stores `{ challenge, name }` in `verification` (`passkey-reg:<userId>`, 5 min); `verifyPasskeyRegistration({ response, name })` verifies attestation against configured RP ID/expected origins, consumes the challenge, stores the credential. Authentication: `passkeyAuthenticationOptions` (public) stores `{ challenge }` under `passkey-auth:<randomId>` and returns `{ options, challengeId }`; `verifyPasskeyAuthentication({ challengeId, response })` (public, called only via the session route) verifies the assertion (including counter > stored), updates counter/last-used, mints a session. `myPasskeys`, `updatePasskey(input:{id,name})`, `deletePasskey(input:{id})` are session-bound and self-only. RP config: `MES_PASSKEY_RP_ID` (default: hostname of `webOrigin`), `MES_PASSKEY_RP_NAME` (default `MES`), `MES_PASSKEY_EXPECTED_ORIGINS` (comma list; default `webOrigin`, plus loopback 3000/3100 origins in non-production so the dev stack on either port verifies).

**Rationale:** SimpleWebAuthn is the reference implementation and its server/browser split matches our server-verifies/browser-ceremonies split. Storing challenges server-side (not in the browser) means a stolen options response cannot be replayed from another client. Counter check follows the WebAuthn spec's clone-detection guidance (stored 0 = authenticator does not support counters).

### D5. SSO: frontend proxy routes + backend completion mutation, no JIT provisioning

**Choice:** Config in `AppConfig.sso` (`null` when all `MES_SSO_*` are unset; `ConfigurationError` when partially set): `MES_SSO_ISSUER_URL`, `MES_SSO_CLIENT_ID`, `MES_SSO_CLIENT_SECRET`, optional `MES_SSO_SCOPES` (default `openid profile email`), `MES_SSO_PROVIDER_NAME` (default `SSO`). New table `sso_identities` (id, user_id FK cascade, issuer, subject, email, last_login_at, created/updated; unique `(issuer, subject)`). Flow:

1. `GET /api/mes/sso/login` (frontend server route) calls backend mutation `ssoAuthorizationUrl({ redirectUri, linkOnly })` (public; `linkOnly` requires the session cookie token forwarded by the route). Backend fetches discovery, stores `{ state, nonce, codeVerifier, redirectUri, userId? }` in `verification` (`sso-txn:<state>`, 10 min), returns the authorize URL; the route 302s the browser to it.
2. IdP redirects to `GET /api/mes/sso/callback?code&state` (frontend route). It calls backend mutation `completeSsoLogin({ code, state })` (public, transaction-bound). Backend exchanges the code at the discovery `token_endpoint` (PKCE `S256`, client secret), validates the ID token with `jose` `createRemoteJWKSet` + `jwtVerify` (issuer, audience, nonce, exp), requires `email_verified === true`, consumes the transaction, then resolves the account: stored identity → its user; else verified email → existing active user and record the link; else generic `UNAUTHENTICATED` failure. For link-mode transactions the target user comes from the transaction (bound at step 1), never from the email claim. Backend returns the token + viewer to the frontend route only, which sets `mes_session` and 302s to `/` (or `/settings?tab=account` for link mode); failures 302 to `/signin?error=sso`.
3. Account queries/mutations: `mySsoIdentities`, `unlinkSsoIdentity({ id })` (self-only; refuses to remove the account's last credential — password credential, passkey, or another identity must remain).
4. `GET /api/mes/session` additionally returns `authMethods: { ssoEnabled, ssoProviderName }` from a new public GraphQL query `authMethods` so the sign-in page renders the provider button only when configured.

**Rationale:** The browser only ever sees redirects and the final `mes_session` cookie; code exchange, client secret, and ID-token validation all stay server-side, matching the existing proxy invariants (cf. Shopify OAuth routes). No JIT provisioning in v1: MES accounts carry department/role invariants owned by admin provisioning (`createUser`), and silently creating accounts from email claims would fight the RBAC model; the spec requires refusal instead.

**Alternatives:** Better Auth `genericOAuth` plugin — rejected per D1 (cookie/session duplication). Issuer allow-list multiple providers — deferred; one configured provider keeps the config surface and support burden small.

### D6. Telegram bot and other password-only surfaces

**Choice:** `verifyCredentials()` returns `null` for accounts with `two_factor_enabled` (after the same dummy-hash timing discipline — verify against the real hash first, then refuse, so timing does not disclose 2FA state). The bot's `/login` help text already steers users to the link code; no bot protocol change. Passkey/SSO users still link via web-generated link codes, which require a full web session (all factors satisfied).

### D7. Audit events

**Choice:** New actions appended to `SETTINGS_AUDIT_ACTIONS` (`user.totp_enabled`, `user.totp_disabled`, `user.passkey_created`, `user.passkey_deleted`, `user.sso_linked`, `user.sso_unlinked`) plus login-completion recording through the existing credential-change audit helper where the resolver already audits (password change pattern), with payloads limited to ids/names/counts — never secrets, codes, keys, or provider tokens.

## Risks / Trade-offs

- [Contract break: `AuthPayload.session`/`viewer` become nullable] → Only in-repo clients consume it (frontend session route + tests); update the session route, `MesLoginResult` types, and `API_CONTACT_SPECIFICATION.md` in the same change; password-only logins are byte-identical.
- [TOTP is implemented in-house rather than via a plugin] → Keep the primitive tiny (RFC 6238 HMAC-SHA1 over `node:crypto`), test against RFC 4226/6238 vectors, window ±1, replay column, and timing-safe compares; encryption format is version-prefixed for future rotation.
- [WebAuthn origin/RP-ID mismatches in dev (frontend on 3000 or 3100, `localhost` vs `127.0.0.1`)] → Configurable expected-origins list; non-production loopback defaults; production requires explicit config matching `webOrigin`. Registration on `127.0.0.1` vs `localhost` remains a documented sharp edge (different RP IDs).
- [Choice of `jose` 6.x while better-auth pins its own transitive 5.x] → Separate direct dependency; API surface used (`SignJWT`, `jwtVerify`, `createRemoteJWKSet`) is stable across both majors.
- [SSO email-match linking could link the wrong account if an IdP allows unverified email domains] → Mitigated by requiring `email_verified`, exact-email match to an existing *active* account, and audit logging; IdP choice remains a deployment decision documented in `.env.example`.
- [Lockout: user loses authenticator and backup codes] → v1 relies on admin password reset via the user directory (which revokes sessions); note that admin reset does **not** auto-disable TOTP — disabling then requires the (new) password from the Account tab. Documented in tasks as a follow-up candidate, not silently enlarged here.

## Migration Plan

1. Add columns/tables in `backend/src/db/schema.ts`; generate migration `0027_*` with drizzle-kit; run `bun run db:migrate` against the dev DB (additive: new nullable/defaulted columns and two new tables — existing rows unaffected, 2FA defaults off).
2. Backend tests run migrations into the isolated test DB via the existing test setup; no data backfill needed.
3. Rollback: revert the code change; the additive schema (unused columns/tables) is harmless to leave in place. No data migration to undo because enrollment data is created only after deploy.

## Open Questions

- None blocking. Admin-assisted TOTP reset remains a deliberate follow-up (see proposal Out of scope).
