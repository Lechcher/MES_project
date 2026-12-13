# Design

## Context

The change touches three layers that already exist: the Drizzle `user` table
(`backend/src/db/schema.ts`), the GraphQL inputs and domain service
(`backend/src/graphql/schema.ts`, `backend/src/domain/settings.ts`), and the
User Directory dialog (`frontend/src/components/settings/user-directory.tsx`
with `frontend/messages/{en,vi}.json`). Migrations live as versioned,
hand-authored SQL in `backend/drizzle/` applied by `bun run db:migrate`; the
reference schema `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` mirrors them for fresh
installs. Motivation is in `proposal.md`; the behavior contract is in the three
delta specs.

## Goals / Non-Goals

**Goals:**
- One enforced rule, defended at both layers: the API fails cleanly with a
  stable code, and the database refuses a departmentless row even for a direct
  write that bypasses the API.
- An existing deployment upgrades without manual SQL: the migration backfills
  departmentless accounts itself.
- The create/edit experience never offers a departmentless account again.

**Non-Goals:**
- Changing department-scope resolution logic in KPI/planning/performance — it
  keeps working unchanged and simply gains the guarantee it already assumed.
- Adding a department-delete mutation to the API (none exists today); the
  database constraint covers direct deletes.
- Changing the viewer-level display fallbacks in `app-nav` / `dashboard-view`
  (`viewer.department?.name ?? fallback`) — they stay as defensive rendering.

## Decisions

**1. Database is the final guard, not the only guard.**
`user.department_id` becomes `.notNull()` in Drizzle and `NOT NULL` in SQL;
`createUser`/`updateUser` keep validating and return `VALIDATION_FAILED` so the
UI shows a readable message instead of a raw constraint violation. A direct
SQL write still cannot produce a departmentless row.

**2. Foreign key changes from `ON DELETE SET NULL` to delete-restricted.**
With `NOT NULL`, `SET NULL` would turn every "department with members" delete
into a confusing not-null violation, and any action that removes the column
value contradicts the requirement. Alternatives considered:
- *Cascade users away with the department* — destructive, rejected.
- *Reassign members automatically* — silently moves people's scope, rejected.
Restricting the delete leaves the department and its members intact and names
the blocker as a foreign-key violation.

**3. `CreateUserInput.departmentId: ID!`; update keeps an optional field that
rejects explicit `null`.** Create is a full-input operation, so making the
field non-null is the honest contract (BREAKING, documented in the proposal).
Update is a partial-edit operation — requiring `departmentId` there would force
callers to resend it on every name change — so it stays omittable and the
domain layer rejects an explicit `null` or a value that would leave the account
departmentless.

**4. Backfill default = earliest-created department, else a placeholder.**
The migration assigns each departmentless account to the department with the
oldest creation (the seed's HQ department in practice); when the database has
no departments at all it creates one placeholder department (`code` unique,
`type = DEPARTMENT`) named "Unassigned". Alternatives considered:
- *Fail the migration and require manual fix* — blocks unattended upgrades, and
  the failure mode is exactly what this change removes.
- *Pick an arbitrary department by id order* — equivalent outcome, less
  predictable.
The migration emits a `NOTICE` per affected account so the operator can review
and reassign afterward through the normal UI.

**5. Frontend enforcement is form-level, not silent.** The department `<Select>`
loses its `NONE` item; submit is blocked with a required-field message naming
the department field; the `settings.users.noDepartment` key is removed from both
locale files and replaced by a required-field message key. Server refusals (a
stale dialog racing a matrix/org change) surface as the existing feedback line,
keeping the dialog and its data.

## Risks / Trade-offs

- *Wrong backfill target* → The migration NOTICEs every reassigned account and
  the deployment guide tells operators to review the org structure right after
  upgrading; reassigning a department is an ordinary edit action.
- *Placeholder department pollutes the org structure* → It is only created when
  a database has zero departments, where an administrator must create one
  anyway; it is a real, editable department afterwards, not a hidden row.
- *Breaking GraphQL contract for external clients* → The API is the project's
  own versioned endpoint with no external consumers; the stricter input fails
  fast at compile time for clients of the generated types.
- *Aggregate reads that previously tolerated a null department* → They keep
  tolerating it (`??` fallbacks remain); the constraint only shrinks the set of
  rows those fallbacks see.

## Migration Plan

1. Add `backend/drizzle/0015_require_user_department.sql` + its `meta/_journal.json`
   entry (idx 15), following the existing idempotent style
   (`IF EXISTS` guards, `--> statement-breakpoint`):
   a. `NOTICE`-list departmentless accounts for review.
   b. Backfill: assign them to the earliest-created department; if none exists,
      insert one placeholder department and assign to it.
   c. Swap the user→departments foreign key to delete-restricted and add
      `NOT NULL` on `department_id`.
2. Update `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` (user `department_id`
   becomes `NOT NULL`, delete-restricted) so fresh installs match.
3. Deploy order: migration first (it is compatible with the old code — the old
   code can still write a department, and `department_id` backfilled rows are
   valid), then backend (validation), then frontend (form contract).
4. Rollback: the repo's migrations are additive-only with no down-migration;
   rollback is a forward fix (reintroduce nullable + backfill-down) authored as
   a new migration if ever needed.

## Open Questions

(none — the backfill rule, the contract changes, and the FK action are decided
above and reflected in the specs.)