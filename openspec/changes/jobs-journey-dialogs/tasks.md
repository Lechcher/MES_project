# Tasks

## 1. Stage-window grouping (pure, tested first)

- [x] 1.1 Add
- [x] 1.2 Unit-test the empty-window sections render their empty states (journey dialog). Verify: the test asserts the empty-state line for each section instead of nothing.

## 2. Board preview dialog (replaces the inspector)

- [x] 2.1 Add `task-preview-dialog.tsx`: a shadcn `Dialog` showing title, `StateBadge`, priority label, `~%` progress, assignee, deadline, and a full-page link to `/jobs/tasks/<id>` — no actions, no history (design D2). Verify: typecheck clean; the component renders the minimum set from `TaskSummary` without a second query.
- [x] 2.2 In `jobs-view.tsx`, replace the `TaskInspector` render branch with the dialog; delete `task-inspector.tsx` and the now-unused imports. Verify: `grep -r "task-inspector" frontend/src` returns nothing.
- [x] 2.3 Update `board.spec.ts`: card click opens a dialog (`role=dialog`) with the minimum fields, no Approve/Complete buttons, and the full-page link opens `/jobs/tasks/<id>`; the old inspector/tabs assertions are removed. Verify: `cd frontend && bunx playwright test tests/tests/jobs/board.spec.ts --project=chromium` passes.

## 3. Journey entry dialogs (bento)

- [x] 3.1 Add `journey-entry-dialog.tsx`: one shadcn `Dialog` (max-width ≈ 900px, `grid-cols-1 md:grid-cols-2`) with the decision header block and cells for the window's transitions, requests, progress log and attachments (design D4); requests keep the existing inline review component for approvers. Verify: typecheck clean; the dialog renders each section from `TaskDetail`.
- [x] 3.2 Wire `task-journey.tsx` rows to open the dialog (row click / "View stage" affordance), computing buckets through the `journey-window` helper from the ticket detail already fetched. Verify: clicking a journey row opens its dialog in the running app.
- [x] 3.3 Add i18n keys `jobs.journeyDialog.*` (title, window line, section headings reusing existing `jobs.detail.*` names) to `messages/en.json` and `messages/vi.json`. Verify: `bun test src/lib/mes/i18n` (locale parity) passes.
- [x] 3.4 E2E: open a journey entry dialog for a ticket driven through the completion-request flow and assert the windowed sections (transition, request, progress log, attachments) and the empty-state of an empty section. Verify: `cd frontend && bunx playwright test tests/tests/jobs --project=chromium -g journey` passes.

## 4. Detail page consolidation

- [x] 4.1 Slim `ticket-detail-sections.tsx` to the summary sections (cards, facts, description) and delete `TicketHistorySections` plus the ticks that used it; keep `TaskActions` on the page. Verify: typecheck clean; the page renders no history section.
- [x] 4.2 Update `task-detail-view.tsx` to render the slimmed sections only; remove the removed sections' imports and the now-unused translations where applicable. Verify: typecheck clean; a `/jobs/tasks/<id>` page shows summary, description, actions and the journey list only.
- [x] 4.3 Update the jobs e2e page objects/specs that referenced the removed page sections (`TicketDetailPage` helpers for transitions/requests/attachments if any). Verify: `cd frontend && bunx playwright test tests/tests/jobs --project=chromium` passes (modulo the known pre-existing failures listed in task 8.2's note).

## 5. Gates and verification

- [x] 5.1 Run `cd frontend && bun test src/`, `bun run lint`, `bunx tsc --noEmit`, `bun run build`. Verify: all green (only the two pre-existing diagnostics remain: `ui/table.tsx`, `shell/navigation.spec.ts`). Done: 498 unit pass / 0 fail, tsc clean, lint clean except the two pre-existing diagnostics, build green.
- [x] 5.2 Manual drill on the dev stack: board card → preview dialog → full page; journey row → dialog with windowed transitions/requests/progress log/attachments on a multi-stage `MULTI_DAY` ticket; verify the attachment preview popup for an image and the icon+name+download card for a `.zip`. Verify: drill passes against `mes-dev` with the host-run dev servers.