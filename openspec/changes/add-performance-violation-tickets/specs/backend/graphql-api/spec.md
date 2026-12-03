# Spec Delta

## ADDED Requirements

### Requirement: Violation ticket operations
The versioned endpoint SHALL expose the violation-ticket operations — reading the caller's authorized tickets, filing one, confirming one, rejecting one, and printing its penalty document — beside the existing Performance operations. Reads SHALL be scoped by the caller's role, writes SHALL report the documented failure codes, and the print operation SHALL return the generated A4 document as a downloadable artifact like the other print operations.

#### Scenario: File a violation ticket
- **WHEN** an authorized caller files a violation ticket with the employee, province/city, reason, consequences and commitment
- **THEN** the API returns the created ticket in `REQ`, attributed to the caller — or in `APP` when the caller is a `SUPER_ADMIN`

#### Scenario: Confirm a ticket from a lower role
- **WHEN** an `HR_MANAGER` confirms a `DEPT_HEAD`'s ticket in `REQ`
- **THEN** the API returns the ticket in `APP` with the confirming user and time recorded

#### Scenario: Confirm a ticket from an equal or higher role
- **WHEN** a `DEPT_HEAD` attempts to confirm a ticket filed by an `HR_MANAGER`
- **THEN** the operation is denied with `FORBIDDEN` and the ticket stays in `REQ`

#### Scenario: Print the penalty document
- **WHEN** an authorized caller prints a violation ticket
- **THEN** the API returns the generated A4 penalty document as a downloadable artifact