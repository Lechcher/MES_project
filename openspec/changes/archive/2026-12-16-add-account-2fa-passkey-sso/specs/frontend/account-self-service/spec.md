# Spec Delta

## ADDED Requirements

### Requirement: The Account tab manages TOTP two-factor authentication

The Account tab SHALL offer a two-factor section reflecting enrollment state. When disabled, it SHALL start enrollment, present the secret for an authenticator app, and confirm with a code, with a distinct pending state and failures surfaced without claiming success. Backup codes SHALL be shown once with a safety warning and not retrievable afterwards. When enabled it SHALL state sign-in requires a code and offer password-gated disable; the secret SHALL NOT be re-displayed.

#### Scenario: Enrollment walks setup → pending → enabled

- **WHEN** a user with 2FA disabled starts enrollment and submits a matching code
- **THEN** the section shows two-factor authentication as enabled and displays the one-time backup codes
- **WHEN** the submitted code is wrong
- **THEN** the section stays in the pending/unenabled state with an actionable error

#### Scenario: Pending enrollment shows a scannable QR code

- **WHEN** enrollment is pending (secret issued, not yet verified)
- **THEN** the section renders a QR code encoding the `otpauth://` URI for scanning by an authenticator app, alongside the secret and URI for manual entry
- **WHEN** QR generation fails
- **THEN** the secret and URI remain available for manual entry and enrollment can still complete

#### Scenario: Enabled state offers password-gated disable

- **WHEN** a user with 2FA enabled disables it using their current password
- **THEN** the section returns to the disabled state and the next password sign-in needs no code
- **WHEN** the password is wrong
- **THEN** two-factor authentication remains enabled

### Requirement: The Account tab manages the user's own passkeys

The Account tab SHALL list the signed-in user's passkeys (name, creation date, last used) and SHALL let the user register a new passkey with a user-chosen name, rename an existing passkey, and delete a passkey after confirmation. Registration SHALL be offered only in a secure WebAuthn-capable context and SHALL report unsupported browsers/devices as such instead of failing silently. These controls SHALL act only on the signed-in user's own passkeys.

#### Scenario: Register, rename, delete

- **WHEN** a user registers a passkey with a name
- **THEN** the passkey appears in the list with that name
- **WHEN** the user renames a passkey
- **THEN** the list shows the new name without another ceremony
- **WHEN** the user confirms deletion
- **THEN** the passkey is removed from the list and can no longer sign them in

### Requirement: The Account tab shows linked SSO identities

When an OIDC provider is configured, the Account tab SHALL list the signed-in user's linked provider identities (provider/issuer label, linked email, link date) and SHALL let the user unlink an identity after confirmation, and start a link flow bound to their own account. When no provider is configured, the section SHALL NOT render a non-functional control. Unlink failures (for example, removing the last credential) SHALL be reported and leave the link intact.

#### Scenario: Link and unlink visibility

- **WHEN** a user who linked an SSO identity opens the Account tab
- **THEN** the identity is listed with its provider label and email
- **WHEN** the user confirms unlink
- **THEN** the identity disappears from the list and SSO sign-in no longer resolves through it

### Requirement: Sign-in offers the configured second-factor paths

After a correct password for a two-factor-enabled account, the sign-in page SHALL replace the password form with a code step (authenticator or backup code, with restart) and SHALL NOT enter the app before completion succeeds. It SHALL offer passkey sign-in when WebAuthn is supported, and provider sign-in only when an OIDC provider is configured. No path SHALL expose a session token to browser code; completion is server-side and lands in the app only on a full session.

#### Scenario: Password then code

- **WHEN** a two-factor-enabled user submits a correct password
- **THEN** a code step is shown and the user is not yet in the app
- **WHEN** a valid code is submitted
- **THEN** the user lands in the app authenticated

#### Scenario: Passkey and SSO entry points follow capability

- **WHEN** the browser supports WebAuthn
- **THEN** a passkey sign-in action is offered and completes sign-in on a valid assertion
- **WHEN** no OIDC provider is configured
- **THEN** no provider sign-in action is rendered

### Requirement: New security surfaces are localized

Every new label, instruction, warning, and result message in the Account tab security sections and the sign-in second-factor steps SHALL be rendered in the active locale for every supported locale, with the backup-codes warning and unsupported-browser notice included.

#### Scenario: Both locales complete

- **WHEN** the active locale is switched between the supported locales on the Account tab or the sign-in code step
- **THEN** all new security-factor labels and messages render in the selected locale with no missing-key fallbacks
