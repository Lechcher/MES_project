# backend/authentication-security Specification

## Purpose

Protects MES account provisioning and credential flows from unauthorized enrollment, guessing attacks, identifier collisions, secret misuse, and unnecessary disclosure of account or session information.

## Requirements

### Requirement: Account creation is administrative-only
The system SHALL reject unauthenticated account-creation requests on every HTTP and GraphQL surface and SHALL NOT create a user, credential, or session for the caller.

#### Scenario: Public better-auth sign-up is disabled
- **WHEN** an anonymous caller submits an email sign-up request
- **THEN** the request is rejected and no user, credential, or session is persisted

#### Scenario: Authorized provisioning still works
- **WHEN** an authorized administrator creates a user through the documented operation
- **THEN** the user is provisioned with the configured roles and an automatically allocated user code

### Requirement: Credential and recovery attempts are durably throttled
The system SHALL bound login, password-change, password-reset, and Telegram credential-link attempts using persistent identity-and-source counters, with a separate broader source limit. A rejected attempt SHALL return `RATE_LIMITED` without changing credentials or linking an account.

#### Scenario: Repeated wrong passwords are blocked
- **WHEN** a caller exceeds the configured login failure budget within its window
- **THEN** further attempts are rejected with `RATE_LIMITED` until the retry window expires

#### Scenario: Telegram guessing is blocked
- **WHEN** a Telegram chat exceeds the credential-link failure budget
- **THEN** further guesses are throttled and no Telegram identity is linked

#### Scenario: Limits survive a restart
- **WHEN** the service restarts before a caller's retry window expires
- **THEN** the remaining failure count and retry delay are still enforced

#### Scenario: Reset responses remain neutral
- **WHEN** password-reset requests are accepted or throttled for known and unknown addresses
- **THEN** the caller receives a response that does not reveal account existence and delivery cannot be triggered above the configured budget

### Requirement: Production secrets meet strength requirements
The system SHALL fail production startup when an authentication or token-encryption secret is missing, a known placeholder, or below its documented entropy and length requirement, without printing the supplied value.

#### Scenario: Weak authentication secret
- **WHEN** production starts with a short or placeholder authentication secret
- **THEN** startup fails with a configuration error naming the variable but not its value

#### Scenario: Invalid encryption key
- **WHEN** production starts with an encryption key that does not decode to the required key size
- **THEN** startup fails before the affected credential surface becomes available

### Requirement: User-code allocation is collision-safe
The system SHALL allocate the next free `V0000000`–`V9999999` code from existing codes rather than row counts and SHALL resolve concurrent allocation conflicts at the insert boundary.

#### Scenario: Codes contain gaps
- **WHEN** earlier users were removed and the highest assigned code is still present
- **THEN** a new user receives a code above the highest assigned code rather than a colliding count-derived code

#### Scenario: Concurrent user creation
- **WHEN** two administrators create users concurrently
- **THEN** each successful creation receives a distinct code and any uniqueness conflict is retried within the documented bound

### Requirement: Authentication failures do not disclose account state
Unknown, wrong-password, and deactivated-account credential failures SHALL return the same externally visible authentication failure and SHALL NOT grant a session.

#### Scenario: Deactivated account is indistinguishable
- **WHEN** a caller submits valid credentials for a deactivated account
- **THEN** the response matches other rejected credentials and reveals no deactivated-account detail

### Requirement: Viewer reads do not echo session credentials
The viewer operation SHALL return identity and authorization data without returning the current bearer session token. Session establishment operations SHALL remain the only API operations that return a newly established session credential.

#### Scenario: Authenticated viewer read
- **WHEN** an authenticated client queries its viewer and session information
- **THEN** no bearer token is included in the response while identity, roles, and session metadata remain available

### Requirement: TOTP enrollment is verified before it is enabled

A signed-in user MAY enroll a TOTP authenticator. Enrollment SHALL record a pending secret and return the base32 secret and `otpauth://` URI once; 2FA SHALL NOT enable until a valid code proves possession, when backup codes are generated, returned once, and stored only as hashes. The secret SHALL be encrypted at rest, never returned after enrollment, and cleared with the backup codes on password-gated disable.

#### Scenario: Enrollment completes only with a valid code

- **WHEN** a signed-in user starts enrollment and submits a wrong code
- **THEN** enrollment is refused, two-factor authentication remains disabled, and no session does not change
- **WHEN** the user submits a code valid for the pending secret
- **THEN** two-factor authentication is enabled, backup codes are returned once, and subsequent password sign-ins require a second factor

#### Scenario: Disable requires the current password

- **WHEN** a user with two-factor authentication enabled submits a disable request with a wrong password
- **THEN** the request fails and two-factor authentication remains enabled
- **WHEN** the correct current password is submitted
- **THEN** the secret and backup codes are removed and password sign-in no longer requires a second factor

### Requirement: A second factor completes password sign-in

