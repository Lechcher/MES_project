# Tasks

> Apply after `fix-e2e-ticket-fork-leak`: the planning specs share
> `tests/fixtures/data.ts`, and the date overrides in step 4 extend the same
> `TicketOverrides` interface.

## 1. Stale tab locator (calendar.spec ×4)

- [x] 1.1 In `frontend/tests/pages/planning/calendar.ts`, point `calendarTab`
      at the tab's real accessible name (`/schedule/i`) and correct the file's
      doc comment (the tab renders the schedule grid and is named "Schedule").
      Verify: `cd frontend && bunx playwright test tests/tests/planning/calendar.spec.ts
      --project=chromium` — 4 of the 4 failures from today's run turn green.
      Done: the locator fix turned the tab-navigation test green, and the
      toolbar-stepping test exposed a second layer — the toolbar writes the
      range into the URL a beat after the click, so `previousRange`/`nextRange`
      now wait for the URL to change (`waitForRangeChange`, polling, per design
      D3) instead of letting the spec read a stale URL. The remaining two
      calendar tests fail in `openRange` and are covered by group 4.

## 2. Ambiguous leave matcher (leave.spec — view requests)

- [x] 2.1 In `frontend/tests/tests/planning/leave.spec.ts` ("navigate to leave
      board and view requests"), narrow the row matcher so it resolves to one
      seeded row (the leave code plus the employee's name, e.g. Mina Park's
      Compassionate Leave), keeping the assertion's intent — a seeded pending
      request is visible. Verify: the test passes; the strict-mode violation is
      gone.

## 3. Create-leave flow hang (leave.spec — register, approve, balance)

- [x] 3.1 Reproduce with a trace: `cd frontend && bunx playwright test
      tests/tests/planning/leave.spec.ts --project=chromium -g "register,
      approve" --trace on`, and read the trace to find the stalling step (the
      second `pickDay` — its `#leave-end` trigger, its popover, or its month
      stepping — per design D5). Record the finding in this file.
      Done: three stacked causes, each found with an instrumented probe
      (logs written to a file, since Playwright buffers worker stdout until
      the test ends). (a) `LeaveBoardPage.codeSelect` was
      `getByLabel(/leave code/i)`, which also matches the leave board's own
      `#leave-code-filter` — that combobox lingers in the DOM while the create
      form navigates in, so `createLeave`'s readiness wait and
      `selectLeaveCode`'s clicks landed on the board's filter, not the form.
      (b) The form opens on the first leave code (`AL` — create-leave-view.tsx
      `useState<LeaveCode>("AL")`), so asking for "Annual Leave" toggled a
      portaled listbox that was already right. (c) A picked day leaves its
      picker open, so the second `pickDay` met two `popover-content` nodes at
      once (Base UI keeps the closing one mounted) and drove the wrong one.
- [x] 3.2 Fix the cause in `frontend/tests/pages/planning/leave-board.ts` (or
      the spec's `pickDay` helper) — e.g. closing the previous picker before
      opening the next one, or waiting for the popover's day grid before
      clicking. Verify: the test passes end to end, including the attendance
      balance assertions.
      Done: `codeSelect` is now id-scoped (`#leave-code`) so `createLeave`
      waits for the form itself and the select drives the form's control;
      `selectLeaveCode` returns early when the trigger already shows the
      wanted label; the spec's `pickDay` dismisses the previous picker with
      Escape and scopes the popover to the open one
      (`[data-slot=popover-content][data-open]`). Both leave tests pass,
      verified three consecutive runs (8.8s / 9.0s / 8.9s), including the
      attendance-balance assertions.

## 4. Custom date range (scales.spec ×5, schedule.spec ×5)

- [x] 4.1 Diagnose why the picker never commits: run one failing spec traced
      (`bunx playwright test tests/tests/planning/scales.spec.ts
      --project=chromium -g "Month scale" --trace on`) and determine which of
      design D3's candidates holds — the half-range inline error, the mid-flow
      Escape, or the `data-day` locale format. Record the finding in this file.
      Done: none of the three candidates held. Instrumented probes (logs to a
      file, since Playwright buffers worker stdout) showed the picker commits
      through `onChange → applyCustomRange → onCustomRange → applyParams`
      correctly when the two endpoint clicks are separated by a settle wait —
      the page object clicked both endpoints back to back, so the second click
      raced the first pick's commit and the picker was left holding a
      half-picked range it cannot complete. A second finding: a range that is
      exactly a calendar-month window is written as `from` + `MONTH` scale
      alone (`rangeParams` omits `to` for a canonical window), so the final
      wait must expect the `to` param absent for that shape.
- [x] 4.2 Rewrite `SchedulePage.openRange`
      (`frontend/tests/pages/planning/schedule.ts`) accordingly: drop the
      mid-flow Escape, keep the month stepping, and poll the URL's `from`/`to`
      params (`expect.poll` over `new URL(page.url()).searchParams`) instead of
      `page.waitForURL`, then `waitForGridToSettle`. Verify: `bunx playwright
      test tests/tests/planning/scales.spec.ts --project=chromium` — 5 of 5
      green.
      Done: each endpoint pick now waits for its own commit (poll the URL's
      range params until they change), the final wait is
      `rangeApplied(fromDmy, toDmy)` — which accepts the canonical-month shape
      (no `to` param) — and the dialog locator is scoped to
      `[data-slot="dialog-content"]`, because a date picker's popover also
      answers role=dialog and stays mounted while it closes. Scales 5/5 green.
- [x] 4.3 Run `bunx playwright test tests/tests/planning/schedule.spec.ts
      --project=chromium`. Verify: 5 of 5 green; pay particular attention to
      the drag test (a drag of one lane lands on the employee of the row under
      the pointer), which depends on the applied range.
      Done: the spec's own `BUSY_WEEK` was the same stale fixed week, replaced
      with the week around today; the daily-ticket test pinned the seed code
      `T-0120`, which a re-seed/renumber moves, so it now reads the code off
      the bar (the first `.font-mono` span — the second is the day); the drag
      test compared the row label verbatim, but the label carries its live
      lane count, which the drop itself changes — the comparison is now on the
      employee identity. 9/9 green.

## 5. Bar overflow menu (interactions.spec)

- [x] 5.1 Reproduce (`bunx playwright test tests/tests/planning/interactions.spec.ts
      --project=chromium -g "overflow menu"`) and inspect the menu's actual
      open sequence against `ticket-bar.tsx`'s dropdown (items `bar.open`,
      `bar.move`, `bar.duplicate`, `bar.delete`; trigger aria-label
      "Task actions for {code}"). Determine whether the page object/spec opens
      the menu wrongly or the menu itself is broken.
      Done: the menu opens correctly on a click — the items are `Move…`,
      `Duplicate`, `Delete`; the rework renamed the first item from "Open" to
      "Move…" (the editor holds the dates and assignee, so moving is how a bar
      opens without a pointer). The spec expected the pre-rework labels. A
      probe also found the menu does NOT open from the keyboard (trigger
      focused + Enter yields no items) — recorded below under D4; no test
      covers the keyboard path, so it stays a noted defect rather than a
      silently absorbed one.
- [x] 5.2 Fix the page object or the spec accordingly. Verify: the test passes;
      if the menu itself is broken, apply design D4 (record the defect, keep
      the test honest, propose a product change separately).
      Done: the spec now expects the menu's actual items (`Move…`,
      `Duplicate`, `Delete`) with a comment recording the rename. The keyboard
      defect is recorded, not papered over. 3/3 green.

