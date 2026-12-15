# Spec Delta

## MODIFIED Requirements

### Requirement: A failed delivery is never reported as success

A reset request whose message was attempted and failed SHALL report a failure to the caller as a generic failure with a correlation identifier, SHALL NOT include SMTP, network, hostname, or transport error detail in the response, and SHALL keep those details only in server-side delivery records or logs. A request that was deliberately not sent because the address is unknown SHALL still report the neutral success response, so account existence is not disclosed.

#### Scenario: Transport failure surfaces

- **WHEN** a reset is requested for an existing address and delivery fails
- **THEN** the request reports a failure rather than success

#### Scenario: Unknown address stays neutral

- **WHEN** a reset is requested for an address with no account
- **THEN** the request reports the neutral success response and no message is sent

#### Scenario: Failure details stay server-side

- **WHEN** a reset delivery fails with a connection, DNS, or authentication error
- **THEN** the caller receives only a generic failure and correlation identifier while the transport detail remains in the server-side record
