# Tasks

## 1. Schema, migration, and reviewed seed

- [x] 1.1 Add the `user_permissions` table (user id, permission id, effect `GRANT`/`DENY`, set-by, timestamps, unique per user+permission, cascade from user) and the `roles.is_system` + `roles.data_scope` columns to `backend/src/db/schema.ts`; verify `bunx tsc --noEmit` passes in `backend/`.
- [x] 1.2 Write the versioned migration in `backend/drizzle/` (`0014_*`) that creates the table, adds the two columns (system rows backfilled `is_system = TRUE`), and is idempotent per the migration-set requirement; verify `backend` migrate tests pass (`bun test src/db/migrate.test.ts`).
- [x] 1.3 Extend the reference schema `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` with the new table and columns; verify the file still parses and its seed sections match the migration.
- [x] 1.4 Add the missing catalog codes to the schema doc and seed (`bug-reports.report.create`, `bug-reports.review.read`, `bug-reports.review.claim`, `bug-reports.review.resolve`, the `shoptify.*` family, `settings.telegram.manage`) without renaming existing codes; verify `bun test src/db/seed.test.ts` passes and a fresh seed lists every role with a non-empty permission set.
- [x] 1.5 Apply the reviewed default matrix in the seed: `jobs.ticket.cancel` to `EMPLOYEE`, bug-report codes per Decision 6, shoptify and telegram codes to the technical roles, all other defaults unchanged; verify a seed test asserts each role's effective set matches the documented per-module role table in `SYSTEM_PROCESS_FLOW-en.md` (grep-checked by the test's expectations, not by reading files).

## 2. Permission catalog and enforcement mapping

