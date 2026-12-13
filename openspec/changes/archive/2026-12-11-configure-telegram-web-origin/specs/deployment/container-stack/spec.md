# Spec Delta

## ADDED Requirements

### Requirement: The stack serves the vendored Telegram Web client on its isolated origin

The stack SHALL serve the vendored Telegram Web client on the configured
isolated origin: the web-client image SHALL be built with the configured
Telegram Web origin, the reverse proxy SHALL route that origin's requests onto
the vendored build it already serves, and the proxy's framing policy SHALL
name exactly the configured origin on the MES site and bind the Telegram Web
response's frame ancestors to the configured MES origin.

#### Scenario: The built web client carries the configured origin

- **WHEN** the production stack builds the web-client image with a Telegram Web origin set in its environment file
- **THEN** the built client embeds the Telegram Web client from that configured origin, on both the Compose and the pod bring-up paths

#### Scenario: The proxy serves the Telegram Web origin

- **WHEN** a browser opens the configured Telegram Web origin on the stack's published port
- **THEN** the vendored client's entry document and its assets are served from that origin, and no MES application route or API surface is reachable through it

#### Scenario: Framing is bound in both directions

- **WHEN** the Telegram module frames the isolated Telegram Web origin
- **THEN** the MES site's frame policy permits exactly the configured Telegram Web origin, and the Telegram Web response permits only the configured MES origin as its frame ancestor — no other origin can frame either surface

#### Scenario: An unconfigured origin is a visible stack gap, not a silent embed

- **WHEN** the stack runs with no Telegram Web origin configured
- **THEN** the module keeps failing closed with its configuration error, and the documented example values remain the operator's reference for enabling it