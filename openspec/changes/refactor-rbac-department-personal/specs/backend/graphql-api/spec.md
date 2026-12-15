# Spec Delta

## MODIFIED Requirements

### Requirement: RBAC management operations

The Settings & IAM surface SHALL expose — on the same versioned endpoint — operations to list roles with their permissions and member counts, create a custom role, update its name, description, data scope, and permissions, delete a custom role, read and set a user's per-user grants and denies, and read and replace a department's granted permission codes. Every one of these operations SHALL be denied with `FORBIDDEN` for callers without the RBAC-manage permission.

#### Scenario: An authorized administrator manages roles

- **WHEN** a `SUPER_ADMIN` creates a custom role, grants it permissions, and reads a user's effective permissions
- **THEN** the role and its grants are stored, and the read returns the role-derived, department-derived, and override-derived codes

#### Scenario: An unauthorized caller is denied

- **WHEN** an `HR_MANAGER` calls a role-management, user-override, or department-permission operation
- **THEN** the call is denied with `FORBIDDEN` and nothing is written

#### Scenario: An administrator applies a department's set

- **WHEN** a `TECH_LEAD` replaces a department's permission set with two codes
- **THEN** the stored set holds exactly those two codes, an audit entry records the old and new sets, and a live change publishes so the grids refresh

#### Scenario: An unknown department is refused

- **WHEN** an administrator applies a permission set to a department id that does not exist
- **THEN** the operation fails with `NOT_FOUND` and no grant is written

## ADDED Requirements

### Requirement: The RBAC grids are served from the API

The versioned endpoint SHALL feed both RBAC grids: every department and division with its member count and granted-permission count, and a paged, searchable person feed carrying each person's department, held role codes, and override count. Both SHALL be denied with `FORBIDDEN` for callers without the RBAC-manage permission.

#### Scenario: The department feed carries counts

- **WHEN** an authorized administrator reads the RBAC department feed
- **THEN** each entry carries the department's member count and granted-permission count

#### Scenario: The person feed is searchable and paged

- **WHEN** an authorized administrator reads the person feed with a search term and an offset
- **THEN** the matching people are returned with their roles and override counts, and the total count reflects the filter

### Requirement: An RBAC set change is validated before it is written

A role, personal-override, or department-permission change SHALL fail with `VALIDATION_FAILED` for an unknown permission code, SHALL refuse deleting a system role or a custom role that is a user's sole role, and SHALL record a system audit entry and publish a live change on every applied change.

#### Scenario: An unknown permission code is rejected

- **WHEN** a department update or a role update names a permission code that does not exist in the catalog
- **THEN** the operation fails with `VALIDATION_FAILED` and the stored set is unchanged

#### Scenario: A protected role deletion is refused

- **WHEN** an administrator attempts to delete a system role, or a custom role that is a user's sole role
- **THEN** the operation is refused and the role and its members' access are unchanged
