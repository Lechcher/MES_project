# Spec Delta

## MODIFIED Requirements

### Requirement: Error telemetry redacts authentication material

Backend and frontend error reporting SHALL exclude raw request headers, cookies, authorization values, session tokens, and credential fields from event payloads, contexts, scopes, breadcrumbs, and extras, including nested request contexts. They SHALL also strip query-string and fragment token or credential values from request URLs, navigation breadcrumbs, and related metadata before an event leaves the process.

#### Scenario: Request with bearer token fails

- **WHEN** an error event is captured for a request carrying an authorization header and session cookie
- **THEN** the outgoing event contains only approved request metadata and no header or token value in any event location

#### Scenario: Existing scrubber misses a nested location

- **WHEN** request metadata is attached through scope context rather than the top-level request object
- **THEN** the same redaction policy is applied before the event leaves the process

#### Scenario: URL carries a reset token

- **WHEN** a page load or request with a reset or verification token in the query string produces an error event
- **THEN** the outgoing event contains the path but no token value in its request URL, breadcrumbs, contexts, or extras

### Requirement: GraphQL documents have bounded execution cost

The system SHALL reject documents exceeding configured depth, node, alias, or complexity budgets before resolver execution and SHALL apply the shared maximum page size to every list operation.

#### Scenario: Excessively deep operation

- **WHEN** a document nests relations beyond the configured depth budget
- **THEN** validation rejects it and no domain resolver executes

#### Scenario: Alias-amplified operation

- **WHEN** a document uses aliases or repeated fields to exceed the complexity budget
- **THEN** validation rejects it before the corresponding database work occurs

#### Scenario: Previously unbounded list is capped

- **WHEN** a users, RBAC people, RBAC department, audit-log, or notifications list omits its limit or requests more than the maximum
- **THEN** the default or maximum page size is applied as it is for other connections

## ADDED Requirements

### Requirement: Task imports bound expanded workbook size and rows

The task-import preview and commit operations SHALL reject an XLSX file whose decompressed workbook size or sheet row count exceeds the documented bound, before parsing its full contents into memory, and SHALL leave no task created.

#### Scenario: Compressed workbook expands excessively
- **WHEN** a caller uploads an XLSX file under the compressed size ceiling whose decompressed contents exceed the documented bound
- **THEN** the import is rejected with a validation error and no task is created

#### Scenario: Valid workbook within bounds
- **WHEN** a caller uploads a normally sized XLSX file within the decompressed and row bounds
- **THEN** the preview parses and reports row results as documented
