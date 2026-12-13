# Spec Delta

## ADDED Requirements

### Requirement: Every user row carries a department
The user table SHALL require a department on every row through a `NOT NULL` foreign key to the departments table, and that foreign key SHALL NOT null the column when a referenced department is deleted — deleting a department that still holds member accounts SHALL fail as a constraint violation instead, so no account can lose its department silently.

#### Scenario: A stored row without a department is rejected
- **WHEN** a write attempts to store a user row with no department
- **THEN** the database rejects the write and no partial user row is committed

#### Scenario: Deleting a department with members is refused
- **WHEN** a delete targets a department that still has member accounts
- **THEN** the delete fails with a foreign-key violation and the department and its members remain

### Requirement: The migration backfills departmentless accounts
The migration that introduces the `NOT NULL` constraint SHALL assign every existing departmentless account to a documented default department — the earliest-created department, or a placeholder department created for the purpose when the database holds none — before adding the constraint, SHALL be a no-op when no account lacks a department, and SHALL list the affected accounts so an operator can review the backfill.

#### Scenario: Accounts are backfilled before the constraint lands
- **WHEN** the migration runs against a database holding accounts with no department
- **THEN** each such account is assigned to the default department and the `NOT NULL` constraint is then added successfully

#### Scenario: A conforming database is unchanged
- **WHEN** the migration runs against a database where every account already carries a department
- **THEN** no account is rewritten and the migration applies idempotently