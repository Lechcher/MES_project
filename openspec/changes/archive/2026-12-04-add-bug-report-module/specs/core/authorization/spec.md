# Spec Delta

## ADDED Requirements

### Requirement: Bug report filing is open to every signed-in role
The system SHALL let every authenticated role — `SUPER_ADMIN`, `TECH_LEAD`, `HR_MANAGER`, `DEPT_HEAD`, and `EMPLOYEE` — file a bug report, governed by the `bug-reports.report.create` permission code, adjustable in the RBAC matrix, with the check enforced on the server.

#### Scenario: An employee files a report
- **WHEN** an `EMPLOYEE` files a bug report
- **THEN** the report is created and attributed to that employee

#### Scenario: RBAC revokes filing
- **WHEN** the `bug-reports.report.create` permission is revoked from a role in the RBAC matrix
- **THEN** that role is no longer offered the report entry point, and its direct attempt is denied with `FORBIDDEN`

### Requirement: Bug report review is reserved to the technical roles
Listing every report, reading a report the caller did not file, claiming a report, and resolving a report SHALL be permitted only to `TECH_LEAD` and `SUPER_ADMIN`, enforced on the server, governed by the `bug-reports.review.read`, `bug-reports.review.claim`, and `bug-reports.review.resolve` permission codes, adjustable in the RBAC matrix. Every other caller SHALL be denied with `FORBIDDEN` without disclosure.

#### Scenario: An employee attempts the all-reports list
- **WHEN** an `EMPLOYEE` requests the all-reports list directly
- **THEN** the operation is denied with `FORBIDDEN` and no report data is returned

#### Scenario: A reviewer claims a report
- **WHEN** a `TECH_LEAD` claims an `OPEN` report
- **THEN** the report moves to `IN_PROGRESS` with the `TECH_LEAD` recorded as its claimant

#### Scenario: RBAC revokes resolution
- **WHEN** the `bug-reports.review.resolve` permission is revoked from a role in the RBAC matrix
- **THEN** that role can no longer resolve a report, and its direct attempt is denied with `FORBIDDEN`

### Requirement: Reading another user's report is refused without disclosure
A caller who may file reports but lacks review permissions SHALL be refused — with `FORBIDDEN` for operations scoped to reviewers and with a not-found error for a single report they may not see — in a way that does not disclose whether the report exists.

#### Scenario: An employee opens a colleague's report
- **WHEN** an `EMPLOYEE` reads a report filed by another user by its identifier
- **THEN** the read fails with a not-found error and the report's data is not returned