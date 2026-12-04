# Spec Delta

## ADDED Requirements

### Requirement: Bug reports persist with their lifecycle and evidence
Bug reports SHALL be stored durably with their reporter, title, location, state, claimant, resolution (fixed title, fixed content, resolver, and resolution time), and filing time, referencing their reporter and claimant as users with referential integrity enforced by the database, and indexed for the newest-first listing that a reporter's own-history read and a reviewer's all-reports read each perform.

#### Scenario: A resolved report keeps its trail
- **WHEN** a bug report is resolved and later read back
- **THEN** its fixed title, fixed content, resolver, and resolution time are stored with it and survive the later read

#### Scenario: Referential integrity is enforced
- **WHEN** a bug report row is written naming a reporter that does not exist
- **THEN** the database refuses the write

#### Scenario: The newest-first listing is index-backed
- **WHEN** a reviewer lists reports newest first over a large history
- **THEN** the read walks an index on filing time rather than sorting the whole table per request

### Requirement: Bug report seeding is deterministic
Development seed data SHALL include bug reports whose identifiers, ordering, and lifecycle states are deterministic across re-seeds, covering each lifecycle state, with their evidence images stored through the same attachment storage the ticket documents use.

#### Scenario: Re-seeding keeps the same reports
- **WHEN** the development seed runs twice
- **THEN** the bug reports present after the second run are the same as after the first, in the same states, with the same evidence images

#### Scenario: Every lifecycle state is seeded
- **WHEN** the development seed completes
- **THEN** at least one seeded bug report stands in each of `OPEN`, `IN_PROGRESS`, and `FIXED`, with resolutions recorded for the fixed ones