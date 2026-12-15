# core/telegram-web-client Specification

## Purpose
How a viewer opens their Telegram accounts inside MES: the module embeds the
Telegram Web client, one slot per linked account, with the sessions backed up
to the viewer's MES account so every later sign-in restores them
automatically — no phone number, OTP, or QR code again.

## Requirements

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

### Requirement: Take the deployment's configuration for session protection
The module SHALL take its session-encryption key from server-side
configuration; the key SHALL NOT be hardcoded from a shared public source.

#### Scenario: Missing encryption key fails safely
- **WHEN** the backend starts without a configured session-encryption key and a viewer attempts to link an account
- **THEN** linking fails with a configuration error and no session material is stored in any form

### Requirement: Restore linked accounts automatically on module open

When a signed-in viewer opens the module, every linked account's session
SHALL be restored from the backend without asking for credentials again —
no phone number, OTP, or 2FA prompt — and each restore SHALL affect only
its own account. The restores SHALL run together before the client mounts,
so the client's own account switcher can move between accounts with no login
step.

An account whose session no longer restores SHALL be reported as needing a
re-link whenever the viewer has one, whether or not other accounts still
connect: the module opens such an account, mounting the embedded client at a
linking slot with its own login screen on show, and shows the re-link
affordance for it. Completing that login SHALL refresh the same account
record in place — one record per viewer and Telegram identity, the stable
slot kept — after which the account restores like any other.

#### Scenario: All accounts reconnect without re-authentication
- **WHEN** a viewer with several linked Telegram accounts opens the module after signing in to MES, on the same or a different browser or device
- **THEN** every linked account reconnects from its stored session with no phone number, OTP, or 2FA prompt

#### Scenario: One dead account does not block the others
- **WHEN** one linked account's session is no longer valid while the others are
- **THEN** the valid accounts connect and the invalid one is reported as disconnected with a re-link affordance, while the other accounts remain connected and usable

#### Scenario: A viewer whose only account no longer restores is offered its re-link
- **WHEN** a signed-in viewer opens the module and none of their linked accounts restores (their only account's session is gone, or every account's is)
- **THEN** the module opens the first such account — the embedded client is mounted at a linking slot with its own login screen — and the re-link affordance is shown, rather than an empty module with no affordance and no client

#### Scenario: Re-linking the dead account refreshes it in place
- **WHEN** the viewer completes the embedded client's own login for an account that no longer restored
- **THEN** the viewer still has exactly one record for that Telegram identity, restored and usable like any other linked account, with the account it already had keeping its stable slot

### Requirement: Give every linked account a stable slot

Each linked account SHALL be assigned a stable slot identifying it in the
embedded client's own account scheme, recorded at link time and reused for
every later restore, so a routine restore is not a new session to Telegram
and two viewers sharing one browser never claim the same slot.

#### Scenario: Slot survives reload and device
- **WHEN** a linked account is restored on any later sign-in, in any browser
- **THEN** it is restored into the same slot recorded at its link time

#### Scenario: No slot collisions between viewers
- **WHEN** two different viewers have linked accounts and use the same browser
- **THEN** their accounts occupy different slots and each viewer's module only ever hydrates that viewer's own session material into its own slots

### Requirement: Present the module as an embedded Telegram workspace

The module SHALL mount the embedded Telegram Web client as the chat surface
— its full conversation, sticker, media, folder, and search features for the
viewer's accounts. MES SHALL implement no chat UI, account switcher, or
Telegram protocol logic of its own: the embedded client's own account
switcher switches between the viewer's linked accounts, and MES only mounts
the client and keeps the accounts' sessions restored.

#### Scenario: Send a message in the active chat
- **WHEN** a viewer composes and sends a message in the active conversation
- **THEN** the message is delivered through the active account's Telegram session and appears in the conversation history

#### Scenario: Embedded client features
- **WHEN** a viewer opens a conversation in the workspace
- **THEN** the viewer has the embedded client's full chat surface (stickers, attachments, folders, search) for the active account

#### Scenario: Switching accounts happens inside the client
- **WHEN** a viewer switches accounts using the embedded client's own switcher
- **THEN** the client moves to that account with no login step — its session was restored on module open — and the other accounts remain restored for the next switch

#### Scenario: No peer crash from one dead account
- **WHEN** one account's session has been revoked by Telegram
- **THEN** the viewer stays signed in to MES, the account no longer connects (the client itself offers its own re-login), and the other accounts keep working

### Requirement: Unlink a Telegram account from the viewer

The viewer's linked Telegram accounts SHALL be removable through the
module's own API surface: removal deletes that account's stored record and
session material and clears its slot's data in the viewer's browser, leaving
every other account untouched. A removed account SHALL not be restored on
any later app load.