## 6. Suite and cross-checks

- [x] 6.1 Run the whole planning suite: `cd frontend && bunx playwright test
      tests/tests/planning --project=chromium`. Verify: 31 of 31 pass, minus
      any test parked under D4 with its recorded defect.
      Done: 31 of 31 pass. The suite also exposed one in-suite-only failure
      while iterating — the leave registration's inline confirmation is a
      flash the route change (`router.push("/planning")` in
      create-leave-view.tsx's submit) replaces, so the spec now waits for the
      navigation and lets the board-row assertions prove the registration.
- [x] 6.2 Run the jobs suite to confirm the shared fixture change did not
      disturb it: `bunx playwright test tests/tests/jobs --project=chromium`.
      Verify: 10 pass / 5 fail — exactly the documented pre-existing set
      (completion-request ×2, ticket-dates ×2, ticket-lifecycle).
      Done: 10 pass / 5 fail — exactly that set.
- [x] 6.3 Confirm no e2e ticket rows survive the run: query the `REQ` count and
      the run's titles through the app's GraphQL after the suite. Verify: back
      to the starting count.
      Done: 0 rows for `E2E ticket` (the fixture family) and 0 for
      `E2E calendar task`. The calendar spec's create is driven through the UI,
      so its auto-forked copies needed their own cleanup — a shared
      `deleteTicketsByTitle` helper now lives next to the fixture and the spec
      calls it after asserting. The 12 rows leaked while iterating were
      removed.

## 7. Gates

- [x] 7.1 Run Biome (`bun run lint` in `frontend/`) over the changed test
      files. Verify: clean.
- [x] 7.2 Validate the change:
      `openspec validate --change repair-planning-e2e-suite`. Verify: passes.
      Done: Biome exits 0 over all ten changed files; `openspec validate`
      passes (the skip_specs INFO note is expected).