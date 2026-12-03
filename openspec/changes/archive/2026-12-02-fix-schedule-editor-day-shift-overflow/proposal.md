# Proposal

## Why

On the Planning Schedule's task editor (`/planning`), the TIME section of a
`DAILY` ticket renders the hint **"Only a multi-day task has an end day. /
Pick a day." on top of the "Previous day" button** (reported with a
screenshot). The same collision repeats on every category.

Each time row is a grid row with one column per control pair, and the left
column holds a flex row of `[DatePicker] [Previous day]`. `DatePicker`'s
trigger is the shared `Button`, whose base class list contains `shrink-0`, and
the picker also carries `w-full`, so in that flex row it cannot shrink below
its basis: at the editor's default dialog width the column is 411px, the picker
holds all of it, and the 93px day-shift button overflows the column into the
next one — measured at 796→889px against a column ending at 792px, over the
neighbouring column's text that starts at 808px. For `DAILY` that neighbour is
the implied-end readout, so the collision lands exactly where the user reads
it; `MULTI_DAY` overflows on both day columns and `HOURLY` — three ~268px
columns — by the widest margin.

Nothing in the spec set forbids this: the current requirements state *which
controls* a category offers, never that they must fit the row that offers them.

## What Changes

- **The date picker shrinks like the `<input type="date">` it replaces.** Its
  trigger gains `min-w-0 flex-1`, so a picker sharing a row with a
  fixed-width control yields to it and the row stays inside its grid column.
  The `w-full` basis is kept for the grid-cell usages (audit-log filters,
  leave and ticket forms), where the picker alone fills its cell and flex
  properties are inert.
- **A new spec requirement** pins the invariant: every time control SHALL fit
  the grid column that owns it, and no control SHALL render on top of a
  neighbouring column's control.
- **A regression test** on the schedule editor's rendered geometry: for every
  category it asserts each control's box stays inside its column's box and no
  two controls of different columns intersect.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `frontend/schedule`: adds a requirement (with scenarios per category) that
  the task editor's time controls stay inside their own grid column.

## Impact

- `frontend/src/components/shared/date-picker.tsx` — one class-list change on
  the trigger (`w-full min-w-0 flex-1`) plus its explanatory comment.
- `frontend/tests/pages/planning/schedule.ts` — a `timeControlRows()` geometry
  helper beside the existing `chevronClearance()` one.
- `frontend/tests/tests/planning/schedule.spec.ts` — one regression test over
  `DAILY`, `MULTI_DAY` and `HOURLY`.
- No API contract, GraphQL schema, database, i18n, or dependency changes. The
  day-shift button keeps its label and behavior; only the picker's sizing
  changes.