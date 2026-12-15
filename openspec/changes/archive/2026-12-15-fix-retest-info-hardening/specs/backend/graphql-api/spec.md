# Spec Delta

## MODIFIED Requirements

### Requirement: Versioned GraphQL transport
The system SHALL expose the MES GraphQL contract at `POST /api/v1/graphql` using JSON request and response envelopes and GraphQL partial-result semantics. Introspection SHALL be available to development and test clients and SHALL be rejected in production for every caller — authenticated or not — without affecting ordinary operations.

#### Scenario: Execute a query with variables
- **WHEN** a client posts a valid GraphQL document and variables to the endpoint
- **THEN** the response contains the requested data in the documented JSON envelope

#### Scenario: Return partial data with field errors
- **WHEN** one field in an otherwise executable operation fails
- **THEN** the response contains any successful data and a corresponding `errors` entry

#### Scenario: Production introspection is rejected
- **WHEN** any caller submits an introspection-only document to the production endpoint
- **THEN** validation rejects it before execution while non-introspection operations continue to work

#### Scenario: Authenticated production introspection is rejected
- **WHEN** a caller holding a valid session submits `__schema` or `__type` to the production endpoint
- **THEN** validation rejects the document before execution and ordinary operations by the same session continue to work

#### Scenario: Development introspection remains available
- **WHEN** a development or test client submits an introspection document to a non-production endpoint
- **THEN** the schema is returned as before, for tooling and code generation

### Requirement: Specification validation runs with the endpoint's own rules

The endpoint SHALL validate every document against the GraphQL specification's rules as well as its own extra rules before resolving any field, SHALL report a rejected document as a `VALIDATION_FAILED` error, and SHALL still deny introspection when running in production. In production, validation errors SHALL NOT suggest field, type, or argument names.

#### Scenario: Unknown field is rejected before execution

- **WHEN** a request selects a field the schema does not declare
- **THEN** the response carries a `VALIDATION_FAILED` error and no data, and no resolver runs

#### Scenario: Unknown argument is rejected before execution

- **WHEN** a request passes an argument the selected field does not declare
- **THEN** the response carries a `VALIDATION_FAILED` error and no data

#### Scenario: Production still denies introspection

- **WHEN** a production deployment receives an introspection field
- **THEN** the document is rejected with `VALIDATION_FAILED`

#### Scenario: Production validation errors name no candidates

- **WHEN** a production request selects a misspelled field name
- **THEN** the `VALIDATION_FAILED` error does not suggest the correct field name, while a development request may include the suggestion

## ADDED Requirements

### Requirement: Direct backend responses resist content sniffing
Every response served directly by the backend SHALL include `X-Content-Type-Options: nosniff`, so a backend port exposed without the frontend proxy or reverse proxy still prevents MIME sniffing beyond the declared content type.

#### Scenario: Direct backend JSON response
- **WHEN** a client requests a JSON response directly from the backend port
- **THEN** the response includes `X-Content-Type-Options: nosniff`

#### Scenario: No framework banner from the backend
- **WHEN** a client requests any backend response directly
- **THEN** the response carries no `X-Powered-By` header identifying the framework
