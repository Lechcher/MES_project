# Tasks

## 1. Dependencies and configuration

- [x] 1.1 Add direct dependencies at the registry-verified latest versions: `@simplewebauthn/server` + `jose` in `backend/package.json`, `@simplewebauthn/browser` in `frontend/package.json` (versions confirmed via npm-check-updates guidance: 14.2.0 / 6.3.1); add the three packages to the Stack table in root `AGENTS.md` — verify: `bun install` succeeds in both packages and `git diff package.json` shows only these additions.
- [x] 1.2 Extend `backend/src/config.ts` with `sso` settings (`null` when no `MES_SSO_*` is set, `ConfigurationError` when partially set: issuer URL, client ID, client secret, optional scopes/provider name) and passkey settings (`MES_PASSKEY_RP_ID` defaulting to the `webOrigin` hostname, `MES_PASSKEY_RP_NAME` default `MES`, `MES_PASSKEY_EXPECTED_ORIGINS` defaulting to `webOrigin` plus loopback 3000/3100 origins outside production); document every new variable in `backend/.env.example` — verify: `bun run typecheck` in backend passes and config unit behavior for partial SSO config is covered by the auth tests in group 5.

## 2. Schema and migration

- [x] 2.1 Add `two_factor_enabled`, `two_factor_secret_encrypted`, `two_factor_backup_codes`, `two_factor_last_step` to the Drizzle `user` table and new `passkey_credentials` / `sso_identities` tables (with the unique constraints from design D4/D5) in `backend/src/db/schema.ts`; generate the migration with `bun run db:generate` (0027) and apply it to the dev DB with `bun run db:migrate` — verify: migration SQL is additive-only (new columns nullable/defaulted, two new tables) and `\d user` / table list on the dev DB shows the new shape.

## 3. TOTP enrollment and challenge-completed sign-in (backend)

- [x] 3.1 Implement the TOTP core in `backend/src/auth/totp.ts`: base32 secret generation, RFC 6238 SHA1 codes (6 digits, 30 s step, ±1 window), AES-256-GCM secret encryption (version-prefixed), backup-code generation/verification with scrypt hashes and single-use consumption, replay rejection via `two_factor_last_step` — verify: new `totp.test.ts` passes RFC 4226/6238 vectors, window, replay, backup-code single-use, and tamper cases under `bun test`.
- [x] 3.2 Wire the challenge flow: extract a shared session-minting helper, make `signIn()` return a 5-minute HS256 challenge JWT (no session row) for TOTP-enabled accounts, add GraphQL `completeTotpLogin`, `setupTotp`, `verifyTotpSetup`, `disableTotp` (current-password + throttle pattern from `requestEmailChange`), make `AuthPayload.session`/`viewer` nullable with `twoFactorRequired`/`challengeToken`, and expose `twoFactorEnabled` on the viewer user — verify: backend auth tests pass for password-only login unchanged, correct-password→challenge (no session row created), valid code/Replay/backup-code completion, wrong-code throttling, and disable-with-wrong-password refusal.

## 4. Passkeys (backend)

- [x] 4.1 Implement `backend/src/auth/passkey.ts` over `@simplewebauthn/server` using `verification`-table challenges: registration options/verify (session-required, attestation checked against RP ID/expected origins), authentication options/verify (public, usernameless, counter strictly increasing when supported, session minted on success), plus `myPasskeys`, `updatePasskey`, `deletePasskey` self-only operations; credential persistence per design D4 — verify: backend passkey tests pass for options shape, challenge single-use/expiry, foreign-user isolation on list/rename/delete, and counter-regression refusal (verifier boundaries stubbed at the service seam following the existing mail-sender injection pattern).
- [x] 4.2 Expose the passkey operations in GraphQL SDL + resolvers with a public `passkeyAuthenticationOptions`/`verifyPasskeyAuthentication` returning the same nullable-session payload shape as login — verify: `bun run typecheck` passes and a repository test drives registration-options → (stubbed) verify → stored credential → authentication-options round-trip.

## 5. Generic OIDC SSO (backend)

