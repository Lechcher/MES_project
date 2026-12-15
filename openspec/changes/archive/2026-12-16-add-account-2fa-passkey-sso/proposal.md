# Proposal

## Why

Passwords are the only sign-in factor MES offers today: the Account tab can change a password and an email, but there is no second factor, no phishing-resistant credential, and no federated sign-in. A single leaked password (or a phished one) yields a full session. Adding TOTP two-factor authentication, WebAuthn passkeys (manage in Account settings, sign in from the sign-in page), and single sign-on through a generic OIDC provider configured by environment gives users stronger factors without disturbing the existing bearer-session architecture (GraphQL login, token held only by the frontend server proxy, Telegram bot linking).

## What Changes

- **TOTP two-factor authentication (self-service):** a signed-in user can enroll an authenticator app from Settings → Account (setup returns a base32 secret + `otpauth://` URI; enrollment completes only after a valid code is verified), receives one-time backup codes, and can disable 2FA with their current password. Once enabled, password sign-in returns a short-lived challenge instead of a session until a valid TOTP (or backup) code completes it. Codes are replay-protected per account, attempts reuse the existing durable throttling, and the password-only Telegram bot `/login` fallback must not bypass an enabled second factor (the web-generated link code remains available).
- **Passkeys (WebAuthn):** a signed-in user can register, list, rename, and delete passkeys from the Account tab; the sign-in page gains a usernameless "sign in with passkey" path. Registration requires a session; authentication verifies the assertion server-side (origin, RP ID, signature, counter) before a session is issued. Challenge state is short-lived and server-stored.
- **SSO via generic OIDC:** when `MES_SSO_*` environment settings fully configure one provider (issuer, client ID, client secret), the sign-in page offers provider sign-in and the Account tab shows linked identities with unlink. The authorization-code flow (PKCE, state, nonce) runs through new frontend proxy routes into a backend completion mutation that validates the ID token against the issuer JWKS, requires a verified email, matches an existing active MES account by stored `(issuer, subject)` identity or by that verified email, and only then issues a session. **BREAKING (contract):** the GraphQL `AuthPayload.session`/`viewer` become nullable so a login that still owes a second factor can return a challenge without a session; existing password-only logins are unaffected. Accounts with no matching MES user are **not** provisioned (v1) and are told to contact an administrator.
- **Audit & config:** enrollment, disable, passkey changes, SSO link/unlink, and second-factor completions write audit events with no secret material. New env settings are documented in `.env.example`; SSO stays dormant (feature hidden) until fully configured, and partial SSO configuration fails fast at startup like other strict settings.

## Capabilities

### New Capabilities
- None. The behavior extends the existing authentication-security and account-self-service capabilities.

### Modified Capabilities
- `backend/authentication-security`: second-factor completion of password sign-in (TOTP/backup codes), passkey authentication and credential storage, generic OIDC SSO sign-in and identity linking, and the rule that password-only surfaces (Telegram bot login fallback) must not bypass an enabled second factor.
- `frontend/account-self-service`: the Account tab gains TOTP enrollment/disable, passkey management, and linked-identity sections; the sign-in page gains the second-factor step, passkey sign-in, and the SSO entry point when configured.

## Impact

- **Backend:** `backend/src/auth/` gains TOTP, challenge, passkey, and OIDC modules plus a shared session-minting path; GraphQL SDL/resolvers gain account-security mutations/queries and `LoginResult` changes (`AuthPayload` session/viewer nullable, challenge fields); config gains `sso` settings and passkey RP settings; audit actions for credential security events.
- **Schema/migrations:** `user` gains TOTP columns (encrypted secret, enabled flag, hashed backup codes, last-used step); new `passkey_credentials` and `sso_identities` tables; challenges reuse the existing `verification` table. Additive migration only.
- **Frontend:** `AccountPanel` gains three sections; sign-in page gains second-factor/passkey/SSO steps; the session route gains server-side completion actions so bearer tokens still never reach browser JavaScript; new `/api/mes/sso/login` and `/api/mes/sso/callback` proxy routes. New i18n keys in both supported locales.
- **Dependencies:** `@simplewebauthn/server` (backend) and `@simplewebauthn/browser` (frontend) at 14.2.0, `jose` 6.3.1 (backend) for OIDC/JWKS, and `qrcode` 1.5.4 (frontend, TOTP enrollment QR generated client-side from the `otpauth://` URI; the base32 secret and URI remain shown for manual entry) — versions checked with npm-check-updates skill guidance before install.
- **Out of scope:** SAML/enterprise SSO discovery, JIT provisioning of unknown SSO emails, role-based 2FA enforcement policies, and changing the Telegram link-code flow.
