# Spec Delta

## MODIFIED Requirements

### Requirement: Versioned GraphQL transport
The system SHALL expose the MES GraphQL contract at `POST /api/v1/graphql` using JSON request and response envelopes and GraphQL partial-result semantics. Introspection SHALL be available to authorized development and test clients and SHALL be rejected in production without affecting ordinary operations.

#### Scenario: Execute a query with variables
- **WHEN** a client posts a valid GraphQL document and variables to the endpoint
- **THEN** the response contains the requested data in the documented JSON envelope

#### Scenario: Return partial data with field errors
- **WHEN** one field in an otherwise executable operation fails
- **THEN** the response contains any successful data and a corresponding `errors` entry

#### Scenario: Production introspection is rejected
- **WHEN** any caller submits an introspection-only document to the production endpoint
- **THEN** validation rejects it before execution while non-introspection operations continue to work

### Requirement: Stable API errors
The system SHALL return stable machine-readable error codes for authentication, authorization, missing or out-of-scope resources, validation, conflicts, invalid state transitions, business-rule violations, rate limits, and unexpected failures. Expected domain failures MAY expose their safe message; unexpected failures SHALL expose only a static message and correlation identifier.

#### Scenario: Reject an invalid transition
- **WHEN** a client requests a transition that is not valid for the task's current state
- **THEN** the mutation fails with `STATE_TRANSITION_INVALID` and does not report a successful transition

#### Scenario: Deny a forbidden operation
- **WHEN** an authenticated caller lacks the required role or data scope
- **THEN** the API returns `FORBIDDEN` without disclosing out-of-scope records

#### Scenario: Unexpected database failure
- **WHEN** a resolver raises an unexpected database, filesystem, or driver error
- **THEN** the API returns `INTERNAL` with a static message and correlation identifier, while SQL, paths, secrets, and driver detail appear only in access-controlled server logs

## ADDED Requirements

### Requirement: GraphQL documents have bounded execution cost
The system SHALL reject documents exceeding configured depth, node, alias, or complexity budgets before resolver execution and SHALL apply the shared maximum page size to every list operation.

#### Scenario: Excessively deep operation
- **WHEN** a document nests relations beyond the configured depth budget
- **THEN** validation rejects it and no domain resolver executes

#### Scenario: Alias-amplified operation
- **WHEN** a document uses aliases or repeated fields to exceed the complexity budget
- **THEN** validation rejects it before the corresponding database work occurs

#### Scenario: Previously unbounded list is capped
- **WHEN** a users, audit-log, or notifications list omits its limit or requests more than the maximum
- **THEN** the default or maximum page size is applied as it is for other connections

### Requirement: Error telemetry redacts authentication material
Backend and frontend error reporting SHALL exclude raw request headers, cookies, authorization values, session tokens, and credential fields from event payloads, contexts, scopes, breadcrumbs, and extras, including nested request contexts.

#### Scenario: Request with bearer token fails
- **WHEN** an error event is captured for a request carrying an authorization header and session cookie
- **THEN** the outgoing event contains only approved request metadata and no header or token value in any event location

#### Scenario: Existing scrubber misses a nested location
- **WHEN** request metadata is attached through scope context rather than the top-level request object
- **THEN** the same redaction policy is applied before the event leaves the process
