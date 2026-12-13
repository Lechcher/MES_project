# Design

## Context

`nextTaskCode` (`backend/src/domain/tasks.ts`) computes the monthly sequence
from `COUNT(*)` of rows sharing the month prefix. Four sites consume a code per
insert: the per-assignee loop and the auto-fork loop in `createTask`
(`tasks.ts`), `duplicateTask` (`domain/schedule.ts`), and the report-file import
loop (`reports/schedule.ts`, inside a transaction). The unique index on
`tasks.task_code` is the only backstop today, and a collision surfaces to the
caller as a raw unique violation. See proposal.md — Why.

## Goals / Non-Goals

**Goals:**

- Derive the sequence from the month's highest stored code, so the count of
  rows no longer influences numbering.
- Keep allocation correct across live and soft-deleted rows without a schema
  change or a migration.
- Turn a lost race into a retry instead of a caller-visible failure.

**Non-Goals:**

- Changing the code's shape, its month prefix, or the unique index.
- Reusing freed numbers in a different order, or renumbering existing rows.
- Serializing concurrent creations with locks or a counter table.

## Decisions

### D1: Highest stored code + 1, parsed in JavaScript

`nextTaskCode` reads the month's maximum code — `SELECT taskCode ... WHERE
taskCode LIKE 'T<YYYYMM>%' ORDER BY length(taskCode) DESC, taskCode DESC LIMIT
1` — and returns `<prefix>-<maxSequence + 1>`, parsing the numeric suffix in
JavaScript. The row set deliberately includes soft-deleted tickets: their
codes still occupy the unique index, so they must not be reissued. Hard-deleted
rows are physically gone and may free a number, which the spec allows only for
the top of the sequence.

Alternatives considered:

- **Keep `COUNT(*)` and repair the database** — rejected: the drift recurs with
  every hard delete, and operators must renumber by hand again.
- **A Postgres sequence keyed by month** — rejected: needs a schema object per
  month (or a trigger), i.e. a migration, and changes the code shape.
- **A counter table row holding the last sequence** — rejected: an extra table
  and migration for behavior the max query already answers.
- **Plain `ORDER BY taskCode DESC LIMIT 1`** — rejected: lexicographic order
  breaks past 9999 (`T202612-10000` sorts before `T202612-9999`), so the
  `length` term is required for the comparison to stay numeric.

### D2: Retry at the insert boundary, not in the allocator

The allocator cannot retry: it does not insert. A small helper performs
"compute code → insert → on unique violation, recompute and retry", bounded to
a few attempts (three), and is used by the three non-transactional sites
(`createTask`'s two loops, `duplicateTask`).

Alternatives considered:

- **Retry inside the allocator** — rejected: it has no insert to retry.
- **Advisory lock around compute+insert** — rejected: session-scoped locks
  complicate the request lifecycle for a window that D1 already closes to
  same-month concurrent creations.
- **No retry at all** — rejected: two simultaneous creations can still read the
  same maximum, and one caller would see a raw 23505.

### D3: The report-file import keeps its single allocation per row

`reports/schedule.ts` allocates inside one database transaction. After a unique
violation a Postgres transaction stays aborted, so retrying inside it is not
possible; the import loop keeps one allocation per row and an aborted import
fails as a whole. The window is small (admin-only, low concurrency) and the
import is a single user action, not a background loop.

### D4: Codes stay 4 digits until the sequence exceeds 9999

`padStart(4, "0")` keeps today's shape; past 9999 the suffix simply grows a
digit, which the `length` term in D1's ordering handles.

## Risks / Trade-offs

- **The `length`-first ordering needs an index-friendly predicate** → the
  `LIKE 'T<YYYYMM>%'` predicate already narrows to one month's rows; the
  existing month prefix keeps the set small, so a sort in memory is fine at
  current volumes.
- **Retry masks a deeper allocation bug** → each retry is a fresh max query, so
  a persistent failure still surfaces after the bounded attempts; a counter in
  tests asserts the first attempt normally suffices.
- **A freed top number can be reissued** → allowed explicitly by the spec; it
  preserves the audit trail (soft-deleted rows are never renumbered) while
  keeping the allocator simple.

## Migration Plan

- Pure code change in `backend/src`; no migration, no backfill, no GraphQL
  contract change.
- Deploy: the backend restarts with the new allocator; existing codes are
  untouched and the next creation continues above the stored maximum.
- Rollback: revert the commit — the allocator returns to count-based, which
  remains correct for any database whose counts still match their maxima.