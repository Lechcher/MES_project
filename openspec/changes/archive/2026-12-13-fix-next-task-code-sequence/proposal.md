# Proposal

## Why

`nextTaskCode` (`backend/src/domain/tasks.ts`) derives the monthly sequence
from `COUNT(*)` of rows whose `taskCode` shares the month prefix instead of the
highest code already issued. Any hard delete makes the count fall below the
maximum, so from that moment every ticket creation collides with an existing
code and fails on the `tasks_task_code_unique` violation — the Jobs module
stops creating tickets, duplicated tickets, and file-imported tickets until an
operator renumbers by hand. Two concurrent creations in the same month can also
read the same count and race for one code.

## What Changes

- Allocate the next code from the month's **highest existing code** (max + 1),
  not from its row count. Soft-deleted rows keep counting, because their codes
  remain occupied by the unique index and must never be reissued.
- Parse the numeric suffix after fetching the maximum, so months that pass
  9999 codes do not fall back to lexicographic order (`T202612-10000` sorts
  before `T202612-9999`).
- Retry the insert with a freshly read code when a unique violation lands
  anyway, at the four code-consuming sites (create per assignee, auto-fork
  copy, `duplicateTask`, report-file import).
- Unit tests: a code issued after a hard-deleted gap does not reuse the freed
  number; consecutive creations step the sequence; a previous month's codes do
  not affect the current month's numbering.

## Capabilities

### New Capabilities

- `backend/task-code-allocation`: How the system allocates a ticket's code —
  one code per month prefix, derived from the highest code already issued
  (including soft-deleted rows), unique, and never reused.

### Modified Capabilities

<!-- None. No existing spec states an allocation rule for task codes; the
     GraphQL API spec only requires createTask to return "a new taskCode". -->

## Impact

- `backend/src/domain/tasks.ts` — `nextTaskCode`, `createTask` (per-assignee
  loop and the auto-fork loop), plus a shared retry helper.
- `backend/src/domain/schedule.ts` — `duplicateTask` code reservation.
- `backend/src/reports/schedule.ts` — imported-row code reservation (inside the
  import transaction).
- `backend/src/domain/tasks.test.ts` — new unit tests.
- No schema change, no migration, no GraphQL contract or permission change.