# Spec Delta

## MODIFIED Requirements

### Requirement: User Directory management
The User Directory SHALL list users — searchable, filterable by department, role, and active status — and offer Create, Edit, Reset Password, and Deactivate (soft delete/lock) actions. Every management action SHALL append a system audit log entry. Creating or editing a user SHALL require a department, with no option to store an account without one.

#### Scenario: Create a user
- **WHEN** an `HR_MANAGER` creates a user with name, email, department, and role
- **THEN** the user appears in the directory with a server-assigned user code and an audit entry is recorded

#### Scenario: Create without a department is blocked
- **WHEN** an administrator opens the create-user form and submits without choosing a department
- **THEN** the submission is blocked, the department field is named as required, and no option to choose "No department" is offered

#### Scenario: Edit cannot clear the department
- **WHEN** an administrator edits a user and clears the department selection
- **THEN** the submission is blocked until a department is chosen

#### Scenario: Every listed account shows its department
- **WHEN** the directory renders
- **THEN** every row shows its account's department name, since every account carries one

#### Scenario: Reset password
- **WHEN** an admin resets a user's password
- **THEN** the action is recorded in the audit trail

## ADDED Requirements

### Requirement: A refused departmentless submission states why
When the API refuses a create or edit because the department is missing or unknown, the User Directory SHALL keep the dialog open with the administrator's entered data intact and SHALL show the refusal reason as form feedback.

#### Scenario: The server refusal is shown as feedback
- **WHEN** a direct API call made from the form fails with a validation error naming the department
- **THEN** the dialog stays open with the entered values and the error text is displayed as feedback