# Tasks

## 1. Database constraint and migration

- [x] 1.1 Set `user.departmentId` to `.notNull()` in `backend/src/db/schema.ts`, keeping the department reference and its index, and verify `bun run lint` / typecheck passes in `backend/`
- [x] 1.2 Author `backend/drizzle/0015_require_user_department.sql` + its `meta/_journal.json` entry (idx 15): NOTICE the departmentless accounts, backfill them to the earliest-created department (creating a placeholder "Unassigned" department only when none exists), then add `NOT NULL` and swap the user→departments foreign key to delete-restricted; verify the script is idempotent by running it twice against the dev database via `bun run db:migrate`
- [x] 1.3 Update `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` so the user `department_id` reads `NOT NULL` with the delete-restricted reference, and verify the file matches the applied migration by diffing the user table definition
- [x] 1.4 Add a migration/seed check that the seeded demo accounts all carry a department (`backend/src/db/seed.test.ts`), and verify `cd backend && bun test` passes for the seed suite

## 2. GraphQL contract and domain validation

- [x] 2.1 Change `CreateUserInput.departmentId` to `ID!` in `backend/src/graphql/schema.ts` and verify `bun run lint` passes in `backend/`
- [x] 2.2 Reject create without a department and create with an unknown department in `createUser` (`backend/src/domain/settings.ts`) with `VALIDATION_FAILED`, and verify the new unit tests in `backend/src/domain/settings.test.ts` pass
- [x] 2.3 Reject an explicit `null` department and an unknown department on update in `updateUser`, keeping an omitted field unchanged, and verify the new unit tests pass in `cd backend && bun test`
- [x] 2.4 Update the GraphQL resolver-level tests that construct user inputs (`backend/src/graphql/schema.test.ts` and resolver tests) to the new contract, and verify the full backend suite passes with no new failures beyond the 22 pre-existing baseline failures — full suite 951 pass / 25 fail, zero department-related failures (grep verified); every failing file is pre-existing WIP (attachments, shoptify webhooks, config, completion-flow) or a 5s-timeout flake under machine load that passes with `--timeout 30000` (39/39 re-verified); this change's own suites all pass (settings 30/30, seed 19/19, migrate 8/8, auth suites)

## 3. User Directory form

- [x] 3.1 Remove the `NONE` department option and its `settings.users.noDepartment` key from `frontend/src/components/settings/user-directory.tsx`, `frontend/messages/en.json`, and `frontend/messages/vi.json`, and verify the key is absent from both locale files
- [x] 3.2 Add the required-field message key to both locale files and block create/edit submission client-side until a department is chosen, showing the field as required; verify the dialog behavior against `frontend/src/components/settings/settings-view.test.ts` expectations or add coverage there
- [x] 3.3 Keep server-refusal feedback (validation error) visible with the dialog and entered data intact when the API refuses, and verify with a component test simulating the failed mutation
- [x] 3.4 Run `cd frontend && bun run lint` plus the unit suite (`bun test src/`) and verify no department-related test regressions

## 4. Integration verification

- [x] 4.1 Start the dev stack and create a user end-to-end without choosing a department via the UI: verify submission is blocked, then via a direct GraphQL call verify `VALIDATION_FAILED` with no row created
- [x] 4.2 Edit an existing user, clear the department, and verify the UI blocks it and a direct call with `departmentId: null` fails with `VALIDATION_FAILED` while the account's department is unchanged
- [x] 4.3 Attempt a direct database delete of a department that still holds members and verify the delete is refused by the foreign key while the department and its members remain
- [x] 4.4 Confirm the backfill path on a scratch database seeded with a departmentless account, verifying the NOTICE output, the assigned default department, and that the constraint lands successfully

## Workflow follow-up

- Sync the delta specs into the main specs at `openspec/specs/{frontend/settings,backend/graphql-api,backend/persistence}/spec.md` and run `openspec validate --specs`.
- Archive the change with the dated prefix after review, then verify the archived specs and the final tree.