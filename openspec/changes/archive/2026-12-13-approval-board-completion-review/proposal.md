# Proposal

## Why

The Planning Approval Board decides `PEN` tickets through the direct
`approveTask` / `returnTask` operations — the pre-completion-request flow — while
the ticket detail page routes the same decision through
`reviewTaskCompletionRequest` whenever the ticket has a completion request
awaiting review. A reviewer who approves from the board therefore moves the
ticket to `APP` but leaves the ticket's completion request stuck in `PEN`: no
reviewer attribution, no decision reason, no required-fix files, and the
request's `MILESTONE` / `FULL_JOB` scope and declared progress are ignored. The
two surfaces also disagree — the detail page still shows the request as pending
after the board closed the ticket. Every approver role is affected, and the
board is the only bulk decision surface, so a `DEPT_HEAD` (department-scoped)
meets the divergence most often.

## What Changes

- The work-approval queue selects each listed ticket's `journey` alongside its
  summary fields, so the board can see whether a ticket has a completion
  request awaiting review.
- When a listed `PEN` ticket has a completion request awaiting review, Approve
  and Return decide that completion request through the same review surface the
  detail page uses: Approve → `APPROVED` (a `FULL_JOB` approval completes the
  ticket, a `MILESTONE` approval advances one stage), Return → `REJECTED` with
  a mandatory reason and optional required-fix files.
- When the ticket has no completion request awaiting review (a legacy `PEN`
  ticket, including the seeded ones), Approve and Return keep the direct
  approve/return operations unchanged as the fallback.
- Each work-queue row shows the pending request's scope and title, so the
  reviewer sees which stage they are deciding.
- No GraphQL schema, API contract, permission, or database change: the
  `journey` field, the review mutation and the role scoping already exist.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `frontend/planning`: the *Work approval queue applies KPI effects*
  requirement — its Approve/Return actions now decide a ticket's pending
  completion request through the completion-request review (with the direct
  approve/return kept for legacy `PEN` tickets), so the board and the ticket
  detail page take the same decision through one flow.

## Impact

- `frontend/src/components/planning/approval-board.tsx` — work-queue rows
  route the decision by the pending request; the existing review component is
  reused for the pending case.
- `frontend/src/lib/mes/queries/jobs.ts` — the work queue selects a projected
  `journey` (already resolved per page by the existing batch priming; no
  backend change).
- `frontend/src/lib/mes/queries/types.ts` — a local work-queue task type
  carrying the projected journey, mirroring the existing `ApprovalTask`
  pattern.
- `frontend/src/components/jobs/task-completion-review.tsx` — its `request`
  prop widens to the structural minimum the component reads (`id`, `state`,
  `task.id`); all current callers already satisfy it.
- `frontend/messages/en.json`, `frontend/messages/vi.json` — new keys for the
  pending-request row information, locale parity preserved.
- Tests — unit coverage for the pending-request selection helper and e2e for
  both decision paths on the board (a ticket with a pending request and a
  legacy `PEN` ticket).