# backend/task-code-allocation Specification

## Purpose

Allocates the code every created ticket carries — one sequence per calendar
month, derived from the codes already issued, so creation never fails on the
unique code index.

## Requirements

### Requirement: Ticket codes ascend from the month's highest stored code

The system SHALL allocate each newly created ticket a code
`T<YYYY><MM>-<sequence>`, where `<YYYY><MM>` is the creation month (UTC) and
`<sequence>` is one greater than the highest sequence among the codes that
month has already issued and the database still stores — live tickets and
soft-deleted tickets alike. A month with no stored code starts at `0001`.

#### Scenario: Consecutive creations ascend the sequence

- **WHEN** several tickets are created one after another in the same month
- **THEN** each ticket receives a distinct code, each one greater than the
  previous ticket's code

#### Scenario: A hard-deleted gap is not refilled

- **WHEN** a ticket holding the month's second-highest code is removed from the
  database and a new ticket is created
- **THEN** the new ticket's code is greater than every code the database still
  stores for that month, and its creation succeeds

#### Scenario: The allocation survives a hard-deleted top ticket

- **WHEN** the ticket holding the month's highest code is removed from the
  database and a new ticket is created
- **THEN** the creation succeeds and the new ticket's code does not equal any
  code the database still stores

#### Scenario: The previous month's codes do not carry over

- **WHEN** the database stores tickets issued in an earlier month and a ticket
  is created in the current month
- **THEN** the current month's sequence continues from the current month's own
  highest stored code, ignoring the earlier month's codes

### Requirement: A lost code race is retried, not surfaced

The allocation SHALL NOT collide with any code the database still stores. When
a creation's insert collides with a code another creation took in the same
moment, the system SHALL recompute the code and retry the insert instead of
surfacing a unique-violation error to the caller.

#### Scenario: A creation that loses the race retries

- **WHEN** a ticket already occupies the code a creation computed, and that
  creation then inserts
- **THEN** the creation retries with a freshly computed code and succeeds
  without surfacing a unique-violation error to the caller
