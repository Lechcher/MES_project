# Design

## Context

`createTask` fans a ticket out to every active member of the assignee's
department when the department's `autoForkingEnabled` is on (the default), so
one `createTask` call inserts one primary row plus one row per other active
member. The GraphQL mutation returns only the primary ticket, so the e2e
fixture (`frontend/tests/fixtures/data.ts`) has no way to learn the forked ids
from the response — its teardown deletes the one id it recorded. See
proposal.md — Why.

## Goals / Non-Goals

**Goals:**

- A test's teardown removes every row the test's `createTicket` calls caused,
  primary and forked copies alike.
- Titles cannot collide across runs, so a crashed run's leftovers never
  satisfy or break a later run's matchers.
- The fixture's public shape (`createTicket(overrides) => Ticket`) stays
  unchanged for its callers.

**Non-Goals:**

- Changing auto-forking, the seed, or any product behavior.
- Cleaning rows leaked by earlier runs before this change existed (a one-off
  manual cleanup, tracked outside this change).
- Touching the other factories (`createUser`, `createLeave`, ...), whose leak
  profile is different.

## Decisions

### D1: Teardown finds copies by title, because ids are not discoverable

The teardown queries `tasks(filter: { search: <title> })` (the task filter
matches `title` and `taskCode` with `LIKE '%term%'`), keeps the rows whose
`title` equals the created title exactly, and `deleteTask`s each id. The
fixture already talks to the app's GraphQL proxy (`GRAPHQL_PATH`), so no new
plumbing is needed.

Alternatives considered:

- **Record the forked ids** — impossible: the mutation returns only the
  primary, and no API lists the forks of a task.
- **Delete by assignee or department** — rejected: it would destroy seeded
  rows, not just the test's.
- **Disable auto-forking for the e2e environment** — rejected: it hides the
  fan-out behavior the jobs specs care about and edits shared configuration
  for a test's convenience.

### D2: Explicit titles get a unique suffix inside the fixture

`createTicket` appends a per-call token to any caller-supplied title (the
default `E2E ticket ${Date.now()}` already stays unique). Specs assert against
the returned `ticket.title` — the fixture hands back the suffixed title — so
on-screen matchers keep matching without each spec inventing its own scheme.

Alternatives considered:

- **Let specs build unique titles themselves** — rejected: every spec repeats
  the same suffix logic, and a spec that forgets it leaks again.
- **Leave explicit titles untouched** — rejected: two runs of the same spec
  share one title, and a crashed run's row then answers the next run's search.

### D3: Teardown stays best-effort and order-independent

Each delete goes through the existing `ignoreErrors` wrapper (a row already
gone, or a forbidden delete, must not fail the test), and the recorded list is
cleared afterwards so the fixture stays reusable within a file. Because the
deletion matches by title, it also removes same-title rows an earlier crashed
run of the same spec left behind.

### D4: The date overrides land in the follow-up change

`TicketOverrides` needs `startDate`/`endDate` for the planning suite repair
(`repair-planning-e2e-suite`). The interface lives in this same file, so that
change extends it after this one lands; the two changes must not be applied in
parallel.

## Risks / Trade-offs

- **Search matches by substring** → the teardown re-filters for an exact title
  equality, so a seeded row merely containing the title survives.
- **A test that never finishes its teardown still leaks** → the next run's
  teardown of the same title cleans it, which bounds the leak to one run.
- **The creator's permission scope can hide copies** → the viewer signing in is
  the same planner the specs use, whose scope covers the department; a copy
  outside the scope would fail to delete and stay visible as a test failure,
  not silent corruption.

## Migration Plan

- Test-only change in `frontend/tests`; no product code, no migration.
- Deploy: the next e2e run stops leaking; rows already leaked by earlier runs
  are removed by a one-off manual cleanup (existing recipe), not by this
  change.
- Rollback: revert the commit — the fixture returns to id-only deletion.