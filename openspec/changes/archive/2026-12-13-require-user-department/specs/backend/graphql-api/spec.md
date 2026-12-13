# Spec Delta

## ADDED Requirements

### Requirement: User creation requires a department
The create-user operation SHALL require a department identifier and SHALL fail with `VALIDATION_FAILED` when it is missing, null, or names a department that does not exist, creating no account, no credential, and no audit entry in that case.

#### Scenario: A create without a department is rejected
- **WHEN** a caller invokes the create-user operation without a department identifier
- **THEN** the operation fails with `VALIDATION_FAILED` and no user row, credential, or audit entry is written

#### Scenario: An unknown department is rejected
- **WHEN** a caller invokes the create-user operation naming a department that does not exist
- **THEN** the operation fails with `VALIDATION_FAILED` and no account is created

#### Scenario: A valid department creates the account
- **WHEN** a caller creates a user naming an existing department
- **THEN** the account is created carrying that department and an audit entry records the creation

### Requirement: User edits cannot strip an account's department
The update-user operation SHALL reject an explicit null department and SHALL reject an unknown department with `VALIDATION_FAILED`, leaving the account unchanged in both cases; an update that omits the department field SHALL keep the account's current department.

#### Scenario: Clearing the department is refused
- **WHEN** a caller invokes the update-user operation with the department field explicitly null
- **THEN** the operation fails with `VALIDATION_FAILED` and the account's department is unchanged

#### Scenario: An unknown department is refused on update
- **WHEN** a caller invokes the update-user operation naming a department that does not exist
- **THEN** the operation fails with `VALIDATION_FAILED` and the account's department is unchanged

#### Scenario: An omitted department field leaves it unchanged
- **WHEN** an update changes only the account's name and carries no department field
- **THEN** the update succeeds and the account keeps its existing department