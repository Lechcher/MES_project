# Proposal

## Why

The Jobs app is the operational heart of the MES, but its UI is a flat table: tickets move through a seven-state lifecycle with no visual board, no drag-and-drop, and no inline inspector, so the state of a queue can only be read row-by-row. The reference application `sample/openboard` demonstrates a denser, calmer interaction model — lane board, card-first layout, a right-hand inspector with Details/History — that maps naturally onto the MES ticket lifecycle. Rebuilding the Jobs frontend around that model makes the queue scannable and actionable without changing the domain.

While auditing the module we also found a live contract break: the web create form and the Telegram bot send `assignedToIds: [ID!]!` (as the published API contract specifies), but the backend schema, domain, and database only accept a single `assignedToId`, so submitting the create form fails validation today. This change fixes that as part of the create-flow rewrite.

## What Changes

- **Board-first Jobs view.** `/jobs` gains a Kanban board as the default layout, with a Board/List toggle (persisted per browser). Lanes map the ticket lifecycle: `REQ` (Cần nhận), `ACT` (Đang làm, `OVERDUE` shown as badge), `PEN` (Chờ duyệt), `REJ` (Bị từ chối / needs rework), and `APP` (Hoàn thành, limited by a configurable done-window: 7d / 30d / all, default 7d). `CAN` tickets are hidden from the board and reachable through the list filter. Cards carry title, state badge, priority, type icon, progress, assignee, project, and deadline chip; no task codes are rendered (per `frontend/display-labels`).
- **Drag and drop with real semantics.** Dragging a card to another lane performs the same guarded action as the corresponding button: `REQ→ACT` accepts, `ACT→PEN` / `REJ→PEN` opens the completion dialog (title required), `PEN→APP` approves (approver only), `PEN→REJ` opens the review dialog (comment mandatory), `*→CAN` opens the cancel dialog (reason mandatory, permitted roles only). Invalid drops are refused with an explanation and snap back. Dragging within a lane reorders the card, and the order persists server-side (`tasks.board_position`, fractional midpoint ordering) and is shared by all viewers of the scope.
- **Inspector panel.** On wide viewports, selecting a card opens a right-side inspector (two tabs, Details and History, ~360px) with the full lifecycle actions, progress log, transitions and completion-request journey — the same content the `/jobs/tasks/[id]` page renders, refactored into shared sections. The dedicated route remains for deep links, notifications, and narrow screens.
- **List view retained**, restyled for parity (same card-derived columns, same filters), keeping all existing filters, the day quick-jump bar, export, and pagination.
- **Backend contract fixes and additions** (aligning code with the published contract): `createTask` accepts documented `assignedToIds: [ID!]!` and fans out into one `REQ` ticket per assignee atomically; new `stateIn` task filter and `BOARD_POSITION_ASC` ordering; new `moveTaskBoardPosition` mutation for lane reordering; new `tasks.board_position` column with backfill.
- **Stale requirements removed**: the `Daily Quick-add` requirement is dropped (the route was deleted; creation stays in the full form).
- Documentation and generated types synced: `API_CONTACT_SPECIFICATION.md` (new board operations), frontend types/queries, en/vi message files.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `frontend/jobs`: board-first refactor — board/list layouts, drag-and-drop lane transitions and lane-local reorder, inspector panel, done-window, removal of the stale Daily Quick-add requirement.
- `backend/graphql-api`: `createTask` multi-assignee fan-out as documented; board queries (`stateIn`, `BOARD_POSITION_ASC`) and `moveTaskBoardPosition` mutation added to the contract.
- `backend/persistence`: tasks persist a `board_position` used for per-lane ordering, backfilled for existing rows.

## Impact

- **Frontend**: `components/jobs/*` (major rewrite of `jobs-view`, reuse of completion/review/action components inside the inspector), `lib/mes/queries/jobs.ts`, `lib/mes/queries/types.ts`, i18n `messages/en|vi/jobs.json`, e2e page objects under `frontend/tests/`.
- **Backend**: `domain/tasks.ts` (fan-out creation, board ordering), `graphql/schema.ts` + resolvers, new Drizzle migration `0011_*` (`board_position` + backfill + index), seed unchanged in shape (positions backfilled deterministically).
- **Contract/docs**: `API_CONTACT_SPECIFICATION.md`, `docs/` as needed, `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` reference.
- **Fixed as a side effect**: Telegram bot `newticket` and the web create form both start working once `createTask` accepts `assignedToIds`.
- **Unchanged**: the ticket state machine, completion-request flow, KPI/scoring, notifications, attachments, auth/scope rules. Drag-and-drop never bypasses them — it dispatches into them.
- **Performance**: board fetches a bounded window per lane set (filters + done window cap); list keeps offset pagination. Board order is a single indexed column; no per-lane queries.

Out of scope: per-project theming (OpenBoard's space themes), sidebar spaces/pins, archive view beyond the existing CAN list filter, keyboard shortcut parity with the macOS app, per-user personal lane order.
