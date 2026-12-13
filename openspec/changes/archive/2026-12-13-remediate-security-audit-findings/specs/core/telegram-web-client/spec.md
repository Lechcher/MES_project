# Spec Delta

## MODIFIED Requirements

### Requirement: Open the Telegram module from the dashboard
The dashboard SHALL offer the Telegram module to every role. The module is a viewer-personal workspace: it lists only the signed-in viewer's own linked Telegram accounts, scoped by the viewer's authenticated session. The module SHALL only load the embedded Telegram Web client from the configured isolated Telegram Web origin. When that origin is not configured, the module SHALL report a configuration failure and SHALL NOT fall back to embedding Telegram content from the MES origin.

#### Scenario: Employee opens the module
- **WHEN** an `EMPLOYEE` opens the Telegram module from the dashboard
- **THEN** the viewer's own linked Telegram accounts are offered and no other viewer's accounts can be reached from the surface

#### Scenario: Viewer isolation
- **WHEN** two different viewers use the same browser, one after the other
- **THEN** each viewer's module shows only that viewer's own linked accounts

#### Scenario: Isolated origin required
- **WHEN** no Telegram Web origin is configured
- **THEN** the module does not embed any Telegram Web client and reports the missing origin

### Requirement: Link a Telegram account inside the embedded client
A signed-in viewer SHALL be able to link a Telegram account they control
through the embedded Telegram Web client's own login — phone number plus OTP,
2FA cloud password when the account has one, or QR-code login. On a completed
login the module SHALL record the account against the viewer, keep exactly one
record per viewer and Telegram identity (a re-link refreshes it), and capture
that account's session material for backup. An abandoned login SHALL leave no
record. A viewer with no linked account SHALL reach the client's own login on opening
the module: the module mounts the embedded client at a linking slot by itself,
with no module-owned button or wizard in the way. A viewer with linked
accounts SHALL see them restored, exactly as before. A signed-in viewer SHALL be able to link a Telegram account they control through the embedded Telegram Web client's own login — phone number plus OTP, 2FA cloud password when the account has one, or QR-code login. On a completed login the module SHALL record the account against the viewer, keep exactly one record per viewer and Telegram identity (a re-link refreshes it), and capture that account's session material for backup. An abandoned login SHALL leave no record. Captured session material SHALL never be stored in viewer browser localStorage; it SHALL be received once over the authenticated session and written only into the viewer's encrypted server-side account record.

#### Scenario: Link with phone and OTP
- **WHEN** a signed-in viewer completes the embedded client's phone + OTP (and 2FA when required) flow for a Telegram account they control
- **THEN** the viewer's linked-account list gains that account with its profile information, and it survives a page reload

#### Scenario: A fresh viewer's module opens the client's login on open
- **WHEN** a signed-in viewer with no linked account opens the Telegram module
- **THEN** the embedded client is mounted at a linking slot and its own login screen is offered immediately, without any click on a module-owned affordance

#### Scenario: No module-owned linking affordance
- **WHEN** a signed-in viewer with no linked account looks at the Telegram module
- **THEN** the module offers no button, wizard, or form of its own for linking an account — the client's own login is the only linking surface

#### Scenario: Session material written before the module session is not absorbed
- **WHEN** a viewer opens the module in a browser whose storage still holds another viewer's account session material (a shared browser, or the same viewer after a sign-out)
- **THEN** that pre-existing material is not recorded against the signed-in viewer; only sessions the embedded client writes or rotates while the module is open are captured

#### Scenario: Re-linking updates in place
- **WHEN** a viewer re-links a Telegram account already present in their list
- **THEN** the viewer still has exactly one record for that Telegram identity, refreshed from the new login

#### Scenario: Abandoned login leaves nothing
- **WHEN** a viewer cancels the login before it completes
- **THEN** no account record is created for the unauthenticated Telegram identity

#### Scenario: No plaintext session material remains in browser storage
- **WHEN** a viewer completes a Telegram login through the embedded client
- **THEN** no account session material, auth key, or salt remains in `localStorage` or `sessionStorage`

### Requirement: Back up session material encrypted at rest
The captured session material SHALL be stored only in encrypted form, using AES-256-GCM with a server-held key, and SHALL never appear in logs, audit records, error reports, or responses to anyone but the owning viewer. Phone numbers SHALL be stored masked.

#### Scenario: Session at rest is ciphertext
- **WHEN** a linked account's stored session is inspected in the database
- **THEN** the persisted value is ciphertext produced by the server-held key, and no plaintext session appears in any log or audit record

#### Scenario: Decrypted session reaches only its owner
- **WHEN** a viewer's accounts are read over the API
- **THEN** the viewer's own sessions are restorable to that viewer, and no operation exposes any session belonging to another viewer

## ADDED Requirements

### Requirement: Module open surfaces only configured origins
The Telegram module and every embedded cross-origin communication SHALL treat the configured MES origin and Telegram Web origin as exact strings; wildcard origins, arbitrary postMessage targets, and developer-origin shortcuts SHALL be rejected.

#### Scenario: Wildcard frame ancestor rejected
- **WHEN** a client receives a Telegram Web response carrying a wildcard frame-ancestor policy
- **THEN** the application denies the resource and surfaces a configuration error rather than rendering it
