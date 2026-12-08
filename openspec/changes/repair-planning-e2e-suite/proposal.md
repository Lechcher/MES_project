# Proposal

## Why

The planning e2e suite fails 17 tests at `HEAD` — proven pre-existing by
re-running them on a stashed clean tree. None is a product bug: they are test
debt accumulated while the UI evolved. The planning tabs were renamed (the
calendar tab is now "Schedule", but `tests/pages/planning/calendar.ts` still
looks for `/calendar/i`), the date-range control moved into a popover, the
fixture's tickets have no dates so day-context filters hide them, seed rows
match ambiguous strict-mode locators, and a schedule bar's overflow menu no
longer exposes the item a spec expects.

The suite being red hides real regressions in the Planning module, and every
run of the other suites makes the noise worse through the auto-fork leak
(fixed separately by `fix-e2e-ticket-fork-leak`, which lands first).

## What Changes

Repair the suite in priority order, one root cause at a time, each verified
against the failing spec:

1. **Stale tab locator** — the planning calendar tab's accessible name is
   "Schedule"; the page object's `/calendar/i` locator never matches.
2. **Ambiguous seed matchers** — leave-board specs match two seeded rows with
   one name pattern (`getByRole("row", ...)` strict-mode violation).
3. **Date-range picker flows** — `SchedulePage.openRange` against the current
   popover calendar (month stepping, day buttons, apply), which the schedule
   and scales specs depend on.
4. **Dateless fixture tickets** — `TicketOverrides` gains start/end date
   overrides so day-context and schedule specs can create tickets that their
   views actually show.
5. **Bar overflow menu** — investigate why the menu item a spec expects is not
   found after the bar's task-actions trigger, then fix the page object (or the
   spec) to match the menu that exists.

Anything found to be a genuine product defect during the repair is called out
in the tasks and handled outside this change rather than papered over.

## Capabilities

### New Capabilities

<!-- None. -->

### Modified Capabilities

<!-- None. This is test-maintenance work repairing e2e specs and page objects
     against the current UI: no spec-level system behavior changes, so
     `.openspec.yaml` declares `skip_specs: true`. -->

## Impact

- `frontend/tests/pages/planning/calendar.ts`, `frontend/tests/pages/planning/schedule.ts`
  and any other page objects the failures name.
- `frontend/tests/tests/planning/*.spec.ts` — matcher and setup fixes.
- `frontend/tests/fixtures/data.ts` — date overrides (shares the file with
  `fix-e2e-ticket-fork-leak`; that change lands first).
- No product code, no API, no database change.