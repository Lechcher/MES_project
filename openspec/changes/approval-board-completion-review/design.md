# Design

## Context

The work-approval queue in `frontend/src/components/planning/approval-board.tsx`
lists `PEN` tickets with `TASKS_QUERY` (`TaskSummary` shape) and decides them
through the direct `APPROVE_TASK_MUTATION` / `RETURN_TASK_MUTATION`. The ticket
detail page decides the same ticket through `TaskCompletionReview` →
`REVIEW_TASK_COMPLETION_REQUEST_MUTATION` when the ticket's `journey` holds an
entry in `PEN`. The GraphQL `Task` type already exposes `journey:
[TaskCompletionRequest!]!`, and the shape layer primes `journey` per page when
a list query selects it (`backend/src/graphql/shapes.ts`), so no backend change
is needed for the board to see the pending request. The review component reads
only `request.id`, `request.state` and `request.task.id`.

## Goals / Non-Goals

**Goals:**

- One decision flow: a ticket decided from the board takes the same path as
  the same ticket decided from its detail page.
- Zero backend change: no schema, contract, migration, or permission touch.
- The legacy `PEN` path (no completion request) keeps working unchanged.

**Non-Goals:**

- Changing the detail page, the Jobs board, or the review component's dialog
  behavior.
- Backfilling the already-dangling completion requests of tickets approved
  from the board before this change (data repair is a separate concern).
- Changing which roles see the queue (server scoping already covers this).

## Decisions

### D1 — The pending request is derived client-side from a projected journey

The work queue selects, per ticket, only what the routing and the row need:
`journey { id state scope title task { id taskCode } }`. The pending request is
the journey entry with `state === "PEN"` — the same rule the detail page uses
(`task-actions.tsx`). A tiny pure helper (`pendingCompletionRequest(entries)`)
keeps the rule in one place and unit-testable, mirroring the `journey-window.ts`
precedent.

*Alternative considered:* a dedicated server field such as
`pendingCompletionRequest` on `Task`. Rejected: it widens the API contract for
one screen's need, while the projection reuses an existing field.

### D2 — Route by request presence; reuse the existing review component

When a row's ticket has a pending request, the row renders the existing
`TaskCompletionReview` (compact) — Approve decides `APPROVED`, Return opens its
reason dialog with the optional required-fix upload and decides `REJECTED`.
When there is none, the row keeps today's direct Approve/Return buttons and
messages. The `request` prop of `TaskCompletionReview` widens from
`TaskCompletionRequest` to the structural minimum it reads (`id`, `state`,
`task.id`), a `Pick`-based type; every current caller passes a full entry and
stays assignable.

*Alternative considered:* calling `approveTask` and letting the domain resolve
the pending request. Rejected: `approveTask` deliberately does not touch
completion requests, and fixing that in the domain would silently rewrite the
legacy path's behavior for every caller.

### D3 — The row names the stage being decided

Each row with a pending request shows the request's scope label
(`labels.completionScope`) and title, so a reviewer deciding twenty rows can
see which stage each decision closes. Tickets without a pending request render
exactly as today.

### D4 — Feedback and refresh stay as they are

Approve/Return successes keep the existing inline feedback and `refreshWork()`
refetch of the three board queries; the messages remain accurate (the KPI
effects are the same, now awarded by the review). New keys only where new text
is genuinely needed (the pending-stage caption), added to `en` and `vi` to
preserve locale parity.

### D5 — Orders of magnitude: no scope or permission change

The queue remains server-scoped per role (`tasks` operation with `APP_SCOPE`):
a `DEPT_HEAD` still sees only their department's rows and decides only those.
Nothing in this change touches `access.ts`, the seed matrix, or the API
contract's role lists.

## Risks / Trade-offs

- [Selection weight] Selecting `journey` for up to 100 rows adds one batched
  query per page (the shape layer's per-page priming) → Mitigation: the
  projection is minimal (five scalar-ish fields plus the task key); the existing
  priming means a single `WHERE taskId IN (...)` per page, not per row.
- [Widened prop type] A structural-minimum prop could let a future caller pass
  an object without the fields the component reads → Mitigation: the type
  names exactly the fields read (`id`, `state`, `task.id`), and TypeScript
  rejects anything thinner.
- [Two paths in one row] A reviewer could see different buttons per row and be
  unsure why → Mitigation: the pending rows are visibly labeled with the stage
  scope and title, and both paths produce the same outcome language.
- [Legacy data] Tickets already decided through the old path keep their
  dangling `PEN` completion request → Mitigation: accepted for this change; a
  data repair, if wanted, is its own change with its own migration story.

## Migration Plan

Frontend-only deploy; no migration, no rollback beyond reverting the commit.
The two decision paths coexist so a partial rollout (old cached bundle) still
decides tickets correctly, just through the legacy path.

## Open Questions

None.