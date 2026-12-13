# Spec Delta

## ADDED Requirements

### Requirement: Tasks persist a board position
The `tasks` table SHALL carry a board position used for ordering within a lane (lane = ticket state). The position SHALL be a fractional (real-valued) ordering key; new tickets SHALL be appended at the end of their initial lane; every lifecycle transition that moves a ticket to a different state SHALL append it at the end of the target lane; and the migration SHALL backfill positions for existing rows per lane, ordered by creation time. Positions SHALL survive a service restart unchanged.

#### Scenario: Migration backfills existing tickets
- **WHEN** the board-position migration runs against a populated database
- **THEN** every existing ticket receives a position ordered by creation time within its state lane, and no existing data is altered

#### Scenario: Position survives restart
- **WHEN** a ticket is repositioned on the board and the service restarts
- **THEN** the ticket's persisted position is the one stored before the restart

#### Scenario: Transition appends to the target lane
- **WHEN** a ticket is approved from `PEN` to `APP`
- **THEN** it carries a board position greater than every pre-existing `APP` position
