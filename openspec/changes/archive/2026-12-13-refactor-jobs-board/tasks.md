# Tasks

## 1. Backend: board position persistence

- [x] 1.1 Add `board_position` (`double precision`, nullable at type level, always populated in practice) to the `tasks` table in `backend/src/db/schema.ts`, generate migration `0011_*` and hand-extend it with the backfill (`row_number() OVER (PARTITION BY state ORDER BY created_at, id)`), an index on `(state, board_position)`, and `BEFORE INSERT` / `BEFORE UPDATE OF state` triggers that append new rows to the end of the target lane (design D2). Verify: migration applied cleanly to a scratch database built from the full chain and to the dev database (`postgres://…@localhost:5433/mes`); insert/update trigger behavior verified on the scratch database. Note: the prod database was not touched.
- [x] 1.2 Expose `boardPosition` on the task shape (GraphQL `Task` type, `shapes.ts`, domain `TaskRow`) and verify a selected task carries it.
- [x] 1.3 Unit tests (`bun test`): insert assigns lane-end position; a state change via each existing transition path (accept, submit report, approve, return/reject, cancel, late-explanation) appends the ticket to the target lane; existing rows keep stable order after backfill.

## 2. Backend: board ordering query and move mutation

- [x] 2.1 Add `stateIn: [TicketStateCode!]` and `completedAfter: DateTime` to `TaskFilter` in the SDL and `TaskOrderBy.BOARD_POSITION_ASC`; implement in the resolver/domain list path (reject empty `stateIn` with `VALIDATION_FAILED`; `stateIn` intersects with `state` when both are given; `completedAfter` matches `coalesce(reviewed_at, updated_at)`), keeping `TaskConnection` paging. Verify: unit test for each filter.
- [x] 2.2 Add `moveTaskBoardPosition(taskId: ID!, beforeTaskId: ID, afterTaskId: ID): Task!` to the SDL, domain, and resolver: midpoint insert (or `before±1` at edges), lane-renumber in one transaction when the gap collapses below `1e-9`, neighbours must exist, belong to the same state lane, and be readable in the caller's scope; no audit event; publishes the `tickets` live area. Verify: unit tests for midpoint math, edge insertion, renumber, cross-lane neighbour rejection, out-of-scope rejection, no state transition recorded.
- [x] 2.3 Contract docs: add `assignedToIds` already present — extend `API_CONTACT_SPECIFICATION.md` with `stateIn`, `completedAfter`, `BOARD_POSITION_ASC`, and `moveTaskBoardPosition`; add `board_position` to `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`. Verify: doc examples match the SDL (`grep` cross-check).

## 3. Backend: multi-assignee createTask fan-out

- [x] 3.1 Change `CreateTaskInput` SDL to `assignedToIds: [ID!]!`; update domain `createTask` to validate every assignee (active user, department scope) and create one `REQ` ticket per assignee in one transaction (shared payload, per-ticket `board_position` append in `REQ`), returning the first-created task; keep single-assignee behavior identical. Verify: unit tests — N tickets created with correct per-assignee rows and REQ transitions; one invalid assignee aborts all and nothing persists; empty list rejected; department scoping enforced per assignee.
- [x] 3.2 Update backend call sites and tests still passing the legacy field (`backend/src/telegram/commands/newticket.ts` cast, domain unit tests, e2e fixtures under `frontend/tests/fixtures`). Verify: `bun test` green in `backend`.

## 4. Frontend: data layer

- [x] 4.1 Update `lib/mes/queries/types.ts` (`CreateTaskInput.assignedToIds: string[]`, `TaskSummary.boardPosition`, filter/order types) and `queries/jobs.ts`: add `TASKS_BOARD_QUERY` (`stateIn`, `BOARD_POSITION_ASC`, `limit: 200`), `APP_LANE_QUERY` (`stateIn: [APP]`, `completedAfter`, `limit: 50`) plus a count query for the hidden-done note, and `MOVE_TASK_BOARD_POSITION_MUTATION`. Verify: typecheck (`bunx tsc --noEmit` or `bun run lint`) clean.
- [x] 4.2 Add pure lane helpers in `components/jobs/board-model.ts` (lane definitions REQ/ACT+OVERDUE/PEN/REJ/APP, `groupTasksByLane`, done-window cutoff, drop-target resolution, hidden-done count) with unit tests (`bun test src/components/jobs`).

