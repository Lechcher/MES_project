# Spec Delta

## MODIFIED Requirements

### Requirement: Authorization decisions follow the permission matrix

The system SHALL gate every protected operation on the permission code it declares and SHALL deny a caller whose effective permission set lacks that code with `FORBIDDEN`. The set SHALL be resolved on each request from the permission matrix — the caller's role grants, the grants of the department the caller belongs to, and any per-user grants and denies — so a matrix change takes effect without a deployment.

#### Scenario: Revoking a permission closes the operation

- **WHEN** an administrator revokes the `jobs.ticket.approve_return` permission from `DEPT_HEAD` in the matrix
- **THEN** a subsequent `approveTask` call by a `DEPT_HEAD` is denied with `FORBIDDEN` and the ticket is unchanged

#### Scenario: Granting a permission opens the operation

- **WHEN** an administrator grants the `performance.audit.level1_2_view` permission to `DEPT_HEAD`
- **THEN** a `DEPT_HEAD` may then read the company and department audit levels within their data scope

#### Scenario: A department grant reaches its members

- **WHEN** an administrator grants a department a permission and one of its members holds no role carrying that code
- **THEN** a protected call by that member is permitted, and the same call by a member of another department is denied with `FORBIDDEN`

### Requirement: Per-user overrides take precedence over role grants

The system SHALL compute a viewer's effective permission set in layers: their roles' granted codes, then the granted codes of their department, then their own granted codes added and their own denied codes removed — a deny ALWAYS removing a capability within the layer that sets it, and a later layer taking precedence over an earlier one. Per-user grants and denies SHALL apply to the individual user only, and department grants to that department's members only.

#### Scenario: A user grant elevates one account

- **WHEN** an administrator grants an `EMPLOYEE` the `bug-reports.review.read` permission directly
- **THEN** that employee may read every bug report, and other employees holding the same role may not

#### Scenario: A user deny removes one account's capability

- **WHEN** an administrator denies an `HR_MANAGER` the `planning.leave.approve` permission the role grants
- **THEN** that manager's leave-review calls are denied while other `HR_MANAGER` accounts are unaffected

#### Scenario: A personal deny outranks the department's grant

- **WHEN** a department grants a permission and an administrator denies the same code to one of its members
- **THEN** that member's protected call is denied while otherwise-identical members keep the capability

#### Scenario: A personal grant restores what the department withholds

- **WHEN** an administrator grants a code to one member whose department does not grant it
- **THEN** that member's protected call is permitted and their colleagues' calls stay denied

## ADDED Requirements

### Requirement: Department permission grants reach the department's members

The system SHALL let an administrator replace the permission set granted to any department or division that exists in the organization, SHALL apply that set to every active account whose department it is, and SHALL NOT apply it to accounts of another department. A capability held only through a department grant SHALL act at the caller's own department scope; a department that has no grant SHALL leave its members' capabilities exactly as their roles and personal overrides define them.

#### Scenario: Department set is replaced as a whole

- **WHEN** an administrator applies a set of three permissions to a department that previously held five
- **THEN** the department holds exactly those three and its members gain and lose the corresponding capabilities without a deployment

#### Scenario: Removing a grant closes the capability

- **WHEN** an administrator removes a permission from a department's set
- **THEN** the next protected call by a member who held it only through the department is denied with `FORBIDDEN`

#### Scenario: Department reach stays inside the department

- **WHEN** a member holds a read capability only through their department's grant
- **THEN** the read returns that department's records, not another department's

#### Scenario: A department with no grant changes nothing

- **WHEN** a department's permission set is empty
- **THEN** its members' effective capabilities are exactly what their roles and personal overrides give them
