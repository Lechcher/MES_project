# Spec Delta

## ADDED Requirements

### Requirement: Department permission grants are persisted

The system SHALL persist the permission set granted to a department as one record per department and permission, SHALL reject a second record for the same pair, and SHALL remove a department's records when the department is deleted and a permission's records when the permission is deleted.

#### Scenario: Grants survive restart

- **WHEN** an administrator applies a department's permission set and the service restarts successfully
- **THEN** the department's grants remain available and resolve into its members' effective sets afterward

#### Scenario: A pair is stored once

- **WHEN** the same permission is granted to the same department twice
- **THEN** the department holds a single record for that pair

#### Scenario: Deleting the department takes its grants

- **WHEN** a department with granted permissions is deleted
- **THEN** its permission records go with it and no orphaned grant remains resolvable
