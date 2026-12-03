# Design

## Context

Motivation and scope are in `proposal.md`. The facts that constrain the
approach, verified in the current code:

- Job tickets (`tasks`) carry the shared state vocabulary
  (`REQ/ACT/PEN/APP/REJ/CAN/OVERDUE`) and an approval flow driven by the
  approver-role list (`APPROVERS` in `backend/src/graphql/access.ts`), with
  `approveTask` writing the transition, the KPI events, the audit event and the
  notification in one place.
- The closest existing penalty feature is `assignPenaltyLeave`
  (`backend/src/domain/planning.ts`): a role-gated write that records an
  attendance row plus a `KPI_UNAPPROVED_LEAVE` (`-10`) score event inside one
  transaction, then an audit event and a notification. Its 100% wage deduction
  is recorded on the note and audit event because no payroll ledger exists —
  the precedent for how a money consequence is expressed in this data model.
- KPI scoring is data-driven: `kpi_point_rules` rows, `KPI_RULES` in
  `backend/src/domain/kpi.ts`, and `recomputeMonthlySummary`, which rebuilds
  `kpi_monthly_summaries` from the recorded events so identical events yield
  identical totals.
- Layers: `OPERATIONS` (role policy, server-side, per operation) and the
  `permissions`/`rolePermissions` matrix (data, adjustable through the RBAC
  panel) — the same two-layer pattern every operation follows today.
- Printing goes through `createPdf` + `persistArtifact` in
  `backend/src/reports/exports.ts` (`printKpiReport`, the A4 personal report),
  and file attachments upload through the multipart route in
  `backend/src/files/attachments.ts`, which is scoped to a task.
- The Performance app is one view (`performance-view.tsx`) with Personal and
  Audit tabs over a shared period selection.

## Goals / Non-Goals

**Goals:**

- A violation ticket that carries its own record, its higher-role confirmation,
  its A4 penalty document, and its performance effect — reusing the existing
  state vocabulary, KPI engine, PDF builder, audit/notification pipeline and
  RBAC matrix rather than inventing parallel machinery.
- Server-side enforcement of the filing scope and the approval order,
  independent of the client.
- Deterministic seeding and tests covering each filing role, each state, and
  the approval-order denials.

**Non-Goals:**

- No payroll ledger, payout or salary computation — the bonus-forfeited month
  is a recorded rating flag, not a pay run.
- No employee-facing violation notice screen (the employee sees the scoring
  consequence on their dashboard; a dedicated notice is a later change).
- No change to the Jobs ticket flow, the Planning approval board, or the
  existing audit tables' columns.
- No localization of the penalty document beyond English (explicitly required
  in English; the surrounding UI stays localized as usual).

## Decisions

**D1 — A new `violation_tickets` table, not the `tasks` table.** A violation
record has a different lifecycle from a job ticket: its actor chain is the
issuer-then-higher-role (not assignee-then-approver), it carries a printed
document and a province, and its outcome is a scoring event rather than work
progress. Reusing `tasks` would mix two meanings of "ticket" in one state
machine and entangle the schedule, completion-request and import surfaces.
*Alternative rejected:* a `taskType`-style flag on `tasks` — the state
machine, the code generator, the import and the audit trails would all have to
learn the distinction.

**D2 — The shared ticket codes, plus one violation-specific `DRAFT`.** The
repo rule is to preserve the shared tokens verbatim; leave requests'
`PENDING/APPROVED/REJECTED` belong to the leave flow. A violation therefore
starts `DRAFT` (the state in which its penalty document is printed, signed and
attached), then walks the shared codes: `REQ` (submitted, awaiting a higher
role), `APP` (confirmed) or `REJ` (rejected), with `CAN` reserved for
withdrawal. `DRAFT` is the one state that is not a shared code, and it exists
because the penalty document must exist before the request does (D12).

**D3 — One-step approval by any strictly-higher role; `SUPER_ADMIN`
self-confirms.** The order `SUPER_ADMIN > HR_MANAGER > DEPT_HEAD` is a total
order, so "strictly above" is checkable from the two role codes alone, and each
requirement the user stated falls out: a `DEPT_HEAD`'s ticket is confirmed by
either higher role, an `HR_MANAGER`'s only by `SUPER_ADMIN`, and a
`SUPER_ADMIN`'s at creation. *Alternative rejected:* a sequential two-step
chain for `DEPT_HEAD` tickets — the user named either higher role as sufficient,
and a chain would add a state and a queue for no stated requirement.

**D4 — One new seeded KPI rule, `KPI_VIOLATION_TICKET`, recorded on
confirmation.** The deduction is a row in `kpi_point_rules` (seeded at the
same `-10` the attendance penalty uses) plus a `KPI_RULES` entry, recorded by
`recordKpiEvent` in the violation's month — the month being penalized, not the
approval month. The violation's month is the ticket's creation month: the
penalty document is dated at creation, so the deduction and the document agree
on which month is at stake. *Alternative rejected:* an issuer-entered point value per
ticket — it would make the score non-reproducible from the fixed rule set,
which the `core/kpi-scoring` capability requires.

**D5 — `bonus_forfeited` is derived and persisted on
`kpi_monthly_summaries`.** `recomputeMonthlySummary` sets it true when the
month's events include a confirmed violation, so the flag is reproducible
exactly like every other summary column, and the dashboard and the printed
report read one stored value. *Alternative rejected:* deriving at read time in
each surface — the dashboard, the print and any future export would each
re-implement the rule and could diverge; a payroll table does not exist and
building one is out of scope (the `assignPenaltyLeave` precedent).