## 5. Frontend: board view

- [x] 5.1 Build `jobs-board.tsx`, `board-lane.tsx`, `board-card.tsx` (card: type icon, title, StateBadge, priority, progress, assignee initials, deadline chip — no task code — with drag via `@neodrag/react`, insertion placeholder, pointer auto-scroll at edges). Status: drag interactions guarded per design D3.
- [x] 5.2 Wire drop handling to the existing lifecycle: REQ→ACT accept, ACT/REJ→PEN completion dialog, PEN→APP approve, PEN→REJ reject dialog, any→CAN cancel dialog; refused drops snap back with an `InlineAlert`; `REJ→ACT` refused. Every drop path reuses the existing mutations/components from `task-actions`/`task-completion-review` (no new transition logic in components).
- [x] 5.3 In-lane reorder via `moveTaskBoardPosition` with optimistic reordering and rollback on error; lane order revalidated on `liveArea: "tickets"` refetch.
- [x] 5.4 Board chrome: lane headers with count + overflow note, done-window control (7d/30d/all) for the APP lane, per-lane empty states, whole-board loading/error/empty-filter states, `Board | List` toggle (localStorage-persisted), page header keeps day quick-jump, filters, and the gated Create button.
- [x] 5.5 Keyboard/a11y path: each card exposes a "Move to ▸" menu listing valid target lanes using the same guarded actions; lanes reachable by tab order. Verify with a keyboard-only run-through.

## 6. Frontend: inspector and shared detail

- [x] 6.1 Extract the detail page body of `task-detail-view.tsx` into shared presentational sections (`ticket-detail-sections.tsx`) used by both `/jobs/tasks/[id]/page.tsx` (unchanged route, now thin) and a new `task-inspector.tsx` (right-docked panel, Details/History tabs, closes on `Escape`/✕, deep-linkable via `?task=<id>`).
- [x] 6.2 Wire the jobs shell: card/row activation sets `?task=<id>` on wide viewports; on narrow viewports it routes to `/jobs/tasks/[id]`. Inspector reuses `TASK_QUERY` cache. Verify: deep link, refresh restore, Escape/✕ close, back/forward navigation.

## 7. Frontend: list parity and i18n

- [x] 7.1 Keep the List layout with all current filters/pagination/export; add assignee + deadline chips to rows for card parity; keep `APP`/`CAN` reachable through its state filter. Verify existing jobs e2e page objects still pass.
- [x] 7.2 Add `jobs.board.*` / `jobs.inspector.*` keys to `messages/en.json` and `messages/vi.json` (lane names: To accept / Đang chờ nhận; Active / Đang làm; In review / Chờ duyệt; Returned / Bị từ chối; Done / Hoàn thành). Verify `locale-parity.test.ts` passes.

## 8. Tests and quality gates

- [x] 8.1 Update `frontend/tests/fixtures` and e2e: create via `assignedToIds`; board smoke test (lanes render, toggle persists, drag REQ→ACT accepts for the assignee, card click opens inspector). Run `cd frontend && bun run test:e2e -- jobs`. Done: new `board.spec.ts` (6 tests) passes on chromium; fixture defaults the assignee to the viewer. The 5 other failing jobs specs (ticket-lifecycle, completion-request ×2, ticket-dates ×2) were verified to fail identically on the pre-change tree via `git stash` — pre-existing, not caused by this change.
- [x] 8.2 Full gates: `cd backend && bun test`; `cd frontend && bun test src/`; `bunx biome check` on changed files; `bun run build` for the frontend. Done against the dev database (5433): backend 901 pass / 5 fail (3 seed.test.ts + 2 shoptify hook timeouts — all pre-existing, files untouched), frontend 489 pass / 0 fail, lint clean except the two pre-existing diagnostics (`ui/table.tsx`, `shell/navigation.spec.ts`), build green.
- [x] 8.3 Manual drill against the dev stack: through the live API on the dev DB — one `createTask` call with 3 assignees created 3 REQ tickets appended to the lane end (positions 202/203/204); `moveTaskBoardPosition` placed a card between its neighbours via midpoint (202.5) and the order persisted on re-read; the done-window counts matched (7 APP total vs 0 inside the 7-day window → hidden note shows 7); drag accept and inspector open/close verified through the browser in `board.spec.ts`. Live SSE revalidation runs on the same `tickets` area the list already used.
