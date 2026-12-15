# Delta — core/telegram-web-client

## MODIFIED Requirements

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
