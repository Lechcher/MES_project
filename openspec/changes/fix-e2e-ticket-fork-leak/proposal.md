# Proposal

## Why

Departments have auto-forking enabled by default
(`backend/src/db/schema.ts` — `autoForkingEnabled` defaults to `true`), so
`createTask` creates one ticket per assignee **plus one copy per other active
member of the department** (`backend/src/domain/tasks.ts`). The e2e fixture
`createTicket` (`frontend/tests/fixtures/data.ts`) records only the id the
mutation returns — the primary ticket — and its teardown deletes only that id.
Every e2e run therefore leaks the auto-forked copies as `REQ` rows in the dev
database, and because the jobs board reads at most 100 rows per lane ordered by
`board_position ASC`, accumulated garbage pushes newly created tickets out of
the visible window — board specs that create a ticket and then look for its
card fail with "element not found" until the database is cleaned by hand.

## What Changes

- The fixture's teardown removes **every ticket sharing the created title**:
  read `tasks(filter: { search: <title> })`, keep the rows whose title matches
  exactly, and `deleteTask` each one — the primary ticket and every auto-forked
  copy.
- Titles given explicitly by a spec get a per-test unique suffix, so a crashed
  run's leftovers can never collide with a later run's rows (and parallel
  workers cannot see each other's tickets).
- The teardown stays best-effort (`ignoreErrors`), and the array reset at the
  end keeps the fixture reusable across tests in the same file.

## Capabilities

### New Capabilities

<!-- None. -->

### Modified Capabilities

<!-- None. This is test-infrastructure work: no spec-level system behavior
     changes, so `.openspec.yaml` declares `skip_specs: true`. -->

## Impact

- `frontend/tests/fixtures/data.ts` — `createTicket` factory and teardown.
- Spec files that pass fixed titles to `createTicket` (jobs board,
  completion-request, journey-dialog, ticket-lifecycle, planning
  work-approval): their titles gain a unique suffix.
- No product code, no API, no database change.