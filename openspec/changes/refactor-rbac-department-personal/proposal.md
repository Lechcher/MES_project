# Proposal

## Why

RBAC is a wall of checkboxes: one table of every permission code against every role, read by scanning hundreds of cells, changed one Grant/Revoke at a time. It also has nowhere to configure a department. Departments are dynamic data (`departments`, `DEPARTMENT | DIVISION`, with a parent and manager), yet permissions reach a person only through a role; giving "this department" an extra capability means creating a role and assigning it to each member. Individual overrides exist but hide behind a dialog opened from the User Directory, not beside the department that person belongs to.

## What Changes

- **Department permission settings become real and persisted**: a new `department_permissions` table, a department list/read/update operation, and a layer in the effective permission set (`roles → department → personal`, with a personal deny always winning).
- **RBAC splits into two sections, Department and Personal**, each a searchable grid of cards — department (name, type, member count, granted count), person (name, user code, department, roles, override count) — with a detail dialog per card.
- **Grant/Revoke gives way to Apply**: a dialog edits a working set with module-grouped checkboxes (department) or a tri-state inherited/allow/deny list plus role assignment (personal), and one **Apply** writes the whole set at once. The per-row buttons and the separate confirm step go away.
- **Roles stay as the base layer**, viewed and edited from the person's dialog (`Base` block: held roles, their permission sets, role create/edit/delete) instead of a global matrix.
- The matrix table, its per-module bulk actions, and the search-across-columns behaviour are removed; the RBAC page's audit trail, self-lockout guard, and live refresh stay.
- GraphQL gains department RBAC read/update operations and the two grid feeds; the API contract and permission catalog documentation follow.

## Capabilities

### New Capabilities

- (none)

### Modified Capabilities

- `core/authorization`: the effective set gains the department layer, with the documented precedence and the department's own reach.
- `frontend/settings`: the RBAC view becomes the Department/Personal grids with dialogs and Apply; custom-role and per-user override requirements move into the person dialog.
- `backend/graphql-api`: RBAC management operations gain the department settings and the two grid feeds.
- `backend/persistence`: department permission grants are persisted per department and permission, cascading from both.

## Impact

- Schema + migration (`department_permissions`), generated through the project's `db:generate` flow.
- `backend/src/auth/index.ts` (effective set), `backend/src/graphql/access.ts` (scope fallback), `backend/src/domain/settings.ts` (department read/update, self-lockout, audit), `backend/src/graphql/{schema,resolvers,shapes}.ts`, permission/catalog docs.
- `frontend/src/components/settings/rbac.tsx` and its helpers, a new department dialog, an evolved person dialog, queries/types, `messages/en.json` + `vi.json`.
- Tests: backend authorization/domain/contract tests, frontend unit tests for the grid/dialog helpers, and the Playwright RBAC spec (rewritten around the grids, dialogs, and Apply).
- No breaking API removal: existing role, permission, and per-user operations keep working.
