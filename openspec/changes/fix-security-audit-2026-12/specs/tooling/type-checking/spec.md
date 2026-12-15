# Spec Delta

## Purpose

Keeps both application packages type-safe by exposing and enforcing type-checking commands, so compile-visible security defects cannot ship while linting alone stays green.

## ADDED Requirements

### Requirement: Both packages type-check clean and CI enforces it

Each application package SHALL expose a type-check command, the command SHALL exit successfully on the authored sources, and the repository's CI workflow SHALL run both commands and fail the build when either reports a type error.

#### Scenario: Backend type-check command
- **WHEN** the backend package's type-check command runs on the repository sources
- **THEN** it reports no type error and exits successfully

#### Scenario: Frontend type-check command
- **WHEN** the frontend package's type-check command runs on the repository sources
- **THEN** it reports no type error and exits successfully

#### Scenario: A compile-visible defect blocks CI
- **WHEN** a change introduces a type error such as dereferencing a nullable session in a public operation
- **THEN** the CI workflow fails before merging instead of relying on lint and tests alone
