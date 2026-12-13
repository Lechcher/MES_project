# core/authorization Specification

## Purpose

Applies the shared role and permission model to both app visibility and server-side operations. It prevents unauthorized actions and restricts returned records to the caller's permitted organizational scope.

## Requirements

### Requirement: Enforce app and operation permissions
The system SHALL evaluate permissions on the server for every protected query and mutation, independently of whether the corresponding app, tab, or action is rendered in the client.

#### Scenario: Deny a forbidden mutation
- **WHEN** a `TECH_LEAD` attempts to assign `UAL` or `USL`
- **THEN** the operation is denied with `FORBIDDEN` and no attendance or KPI record changes

#### Scenario: Restrict technical apps
- **WHEN** an `HR_MANAGER` requests Audit Log data
- **THEN** the request is denied even if the client calls the API directly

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
The seeded default permission matrix SHALL preserve the documented role asymmetries — account management to `HR_MANAGER` and `SUPER_ADMIN`, RBAC and webhook management to `TECH_LEAD` and `SUPER_ADMIN`, penalty-leave assignment to `HR_MANAGER` and `SUPER_ADMIN`, and Audit Log access only to `TECH_LEAD` and `SUPER_ADMIN` — and the system SHALL enforce them through the matrix, so the same asymmetries may be adjusted in Settings without a deployment. The system SHALL allow account management to `HR_MANAGER` and `SUPER_ADMIN`, RBAC and webhook management to `TECH_LEAD` and `SUPER_ADMIN`, penalty-leave assignment to `HR_MANAGER` and `SUPER_ADMIN`, and Audit Log access only to `TECH_LEAD` and `SUPER_ADMIN`. In addition, `SUPER_ADMIN` may grant the `SUPER_ADMIN` and `TECH_LEAD` roles only through another `SUPER_ADMIN`; no actor SHALL grant itself a role, modify its own role assignments, or deactivate itself, and no actor SHALL deactivate the only remaining `SUPER_ADMIN`. Approve and review operations SHALL deny a caller acting on its own request, ticket, leave, overtime, or completion request.

#### Scenario: HR manages users but not RBAC
- **WHEN** an `HR_MANAGER` manages the user directory and then requests role permissions
- **THEN** user management is permitted and role-permission management is denied

#### Scenario: Department Head reviews scoped work
- **WHEN** a `DEPT_HEAD` reviews work for their department
- **THEN** the review is permitted only for in-scope records and no company-wide audit view is exposed

#### Scenario: HR Manager escalates itself
- **WHEN** an `HR_MANAGER` updates its own roles to add `SUPER_ADMIN`
- **THEN** the change is refused and no role assignment changes

#### Scenario: Another HR Manager changes roles
- **WHEN** an `HR_MANAGER` updates another user's roles to add `SUPER_ADMIN`
- **THEN** the change is refused unless a `SUPER_ADMIN` authorized the grant

#### Scenario: Last administrator remains
- **WHEN** an actor attempts to deactivate the only remaining `SUPER_ADMIN`
- **THEN** the deactivation is refused

#### Scenario: Self-approval denied
- **WHEN** the requester, assignee, issuer, or completer of an approval-eligible request attempts its approval or review
- **THEN** the operation returns `FORBIDDEN` and the record state is unchanged

### Requirement: Schedule write permissions
`HR_MANAGER`, `TECH_LEAD`, and `SUPER_ADMIN` SHALL create, update, move, duplicate, delete, and import tasks in any department. `DEPT_HEAD` SHALL do so only for tasks and assignees in their own department. `EMPLOYEE` SHALL NOT call these operations and keeps only the existing own-task actions.

#### Scenario: HR edits another department
- **WHEN** an `HR_MANAGER` updates a task in the Sales department
- **THEN** the update succeeds

#### Scenario: Department Head outside their department
- **WHEN** a `DEPT_HEAD` moves a task onto an employee of another department
- **THEN** the API denies it with `FORBIDDEN` and the task is unchanged

#### Scenario: Employee cannot delete
- **WHEN** an `EMPLOYEE` calls `deleteTask` on their own task
- **THEN** the API denies it with `FORBIDDEN`

#### Scenario: Import outside scope
- **WHEN** a `DEPT_HEAD` imports a row assigned to another department's employee
- **THEN** that row is reported as a scope error and nothing is committed

### Requirement: Self-service credential operations need only a session
The self-service credential operations — changing the caller's own password, and requesting or confirming a change to the caller's own email — SHALL be granted to any authenticated viewer, independent of role permission codes, and SHALL always act on the caller's own account.

#### Scenario: Employee with no settings permission
- **WHEN** an `EMPLOYEE` changes their own password or requests an email change
- **THEN** the operation proceeds without requiring any settings permission

#### Scenario: Operations act on the caller only
- **WHEN** a self-service credential operation is called by any authenticated viewer
- **THEN** it applies to that caller's own account and offers no parameter selecting another account

### Requirement: Authorize commerce operations under the module permission matrix
The system SHALL register the `shoptify` module in the same permission model as the platform's other apps — its module access, its operations, and each role's effective data scope — and SHALL authorize every commerce query and mutation on the server under that matrix, independently of what the client renders.

#### Scenario: Commerce operation denied without module access
- **WHEN** a caller whose role has no `shoptify` module access calls a commerce query or mutation directly
- **THEN** the operation is denied and no commerce data is returned or changed

#### Scenario: Commerce operation allowed for granted role
- **WHEN** a caller whose role is granted `shoptify` access performs a permitted commerce operation
- **THEN** the operation executes within that role's data scope, and results contain no data outside the scope

#### Scenario: Commerce matrix is data, not code paths
- **WHEN** an administrator changes the commerce module's role access in the permission matrix
- **THEN** subsequent authorization decisions and app launcher rendering follow the change without a deployment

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
