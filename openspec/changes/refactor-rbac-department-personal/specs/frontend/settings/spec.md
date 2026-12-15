# Spec Delta

## REMOVED Requirements

### Requirement: RBAC permission management

**Reason:** The matrix table of every permission against every role is replaced by the two-section grid with detail dialogs the product owner asked for; the per-row Grant/Revoke and per-module bulk actions no longer exist.

**Migration:** The behaviour moves to "The RBAC view presents department and personal grids" and "Detail dialogs apply the whole working set" in this capability. Module grouping, the code-plus-description row, search, granted counts, server enforcement, and the audit entry all carry over to those requirements; the department layer is new and specified under `core/authorization`.

## MODIFIED Requirements

### Requirement: Custom role management

The RBAC view SHALL let an administrator create, edit, and delete custom roles from a person's detail dialog, beside the roles that person holds, assigning each a name, description, data scope, and permission set. The five system roles SHALL NOT be deletable, and a custom role that is a user's only role SHALL NOT be deleted. Every role change SHALL append a system audit log entry and SHALL take effect for the role's members without a deployment.

#### Scenario: Create a custom role

- **WHEN** an administrator creates a custom role from the person dialog and grants it two permissions
- **THEN** the role appears in the person's role list, members assigned to it gain those two permissions, and an audit entry is recorded

#### Scenario: A system role cannot be deleted

- **WHEN** an administrator attempts to delete one of the five system roles
- **THEN** the action is refused and the role and its members' access remain unchanged

#### Scenario: A sole role cannot be deleted

- **WHEN** an administrator attempts to delete a custom role that is some user's only role
- **THEN** the action is refused with an explanation, and the user's access is unchanged

### Requirement: Per-user permission overrides

The RBAC Personal section SHALL let an administrator open a person's detail dialog and set, in one working set, the roles that person holds and that person's permission overrides — inherited, allowed, or denied — and one **Apply** SHALL save them together. A deny SHALL ALWAYS remove the capability; the effective set SHALL be what the app offers and the server enforces; every applied change SHALL append a system audit log entry.

#### Scenario: Grant one user an extra permission

- **WHEN** an administrator sets an `EMPLOYEE`'s bug-report review read permission to allow and applies
- **THEN** that employee gains the review surface and its server operations, and no other `EMPLOYEE` account does

#### Scenario: Deny one user a role's permission

- **WHEN** an administrator sets an `HR_MANAGER`'s leave-approve permission to deny and applies
- **THEN** that manager's leave-review calls are denied while other `HR_MANAGER` accounts are unaffected

#### Scenario: Roles and overrides are saved together

- **WHEN** an administrator adds a role and denies one permission in the same dialog, then applies once
- **THEN** both changes land together, and the card's role list and override count reflect them

### Requirement: Self-lockout is prevented

An administrator SHALL NOT be able to remove their own access to RBAC management — by revoking the RBAC-manage permission from every role they hold, removing it from their own department, denying it to their own account, or removing their own last role — and the refused attempt SHALL leave their own access unchanged.

#### Scenario: Denying oneself is refused

- **WHEN** an administrator attempts to deny their own account the RBAC-manage permission
- **THEN** the action is refused with an explanation and the administrator's own access is unchanged

#### Scenario: Stripping one's own department is refused

- **WHEN** an administrator applies a department set that removes the RBAC-manage permission from their own department while no role or personal grant keeps it
- **THEN** the action is refused with an explanation and the department's set is unchanged

## ADDED Requirements

### Requirement: The RBAC view presents department and personal grids

The RBAC view SHALL present two sections — Department and Personal — each a searchable grid of cards. A department card SHALL show the name, type, member count, and granted-permission count of every department and division stored in the organization; a person card SHALL show the name, user code, department, held roles, and override count. Only viewers holding the RBAC-manage permission may access the view.

#### Scenario: Departments are listed from the organization

- **WHEN** the Department section renders
- **THEN** every department and division stored in the organization appears as a card, including one created after the last deployment, with its member and granted counts

#### Scenario: People are listed for personal settings

- **WHEN** the Personal section renders
- **THEN** each person appears as a card carrying their user code, department, held roles, and override count

#### Scenario: Search narrows the grid

- **WHEN** an administrator searches by department name, person name, or user code
- **THEN** only the matching cards remain in that section

#### Scenario: Revocation is enforced on the server

- **WHEN** an administrator removes the `performance.violation.create` permission from a department or a person who held it
- **THEN** that viewer's direct violation-filing call is denied with `FORBIDDEN` without a deployment

### Requirement: Detail dialogs apply the whole working set

Opening a card SHALL open a detail dialog that groups every permission by module with its code and description. A department dialog SHALL show the department's current set; a person dialog SHALL show the inherited, allowed, and denied state of each permission beside the roles that person holds. A single **Apply** SHALL write the dialog's whole working set, and no per-permission Grant or Revoke action SHALL exist.

#### Scenario: Dialog groups permissions by module

- **WHEN** an administrator opens a department's or a person's detail dialog
- **THEN** the permissions are grouped under the module codes, and each row shows the code with its description and its current state

#### Scenario: Apply writes the whole set

- **WHEN** an administrator changes several permissions in a dialog and presses Apply once
- **THEN** the saved state matches exactly the dialog's set and one audit entry records the old and new sets

#### Scenario: A failed Apply keeps the working set

- **WHEN** Apply is refused by the server
- **THEN** the dialog stays open with the working set intact and shows the refusal reason

#### Scenario: Apply is unavailable until the set changes

- **WHEN** an administrator opens a dialog without changing anything
- **THEN** Apply is disabled
