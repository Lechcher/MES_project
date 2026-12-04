# Spec Delta

## ADDED Requirements

### Requirement: The shell offers the bug reports app
The dashboard launcher and the top navigation SHALL offer a Bug Reports app to every signed-in role at its own route — opening the report form and the caller's own reports for every role, and the review history only where review permissions hold — labeled in both interface languages.

#### Scenario: Every role is offered the app
- **WHEN** a signed-in user of any role opens the dashboard
- **THEN** the Bug Reports app is offered, and activating it opens the bug reports route

#### Scenario: The review history follows permissions
- **WHEN** the bug reports route renders for a `TECH_LEAD`
- **THEN** it offers the review history, and when it renders for an `EMPLOYEE` it does not

#### Scenario: Navigation marks the current screen
- **WHEN** a viewer is on the bug reports route
- **THEN** the Bug Reports navigation link is marked current