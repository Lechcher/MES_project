# Design

## Context

See `proposal.md`. This is a frontend-only change: the detail query
(`TASK_QUERY` in `lib/mes/queries/jobs.ts`) already returns `journey`,
`stateTransitions`, `progressLogs`, `requests` and `attachments`, so every
association below is computed client-side from data the page already holds.

Current shape (built by `refactor-jobs-board`): `jobs-view.tsx` renders the board
and docks `task-inspector.tsx` (a ~400px aside with Details/History tabs that
re-render the whole `ticket-detail-sections.tsx`); `task-detail-view.tsx` stacks
summary cards, facts, description, actions, journey, progress log, transitions,
requests and attachments as page sections; `task-journey.tsx` renders the entry
rows with their attachment grids.

One defect surfaced while implementing this change and is fixed here: the board
fetched all four working lanes in a single query capped at 200 rows ordered by
board position ascending, so the **newest** cards — the highest positions — were
the ones silently cut off once a database passed 200 live work-lane tickets. The
board now fetches one query per lane (each capped at 100 rows of that lane) and
renders a per-lane "N more not shown" footer from that lane's `totalCount`, so a
lane never loses its newest cards and the cap stays visible.

## Goals / Non-Goals

**Goals:**
- Board preview = minimum-information dialog (shadcn `Dialog`), no history, no
  actions; full detail remains one click away.
- Detail page = summary + description + actions + one history surface (the
  journey list); every history row reachable through per-entry bento dialogs.
- Stage-window grouping that is pure and unit-tested.

**Non-Goals:**
- Backend/schema/contract changes (window association is client-side).
- Keyboard-shortcut parity, new filters, or changes to the lifecycle actions.
- Replacing the detail page itself with a dialog.

## Decisions

### D1 — Selection state stays in the URL; only the surface changes
`?task=<id>` remains the selection address (deep links, refresh, share). The
board currently branches on `isBoard && wide && selectedTaskId` to render the
inspector; that branch renders the dialog instead. On narrow viewports a card
still routes to `/jobs/tasks/<id>` (unchanged).

`TaskInspector` is removed rather than adapted: keeping two full-depth surfaces
(dialog + page) would duplicate the sections again. `ticket-detail-sections.tsx`
keeps only `TicketDetailsSections` (summary cards + facts + description);
`TicketHistorySections` is deleted along with the inspector.

### D2 — The preview dialog's minimum set
Title, `StateBadge`, priority label, `~%` progress, assignee name, deadline
(`fmt.date`), and a footer link "Open full page" → `/jobs/tasks/<id>`. Reuses
`TaskSummary` already in hand at the board (no second query). The dialog is a
thin shadcn `Dialog` wrapper — no tabs, no action buttons, no attachment list.

### D3 — Journey rows own the history; association by stage window
`journey-window.ts` (pure, beside `board-model.ts`) computes, for each entry,
four buckets from the ticket's ticket-level rows:

```
windowOf(entry, index) = [previousEntry.createdAt, entry.createdAt)
```

- rows with `createdAt` in `[prev.createdAt, this.createdAt)` → this entry;
- rows before the first entry's `createdAt` → the first entry;
- rows at/after the last entry's `createdAt` → the last entry;
- entries sorted oldest→newest as the page renders them, so the windows are
  contiguous and non-overlapping;
- each window is inclusive at its start and exclusive at its end, so a row
  created exactly at a submission opens the next stage's window and is never
  double-counted.

Rationale: a reviewer lands on an entry to see *what led to it* (progress logged,
extension granted, late submission explained, the accept transition) — not what
its approval caused, which is already on the row itself (state badge + decision
reason). The approval transition of entry N therefore appears in entry N+1's
dialog, which reads as "since the last stage was submitted". All comparisons use
`Date` parsing of ISO strings; a window is inclusive at its start and exclusive
at its end, so no row is ever counted twice.

Alternative considered: server-side association (link transitions/requests to
completion requests) — rejected: it needs schema + contract changes, and the
window rule answers the same question with data already fetched.

### D4 — Bento dialog composition
`journey-entry-dialog.tsx` renders one shadcn `Dialog` (max-width ≈ 900px) with a
responsive CSS grid (`grid-cols-1 md:grid-cols-2`) of cards:

| Cell | Content |
| --- | --- |
| header (full width) | state badge, scope, title, requester, decider, decision reason, entry time |
| transitions | the window's `stateTransitions` (table, same columns as the old page section) |
| requests | the window's `requests` (type, deadline, reason, status, inline review for approvers) |
| progress log | the window's `progressLogs` (table) |
| attachments (full width) | evidence vs decision files, via the existing `AttachmentList` |

Empty sections keep their existing empty-state line ("No transitions" etc.),
mirroring the page sections being replaced.

### D5 — Attachment preview reuse
`AttachmentList`/`attachment-preview.tsx` already implements the documented
behavior (image/video/audio/PDF inline dialog popup; other formats icon + name +
size + download) and is already covered by tests. The entry dialog embeds it
unchanged; no new preview code. The board preview dialog shows no attachments at
all (D2).

### D6 — i18n and locale parity
New keys live under `jobs.journeyDialog.*` (dialog title, section headings reuse
the existing `jobs.detail.*` names so the removed page sections' labels are
reused verbatim) and `jobs.board.preview*` for the dialog. `locale-parity.test.ts`
enforces en/vi parity; lane labels stay in `jobs.board.lane.*`.

### D7 — Tests
- Unit: `journey-window.test.ts` — boundary inclusivity, pre-first/post-last
  folding, no double counting, empty-window sections.
- E2E: `board.spec.ts` updated — card click opens the dialog (role `dialog`),
  the minimum fields are present, no action buttons, the full-page link opens
  `/jobs/tasks/<id>`; a journey-dialog test opens an entry and asserts the
  windowed sections (using a ticket driven through the completion-request flow
  the existing specs already build).

## Risks / Trade-offs

- **Window rule is heuristic.** A request created long before any stage (e.g. an
  extension granted during stage 1 of a 5-stage ticket) lands in the first
  entry's dialog, which can read oddly for long multi-day tickets. Mitigation:
  the rule is documented and the dialog's header states the window ("between
  <prev submission> and <this submission>"), so the grouping is transparent.
  → If this proves confusing, the follow-up is a server-side link (D3 alternative).
- **Dialog-heavy flow.** The detail page loses at-a-glance history; mitigations:
  the journey rows themselves carry state + decision + attachments, so scanning
  stays on the page, and the dialog is one click.
- **Inspector removal** reverts a behavior spec-ified by the un-archived
  `refactor-jobs-board`; both deltas archive in order, the later one wins for
  the same requirement names — recorded in the proposal.

## Migration Plan

Frontend-only deploy: the dialog replaces the inspector render branch; the
detail page sections are removed in the same commit so no half-state ships.
Rollback = revert the commit (no data or API surface involved).

## Open Questions

None blocking.