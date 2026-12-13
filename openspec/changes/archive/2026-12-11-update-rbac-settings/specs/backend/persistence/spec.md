# Spec Delta

## ADDED Requirements

### Requirement: Per-user permission overrides are durable and unique
The system SHALL persist each viewer's per-user permission overrides — one grant or deny record per viewer and permission code, recording the effect, the administrator who set it, and the time — such that an override survives a restart, a second override for the same viewer and permission replaces the stored one rather than duplicating it, and removing a viewer removes their overrides with them.

#### Scenario: An override survives restart
- **WHEN** an administrator denies a viewer a permission and the service restarts successfully
- **THEN** the deny still applies to that viewer afterward

#### Scenario: One record per viewer and permission
- **WHEN** an administrator sets a second override for a viewer and permission that already has one
- **THEN** the stored record for that pair reflects the latest effect and no duplicate row exists

#### Scenario: Deleting the viewer removes their overrides
- **WHEN** a viewer who holds per-user overrides is removed
- **THEN** their override records go with them and no orphaned grant or deny remains

### Requirement: Custom roles are durable and distinguished from system roles
The system SHALL persist custom roles beside the five system roles with a marker distinguishing them, SHALL keep system roles undeletable, and SHALL remove a deleted custom role's permission rows with it while leaving its former members' accounts and their other roles intact.

#### Scenario: A custom role survives restart
- **WHEN** an administrator creates a custom role, grants it permissions, and the service restarts successfully
- **THEN** the role and its permission grants are still available afterward

#### Scenario: Deleting a custom role cleans its matrix rows
- **WHEN** an administrator deletes a custom role that no user holds as a sole role
- **THEN** the role and its permission rows are removed and its former members keep their other roles and overrides