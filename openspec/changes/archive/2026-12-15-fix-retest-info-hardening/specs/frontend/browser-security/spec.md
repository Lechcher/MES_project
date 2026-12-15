# Spec Delta

## ADDED Requirements

### Requirement: Frontend does not advertise its framework
Frontend responses SHALL NOT include an `X-Powered-By` header identifying the framework or runtime that served them.

#### Scenario: Page response carries no framework banner
- **WHEN** a browser loads any MES page or API response served by the frontend
- **THEN** the response has no `X-Powered-By` header
