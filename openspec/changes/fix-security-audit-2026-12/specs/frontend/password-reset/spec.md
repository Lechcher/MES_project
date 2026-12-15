# Spec Delta

## ADDED Requirements

### Requirement: Reset tokens are not retained in browser history or telemetry

After the reset route reads a token from its link, it SHALL remove the token from the visible URL and browser history while keeping the form usable, and frontend error telemetry SHALL strip query-string token values from request URLs and navigation breadcrumbs.

#### Scenario: Token is removed from history
- **WHEN** a visitor opens the reset route with a token in the URL
- **THEN** the token is consumed by the page and no longer appears in the address bar or browser history

#### Scenario: Client error after opening the link carries no token
- **WHEN** an error is captured on the reset or email-confirmation page
- **THEN** the outgoing event contains no token value in its URL, breadcrumbs, or extras