#### Scenario: Remove one account
- **WHEN** a linked Telegram account is removed for the viewer
- **THEN** its record and session material are deleted, its slot's data is cleared from the browser, and the remaining accounts keep working — including on every later app load

### Requirement: Follow the MES light/dark theme
The embedded Telegram Web client SHALL render in the MES resolved theme — light or
dark, including the theme the viewer's `system` mode resolves to. The theme SHALL be
applied before the client's first paint, and every later MES theme change SHALL be
applied to the open client without remounting it. The override is presentation only:
it SHALL NOT change the viewer's own Telegram account theme settings.

#### Scenario: First paint already matches MES
- **WHEN** a viewer whose MES theme is dark opens the Telegram module
- **THEN** the embedded client's first paint is its dark theme, with no light flash before it

#### Scenario: System-mode viewers match too
- **WHEN** a viewer on the `system` mode with a dark operating system opens the Telegram module
- **THEN** the embedded client renders in its dark theme

#### Scenario: Theme change applies in place
- **WHEN** a viewer switches the MES theme from light to dark while the Telegram module is open
- **THEN** the embedded client switches to its dark theme in place — the frame is not reloaded, the account stays connected, and the viewer's position in the client is kept

#### Scenario: The viewer's Telegram account settings stay untouched
- **WHEN** the embedded client renders under the MES theme override
- **THEN** the viewer's own Telegram account theme preference is not modified, so the account's theme elsewhere (another device or the official clients) is unchanged

#### Scenario: No override outside MES
- **WHEN** the embedded client's URL carries no MES theme
- **THEN** the client applies its own default theme choice, exactly as the unmodified build would

### Requirement: The isolated Telegram Web origin is supplied per-environment configuration

The isolated Telegram Web origin SHALL be supplied through deployment
configuration for every environment the module runs in: the tracked example
environment files SHALL carry it for host development and for the container
stack, and the configured value SHALL reach the web client as build-time
configuration. On loopback dev hosts the module SHALL adopt the page's
current port, keeping the configured scheme, host, and path; non-localhost
origins are used verbatim.

#### Scenario: The tracked frontend example carries a dev origin

- **WHEN** an operator copies the tracked frontend example environment file to run the web client on the host
- **THEN** the example carries the Telegram Web origin value naming a distinct host that serves the vendored build, and the documented value works against the host-run development servers

#### Scenario: The stack's tracked example lists the Telegram Web values

- **WHEN** an operator reads the container stack's tracked example environment file
- **THEN** it lists the Telegram Web origin and its host with local defaults, matching the deployment guide's configuration table

#### Scenario: The configured origin reaches the built client

- **WHEN** the web client is built with the Telegram Web origin configured
- **THEN** the built client embeds the Telegram Web client from that configured origin, on both the Compose and the pod bring-up paths

#### Scenario: Dev server on a custom port embeds from the same port

- **WHEN** the configured Telegram Web origin names a `*.localhost` host with port 3000 and the module page is served from a localhost-family host on port 3100
- **THEN** the module embeds the Telegram Web client from that configured host and path on port 3100, and the session bridge addresses its messages to exactly that origin

#### Scenario: Dev page without an explicit port

- **WHEN** the module page is served from a localhost-family host on the scheme's default port
- **THEN** the embedded client URL carries no port, matching how the page itself is addressed

#### Scenario: Non-localhost configured origin is used verbatim

- **WHEN** the configured Telegram Web origin names a non-localhost host and the module page is served on any port
- **THEN** the module embeds the Telegram Web client from exactly the configured origin, unchanged

#### Scenario: Missing origin still fails closed on a custom dev port

- **WHEN** the web client runs on a non-default dev port with no Telegram Web origin configured
- **THEN** the module reports the missing origin as a configuration failure and embeds no Telegram Web client, with no fallback to the MES origin or to a guessed loopback origin

### Requirement: A missing isolated origin fails closed

When the Telegram Web origin is not configured, the module SHALL report a
configuration failure naming the missing value and SHALL NOT embed Telegram
content from the MES origin.

#### Scenario: Missing origin fails closed

- **WHEN** the web client runs with no Telegram Web origin configured
- **THEN** the module reports the missing origin as a configuration failure and embeds no Telegram Web client, with no fallback to the MES origin

### Requirement: Module open surfaces only configured origins
The Telegram module and every embedded cross-origin communication SHALL treat the configured MES origin and Telegram Web origin as exact strings; wildcard origins, arbitrary postMessage targets, and developer-origin shortcuts SHALL be rejected.

#### Scenario: Wildcard frame ancestor rejected
- **WHEN** a client receives a Telegram Web response carrying a wildcard frame-ancestor policy
- **THEN** the application denies the resource and surfaces a configuration error rather than rendering it
