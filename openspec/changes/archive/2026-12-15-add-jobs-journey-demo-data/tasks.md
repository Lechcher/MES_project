# Tasks

## 1. Seed the journey demo

- [x] 1.1 Add the standalone `T-0151` `MULTI_DAY` ticket (`task-t-0151`, assigned to `staff-1`, created by `tech-lead`, state `PEN`, progress 50, `plannedStageCount` 4, window `-9 … +2` days) outside the `EXPANDED_TASKS` loops. Verify: `cd backend && bun run db:seed` succeeds and a query for `task-t-0151` returns the documented type, state, progress and stage count.
- [x] 1.2 Add the ticket's three completion requests — stage 1 `APP`, stage 2 `REJ` with a decision reason, stage 3 `PEN` — with the submission times in design D2 and deterministic ids. Verify: querying the ticket's completion requests ordered by `createdAt` returns `APP`, `REJ`, `PEN`, and the rejected row has a non-empty decision reason.
- [x] 1.3 Add the ticket's stage-aligned state transitions (including `PEN → APP`, `PEN → REJ`, and `REJ → PEN`), three progress logs, and one pending extension request at the design D2 times. Verify: every authored row's timestamp falls inside exactly one stage window of the three entries.
- [x] 1.4 Add the teardown-checklist evidence, the resubmission pressure-test evidence, and the required-fix attachment on the rejection decision, then write their tiny PNGs inside the existing optional storage block. Verify: `bun run db:seed` inserts the attachment rows and still succeeds when object storage is unreachable.
- [x] 1.5 Extend `backend/src/db/seed.test.ts` with the journey assertions: ticket shape, the three ordered entries and their states, the rejection reason, a request inside the stage-2 window, and each transition/log/request timestamp inside exactly one stage window. Verify: `cd backend && bun test src/db/seed.test.ts` passes, including the existing idempotency checks.
- [x] 1.6 Update the seed header comment from 55 to 56 tickets and name the journey demo. Verify: the comment matches the rows the seed writes and no other doc still claims the old count.

## 2. Journey end-to-end coverage

- [x] 2.1 Add the page-object helper the spec needs on `frontend/tests/pages/jobs/ticket-detail.ts` (ordered journey titles or a stage-dialog read), reusing `openJourneyStage`. Verify: `cd frontend && bunx tsc --noEmit` is clean and the helper is only used by the new spec.
- [x] 2.2 Add `frontend/tests/tests/jobs/journey-seeded.spec.ts` opening `/jobs/tasks/task-t-0151` as the seeded manager, asserting the three rows in submission order with `APP`/`REJ`/`PEN` badges, the `~50%` progress marker with `1 of 4` stages, and each stage dialog's own rows (accept + 20% log, stage-1 approval + extension request, rejection + resubmission + 50% log). Verify: `cd frontend && bunx playwright test tests/tests/jobs/journey-seeded.spec.ts --project=chromium` passes.
- [x] 2.3 Confirm the runtime-driven journey tests still pass with the new seed present. Verify: `cd frontend && bunx playwright test tests/tests/jobs --project=chromium` passes, or only the documented baseline failures remain.

## 3. Integration verification

- [x] 3.1 Run the backend and frontend checks touched by this change: `cd backend && bun test`, `cd frontend && bun test src/`, `bunx tsc --noEmit`, and `bunx biome check src`. Verify: all pass with no new diagnostics.
- [x] 3.2 Validate the change artifacts and refresh the code graph. Verify: `openspec validate add-jobs-journey-demo-data --strict` is valid and `graphify update .` completes.
- [x] 3.3 Re-run the seed against an already-seeded development database and confirm row counts are unchanged on the second run. Verify: two consecutive `bun run db:seed` runs leave the journey rows at three entries, seven transitions, three logs, and one request.

## 4. Extend the demo journey set

- [x] 4.1 Replace the single ticket block with a `JOURNEY_DEMO_TICKETS` spec and loop that seeds `T-0152` (fully approved), `T-0153` (returned awaiting rework), and `T-0154` (recovered after rejection) alongside `T-0151`. Verify: `cd backend && bun run db:seed` succeeds and every ticket's entries, transitions, logs, and requests fall inside exactly one stage window.
- [x] 4.2 Make the seed test table-driven over all four demos, including the expected extension status, decision attachments, and the recovered demo's empty progress window. Verify: `cd backend && bun test src/db/seed.test.ts --timeout 120000` passes.
- [x] 4.3 Extend `journey-seeded.spec.ts` to walk every demo's rows, badges, progress, and stage-count line, and to assert the recovered demo's required-fix file and empty progress window. Verify: `cd frontend && bunx playwright test tests/tests/jobs/journey-seeded.spec.ts --project=chromium` passes.
- [x] 4.4 Update the proposals/spec/design/header counts for the four-demo set. Verify: `openspec validate add-jobs-journey-demo-data --strict` is valid and no doc still claims the old count.

## Workflow follow-up

- Commit and push `main` only after the user asks.
- Archive the change with `openspec-archive-change` once the user approves.
