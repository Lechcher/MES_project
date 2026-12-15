# Tasks

## 1. Persist department grants

- [x] 1.1 Add `departmentPermissions` to `backend/src/db/schema.ts`: `id`, `department_id` FK → `departments` ON DELETE CASCADE, `permission_id` FK → `permissions` ON DELETE CASCADE, `granted_at`, `UNIQUE (department_id, permission_id)`, index on `permission_id`. Verify: `cd backend && bunx tsc --noEmit` reports no error in `db/schema.ts`.
- [x] 1.2 Generate and apply the migration (`bun run db:generate`, review the SQL, `bun run db:migrate` against the development database). Verify: `\d department_permissions` in `mes-dev-postgres` shows both foreign keys with `ON DELETE CASCADE` and the unique pair index.
- [x] 1.3 Cover the table's behaviour in a persistence test: the same pair stored twice is refused, deleting a department removes its grants, deleting a permission removes its grants. Verify: the new test passes and the raw cascade cases fail if a cascade clause is dropped.

## 2. Resolve the three-layer effective set

- [x] 2.1 Extend the viewer in `backend/src/auth/index.ts` (`loadViewer`) with `departmentGrants`, folding the caller's `department_permissions` codes in after the role grants and before the personal overrides; carry the field through `backend/src/graphql/context.ts` and the test viewer builders. Verify: a unit test asserts the merge for role-only, department-added, department+personal-deny, and personal-grant-restores cases.
- [x] 2.2 Teach `resolveScope` in `backend/src/graphql/access.ts` that a capability held only through the department layer acts at `DEPARTMENT_ONLY` (falling back to the operation's broadest documented scope when the policy has no such reach), leaving the personal-grant branch unchanged. Verify: tests cover a department-sourced read returning only the caller's department records and a personal-granted read keeping its previous reach.
- [x] 2.3 Recompute the self-lockout guard through all three layers: `viewerWouldLoseRbac` includes the department grants, and a new guard refuses a department set that would strip `settings.rbac.manage` from an actor who belongs to it with no other source. Verify: one test per layer asserts `RULE_VIOLATION` and an unchanged stored set.
- [x] 2.4 Mirror the merge in `listUserPermissions` so the surface's `effective` for a person equals what the server enforces. Verify: a test compares `listUserPermissions(userId).effective` with the codes `loadViewer` resolves for the same account.

## 3. Domain and GraphQL surface

- [x] 3.1 Add the department operations to `backend/src/domain/settings.ts`: read one department's granted codes and replace them declaratively, refusing an unknown department with `NOT_FOUND`, an unknown code with `VALIDATION_FAILED`, a self-lockout with `RULE_VIOLATION`, and recording a `settings` audit entry plus a live change on `users`. Verify: `cd backend && bun test src/domain/settings.test.ts` passes with the new cases.
- [x] 3.2 Expose the operations in `backend/src/graphql/schema.ts` and resolvers: `rbacDepartments`, `rbacPeople(filter, offset, limit)`, `departmentPermissions(departmentId)`, `updateDepartmentPermissions(input)`; add the optional `roleCodes` to `updateUserPermissions` so roles and overrides are written together (refusing the removal of a person's last role). Register every operation in `OPERATIONS` (`settings.rbac.manage`) and the mutation change areas. Verify: `cd backend && bun test src/graphql/schema.test.ts` passes, including `FORBIDDEN` for a non-technical caller and `NOT_FOUND` for an unknown department.
- [x] 3.3 Update `API_CONTACT_SPECIFICATION.md` and the permission/catalog documentation with the new operations, the `roleCodes` field, and the department layer. Verify: `cd backend && bun run contract:diff` (or the documented contract check) reports only the described additions.

## 4. Frontend data layer

- [x] 4.1 Add the queries, mutation, and types the two grids and dialogs need (`RBAC_DEPARTMENTS_QUERY`, `RBAC_PEOPLE_QUERY`, `DEPARTMENT_PERMISSIONS_QUERY`, `UPDATE_DEPARTMENT_PERMISSIONS_MUTATION`, the extended user-permission mutation, `RbacDepartment`/`RbacPerson`/`DepartmentPermissions` types). Verify: `cd frontend && npx tsc --noEmit` is clean and the queries match the schema field names.
- [x] 4.2 Add the `settings.rbac` message keys the new surface needs — section titles, card labels, dialog headings, the three permission states, Apply/Cancel, empty and failure states — in `en.json` and `vi.json`. Verify: both files parse, contain the same key set, and no component references a missing key.

## 5. Department section

- [x] 5.1 Build the Department grid: one card per department/division with name, type badge, code, member count, and granted count, a section search, loading/empty/error states, and a card that opens the detail dialog. Verify: a unit test covers the card view-model (counts, search matching by name and code) and the grid renders every seeded department.
- [x] 5.2 Build the department detail dialog: module-grouped permission rows with the code and description, the current set checked, a working-set state, and one `Apply` that is disabled until the set changes. Verify: a unit test covers the working-set reducer (toggle, reset on close, dirty flag) and a failed Apply keeps the dialog open with the server message.

## 6. Personal section

- [x] 6.1 Build the Personal grid: one card per person with name, user code, department, held roles, and override count, a search plus a department filter, and a card that opens the person dialog. Verify: a unit test covers the card view-model (role labels, override count, filter matching) and the grid pages through the seeded accounts.
- [x] 6.2 Build the person dialog: the roles block (held roles with counts, assign/remove, `New role`, role create/edit/delete with the existing safeguards) and the permission block with three states — inherited, allow, deny — derived from role grants, department grants, and the person's overrides; one `Apply` writes roles and overrides together. Verify: a unit test covers the tri-state derivation and the dirty/Apply rules; a manual run confirms a person's deny and role change land together.

## 7. Remove the matrix and prove the effects

- [x] 7.1 Delete the matrix table, the per-row Grant/Revoke and confirm flow, and the matrix-only helpers (`filterPermissions`, `bulkResult`), keeping `groupByModule` for the dialogs; route the User Directory's existing per-user action at the shared person dialog. Verify: `rg "rbac-matrix|bulkResult|filterPermissions" frontend/src` finds no dead reference and `bun test src/` passes with the updated unit tests.
- [x] 7.2 Rewrite `frontend/tests/tests/settings/rbac-matrix.spec.ts` as the RBAC settings spec over the new surface: both grids render, a department Apply changes one member's protected call and leaves another department unaffected, a person's deny lifts exactly one account, and a custom role created from the person dialog reaches its members. Verify: `cd frontend && bunx playwright test tests/tests/settings/rbac-settings.spec.ts --project=chromium` passes.
- [x] 7.3 Run the full checks: backend suite (baseline failures unchanged), `bun test src/` in the frontend, `tsc` in both packages, `bunx biome check` at the root, `openspec validate refactor-rbac-department-personal --strict`, and a `graphify update .` pass after the code lands. Verify: no new failure beyond the recorded environment baseline and a valid change.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied, syncing the four modified capabilities.
- Confirm the member-level effects (department gain/loss, personal deny, custom role) before archiving.