- [x] 5.1 Implement `backend/src/auth/sso.ts`: discovery fetch, authorization URL with PKCE/state/nonce stored in `verification`, code exchange at the token endpoint, ID-token validation via `jose` JWKS (signature, iss, aud, exp, nonce) with `email_verified` required, account resolution by stored `(issuer, subject)` else verified email of an existing active account (no JIT provisioning), link-on-first-use and link-mode binding to the initiating session user, session minting on success — verify: `sso.test.ts` with a fake fetch/JWKS (jose-signed tokens) passes for happy-path login, stored-subject resolution after email change, unknown-email refusal without row creation, and each invalid-token rejection class.
- [x] 5.2 Add GraphQL `ssoAuthorizationUrl`, `completeSsoLogin`, `authMethods`, `mySsoIdentities`, `unlinkSsoIdentity` (self-only; refuses to remove the account's last credential across password/passkey/identities) — verify: typecheck passes and repository tests cover link-mode binding, unlink-when-last-credential refusal, and `authMethods` reflecting configured vs unconfigured provider.

## 6. Bot guard, audit, and contract docs (backend)

- [x] 6.1 Make `verifyCredentials()` refuse TOTP-enabled accounts after password verification (same public `null` result, no 2FA-state oracle) so the Telegram bot `/login` fallback cannot bypass the second factor; add audit actions (`user.totp_enabled`, `user.totp_disabled`, `user.passkey_created`, `user.passkey_deleted`, `user.sso_linked`, `user.sso_unlinked`) recorded on the corresponding lifecycle events with secret-free payloads — verify: backend tests pass for bot-refusal with correct password + normal link-code path unaffected, and audit-row assertions show actions present with no secret/code/key material in payloads.
- [x] 6.2 Document the new contract in `API_CONTACT_SPECIFICATION.md` (nullable `AuthPayload.session`/`viewer`, challenge/passkey/SSO operations) — verify: every new GraphQL operation name appears in the spec (scripted count like previous changes shows 0 missing).

## 7. Frontend session route and sign-in page

- [x] 7.1 Extend `frontend/src/app/api/mes/session/route.ts`: password POST may return `{ twoFactorRequired, challengeToken }` without setting a cookie; add `{ action: "totp" }` completion and `{ action: "passkey-options" }` / `{ action: "passkey-verify" }` actions that call the backend server-side and set `mes_session` only on full success; extend GET with `authMethods` (SSO configured/provider name from the backend) — verify: curl against the dev stack shows password step sets no cookie for a TOTP account, TOTP completion sets it, and token values never appear in any response body.
- [x] 7.2 Extend the session hook (`frontend/src/lib/mes/session.tsx`) with a discriminated sign-in result and TOTP/passkey completion helpers; add the `/api/mes/sso/login` and `/api/mes/sso/callback` server routes (302 to provider / callback → backend completion → cookie → redirect `/`, failures → `/signin?error=sso`) — verify: frontend unit tests for the hook's result mapping pass and `bun run typecheck` passes.
- [x] 7.3 Update the sign-in page: code step (authenticator or backup code, restart affordance) after a correct password for TOTP accounts, "sign in with passkey" via `@simplewebauthn/browser` when WebAuthn is available, and the SSO provider button only when `authMethods.ssoEnabled` — verify: dev-stack manual run signs in a TOTP account via password+code, a passkey account via assertion, and hides the SSO button with no provider configured.

## 8. Account tab security sections (frontend)

- [x] 8.1 Add the TOTP section to `AccountPanel` (disabled → enroll → pending secret/otpauth URI → verify → enabled with one-time backup codes; enabled → password-gated disable), the passkeys section (register with name, list with created/last-used, rename, delete with confirmation, unsupported-browser notice), and the SSO section (linked identities list, link entry point when configured, unlink with confirmation) — verify: new unit tests for the exported submit-block helpers pass (`bun test src/` in frontend) and the panel renders each state against the dev stack.
- [x] 8.2 Add all new i18n keys (`settings.account.*`, sign-in steps) in both supported locales — verify: the locale-parity test passes and switching locale on the Account tab/sign-in step shows no missing-key fallbacks.

## 9. End-to-end verification

- [x] 9.1 Run the full suites: backend `bun test` (with `MES_TEST_DATABASE_URL` against `mes-test-pg`), frontend `bun test src/`, typecheck in both packages, Biome check on touched files, and `openspec validate add-account-2fa-passkey-sso --strict` — verify: all green, recorded in the change notes.
- [x] 9.2 Prove the three factors on the running dev stack (backend 3001 / frontend 3100): TOTP enroll + login via curl through the proxy; passkey register + login with Chromium's CDP virtual authenticator; SSO login + link via a throwaway mock OIDC provider script kept outside the repo (started with inline `MES_SSO_*` env, removed afterwards) — verify: each flow ends in an authenticated viewer read through `/api/mes/graphql`, and wrong-code/wrong-origin/unknown-email negatives fail without a session.

## 10. TOTP enrollment QR code (added during apply)

- [x] 10.1 Render a QR code of the pending `otpauth://` URI in the Account tab TOTP section (client-side `qrcode` generation, secret/URI manual-entry fallbacks retained, generation failure hides the QR only); add `totpQrHint`/`totpQrAlt` i18n keys in both locales — verify: frontend unit test for the exported QR helper passes, `bun test src/` and typecheck are green, and locale parity passes.
- [x] 10.2 Prove on the dev stack with a browser run: sign in, open Settings → Account, start TOTP setup, and confirm a QR `<img>` with a `data:image` source is rendered for the pending enrollment (no enrollment is completed, so no account state changes) — verify: scripted Playwright check passes and `openspec validate add-account-2fa-passkey-sso --strict` is clean.
