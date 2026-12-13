# Tasks

## 1. Data and routing helper

- [x] 1.1 Extend the work-queue selection in `frontend/src/lib/mes/queries/jobs.ts` with a projected `journey { id state scope title task { id taskCode } }` on the `PEN` work queue only (a `TASKS_WORK_QUEUE_QUERY`, leaving `TASKS_QUERY`/`TASKS_BOARD_QUERY` untouched). Verify: typecheck clean; the queried page still returns in one request per page (the shape layer primes `journey`).
- [x] 1.2 Add a pure `pendingCompletionRequest(entries)` helper (the journey entry with `state === "PEN"`, or `null`) next to the board's types, mirroring the `journey-window.ts` precedent. Verify: unit test covers no entries, no `PEN` entry, and exactly one `PEN` entry.

## 2. Board routes the decision by the pending request

- [x] 2.1 In `approval-board.tsx`, type the work queue through a local `ApprovalWorkTask extends TaskSummary` carrying the projected journey (mirroring the existing `ApprovalTask` pattern) and read the work queue through the new query. Verify: typecheck clean; the queue renders as before.
- [x] 2.2 For a ticket with a pending completion request, render the existing `TaskCompletionReview` (compact) in the actions cell; for a ticket without one, keep today's direct Approve/Return buttons, reason dialog and messages. Verify: in the running app both row kinds render their own action set; deciding either refreshes the three board queries.
- [x] 2.3 Show the pending request's scope label (`labels.completionScope`) and title on the row (design D3), leaving rows without a pending request unchanged. Verify: a `PEN` row with a `MILESTONE` request shows the scope and title; a legacy `PEN` row shows no caption.
- [x] 2.4 Widen `TaskCompletionReview`'s `request` prop to the structural minimum it reads (`id`, `state`, `task.id`) in `task-completion-review.tsx`, keeping all current callers assignable. Verify: typecheck clean; `task-actions.tsx` and the board both compile without casts.

## 3. i18n

- [x] 3.1 Add the new keys (`planning.board.*` pending-stage caption) to `frontend/messages/en.json` and `frontend/messages/vi.json`. Verify: `bun test src/lib/mes/i18n` (locale parity) passes.

## 4. Tests

- [x] 4.1 Unit-test `pendingCompletionRequest` (no entries, no `PEN`, one `PEN`) in `frontend/src/components/planning/`. Verify: `cd frontend && bun test src/` passes.
- [x] 4.2 E2E (Planning, approver): drive a ticket to `PEN` with a completion request, approve it from the work queue, and assert the ticket left the queue, its completion request is `APP`, and the ticket reached `APP`; repeat the return path asserting `REJ` with the reason recorded. Verify: `cd frontend && bunx playwright test tests/tests/planning --project=chromium -g "work"` passes.
- [x] 4.3 E2E regression: approve a legacy `PEN` ticket (no completion request) from the work queue and assert the ticket reaches `APP` through the direct path. Verify: the same spec run covers both paths.

## 5. Gates and verification

- [x] 5.1 Run `cd frontend && bun test src/`, `bun run lint`, `bunx tsc --noEmit`, `bun run build`. Verify: all green (only pre-existing diagnostics, if any, remain).
- [x] 5.2 Run `openspec validate approval-board-completion-review --strict`. Verify: no errors; the delta's scenarios all carry WHEN/THEN. Done: strict reports only the documented long-MODIFIED-requirement warning (the delta intentionally keeps the existing requirement block whole); plain validate passes.
- [x] 5.3 Run the jobs e2e suite to confirm the detail page's decision path is untouched. Verify: `cd frontend && bunx playwright test tests/tests/jobs --project=chromium` passes (modulo the known pre-existing failures listed in the repo docs). Done: 10 pass / 5 fail — exactly the documented pre-existing set (completion-request ×2, ticket-dates ×2, ticket-lifecycle); the board and journey specs are green. The Planning suite was also run: its 17 failures (calendar, leave, scales, schedule, interactions) were verified pre-existing by re-running them on a stashed clean tree at HEAD.