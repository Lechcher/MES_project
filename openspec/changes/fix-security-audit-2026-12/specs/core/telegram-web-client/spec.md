# Spec Delta

## MODIFIED Requirements

### Requirement: Module open surfaces only configured origins

The Telegram module and every embedded cross-origin communication SHALL treat the configured MES origin and Telegram Web origin as exact strings; wildcard origins, arbitrary postMessage targets, and developer-origin shortcuts SHALL be rejected. Outbound messages SHALL target only the configured Telegram Web origin, and inbound session or theme messages SHALL be accepted only when their origin matches that configured origin and they come from the embedded frame's window.

#### Scenario: Wildcard frame ancestor rejected

- **WHEN** a client receives a Telegram Web response carrying a wildcard frame-ancestor policy
- **THEN** the application denies the resource and surfaces a configuration error rather than rendering it

#### Scenario: External origin posts a session payload

- **WHEN** a page from another origin posts a `mes:telegram:session` message to the open MES window
- **THEN** the message is ignored and no account record or session material is saved

#### Scenario: Outgoing session targets configured origin

- **WHEN** the module sends decrypted session material into the embedded frame
- **THEN** it uses the exact configured Telegram Web origin as the target origin and no wildcard target
