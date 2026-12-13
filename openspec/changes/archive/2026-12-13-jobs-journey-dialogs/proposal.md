# Proposal

## Why

The Jobs board's preview and the ticket detail page both carry too much dense,
duplicated history surface. On `/jobs`, the inspector panel that opens beside the
board renders the whole ticket detail — four summary cards, every ledger table,
and the full lifecycle action set — which turns a queue-scanning screen into a
second detail page. On `/jobs/tasks/<id>`, the ticket's history is scattered over
five stacked sections (lifecycle actions, journey, progress log,
state-transition history, requests, attachments) even though a reviewer usually
asks one question at one point in time: *what happened between this work stage
and the previous one?*

OpenBoard's task panel — the reference this app's board already follows — keeps
the preview minimal and defers depth to a focused dialog.

## What Changes

- **Board preview becomes a dialog.** Selecting a card on the board opens a
  compact shadcn dialog with the minimum identity of the ticket (title, state
  badge, priority, progress, assignee, deadline) plus a link to the full detail
  page. The right-docked inspector panel (with its Details/History tabs and full
  detail body) is removed. Lifecycle actions live on the full page; the board
  keeps drag-and-drop for state transitions.
- **Ticket detail consolidates its history into the journey.** The detail page
  keeps the header, badge row, the four summary cards, the facts row,
  description, and the lifecycle action section. The separate Progress log,
  State-transition history, Requests, and Attachments sections are removed from
  the page body.
- **Each journey row opens a bento dialog.** The journey list becomes the single
  history surface on the page; each row shows its existing summary (state badge,
  title, scope, requester, decider, decision reason, attachments) and opens a
  dialog laid out as a bento grid: the entry's decision block, then the
  state-transition history, requests (extension / late submission), progress
  log, and attachments that belong to that entry's stage window.
- **Stage-window association, computed client-side.** State transitions, progress
  logs, and requests are ticket-level rows today; the client groups them into a
  stage window: an entry's dialog shows the rows created from the previous
  entry's submission up to this entry's submission (creation time), with rows
  before the first entry folded into the first entry and rows after the last
  entry into the last. No schema, contract, or API change — the detail query
  already returns every row.
- **Attachments keep the documented preview behavior inside the dialog**:
  image/video/audio/PDF preview through the authenticated file route in a popup,
  every other format as an icon + name + size card with a download action.

This supersedes the inspector-panel behavior introduced by the (un-archived)
`refactor-jobs-board` change once both changes are archived.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `frontend/jobs`: the board's ticket preview becomes a minimum-information
  dialog linking to the detail page; ticket detail consolidates its history into
  the journey list, where each entry opens a bento dialog carrying that stage's
  state transitions, requests, progress log and attachments, associated by
  stage window.

## Impact

- `frontend/src/components/jobs/`: `task-inspector.tsx` replaced by
  `task-preview-dialog.tsx`; `ticket-detail-sections.tsx` shrinks to the summary
  sections; `task-journey.tsx` gains row dialogs; new `journey-entry-dialog.tsx`
  and a pure `journey-window.ts` grouping helper with unit tests; `jobs-view.tsx`
  opens the dialog instead of the inspector; `task-detail-view.tsx` drops the
  four history sections.
- i18n: new keys under `jobs.board` / `jobs.journeyDialog` in `messages/en.json`
  and `messages/vi.json` (locale-parity test enforces both).
- Tests: `board.spec.ts` updated (dialog instead of inspector); new unit tests
  for the window grouping; an e2e that opens a journey dialog and asserts the
  windowed sections.
- No backend, schema, migration, or API-contract change.