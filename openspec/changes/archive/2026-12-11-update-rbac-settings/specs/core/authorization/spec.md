# Spec Delta

## MODIFIED Requirements

### Requirement: Enforce role-based record scopes
The system SHALL restrict each read and write to the caller's permitted scope: personal for `EMPLOYEE`, department-only for `DEPT_HEAD`, company-wide for `HR_MANAGER`, and all authorized data for `TECH_LEAD` and `SUPER_ADMIN`. When a viewer holds several roles, the effective scope for an operation SHALL be the broadest scope among the held roles that grant its permission; a custom role contributes no scope broader than personal.

#### Scenario: Employee cannot read another employee's task
- **WHEN** an `EMPLOYEE` queries a task assigned to another user
- **THEN** the API does not return that task's data

#### Scenario: Department Head sees only their department
- **WHEN** a `DEPT_HEAD` queries calendar or performance records
- **THEN** results contain only records within the Head's own department

#### Scenario: Broadest granting role governs scope
- **WHEN** a viewer holds both `EMPLOYEE` and `DEPT_HEAD` and the permission for a department-scoped read is granted through the `DEPT_HEAD` role
- **THEN** the read returns the viewer's own department's records

#### Scenario: A custom role keeps personal scope
- **WHEN** a custom role holding an audit permission calls the audit read
- **THEN** the read is permitted and returns only personal-scope records

### Requirement: Preserve documented role asymmetries
The seeded default permission matrix SHALL preserve the documented role asymmetries — account management to `HR_MANAGER` and `SUPER_ADMIN`, RBAC and webhook management to `TECH_LEAD` and `SUPER_ADMIN`, penalty-leave assignment to `HR_MANAGER` and `SUPER_ADMIN`, and Audit Log access only to `TECH_LEAD` and `SUPER_ADMIN` — and the system SHALL enforce them through the matrix, so the same asymmetries may be adjusted in Settings without a deployment.

#### Scenario: HR manages users but not RBAC
- **WHEN** an `HR_MANAGER` manages the user directory and then requests role permissions
- **THEN** user management is permitted and role-permission management is denied

#### Scenario: Department Head reviews scoped work
- **WHEN** a `DEPT_HEAD` reviews work for their department
- **THEN** the review is permitted only for in-scope records and no company-wide audit view is exposed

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
- **THEN** the filing entry point is no longer offered to that role, and its direct call is denied with `FORBIDDEN`

## ADDED Requirements

### Requirement: Authorization decisions follow the permission matrix
The system SHALL gate every protected operation on the permission code it declares and SHALL deny a caller whose effective permission set lacks that code with `FORBIDDEN`. The set is resolved on each request from the permission matrix — the caller's role grants together with any per-user grants and denies — so a matrix change takes effect without a deployment.

#### Scenario: Revoking a permission closes the operation
- **WHEN** an administrator revokes the `jobs.ticket.approve_return` permission from `DEPT_HEAD` in the matrix
- **THEN** a subsequent `approveTask` call by a `DEPT_HEAD` is denied with `FORBIDDEN` and the ticket is unchanged

#### Scenario: Granting a permission opens the operation
- **WHEN** an administrator grants the `performance.audit.level1_2_view` permission to `DEPT_HEAD`
- **THEN** a `DEPT_HEAD` may then read the company and department audit levels within their data scope

### Requirement: Per-user overrides take precedence over role grants
The system SHALL compute a viewer's effective permission set as their roles' granted codes plus per-user granted codes minus per-user denied codes, with a deny ALWAYS removing a capability no role grant gives. Both override kinds SHALL apply to the individual user only, never to their role or to other users holding it.

#### Scenario: A user grant elevates one account
- **WHEN** an administrator grants an `EMPLOYEE` the `bug-reports.review.read` permission directly
- **THEN** that employee may read every bug report, and other employees holding the same role may not

#### Scenario: A user deny removes one account's capability
- **WHEN** an administrator denies an `HR_MANAGER` the `planning.leave.approve` permission the role grants
- **THEN** that manager's leave-review calls are denied while other `HR_MANAGER` accounts are unaffected

### Requirement: Custom roles carry permissions at the narrowest scope
A custom role created outside the five system codes SHALL hold permissions like a system role and SHALL contribute no data scope broader than personal, while the five system roles keep their documented scopes.

#### Scenario: A custom reviewer role works at personal scope
- **WHEN** a custom role holding `auditlog.view` calls the audit-log read
- **THEN** the read is permitted and returns only personal-scope records

### Requirement: The permission catalog covers every documented operation
The permission catalog SHALL contain a code for every documented operation across the `jobs`, `planning`, `performance`, `settings`, `audit-log`, `bug-reports`, and `shoptify` modules, each operation gated by exactly one code, so the matrix can express every capability decision.

#### Scenario: Commerce and bug-report operations are gated by codes
- **WHEN** a caller invokes a commerce or bug-report operation whose code their set lacks
- **THEN** the operation is denied with `FORBIDDEN` without commerce or report data being returned