When a TOTP-enabled user signs in with a correct password, the system SHALL NOT issue a session; it SHALL return a short-lived single-purpose challenge for the account. A session SHALL be issued only for a valid TOTP code (current/adjacent step) or an unused backup code against a live challenge. Consumed steps/codes SHALL NOT be reusable, failures SHALL count against sign-in throttling, and dead challenges SHALL fail generically.

#### Scenario: Correct password alone is not a session

- **WHEN** a two-factor-enabled user submits a correct password but no second factor
- **THEN** the response carries a challenge and no session token, and no authenticated request can be made with it

#### Scenario: Valid code completes sign-in, replay does not

- **WHEN** a valid current-step code is submitted against the live challenge
- **THEN** a session is issued for the account
- **WHEN** the same code is submitted again for a new challenge in the same time step
- **THEN** completion fails and no session is issued

#### Scenario: Backup code works once

- **WHEN** an unused backup code is submitted against a live challenge
- **THEN** a session is issued and that backup code is consumed
- **WHEN** the same backup code is submitted again
- **THEN** completion fails

### Requirement: Passkeys are registered to a session and verified server-side

A signed-in user SHALL be able to register a passkey to their own account; registration SHALL require a session and server-side attestation verification (fresh challenge, RP ID, origin) before the credential is stored. The server SHALL issue fresh authentication options and verify the assertion (challenge, RP ID, origin, signature, sign-count) before issuing a session. A user SHALL list, rename, and delete only their own passkeys, and deletion SHALL take effect immediately.

#### Scenario: Registration binds the credential to the account

- **WHEN** a signed-in user completes registration with a valid attestation for an unexpired challenge
- **THEN** the credential is stored for that user, appears in their passkey list, and can authenticate them later
- **WHEN** registration is attempted without a session, or with a stale/foreign challenge
- **THEN** nothing is stored

#### Scenario: Assertion failures issue no session

- **WHEN** an authentication assertion has a bad signature, a stale challenge, a wrong origin/RP ID, or a sign-count that does not exceed the stored value
- **THEN** verification fails and no session is issued

#### Scenario: Deleted passkeys stop working

- **WHEN** a user deletes one of their passkeys and an assertion from that credential is later presented
- **THEN** authentication fails

### Requirement: SSO sign-in is generic OIDC, config-gated, and account-matched

When one OIDC provider is fully configured by environment, the system SHALL offer SSO sign-in with PKCE, `state`, and `nonce`. Completion SHALL validate the ID token via issuer JWKS and require a verified email. Identity SHALL resolve to an existing active account by stored `(issuer, subject)` or first-use email; success records/refreshes the link and issues a session. Unknown emails SHALL be refused, never auto-provisioned; partial config SHALL fail at startup.

#### Scenario: First SSO sign-in links by verified email

- **WHEN** the provider returns a valid ID token whose verified email matches an existing active account and no identity is stored yet
- **THEN** the identity is linked to that account and a session is issued

#### Scenario: Returning subject resolves without email matching

- **WHEN** a valid ID token arrives for a stored `(issuer, subject)` whose account email has since changed
- **THEN** sign-in resolves through the stored link and succeeds

#### Scenario: Unknown email is refused, not provisioned

- **WHEN** a valid ID token's verified email matches no MES account
- **THEN** no account is created, no identity is stored, and no session is issued

#### Scenario: Invalid token material is refused generically

- **WHEN** the ID token fails signature, issuer, audience, expiry, nonce, or `email_verified` checks, or the `state` does not match the pending transaction
- **THEN** completion fails without a session and without disclosing which check failed

### Requirement: Password-only surfaces do not bypass an enabled second factor

A surface that verifies only a password SHALL NOT establish access for an account with two-factor authentication enabled. In particular the Telegram bot password `/login` fallback SHALL refuse such accounts (the authenticated web flow and the web-generated link code remain available), and a passkey or SSO completion SHALL count as a satisfied second factor for subsequent password-only checks on that surface only where the surface itself performs that completion.

#### Scenario: Bot password login refuses a two-factor account

- **WHEN** a user with TOTP enabled sends `/login <identifier> <password>` to the Telegram bot with the correct password
- **THEN** linking is refused and no Telegram identity is linked by password
- **WHEN** the same user links with a web-generated link code instead
- **THEN** linking proceeds as before

### Requirement: Security-factor events are audited without secret material

Enrollment, disablement, backup-code use, passkey registration/deletion, SSO link/unlink, and second-factor sign-in completions SHALL record audit events identifying the actor, action, resource, and timestamp. Audit payloads SHALL NOT contain TOTP secrets, codes, backup codes, challenge values, passkey public keys, provider tokens, or client secrets.

#### Scenario: Auditable lifecycle, clean payload

- **WHEN** a user enrolls TOTP and later disables it
- **THEN** both events appear in the audit trail for that user with no secret or code material in their payloads
