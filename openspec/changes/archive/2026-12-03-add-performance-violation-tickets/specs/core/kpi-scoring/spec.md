# Spec Delta

## ADDED Requirements

### Requirement: A confirmed violation deducts performance points
When a violation ticket is confirmed, the system SHALL record one score event for the penalized employee under the violation rule (`KPI_VIOLATION_TICKET`), at the rule's configured point value, in the month the violation belongs to, naming the violation ticket as its source. The deduction SHALL be recorded once per confirmed ticket, and a rejected ticket SHALL record nothing.

#### Scenario: Approve a violation ticket
- **WHEN** an eligible higher role confirms a violation ticket against an employee
- **THEN** exactly one violation-rule score event is recorded for that employee for the violation's month, and the employee's monthly total score drops by the rule's points

#### Scenario: Reject a violation ticket
- **WHEN** an eligible higher role rejects a violation ticket
- **THEN** no score event is recorded and the employee's monthly total score is unchanged

#### Scenario: Super Admin's own ticket
- **WHEN** a `SUPER_ADMIN` files a violation ticket, which is confirmed at once
- **THEN** the violation-rule score event is recorded exactly once, at creation

### Requirement: A confirmed violation forfeits the month's bonus
The month a confirmed violation ticket belongs to SHALL be marked bonus-forfeited for the penalized employee, meaning that month's rating carries no salary bonus. The flag SHALL be derived from the recorded score events when the monthly summary is recomputed, so identical events always produce the same flag, and SHALL be reported on the employee's Personal KPI Dashboard and in their printed KPI report.

#### Scenario: Month with a confirmed violation
- **WHEN** an employee's monthly summary is recomputed for a month containing a confirmed violation ticket
- **THEN** the summary marks that month bonus-forfeited and the Personal KPI Dashboard and printed report say so

#### Scenario: Month without a violation
- **WHEN** an employee's monthly summary is recomputed for a month with no confirmed violation
- **THEN** the month is not marked bonus-forfeited