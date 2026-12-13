# Spec Delta

## ADDED Requirements

### Requirement: RBAC management operations
The Settings & IAM surface SHALL expose — on the same versioned endpoint — operations to list roles with their permissions and member counts, create a custom role, update its name, description, data scope, and permissions, delete a custom role, and read and set a user's per-user grants and denies. Every one of these operations SHALL be denied with `FORBIDDEN` for callers without the RBAC-manage permission.

#### Scenario: An authorized administrator manages roles
- **WHEN** a `SUPER_ADMIN` creates a custom role, grants it permissions, and reads a user's effective permissions
- **THEN** the operations succeed, the changes take effect for the affected accounts without a deployment, and audit entries are recorded

#### Scenario: An unauthorized caller is denied
- **WHEN** an `HR_MANAGER` calls a role-management or user-override operation
- **THEN** the operation is denied with `FORBIDDEN` and no change is made

### Requirement: Role and override changes are validated, audited, and published
A role or override change SHALL fail with `VALIDATION_FAILED` for an unknown permission code, SHALL refuse deleting a system role or a custom role that is a user's sole role, and SHALL record a system audit entry and publish a live change on every applied change.

#### Scenario: An unknown permission code is rejected
- **WHEN** a role update names a permission code that does not exist in the catalog
- **THEN** the operation fails with `VALIDATION_FAILED` and the role's permissions are unchanged

#### Scenario: A protected role deletion is refused
- **WHEN** an administrator attempts to delete a system role, or a custom role that is a user's sole role
- **THEN** the operation is refused and the role and its members' access are unchanged

### Requirement: The viewer exposes effective permissions
The viewer read SHALL return the caller's effective permission codes alongside their roles, computed by the same rule the server enforces — role grants plus per-user grants minus per-user denies — so clients gate rendering by the same data the server decides with.

#### Scenario: The viewer's set matches enforcement
- **WHEN** a viewer whose set was changed by a matrix edit or an override reads their own viewer record
- **THEN** the returned permission codes are exactly the set the server enforces for that viewer's next request