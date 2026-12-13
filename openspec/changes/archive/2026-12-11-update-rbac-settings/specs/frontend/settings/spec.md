# Spec Delta

## MODIFIED Requirements

### Requirement: Settings app and menu visibility by role
Every authenticated user SHALL be able to open the Settings app and SHALL see an Account tab for managing their own email and password. `EMPLOYEE` and `DEPT_HEAD` SHALL see only the Account tab. `HR_MANAGER` SHALL see the User Directory and the Account tab. `TECH_LEAD` and `SUPER_ADMIN` SHALL see all technical menus — User Directory, Org Structure, RBAC, Telegram Webhook, and System Audit Logs — plus the Account tab. Menus SHALL follow the viewer's effective permissions.

#### Scenario: HR sees only users
- **WHEN** an `HR_MANAGER` opens the Settings app
- **THEN** only the User Directory and the Account tab are accessible

#### Scenario: Full menus for admins
- **WHEN** a `SUPER_ADMIN` opens the Settings app
- **THEN** all five technical menus and the Account tab are shown

#### Scenario: Employee sees the Account tab only
- **WHEN** an `EMPLOYEE` opens the Settings app
- **THEN** only the Account tab is accessible

#### Scenario: Department head sees the Account tab only
- **WHEN** a `DEPT_HEAD` opens the Settings app
- **THEN** only the Account tab is accessible

#### Scenario: A per-user grant opens a menu for one account
- **WHEN** a `DEPT_HEAD` is granted the RBAC-manage permission directly as a per-user override
- **THEN** that account's Settings app offers the RBAC menu while other `DEPT_HEAD` accounts do not

#### Scenario: Revoking the grant hides the menu
- **WHEN** an administrator revokes the RBAC-manage permission from a custom role
- **THEN** viewers holding only that role no longer see the RBAC menu, without a deployment

### Requirement: RBAC permission management
The RBAC view SHALL list the roles with their permissions as a matrix table grouped by module (`jobs`, `planning`, `performance`, `settings`, `audit-log`, `bug-reports`, `shoptify`), SHALL allow granting and revoking permissions per role with per-module bulk actions confirmed before applying, and SHALL append a system audit log entry per change. Only viewers holding the RBAC-manage permission may access it.

#### Scenario: Permissions grouped by module
- **WHEN** the RBAC view renders
- **THEN** each role's permissions are grouped under the module codes, each row shows the code with its description, and each role's column shows the count of granted permissions

#### Scenario: Revoke a permission
- **WHEN** a `SUPER_ADMIN` revokes a permission from a role
- **THEN** the role's permission list updates and an audit entry is recorded

#### Scenario: Search and filter the matrix
- **WHEN** an administrator searches the matrix by a permission code, description, or module code
- **THEN** only the matching rows are shown across every role's column

#### Scenario: Bulk grant per module
- **WHEN** an administrator grants every permission of a module to a role in one action
- **THEN** all of that module's permissions become granted for the role and the change is recorded

#### Scenario: Revocation is enforced on the server
- **WHEN** a `SUPER_ADMIN` revokes the `performance.violation.create` permission from `DEPT_HEAD`
- **THEN** a `DEPT_HEAD`'s direct violation-filing call is denied with `FORBIDDEN` without a deployment

## ADDED Requirements

### Requirement: Custom role management
The RBAC view SHALL let an administrator create, edit, and delete custom roles beside the five system roles, assigning each a name, description, and permission set. The five system roles SHALL NOT be deletable, and a custom role that is a user's only role SHALL NOT be deleted. Every role change SHALL append a system audit log entry and SHALL take effect for the role's members without a deployment.

#### Scenario: Create a custom role
- **WHEN** an administrator creates a custom role and grants it two permissions
- **THEN** the role appears in the matrix table, members assigned to it gain those two permissions, and an audit entry is recorded

#### Scenario: A system role cannot be deleted
- **WHEN** an administrator attempts to delete one of the five system roles
- **THEN** the action is refused and the role and its matrix remain unchanged

#### Scenario: A sole role cannot be deleted
- **WHEN** an administrator attempts to delete a custom role that is some user's only role
- **THEN** the action is refused with an explanation, and the user's access is unchanged

### Requirement: Per-user permission overrides
The RBAC view SHALL let an administrator open any user from the user directory and grant or deny that individual permissions beside their role-derived permissions, with a deny ALWAYS removing the capability. The effective set SHALL be what the app offers and the server enforces, and every change SHALL append a system audit log entry.

#### Scenario: Grant one user an extra permission
- **WHEN** an administrator grants an `EMPLOYEE` the bug-report review read permission directly
- **THEN** that employee gains the review surface and its server operations, and no other `EMPLOYEE` account does

#### Scenario: Deny one user a role's permission
- **WHEN** an administrator denies an `HR_MANAGER` the leave-approve permission the role grants
- **THEN** that manager's leave-review calls are denied while other `HR_MANAGER` accounts are unaffected

### Requirement: Self-lockout is prevented
An administrator SHALL NOT be able to remove their own access to RBAC management — by revoking the RBAC-manage permission from every role they hold, denying it to their own account, or removing their own last role — and the refused attempt SHALL leave their own access unchanged.

#### Scenario: Denying oneself is refused
- **WHEN** an administrator attempts to deny their own account the RBAC-manage permission
- **THEN** the action is refused with an explanation and the administrator's own access is unchanged