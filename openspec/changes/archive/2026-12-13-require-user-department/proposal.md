# Proposal

## Why

Today a user account can exist with no department: `CreateUserInput.departmentId`
is optional, the User Directory create/edit dialog offers a "No department"
option, and the `user.department_id` column is nullable. That state breaks every
department-scoped rule the system depends on — a `DEPT_HEAD`'s audit and calendar
scope, leave assignment, KPI department reporting — because scope resolution has
to tolerate a departmentless account.

Making a department mandatory for every user removes that grey area: scope
resolvers, org filters, and audit semantics can rely on the department always
being present.

## What Changes

- User create and update operations SHALL require a valid department:
  - `CreateUserInput.departmentId` becomes `ID!` and the operation fails with
    `VALIDATION_FAILED` when it is missing or names an unknown department.
  - `UpdateUserInput` rejects an explicit `null` department and rejects an edit
    that would leave the target user without a department, with the same error
    code. An omitted field keeps the current department (unchanged behavior).
- The database enforces the rule: `user.department_id` becomes `NOT NULL`, and
  the foreign key changes from `ON DELETE SET NULL` to delete-restricted, so a
  department that still holds members cannot be deleted (an existing users set
  blocks the delete instead of silently nulling them).
- A new versioned migration backfills every existing departmentless user into a
  documented default department (earliest-created department; a placeholder
  "Unassigned" department is created only when the database has none), then adds
  the `NOT NULL` constraint and swaps the foreign-key action.
- The User Directory create/edit dialog drops the "No department" option; the
  department select becomes a required field with a validation message, and the
  create/edit submissions are blocked client-side until a department is chosen.
  The locale files drop the now-unused `settings.users.noDepartment` key and add
  the required-field message.
- **BREAKING**: the GraphQL contract changes (`CreateUserInput.departmentId` is
  non-null) and existing rows without a department are backfilled by the
  migration — deployments with departmentless accounts must review the backfill
  target before applying.

## Capabilities

### New Capabilities
(none)

### Modified Capabilities
- `frontend/settings`: the User Directory requirement — create/edit SHALL require
  a department (no "No department" option, required-field validation), plus a new
  requirement for mandatory department at account administration.
- `backend/graphql-api`: new requirements — user create requires a department;
  user update cannot clear the department; both fail with `VALIDATION_FAILED`.
- `backend/persistence`: new requirement — every user row carries a department
  (`NOT NULL`, delete-restricted foreign key) and the migration backfills
  existing departmentless accounts.

## Impact

- `backend/src/db/schema.ts` — `user.departmentId` `.notNull()`, foreign-key
  action changed off `set null`.
- `backend/src/graphql/schema.ts` — `CreateUserInput.departmentId: ID!`.
- `backend/src/domain/settings.ts` — `createUser` / `updateUser` validation.
- `backend/drizzle/0015_*.sql` + `meta/_journal.json` — new migration
  (backfill + constraint), idempotent per the existing migration style.
- `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` — reference schema `department_id`
  becomes `NOT NULL` with a restricted delete.
- `frontend/src/components/settings/user-directory.tsx` — remove the `NONE`
  select item, add required-field validation.
- `frontend/messages/en.json` + `vi.json` — drop `settings.users.noDepartment`,
  add the required-field message key.
- Backend tests in `backend/src/domain/settings.test.ts` and any GraphQL
  resolver tests covering user create/update fixtures.