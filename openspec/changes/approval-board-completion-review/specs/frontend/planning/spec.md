# Spec Delta

## MODIFIED Requirements

### Requirement: Work approval queue applies KPI effects
The work queue SHALL list tickets in `PEN` with Approve and Return actions,
plus a second queue listing pending extension and late-submission requests
with their approve/reject actions. When a listed ticket has a completion
request awaiting review, Approve and Return SHALL decide that completion
request — recording the reviewer, the decision reason and any required-fix
files — so a `FULL_JOB` approval moves the ticket to `APP` and awards KPI
points, a `MILESTONE` approval approves one stage and leaves the ticket open,
and a Return moves the ticket to `REJ` and deducts KPI points. When a listed
ticket has no completion request awaiting review, Approve and Return SHALL act
on the ticket directly, preserving the previous behavior. Each listed ticket
SHALL show the scope and title of its completion request awaiting review, when
one exists.

#### Scenario: Approve a report
- **WHEN** an approver approves a `PEN` report that has no completion request awaiting review and was on time
- **THEN** the ticket becomes `APP` through the direct approve operation and a positive KPI score event is recorded

#### Scenario: Return a report
- **WHEN** an approver returns a `PEN` report that has no completion request awaiting review
- **THEN** the ticket becomes `REJ` through the direct return operation and a KPI penalty event is recorded

#### Scenario: Approve a pending completion request from the queue
- **WHEN** an approver approves a `PEN` ticket that has a completion request awaiting review
- **THEN** the completion request is decided as approved with the reviewer recorded, and a `FULL_JOB` request moves the ticket to `APP` with a positive KPI score event while a `MILESTONE` request approves the stage and leaves the ticket open

#### Scenario: Return a pending completion request from the queue
- **WHEN** an approver returns a `PEN` ticket that has a completion request awaiting review and enters a reason
- **THEN** the completion request is decided as rejected with the reason recorded and the ticket moves to `REJ` with a KPI penalty event

#### Scenario: The pending stage is identified on the row
- **WHEN** the work queue lists a `PEN` ticket whose completion request awaits review
- **THEN** the ticket's row shows the request's scope (`MILESTONE` or `FULL_JOB`) and its title