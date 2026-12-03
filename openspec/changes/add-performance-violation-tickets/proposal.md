# Proposal

## Why

Managers can penalize attendance (`UAL`/`USL`, HR and Super Admin only) but
have no way to record a **disciplinary violation against an employee**: there is
no violation record, no approval chain above the issuer, no penalty document,
and no link from a violation to the employee's performance score. A Department
Head who catches a serious breach today has nothing to file it on, and nothing
forces a second pair of eyes on the penalty.

## What Changes

- **Violation tickets in the Performance app**, in three parts:
  **create the penalty document and submit the penalty request** (filing names
  only the penalized employee; the document is downloaded and printed for that
  employee to fill in by hand, and the request may only be sent once an image
  of the completed document is attached to it), **review the penalty
  requests**, and **read the penalty history**. `DEPT_HEAD`, `HR_MANAGER` and
  `SUPER_ADMIN` file; a `DEPT_HEAD` may only name employees of their own
  department.
- **A higher role must confirm the penalty.** A request filed by a `DEPT_HEAD`
  needs an `HR_MANAGER` or `SUPER_ADMIN` approval; one filed by an
  `HR_MANAGER` needs `SUPER_ADMIN`; one filed by `SUPER_ADMIN` is approved
  immediately when submitted. Approval is one step by any strictly-higher role,
  enforced on the server.
- **A printable penalty document.** Each ticket generates an A4 penalty
  document (English) headed by the Socialist Republic of Vietnam, its national
  motto, and the chosen province/city, dated at creation, naming the penalized
  employee (name + code), the issuer (name + code), the reason, the
  consequences, the non-repetition commitment, and signature blocks for both
  parties. The signed document can be uploaded back to the ticket as evidence.
- **The penalty lands on performance.** An approved ticket records a new KPI
  deduction rule's score event for the employee and marks that month's rating
  **bonus-forfeited** — the month carries no salary bonus. The flag is derived
  by the monthly summary recompute, so it stays reproducible.
- **RBAC-adjustable.** Two new permission codes
  (`performance.violation.create`, `performance.violation.approve`) enter the
  seeded role-permission matrix so the RBAC panel can grant or revoke them.

**BREAKING** (additive API contract): the GraphQL surface gains a
`ViolationTicket` type and five operations
(`violationTickets`, `createViolationTicket`, `approveViolationTicket`,
`rejectViolationTicket`, `printViolationTicket`), the permission matrix gains
two codes, and `kpi_point_rules` gains one rule. No existing operation,
enumeration, or column changes meaning.

## Capabilities

### New Capabilities

(none — the behavior belongs to the existing Performance, authorization,
scoring and persistence capabilities.)

### Modified Capabilities

- `core/authorization`: who may file a violation ticket, who may approve one,
  and the department scope a `DEPT_HEAD` is confined to.
- `core/kpi-scoring`: the violation deduction rule and the bonus-forfeited
  month it produces.
- `frontend/performance`: the violation-ticket surface of the Performance app —
  the list, the filing form, the review actions, and the print entry point,
  each gated by role.
- `backend/persistence`: the violation-ticket record, its state constraint,
  its signed-document attachment, and the seeded rule, permission codes and
  demo rows.
- `backend/graphql-api`: the five violation-ticket operations on the versioned
  endpoint.

## Impact

- `backend/src/db/schema.ts` + a new migration: `violation_tickets` table,
  `kpi_monthly_summaries.bonus_forfeited`, `attachments.owner_type` gains
  `VIOLATION_TICKET`.
- `backend/src/domain/violations.ts` (new): create / approve / reject /
  read / print, with audit events and notifications beside the existing
  `assignPenaltyLeave` pattern.
- `backend/src/domain/kpi.ts`, `backend/src/db/enums.ts`: the
  `KPI_VIOLATION_TICKET` rule and the derived bonus-forfeited flag.
- `backend/src/graphql/access.ts`, `resolvers/performance.ts`,
  `graphql/schema.ts`, `resolvers/reports.ts`: operations, policy, contract.
- `backend/src/files/attachments.ts`: the upload route accepts a
  violation-ticket owner beside the task owner.
- `frontend/src/components/performance/`: a violation tab inside the existing
  Performance view, with the filing form, review queue and print button;
  `queries/access.ts` gains the two role helpers; `messages/{en,vi}.json` gain
  the keys.
- `API_CONTACT_SPECIFICATION.md` §6.3 and `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`
  carry the contract and schema rows.
- No new dependencies; the PDF uses the existing pdf-lib builder.