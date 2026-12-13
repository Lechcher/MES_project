# Spec Delta

## ADDED Requirements

### Requirement: The isolated Telegram Web origin is supplied per-environment configuration

The isolated Telegram Web origin SHALL be supplied through deployment
configuration for every environment the module runs in: the tracked example
environment files SHALL carry it for host development and for the container
stack, and the configured value SHALL reach the web client as build-time
configuration.

#### Scenario: The tracked frontend example carries a dev origin

- **WHEN** an operator copies the tracked frontend example environment file to run the web client on the host
- **THEN** the example carries the Telegram Web origin value naming a distinct host that serves the vendored build, and the documented value works against the host-run development servers

#### Scenario: The stack's tracked example lists the Telegram Web values

- **WHEN** an operator reads the container stack's tracked example environment file
- **THEN** it lists the Telegram Web origin and its host with local defaults, matching the deployment guide's configuration table

#### Scenario: The configured origin reaches the built client

- **WHEN** the web client is built with the Telegram Web origin configured
- **THEN** the built client embeds the Telegram Web client from that configured origin, on both the Compose and the pod bring-up paths

### Requirement: A missing isolated origin fails closed

When the Telegram Web origin is not configured, the module SHALL report a
configuration failure naming the missing value and SHALL NOT embed Telegram
content from the MES origin.

#### Scenario: Missing origin fails closed

- **WHEN** the web client runs with no Telegram Web origin configured
- **THEN** the module reports the missing origin as a configuration failure and embeds no Telegram Web client, with no fallback to the MES origin