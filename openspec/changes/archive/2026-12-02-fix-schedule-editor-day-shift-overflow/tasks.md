# Tasks

## 1. Fix the picker's sizing contract

- [x] 1.1 Reproduce the collision in a browser: open the task editor for a `DAILY` ticket and measure the TIME fieldset's boxes; verify the "Previous day" button's right edge sits past its grid column's right edge and inside the neighbouring column's box (796→889px against a column ending at 792px, over a readout starting at 808px).
- [x] 1.2 Confirm the cause: the shared `Button` base class list is `shrink-0` and the picker's trigger is `w-full`, so in the `[DatePicker] [DayShift]` flex row the picker keeps its 411px basis and pushes the shift button out; verify by reading `frontend/src/components/ui/button.tsx` and `frontend/src/components/shared/date-picker.tsx`, and by mutating the live trigger's classes in the browser (`min-w-0 flex-1` resolves the overflow, `grow` or `basis-0` alone does not).
- [x] 1.3 In `frontend/src/components/shared/date-picker.tsx`, change the trigger's class list from `w-full justify-start …` to `w-full min-w-0 flex-1 justify-start …` and document why (a picker sharing a row shrinks like the `<input type="date">` it replaces); verify the applied classes in the browser give `flex-grow: 1`, `flex-basis: 0%` and the picker taking the row's leftover width.
- [x] 1.4 Sweep the other `DatePicker` call sites (audit-log filters, the leave form, the ticket form) and confirm each picker still fills its grid cell after the change; verify each picker's width still equals its cell's width in the browser.

## 2. Regression test

- [x] 2.1 Add a `timeControlRows()` geometry helper to `frontend/tests/pages/planning/schedule.ts`, reading the TIME fieldset's rows as cell and control boxes beside the existing `chevronClearance()` helper; verify it returns one row per category with each row's cells and the buttons/inputs inside them.
- [x] 2.2 Add a Playwright test to `frontend/tests/tests/planning/schedule.spec.ts` ("the editor's time controls stay inside their own column") asserting, for `DAILY`, `MULTI_DAY` and `HOURLY`, that every control's box stays inside its column's box and that no control of one column intersects a control of another.
- [x] 2.3 Prove the test catches the defect: temporarily revert 1.3, run the test's steps through the repository's page objects, and confirm it reports 8 failures (the shift buttons overflowing their columns and colliding with the readouts); restore 1.3 and confirm every assertion passes.

## 3. Full verification

- [x] 3.1 Verify the fix across categories and locales in the browser: `DAILY`, `MULTI_DAY` and `HOURLY`, English and Vietnamese, at a 1600px and a 720px viewport; verify zero overflowing controls and zero intersecting boxes in every case.
- [x] 3.2 Run the typecheck (`cd frontend && bunx tsc --noEmit`) and Biome on the touched files (`bunx biome check --write` at the root); verify no errors.
- [x] 3.3 Run the frontend unit suite (`cd frontend && bun test src/`); verify 403 tests pass with zero failures.

## 4. Workflow follow-up

- Archive the change with `openspec archive fix-schedule-editor-day-shift-overflow` once its delta is merged into `openspec/specs/frontend/schedule/spec.md`, then verify `openspec list` shows it under the archive and the main spec carries the new requirement.
- The local `playwright test` runner cannot bundle in this environment (pre-existing: `playwright-core` requires `chromium-bidi/lib/cjs/*`, which is not installed and not in the offline cache, and the pinned browser build is absent), so the regression test was exercised through the repository's own page objects with a working Playwright build. Re-run `cd frontend && bun run test:e2e` in a complete environment to confirm it through the official runner.