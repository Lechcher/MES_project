# Design

## Context

The planning e2e suite fails 17 of 31 tests at `HEAD`. A full run today
(`playwright test tests/tests/planning --project=chromium`, 8.7m) grouped them
by root cause, with each failure's Playwright log inspected:

| Spec (failing tests) | Count | Observed cause |
| --- | --- | --- |
| `calendar.spec.ts` (tabs, toolbar, grid, create-lands) | 4 | `PlanningCalendarPage.openCalendar` waits for `getByRole("tab", { name: /calendar/i })` and times out — the tab's accessible name is "Schedule" (`pages/planning/calendar.ts:17`) |
| `scales.spec.ts` (Day/Week/Month/Year + custom month range) | 5 | `SchedulePage.openRange` times out in `page.waitForURL` (`pages/planning/schedule.ts:105`); the URL never carries the picked range — it stays at the default window (`?scale=MONTH&from=2026-11-15&to=2026-12-13`) |
| `schedule.spec.ts` (bar interval, lanes, overlaps, drag) | 5 | Same `openRange` signature — every one of these tests calls it first |
| `leave.spec.ts` (view requests) | 1 | strict-mode violation: `getByRole("row", { name: /compassionate leave/i })` resolves to two seeded rows ("Hoa Do Compassionate Leave 12", "Mina Park Compassionate Leave") |
| `leave.spec.ts` (register, approve, balance) | 1 | Test timeout with the Create Leave Request dialog still open; the error-context snapshot shows the code selected and the start date picked, but the end date unset, the reason empty, and Register disabled — the flow hangs in the create form |
| `interactions.spec.ts` (overflow menu) | 1 | After clicking the bar's task-actions button, no `menuitem` named "Open" appears (the menu items exist in `ticket-bar.tsx` as `bar.open`/`bar.move`/`bar.duplicate`/`bar.delete`) |

See proposal.md — Why, and `fix-e2e-ticket-fork-leak` for the fixture change
that must land first.

## Goals / Non-Goals

**Goals:**

- Bring the planning suite to green at `HEAD`, one root cause at a time, each
  verified against the spec that owns it.
- Keep the repairs in page objects unless the spec's expectation itself is
  wrong (an ambiguous matcher).
- Leave the suite's assertions as meaningful as before — no deleting or
  weakening checks to make them pass.

**Non-Goals:**

- Product changes. A repair that would require one is stopped, recorded, and
  handled in its own change (see D4).
- The jobs suite's five documented pre-existing failures (owned by the fixture
  and day-context issues listed in the repo docs).

## Decisions

### D1: Order a → (d, leave-create) → b → e

The tab-locator fix is one line and unblocks four tests. The leave matcher and
the create-leave hang are self-contained. The `openRange` repair is the
largest unknown and covers ten tests, so it goes after the cheap, certain fixes
have already banked signal. The overflow-menu investigation closes the list.

Each step is verified by running only the owning spec file; the full suite
runs once at the end.

### D2: The calendar tab keeps its page-object name, only the matcher changes

`calendarTab` matches `/schedule/i` (with the doc comment corrected: the
planning tab renders the schedule grid and is named "Schedule"). Renaming the
property and `openCalendar` would touch every caller for no behavior gain.

### D3: `openRange` waits on the URL by polling, not `waitForURL`

The picker commits through
`DateRangePicker.onChange → applyCustomRange (schedule-toolbar.tsx:119) →
onCustomRange → applyParams (schedule-view.tsx:132)`, which is a client-side
navigation; `waitForURL` has proven brittle against it. The rewritten helper
polls `new URL(page.url()).searchParams` until both `from` and `to` carry the
requested days, then lets `waitForGridToSettle` do the rest.

The reason the second endpoint click does not commit today is still open —
candidates, in the order they will be checked live with a focused traced run:

1. The half-range selection trips `applyCustomRange`'s inline error
   (`range.invalidDate`) and the second click never completes the range in the
   controlled `Calendar`.
2. The mid-flow `Escape` closes the popover before React commits the second
   selection.
3. The day-button locator misses: `ui/calendar.tsx` renders
   `data-day` from `toLocaleDateString(locale?.code)`, which only equals
   `toPickerDay`'s `M/D/YYYY` for an en-US locale.

The repair addresses whichever cause the live run confirms (candidate 2 is
fixed by construction under D3); if the cause is a product defect in the
picker, D4 applies.

### D4: A product defect found mid-repair stops the repair

If a failing spec turns out to expose a real product bug (the picker not
committing, the overflow menu not opening), the task is recorded with its
evidence, the spec stays failing (or is `.skip`-annotated with a link to the
recorded issue if the suite must be green for CI), and a separate change
proposes the product fix. This change never edits product code to make a spec
pass.

**Recorded during this change's apply** — one defect, no product edit:

- The schedule bar's overflow menu (`ticket-bar.tsx`) opens on a pointer
  click but not from the keyboard: focusing the trigger and pressing Enter
  yields no menu items. No spec covers the keyboard path, so the suite stays
  honest without hiding it — the defect is proposed for a separate
  accessibility change.

### D5: The leave-create hang is diagnosed before it is fixed

The snapshot narrows it to the create form (end date unset, Register
disabled), but not to the step. A focused run with `--trace on` identifies
whether the second `pickDay` (its `#leave-end` trigger, its popover, or its
month stepping) stalls, and the fix lands in the page object or the spec's
helper accordingly.

## Risks / Trade-offs

- **The `openRange` root cause may be a product bug** → D4's branch keeps the
  suite honest; the ten affected specs stay loudly failing instead of quietly
  skipped.
- **Tightening the leave matcher to a specific seeded employee** → brittle if
  the seed renames that employee; mitigated by matching the leave code plus
  the employee name, and by the seed's stability so far.
- **Repeated suite runs leak tickets** → `fix-e2e-ticket-fork-leak` lands
  first, which makes repeated runs clean.
- **The overflow menu may depend on hover state that a click destroys** → the
  investigation steps through the menu's actual open sequence (hover → click →
  keyboard) before deciding whether the page object or the spec is wrong.

## Migration Plan

- Test-only change in `frontend/tests`; no product code, no migration.
- Deploy: the planning suite goes from 17 failures to 0 (minus any defect
  parked under D4).
- Rollback: revert the commit — the suite returns to its current state, which
  is red either way.