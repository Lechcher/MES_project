# Design

## Context

Motivation and scope are in `proposal.md` (see "Why"). The facts that
constrain the approach:

- The editor's TIME fieldset renders one grid row per category, one column per
  control pair (`frontend/src/components/planning/schedule/task-editor-dialog.tsx`):
  `DAILY` two columns (day picker + shift button, implied-end readout),
  `MULTI_DAY` two columns (start day + shift, end day + shift), `HOURLY` three
  columns (day + shift, start hour, end hour). Tailwind's `grid-cols-N` is
  `minmax(0, 1fr)`, so the columns are exact fractions of the fieldset and
  never grow to fit content: overflowing content leaves the column.
- Every visible control in those rows is the shared `Button`
  (`frontend/src/components/ui/button.tsx`), whose base class list contains
  `shrink-0`. The picker additionally carries `w-full`. A flex item that is
  both `flex-shrink: 0` and `width: 100%` keeps its basis no matter how little
  room the row has, so the row's later items are pushed out of the container.
- Measured at the editor's default 896px dialog (`grid-cols-2` → 411px columns):
  picker 411px, shift button 796→889px, column ends at 792px, the readout
  column starts at 808px. The new test reproduces this before the fix (8
  failing assertions) and passes after it.
- `DatePicker`'s other five call sites (audit-log filters, the leave form, the
  ticket form) each put the picker alone in a `grid gap-1` cell, where flex
  properties are inert and `w-full` fills the cell — verified unchanged after
  the fix (each picker's width still equals its cell's).

## Decision

Give the picker's trigger `min-w-0 flex-1` in `date-picker.tsx`, keeping
`w-full`. The picker then behaves like the `<input type="date">` it is
documented to replace: it shares a row by shrinking to the leftover space, and
fills its cell when it is alone. The fix belongs on the shared primitive — the
defect is the primitive's sizing contract, not the schedule's markup — so
every future row gets the behavior without repeating it at four call sites.

## Alternatives considered

- **Pass `min-w-0 flex-1` at each `DatePicker` call site in the editor.**
  Rejected: the caller would have to know that the shared Button is `shrink-0`
  and compensate for it; the same fix would be written four times and any new
  sibling layout would regress.
- **Make the day-shift button icon-only (chevrons instead of a label).**
  Rejected: it narrows the overflow but does not remove it (a 28px icon button
  still does not fit 411px of picker basis plus a 4px gap), and it changes the
  editor's visual language, which this fix is not about.
- **Widen the picker's column, e.g. `grid-cols-[1fr_auto]`.** Rejected: the
  readout column is a fixed amount of text; giving it `auto` leaves the control
  column narrower than the row's content on `HOURLY`'s three columns, so the
  overflow merely moves.
- **Clip the picker's text (`truncate`).** Rejected: the date would read
  partially and the button would still sit past the column edge — the overlap
  is the defect, not the length of the picker's label.

## Risks / Trade-offs

- [`flex-1` also sets `flex-basis: 0%`, so in a flex row the picker's size is
  the leftover space rather than its content] → harmless for a date label of
  ~110px minimum: the editor's narrowest column (a 720px viewport's
  single-column form) still leaves the picker ~300px.
- [The fix changes the shared `DatePicker`, so any layout relying on it *not*
  shrinking would move] → all six call sites were verified: five grid-cell
  usages keep filling their cell, and the schedule's four rows now fit.