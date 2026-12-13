# frontend/settings Specification

## Purpose

The Settings & IAM app screens: the user directory, org structure with Auto-forking configuration, RBAC permission management, Telegram webhook configuration, and the read-only system audit trail — with menus gated by role.

## Requirements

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

### Requirement: User Directory management
The User Directory SHALL list users — searchable, filterable by department, role, and active status — and offer Create, Edit, Reset Password, and Deactivate (soft delete/lock) actions. Every management action SHALL append a system audit log entry. Creating or editing a user SHALL require a department, with no option to store an account without one.

#### Scenario: Create a user
- **WHEN** an `HR_MANAGER` creates a user with name, email, department, and role
- **THEN** the user appears in the directory with a server-assigned user code and an audit entry is recorded

#### Scenario: Create without a department is blocked
- **WHEN** an administrator opens the create-user form and submits without choosing a department
- **THEN** the submission is blocked, the department field is named as required, and no option to choose "No department" is offered

#### Scenario: Edit cannot clear the department
- **WHEN** an administrator edits a user and clears the department selection
- **THEN** the submission is blocked until a department is chosen

#### Scenario: Every listed account shows its department
- **WHEN** the directory renders
- **THEN** every row shows its account's department name, since every account carries one

#### Scenario: Reset password
- **WHEN** an admin resets a user's password
- **THEN** the action is recorded in the audit trail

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

### Requirement: Telegram Webhook configuration
The webhook view SHALL expose the configured bot, alert group chat ID, webhook URL, and enabled toggle, with changes saved through the API. Only `TECH_LEAD` and `SUPER_ADMIN` may access it.

#### Scenario: Save webhook config
- **WHEN** an admin edits the alert group chat ID and saves
- **THEN** the persisted config is updated, an audit entry is recorded, and subsequent notifications use the saved destination

### Requirement: Read-only System Audit Logs trail
The System Audit Logs view SHALL list entries newest first with user, action, resource type, old and new values, timestamp, and IP address, filterable by user, action, resource type, and date range. It SHALL offer no edit or delete action anywhere — the trail is append-only. User identifiers the trail records SHALL display as readable labels (`FullName (userCode)`), never as raw hash codes.

#### Scenario: Newest first
- **WHEN** the trail opens
- **THEN** entries are ordered newest first

#### Scenario: No mutation controls
- **WHEN** any role views the trail
- **THEN** no edit or delete control exists on any entry

#### Scenario: Filter by user
- **WHEN** the trail is filtered to one user
- **THEN** only that user's entries are listed

#### Scenario: Resource identifiers read as names
- **WHEN** an entry's resource or old/new data references a known user
- **THEN** the view shows that user's name with their user code instead of a raw UUID

### Requirement: Org Structure management
The Org Structure view SHALL show the department/division hierarchy (code, name, type shown as "Department" or "Division", parent, manager, active state) with create and edit actions.

#### Scenario: Hierarchy rows render
- **WHEN** an admin opens the Org Structure view
- **THEN** each department/division row shows its code, name, type, parent, manager, and active state, with an edit action

### Requirement: The suggested default password is prefilled
The Create User and Reset Password dialogs SHALL prefill the password field with the suggested default password `password`, and the field SHALL remain editable so any other password can be entered.

#### Scenario: Create dialog suggests the default
- **WHEN** an admin opens the Create User dialog
- **THEN** the initial-password field is prefilled with `password` and can be edited

#### Scenario: Reset dialog suggests the default
- **WHEN** an admin opens the Reset Password dialog for a user
- **THEN** the new-password field is prefilled with `password` and can be edited

### Requirement: Created accounts carry an automated user code
Accounts created through the User Directory SHALL receive a server-assigned user code in the `V0000000`–`V9999999` range — the next free slot, zero-padded to seven digits — without the admin typing one, and the dialog SHALL not ask for a code.

#### Scenario: Create assigns the next code
- **WHEN** an admin creates a user without entering a code
- **THEN** the account is created with the next free code in the V range and the directory shows it

#### Scenario: No code input in the create dialog
- **WHEN** the Create User dialog is open
- **THEN** it offers no user-code field

### Requirement: The directory shows each user's code
The User Directory table SHALL include a User Code column listing each user's code beside their name.

#### Scenario: Code column visible
- **WHEN** the User Directory lists users
- **THEN** each row shows the user's code in a dedicated column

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

### Requirement: A refused departmentless submission states why
When the API refuses a create or edit because the department is missing or unknown, the User Directory SHALL keep the dialog open with the administrator's entered data intact and SHALL show the refusal reason as form feedback.

#### Scenario: The server refusal is shown as feedback
- **WHEN** a direct API call made from the form fails with a validation error naming the department
- **THEN** the dialog stays open with the entered values and the error text is displayed as feedback
