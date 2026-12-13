# Design

## Context

See `proposal.md` for motivation. This design covers the technical shape of the
Jobs board refactor across frontend and backend. Key current-state facts:

- Tasks live in one `tasks` table; `state` is a closed enum (`REQ|ACT|PEN|APP|REJ|CAN|OVERDUE`);
  `OVERDUE` is persisted by `refreshOverdue`, not computed on read.
- The web create form already submits `assignedToIds`, but the backend contract
  (`CreateTaskInput`) only has `assignedToId` — every web-side multi-assignee
  create currently fails schema validation. The Telegram bot already sends
  `assignedToIds` too.
- All list endpoints return `OffsetPageInfo { offset, limit, totalCount, hasNextPage }`.
- `@neodrag/react` is already a dependency (schedule grid); no drag-and-drop
  library is used in `components/jobs` today.
- The frontend `useApiQuery(..., { liveArea: "tickets" })` re-fetches on SSE events.

## Goals / Non-Goals

**Goals:**
- Board-as-default Jobs experience with list parity, inspector panel, and lane drag.
- One shared lane definition consumed by board, board queries, and drop rules.
- Server-authoritative ordering shared by all viewers (`tasks.board_position`).
- Close the `createTask` contract drift as part of this change.

**Non-Goals:**
- New ticket lifecycle semantics; the lifecycle engine is untouched.
- Per-user personal lane order, per-project boards, per-project theming (OpenBoard features that don't fit a multi-user MES).
- Keyboard shortcuts beyond what dialogs already provide (Esc to close the inspector).
- Virtualized lanes (lanes are capped and pre-filtered).

## Decisions

### D1 — Lane model is a fixed mapping over the existing state enum

| Lane | States | Notes |
| --- | --- | --- |
| To accept | `REQ` | |
| Active | `ACT` + `OVERDUE` | `OVERDUE` keeps its red badge inside the Active lane |
| In review | `PEN` | |
| Returned | `REJ` | resubmission enters `PEN` via the completion dialog |
| Done | `APP` | bounded by the done-window control |
| — | `CAN` | never rendered as a lane; reachable via the List filter only |

Alternative considered: one lane per state (`OVERDUE` as its own lane) — rejected: it duplicates the Active lane and trains users to expect overdue work to "move" when the system only flags it. Alternative: hide CAN entirely — rejected: managers audit cancelled tickets in the list, which keeps full filter coverage.

### D2 — Lane order is `double precision` fractional indexing, trigger-maintained

`tasks.board_position` (`double precision`, nullable at the type level so domain inserts can omit it; always populated in practice by the backfill + triggers).

- Backfill: `row_number() OVER (PARTITION BY state ORDER BY created_at, id)` in the migration.
- A migration-installed trigger maintains append semantics for **every** path that
  writes `state`: `BEFORE INSERT` assigns `max(board_position)+1` within the row's
  lane when null; `BEFORE UPDATE OF state` reassigns `max+1` in the target lane.
  This covers accept, submit, approve, reject, return, cancel, and late-submission
  paths — present and future — without touching ~12 hand-written transition sites.
- Reorder uses midpoints: `(before + after) / 2`; at the top edge `after - 1`, at the
  bottom `before + 1`; if the gap collapses below `1e-9`, the lane is renumbered
  to `1..n` in one transaction.
- Alternatives considered: integer with 1024-step spacing + renumber (two update
  strategies, same effect, worse float-free aesthetics but no real win); a separate
  `board_order(task_id, lane, position)` table (extra join on every board read,
  no real benefit at this scale); lexicographic keys (string growth, fiddly to debug).

### D3 — Drag-and-drop maps to the existing lifecycle, never to raw state writes

A drop is a UI shortcut for a button the user may or may not be allowed to
press, so every drop resolves through the same guards:

| Source → Target | Result | Permission |
| --- | --- | --- |
| `REQ` → Active | `acceptTask` | caller is assignee-scoped (same as the Accept button) |
| `ACT`/`OVERDUE`/`REJ` → In review | open completion dialog → `submitTaskCompletionRequest` (REJ/ACT; server rejects OVERDUE without approved late-explanation) | same as the Complete button |
| `PEN` → Done | `reviewTaskCompletionRequest(decision: APPROVED)` (finds the pending request; if legacy PEN without a pending request, falls back to `approveTask`) | approver roles only |
| `PEN` → Returned | review dialog, rejection comment mandatory → `reviewTaskCompletionRequest(decision: REJECTED)` | approver roles only |
| any lane → Cancel | cancel dialog, reason mandatory → `cancelTask` | roles with cancel rights |
| `REJ` → Active | refused, explanation ("resubmitted work enters review") | — |
| `APP`/`CAN` → anywhere | not draggable | — |

Invalid drops animate back and surface an `InlineAlert` with the reason.
Within a lane, drop computes the insertion slot from measured card offsets
(pointer y vs. each card's top) and calls `moveTaskBoardPosition`.

Implementation: `@neodrag/react` (already a dependency) tracks the drag; a
placeholder element marks the insertion slot; a floating clone follows the
pointer. No new runtime dependency. Keyboard/pointer-free path: every card's
menu offers "Move to ▸ <lane>" entries that run the same guarded actions,
so the board is operable without a mouse.

### D4 — Board data loading: two queries, SSE revalidation

- Query A (work lanes): `tasks(filter: { stateIn: [REQ, ACT, OVERDUE, PEN, REJ] }, orderBy: BOARD_POSITION_ASC, limit: 200)` — lane caps are far above realistic department volumes; `pageInfo.totalCount` drives a "N more not shown" footer per lane.
- Query B (Done lane): `tasks(filter: { stateIn: [APP], completedAfter: <window start> }, orderBy: BOARD_POSITION_ASC, limit: 50)` plus a `limit: 1` unfiltered APP query for `totalCount` to render the "N older done hidden" note.
- Both queries use `liveArea: "tickets"`; an SSE event refetches them. An in-flight local reorder keeps optimistic order until the refetch lands (standard optimistic-with-rollback on error).
- `stateIn` and `completedAfter` are additive to `TaskFilter`; `BOARD_POSITION_ASC` is additive to `TaskOrderBy`. `completedAfter` matches `coalesce(reviewed_at, updated_at) >= input`.

Alternative considered: one query for everything — rejected because the Done window would filter client-side and the hidden-count note would be wrong on large histories.

### D5 — Inspector panel shares one detail implementation with the full page

`components/jobs/task-detail-view.tsx` is split into presentational sections
(`TicketDetailSections`: summary cards, facts, description, actions, journey,
progress log, transitions, requests, attachments). Both consumers render the
same sections:

- `/jobs/tasks/[id]/page.tsx` — full page (deep links, notifications, `< lg` viewports).
- `TaskInspector` — docked right panel (fixed width ~400px, own scroll) rendered by
  the jobs shell when `?task=<id>` is present on wide viewports.

The selection lives in the URL (`?task=<id>`), so refresh/deep-link/share work
identically on both presentations; `Escape` or ✕ clears the param. Data is the
existing `TASK_QUERY` — the same cache entry the detail page uses, so opening
the inspector after visiting the page is instant.

### D6 — `createTask` multi-assignee fan-out (contract alignment)

- SDL: `CreateTaskInput.assignedToId: ID` → `assignedToIds: [ID!]!` (the published contract already says `assignedToIds: [ID!]!`; the code was behind it).
- Domain: one task per assignee in a single transaction — validate every assignee (active user, department scope) first; any failure aborts the whole call with nothing persisted. All tasks share the same payload fields; each gets `REQ` + a `REQ` transition (`reason: "Task created."`) and its own `board_position` at the REQ lane end.
- Return value: the first-created task (contract returns a single `Task!`).
- Frontend: `CreateTaskInput` type, comment references, and e2e fixtures switch to `assignedToIds`; the multi-assignee UI shipped against this already.

### D7 — Visual language stays Carbon; OpenBoard contributes layout, not paint

Per `DESIGN.md`: white canvas, surface-1 striping, 1px hairlines, 0px radius on
cards/panels, IBM Plex Sans, blue reserved for links/CTAs/focus. Taken from
OpenBoard: information density (13px card text, tight paddings), card anatomy
(type icon tile, title, chips row, assignee), lane header with count, the
inspector split, and done-window concept. Not taken: liquid glass/materials,
per-project theming, sidebar spaces, macOS chrome.

### D8 — List view stays, as a peer layout

`Board | List` toggle in the header (persisted in `localStorage`). The List
keeps its columns, filters, pagination, day quick-jump bar, and export
buttons; its rows gain the assignee chip and deadline chip parity with cards
where trivially available. All existing list requirements remain in force.

## Risks / Trade-offs

- **Browser drag fidelity** → Mitigation: pointer-based drag via `@neodrag/react` (no HTML5 drag quirks), plus the non-drag "Move to" menu as an accessible fallback; e2e drag coverage for REQ→ACT.
- **Reordering is shared global state** (one viewer's reorder is everyone's) → Accepted deliberately (OpenBoard parity, single team boards); documented in spec; lane-reorder requires read scope, no extra role. If noisy, a follow-up can add per-user order without changing the schema (add `board_position` override table) — noted, not built.
- **"Hidden done" count drift** between the two APP queries → Accept, the queries are indexed and consistent within one refetch cycle; the note says "at last refresh".
- **Migration on a live table** → one `ALTER TABLE ... ADD COLUMN` (fast, metadata-only in PG11+ for the add; the backfill UPDATE rewrites rows once) — run in a low-traffic window; migration is additive and reversible (`DROP COLUMN`).
- **Dual rendering paths for detail (page + inspector)** → single shared sections component; no duplicated JSX.
- **`assignedToIds` fan-out changes existing single-assignee callers' semantics slightly** (one call now writes N tickets) — that is exactly what the published contract and multi-assignee UI already assume; nothing else calls `createTask`.

## Migration Plan

1. Deploy migration `0011_*` (new column + backfill + triggers) with the backend release. Old frontend keeps working (column unread).
2. Deploy backend (schema + resolvers + fan-out). Contract-added fields are additive; old clients unaffected. Note: clients sending `assignedToId` now fail SDL validation — only the web app did, and this change updates it in the same release.
3. Deploy frontend (board default). Rollback = revert frontend; board column is inert otherwise.
4. Contract docs updated in the same change (`API_CONTACT_SPECIFICATION.md`, `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`).

## Open Questions

None blocking. (Lane labels in vi/en finalized during implementation via `next-intl` keys; done-window default set to 7 days and may be tuned.)
