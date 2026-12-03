# Spec Delta

## ADDED Requirements

### Requirement: Violation tickets persist with their approval trail
The system SHALL persist each violation ticket with a unique code, the penalized employee, their department, the issuing user, its state, and the approval trail. A ticket SHALL start as `DRAFT` and SHALL then walk the shared ticket codes `REQ`, `APP`, `REJ` and `CAN`. Removing the issuing user or the penalized employee SHALL NOT delete the ticket's record of the decision.

#### Scenario: Ticket survives restart
- **WHEN** a confirmed violation ticket exists and the service restarts
- **THEN** the ticket, its state and its approval trail remain available afterward

#### Scenario: State is constrained
- **WHEN** a violation ticket row is written
- **THEN** its state is one of `DRAFT`, `REQ`, `APP`, `REJ` or `CAN`, and no other value is accepted

### Requirement: A signed penalty document attaches to its ticket
An attachment uploaded for a violation ticket SHALL be stored as the ticket's document with its file name, MIME type and size, and SHALL be listed whenever the ticket is read. The upload SHALL be authorized against the ticket's own read scope, so a caller who may not read the ticket may not attach to it.

#### Scenario: Signed document is listed with the ticket
- **WHEN** a signed penalty document has been uploaded for a violation ticket
- **THEN** reading the ticket lists that attachment with its file name, MIME type and size

#### Scenario: Out-of-scope upload is refused
- **WHEN** a caller who may not read a violation ticket attempts to upload a document to it
- **THEN** the upload is refused and nothing is stored

### Requirement: Violation seeding is deterministic
The development seed SHALL register the violation KPI rule, the two violation permission codes with their role grants, and violation tickets spanning the lifecycle and the three filing roles, and SHALL recompute the affected monthly summaries through the application's own engine. Seeding SHALL remain idempotent and SHALL be refused in production.

#### Scenario: Seed covers every filing role
- **WHEN** the development seed runs
- **THEN** a `DEPT_HEAD` draft with no signed document, an `HR_MANAGER` request in `REQ` carrying its signed document, and a `SUPER_ADMIN` ticket confirmed at creation all exist, and the affected employee's monthly summary reflects the violation effect