# Spec Delta

## ADDED Requirements

### Requirement: Violation ticket filing roles
The system SHALL let `DEPT_HEAD`, `HR_MANAGER` and `SUPER_ADMIN` file a violation ticket, and SHALL deny every other role with `FORBIDDEN`, enforced on the server. A `DEPT_HEAD` SHALL name only employees of their own department; `HR_MANAGER` and `SUPER_ADMIN` may name any employee. Filing SHALL be governed by the `performance.violation.create` permission code, adjustable in the RBAC matrix.

#### Scenario: Department Head files within their department
- **WHEN** a `DEPT_HEAD` files a violation ticket naming an employee of their own department
- **THEN** the ticket is created and attributed to that `DEPT_HEAD`

#### Scenario: Department Head reaches outside their department
- **WHEN** a `DEPT_HEAD` files a violation ticket naming an employee of another department
- **THEN** the operation is denied with `FORBIDDEN` and no ticket is created

#### Scenario: Employee attempts to file
- **WHEN** an `EMPLOYEE` calls the create operation directly
- **THEN** the operation is denied with `FORBIDDEN` and no ticket is created

#### Scenario: RBAC revokes filing
- **WHEN** the `performance.violation.create` permission is revoked from a role in the RBAC matrix
- **THEN** the filing entry point is no longer offered to that role

### Requirement: Violation ticket approval order
A violation ticket SHALL pass only when a role strictly above the issuer's role approves it: a `DEPT_HEAD`'s ticket by an `HR_MANAGER` or `SUPER_ADMIN`, an `HR_MANAGER`'s ticket by a `SUPER_ADMIN`, and a `SUPER_ADMIN`'s ticket is approved immediately at creation. The same roles SHALL be able to reject. No role SHALL approve or reject a ticket it filed itself, and the checks SHALL be enforced on the server.

#### Scenario: Department Head's ticket needs a higher role
- **WHEN** a `DEPT_HEAD`'s violation ticket is awaiting confirmation
- **THEN** an `HR_MANAGER` or a `SUPER_ADMIN` may approve it, and a `DEPT_HEAD` or the issuer may not

#### Scenario: HR Manager's ticket needs Super Admin
- **WHEN** an `HR_MANAGER`'s violation ticket is awaiting confirmation
- **THEN** only a `SUPER_ADMIN` may approve it

#### Scenario: Super Admin's ticket is confirmed at once
- **WHEN** a `SUPER_ADMIN` files a violation ticket
- **THEN** the ticket is confirmed immediately, already carrying its performance effect

#### Scenario: Rejection returns the ticket
- **WHEN** an eligible higher role rejects the ticket with a reason
- **THEN** the ticket is marked rejected, the reason is recorded, and no performance effect is applied

### Requirement: A violation ticket is submitted by its issuer with its document's image
A ticket in `DRAFT` SHALL be submitted only by the user who filed it, and only once an image of the completed penalty document is attached to it; without that image the submission SHALL be refused and the ticket SHALL stay `DRAFT`. Submitting a `SUPER_ADMIN`'s ticket SHALL confirm it at once, so a `SUPER_ADMIN`'s ticket never waits in the queue. No other role SHALL submit a draft.

#### Scenario: The issuer submits a documented draft
- **WHEN** the issuer submits a `DRAFT` ticket carrying an image of the completed penalty document
- **THEN** the ticket moves to `REQ` and the higher roles' review queue shows it

#### Scenario: An undocumented draft is refused
- **WHEN** the issuer submits a `DRAFT` ticket with no image of the completed document attached
- **THEN** the submission is refused with `RULE_VIOLATION` and the ticket stays `DRAFT`

#### Scenario: A non-image attachment does not satisfy the rule
- **WHEN** the only attachment on a `DRAFT` ticket is not an image
- **THEN** the submission is refused with `RULE_VIOLATION` and the ticket stays `DRAFT`

#### Scenario: Another user may not submit someone's draft
- **WHEN** a user who did not file a `DRAFT` ticket attempts to submit it
- **THEN** the operation is denied with `FORBIDDEN` and the ticket stays `DRAFT`

#### Scenario: A Super Admin's submission confirms at once
- **WHEN** a `SUPER_ADMIN` submits a documented draft
- **THEN** the ticket moves straight to `APP`, carrying its performance effect, and never appears in the review queue

### Requirement: Violation ticket visibility follows the approval chain
The violation-ticket read SHALL return each caller the tickets they may act on together with the tickets they filed: a `DEPT_HEAD` sees the tickets they filed for their own department, an `HR_MANAGER` sees tickets awaiting their approval together with their own, and a `SUPER_ADMIN` sees every ticket. No other role reads violation tickets, and the penalized employee's own ticket is not listed to them.

#### Scenario: Department Head sees their own filings
- **WHEN** a `DEPT_HEAD`` opens the violation-ticket list
- **THEN** exactly the tickets that `DEPT_HEAD` filed, for their own department, are listed

#### Scenario: HR Manager sees the queue and their own filings
- **WHEN** an `HR_MANAGER` opens the violation-ticket list
- **THEN** the tickets awaiting their approval and the tickets they filed are both listed

#### Scenario: Employee has no violation list
- **WHEN** an `EMPLOYEE` opens the Performance app
- **THEN** no violation-ticket surface is offered