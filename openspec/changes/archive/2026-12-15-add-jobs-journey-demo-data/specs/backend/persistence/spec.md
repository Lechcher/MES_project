# Spec Delta

## ADDED Requirements

### Requirement: Seeded multi-stage work journeys

The development seed SHALL include four `MULTI_DAY` tickets whose work journeys cover a pending resubmission, a fully approved completion, a stage returned and awaiting rework, and a stage returned then recovered. Each journey SHALL hold at least two stages in submission order, with its ticket-level transitions, progress logs, and requests timed into the stage windows of those rows.

#### Scenario: Pending resubmission

- **WHEN** the seeded pending journey ticket is opened
- **THEN** its journey lists an approved stage, a returned stage, and the pending resubmission, with the ticket awaiting review

#### Scenario: Fully approved journey

- **WHEN** the seeded completed journey ticket is opened
- **THEN** every stage is approved, the final entry is a whole-job completion, and the ticket reads as approved at full progress

#### Scenario: Returned and awaiting rework

- **WHEN** the seeded returned journey ticket is opened
- **THEN** its last stage is rejected with a decision reason and a required-fix file, and no resubmission is pending

#### Scenario: Recovered after a rejection

- **WHEN** the seeded recovered journey ticket is opened
- **THEN** its first stage is rejected, its resubmitted stage is approved, and the progress card counts one of two planned stages approved

#### Scenario: Each stage window carries its own history

- **WHEN** each journey entry's stage dialog is opened
- **THEN** every transition, progress log, and request appears in exactly one stage window, and a window with no progress log shows that section's empty state