- [x] 2.1 Add `permission` to `OperationPolicy` in `backend/src/graphql/access.ts` and map every operation except the session-only/self-service carve-out (login, viewer, own password/email change, own Telegram link, own inbox) to exactly one catalog code, module by module (jobs, planning, performance, settings, audit-log, bug-reports, shoptify, print/export); verify a new coverage test in `backend/src/graphql/authorization.test.ts` fails when any policy lacks a code.
- [x] 2.2 Change `authorize()` to deny with `FORBIDDEN` when the viewer's effective permission set lacks the policy's code (error extensions carry `requiredPermission`); verify the existing per-operation authorization tests pass unchanged (role defaults preserved) plus new tests for grant/revoke behavior.
- [x] 2.3 Keep the policy scope maps for the five system roles and add the scope resolution rule (broadest among listed held roles; operation's default privileged scope for override-held capabilities); verify unit tests for both branches in `backend/src/graphql/authorization.test.ts`.

## 3. Effective permissions on the viewer

- [x] 3.1 Extend `loadViewer` (`backend/src/auth/index.ts`) to resolve the viewer's effective permission codes (role grants + user grants − user denies) through the per-request memo cache; verify `backend/src/auth/auth.test.ts` covers precedence (deny wins, grant adds, role-only unchanged).
- [x] 3.2 Expose `permissionCodes` on the viewer GraphQL type in `backend/src/graphql/schema.ts` and the viewer resolver; verify a resolver test asserts the returned set equals the enforced set for the same viewer.
- [x] 3.3 Update the viewer-context type (`ViewerContext.viewer`) and every construction site to carry the set; verify `bun test` passes across `backend/src` with no other behavior change.

## 4. Role and override domain logic

- [x] 4.1 Implement custom-role create/update/delete in `backend/src/domain/settings.ts` (code uniqueness, permission validation, system roles immutable, cascade of role-permission rows, sole-role delete refusal); verify `backend/src/domain/settings.test.ts` covers each guard and the cascade.
- [x] 4.2 Implement per-user override read/write (declarative grants+denies set, replace in one transaction, unknown code → `VALIDATION_FAILED`, set-by recorded); verify domain tests cover replace semantics, precedence in the effective-set helper, and self-lockout refusal (denying oneself the RBAC-manage code or removing one's last role).
- [x] 4.3 Add audit actions `role.create`, `role.update`, `role.delete`, `user.permissions.update` beside the existing `role.permissions.update`, each writing before/after values; verify domain tests assert the audit rows and their old/new payloads.

## 5. GraphQL operations

- [x] 5.1 Add the documented Settings & IAM operations to `backend/src/graphql/schema.ts` — `createRole`, `updateRole`, `deleteRole`, `userPermissions` (effective set with role grants and overrides), `updateUserPermissions` — and extend `roles` with member counts; verify the schema shape tests pass.
- [x] 5.2 Wire the resolvers in `backend/src/graphql/resolvers/settings.ts` (RBAC-manage gating, validation, domain calls) and register every new mutation in `backend/src/graphql/change-areas.ts` with the `users` area; verify the change-areas coverage test passes and the live bus test sees the `users` publication.
- [x] 5.3 Verify end-to-end enforcement through the API: a matrix revoke and a per-user override change the next operation's outcome without a redeploy; verify with resolver/integration tests in `backend/src/graphql/` (`bun test` green).

## 6. Frontend data and permission-driven gating

- [x] 6.1 Add the new operations and types to `frontend/src/lib/mes/queries/settings.ts` (role CRUD, user permissions read/update, viewer `permissionCodes`) and update the session viewer type; verify frontend unit tests for the queries module pass (`bun test src/`).
- [x] 6.2 Derive app-launcher, top-navigation, and Settings-menu visibility from effective permissions in `frontend/src/lib/mes/navigation.ts`, preserving the seeded defaults from the spec scenarios; verify `frontend/src/lib/mes/navigation.test.ts` and `tab-navigation.test.ts` cover each scenario (HR users-only, admin full menus, override-elevated menu, custom-role Audit Log entry).
- [x] 6.3 Make settings menus and app headers hide surfaces the effective set lacks instead of role-name checks; verify the navigation unit tests plus a Playwright spot check (`./node_modules/.bin/playwright test tests/tests/settings --project=chromium`) stay green.

## 7. RBAC management surface

- [x] 7.1 Rebuild `frontend/src/components/settings/rbac.tsx` as the matrix table: roles × permissions grouped by module, code + description rows, granted counts, search/filter, per-role and per-module bulk grant/revoke with confirmation, audit feedback; verify component tests render the table, counts, and confirm step, and a Playwright spec exercises bulk grant/revoke.
- [x] 7.2 Add the custom-roles section (create/edit/delete with name, description, data-scope selector, permission set) with system roles shown delete-protected; verify the UI tests cover the protected delete attempt and the create flow writing through the API.
- [x] 7.3 Add the per-user override editor opened from the user directory (effective-set list with role-derived grants marked, grant/deny toggles, self-lockout refusal surfaced); verify UI tests plus a Playwright spec where an admin grants an employee the bug-report review permission and that employee's account gains the surface while another employee's does not.
- [x] 7.4 Add the locale messages for the new surface (en + vi) and run `bun run lint` / `bunx tsc --noEmit` in `frontend/`; verify both are clean.

## 8. Documentation

- [x] 8.1 Update `API_CONTACT_SPECIFICATION.md` (Settings & IAM operations, viewer permissions, matrix semantics) to match the implemented schema; verify every documented operation name exists in `backend/src/graphql/schema.ts` (grep-checked).
- [x] 8.2 Update `SYSTEM_ARCHITECTURE.md` (§8/§9.1 authorization: matrix-driven decisions, overrides, custom roles) and the RBAC section of `SYSTEM_PROCESS_FLOW-en.md`; verify the updated sections match the spec deltas (`openspec show core/authorization --type spec`).
- [x] 8.3 Record the reviewed default matrix as a table in `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` comments and note it in `backend/TEST_ACCOUNTS.md`; verify the documented table matches the seed's output.

## 9. Full verification

- [x] 9.1 Run the backend suite (`cd backend && bun test`) and frontend unit suite (`cd frontend && bun test src/`); verify all pass.
- [x] 9.2 Run the full Playwright suite (`cd frontend && ./node_modules/.bin/playwright test --project=chromium --project=firefox`) with exactly one backend on :3001; verify no regressions in the role-based scenarios (technical apps denied to HR, schedule write rules, commerce gating) and the new RBAC specs.
- [x] 9.3 Run `bunx biome check` at the root, `bunx tsc --noEmit` in `frontend/`, and `openspec validate update-rbac-settings --strict`; verify all clean.
- [x] 9.4 Run `graphify update .` after the code and test changes; verify the graph rebuild reports the changed files.

## Workflow follow-up

- Archive the change after review, and verify the archived spec merged into `core/authorization`, `frontend/settings`, `frontend/app-shell`, `backend/persistence`, and `backend/graphql-api`.
- Re-check the archived main specs for leftover placeholders (`TBD ... Update Purpose after archive`) — none expected, since no new capability was introduced.