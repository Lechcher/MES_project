# Spec Delta

## ADDED Requirements

### Requirement: Show OAuth connection outcomes
The stores overview SHALL consume OAuth callback outcomes, announce success or failure accessibly in the active locale, refresh connected stores after success, and clear consumed outcome parameters without removing unrelated navigation state.

#### Scenario: OAuth connection succeeds
- **WHEN** the OAuth callback returns to the stores overview with a connected shop
- **THEN** a success message identifies the connected shop and the store list refreshes

#### Scenario: OAuth connection fails
- **WHEN** the OAuth callback returns to the stores overview with a connection error
- **THEN** an accessible error message explains the failure without exposing credentials or internal diagnostics

#### Scenario: Consumed outcome does not repeat
- **WHEN** the stores overview has displayed an OAuth outcome
- **THEN** the outcome parameters are removed while unrelated query parameters remain, and a later refresh does not repeat the stale announcement

### Requirement: Guide development store connections
The connection area SHALL explain both development methods in the active locale: manual tokens work on localhost without webhook-driven synchronization, while OAuth requires a public HTTPS tunnel callback. The guidance SHALL explain that local-only connections gain webhook synchronization only after reconnection with public HTTPS configuration.

#### Scenario: Development setup guidance
- **WHEN** a permitted viewer uses either connection method in development
- **THEN** the interface explains the manual-token localhost option, its lack of webhook synchronization, and the HTTPS tunnel requirement for OAuth

### Requirement: Show actionable connection failures
Expected connection failures SHALL show the backend's corrective message rather than a generic internal error, and the connection form SHALL remain available for retry. Tokens and application secrets SHALL never appear in URLs, messages, or store data.

#### Scenario: Configuration error is actionable
- **WHEN** a connection cannot start because required Shopify configuration is absent or invalid
- **THEN** the form displays the corrective configuration message and remains available for retry after configuration is fixed

#### Scenario: Sensitive connection data stays hidden
- **WHEN** a manual token is submitted or any connection outcome is displayed
- **THEN** the token is cleared after submission and neither it nor any application secret appears in the URL, success message, error message, or store list