**D6 — The surface is a third tab in the Performance app.** The user placed
the feature at Performance, and its outcome is a performance effect; the
Planning approval board stays about work (`PEN` reports, extensions, penalty
leave). The tab hosts the list, the filing form, the review actions and the
print/upload entry points, gated by the two role helpers beside
`canAssignPenaltyLeave` in `frontend/src/lib/mes/queries/access.ts`.

**D7 — Two permission codes enter the seeded matrix; the server keeps the
role gate.** `performance.violation.create` and `performance.violation.approve`
are seeded like every other code so the RBAC panel can grant or revoke them,
while `OPERATIONS` carries the hard per-operation role policy and the
department-scope check (an `assertUserInScope`-style guard like
`assignPenaltyLeave` uses). This is exactly the established two-layer pattern —
no operation's server behavior changes when the matrix is edited today, and
this feature keeps that contract rather than silently diverging.

**D8 — The penalty document is generated by the existing PDF builder, in
English.** `printViolationTicket` builds an A4 page through `createPdf` and
persists it through `persistArtifact`, so it downloads like every other print.
Signature lines are printed for both parties; the wet signatures happen on
paper, which is why the signed scan can be uploaded back as evidence.

**D9 — The signed document uploads through the existing attachment route,
extended with a `VIOLATION_TICKET` owner.** The route's authorize-then-store
shape and per-file validation are reused; only the owner type and its scope
check are added. The attachment is evidence, not an approval gate: storage is
optional in a deployment (the route answers 503 without S3 configured), so
confirmation never waits on a file.

**D11 — Three parts on one surface.** The user's workflow is three distinct
jobs on the same records: produce the document and send the request, decide the
requests that arrive, and read what was decided. They are three sections of the
one tab (nested tabs, create first) rather than three routes or three apps,
because they share the tickets read, the role gate and the print action, and
because a reviewer is usually also a filer — one screen with three sections
keeps that person in one place.

**D12 — The request may not be sent without the completed document's image.**
Filing names only the penalized employee and creates a `DRAFT`; the draft's
penalty document is downloaded and printed for the employee to fill in by hand;
the submission is a separate operation (`submitViolationTicket`) that the server
refuses while the ticket carries no *image* attachment. The rule is enforced
where it can be tested without a browser — the mutation — and mirrored in the
UI by not offering the submission until an image is attached. *Alternative
rejected:* collecting the province/reason/consequences/commitment as form
fields — the requirement is that the penalized employee writes them on the
paper, so the system has no values to store; keeping the columns would leave
four always-empty fields in the record.

**D13 — The four written fields are not columns.** `province`, `reason`,
`consequences` and `commitment` live on the paper only, so the table carries
them as printed blank lines and the image is the evidence. The submission's
attachment check accepts image MIME types only, which also keeps the review
queue honest: a reviewer decides from a readable photograph, not an arbitrary
file.

**D14 — The image preview is the ticket attachment preview.** The repo already
ships `AttachmentPreview` (an authenticated same-origin dialog with the image,
video, audio and PDF cases and a download action), so the violation ticket
reuses it for its document image rather than growing a second preview.

## Risks / Trade-offs

- [A ticket confirmed twice would double the deduction] → the confirmation
  mutation only acts on `REQ`, inside one transaction with the KPI event, and
  answers `STATE_TRANSITION_INVALID` otherwise.
- [A draft submitted without its document would start a decision with no
  evidence] → `submitViolationTicket` requires an attached *image* and the
  document's own upload route is scoped to the ticket, so the chain
  draft → printed document → its image → request is enforced on the server.
- [The image upload depends on the object store being reachable] → the same is
  true of every task attachment in the repo; a deployment without storage
  cannot attach evidence, and the route reports `STORE_FAILED` per file rather
  than failing silently.
- [Revoking a permission in RBAC does not move the server gate] → the same is
  true of every operation today; the matrix is the documented, adjustable
  surface and the role policy stays the hard boundary (D7).
- [`bonus_forfeited` adds a column to the summary shape] → additive with a
  `false` default; existing audit-table columns and the personal score are
  unchanged, and the flag surfaces only where the requirement asks for it.
- [The confirmation chain trusts the issuer's declared department] → the
  department is read from the issuer's account server-side, not from the form,
  and the target employee is scope-checked against it.
- [Printing needs no storage, but the signed upload does] → the upload is
  optional evidence; a deployment without S3 still files, confirms and prints.
- [English-only document in a bilingual app] → an explicit requirement; the UI
  and the document's surrounding screens stay in the active locale.

## Migration Plan

1. Generate the Drizzle migrations: create `violation_tickets`, add
   `bonus_forfeited` to `kpi_monthly_summaries`, extend the attachments owner
   check with `VIOLATION_TICKET`, widen the violation state check to admit
   `DRAFT`, and drop the four hand-written fields the penalty document now
   collects on paper.
2. Seed: the `KPI_VIOLATION_TICKET` rule, the two permission codes and their
   grants, and demo tickets for each filing role and state, then recompute the
   affected summaries through the application's engine.
3. Rollback: the migration drops the table and the column; no existing table's
   rows or columns change meaning, so rollback is a clean revert.