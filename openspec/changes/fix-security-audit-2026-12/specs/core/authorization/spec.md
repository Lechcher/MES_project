# Spec Delta

## ADDED Requirements

### Requirement: Role grants are protected on every write path

Every user-creation, user-edit, and RBAC person-save path SHALL enforce the same role-grant rules: only a `SUPER_ADMIN` may grant `SUPER_ADMIN` or `TECH_LEAD`, no actor may grant itself a role or modify its own role assignments, and no actor regardless of role may deactivate or demote the only remaining `SUPER_ADMIN`. The checks SHALL inspect the target account and SHALL leave all roles unchanged on refusal.

#### Scenario: HR creates a super admin
- **WHEN** an `HR_MANAGER` creates a user naming `SUPER_ADMIN` in the role list
- **THEN** the creation is refused with `FORBIDDEN` and no user or role assignment is written

#### Scenario: Technical lead replaces its own roles
- **WHEN** a `TECH_LEAD` saves its own RBAC person record with `SUPER_ADMIN` in the role list
- **THEN** the change is refused and the actor's roles remain unchanged

#### Scenario: HR deactivates the only super admin
- **WHEN** an `HR_MANAGER` deactivates an active account that is the only remaining `SUPER_ADMIN`
- **THEN** the deactivation is refused and the account stays active

#### Scenario: Super admin grants a technical lead role
- **WHEN** a `SUPER_ADMIN` creates or updates a user with `TECH_LEAD`
- **THEN** the role assignment is saved and audited

### Requirement: Department permission grants stay department-scoped and never carry administrative codes

A capability held only through a department grant SHALL resolve to department scope and SHALL never fall back to company-wide or all-data scope, whatever the operation's other policy scopes. Department permission sets SHALL reject codes for administrative capabilities that do not operate at department scope, and a non-administrator SHALL NOT move itself into a department holding a grant it could not otherwise obtain.

#### Scenario: Department-granted capability reads only its department
- **WHEN** a member holds a read capability only through their department's grant
- **THEN** the read returns that department's records and omits other departments' records

#### Scenario: Administrative code refused for a department
- **WHEN** an administrator attempts to add `settings.rbac.manage` or another administrative permission without a department-scoped operation to a department's set
- **THEN** the update is refused with `VALIDATION_FAILED` and the department's set is unchanged

#### Scenario: HR cannot self-assign into a granting department
- **WHEN** an `HR_MANAGER` edits its own department to one holding administrative grants
- **THEN** the change is refused and the actor's department and permissions remain unchanged

### Requirement: Every authorization surface enforces the same decision

Every user-facing surface, including Telegram bot commands and AI tools, SHALL enforce the same server-side `authorize` decision and per-user deny overrides as the web GraphQL surface before returning data or performing an action. A permission revoked or denied for a viewer SHALL make the capability unavailable on every surface.

#### Scenario: Denied KPI capability is blocked on the bot
- **WHEN** a viewer is denied the personal KPI capability and asks a Telegram AI tool for KPI data directly
- **THEN** the tool refuses the request and returns no KPI data

#### Scenario: Role revocation closes bot data
- **WHEN** an administrator revokes a permission from a role and a member asks the corresponding Telegram bot tool
- **THEN** the bot refuses the request just as the web operation does

### Requirement: Each protected operation is gated by its own declared policy

The authorization lookup for an operation SHALL use that operation's own registered policy entry, so a policy named for a different operation cannot silently govern it.

#### Scenario: Person-save operation uses its own policy
- **WHEN** the RBAC person-save operation is called
- **THEN** authorization evaluates the policy declared for that operation rather than another operation's permission entry

### Requirement: Task extension requests cannot be self-reviewed

A task extension request SHALL NOT be approved or rejected by the user who submitted it, and the refusal SHALL leave the task's deadline and state unchanged.

#### Scenario: Requester reviews their own extension
- **WHEN** the user who submitted a task extension request calls the review operation on that request
- **THEN** the operation returns `FORBIDDEN` and the extension request and deadline are unchanged
