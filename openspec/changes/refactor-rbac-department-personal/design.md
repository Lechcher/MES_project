# Design

## Context

**Where RBAC lives today.** `frontend/src/components/settings/rbac.tsx` (752 lines) renders one table: every permission code grouped by module as rows, the roles as columns, a checkbox per cell, per-module bulk Grant/Revoke behind a confirm dialog, a custom-role dialog, and a per-user override dialog (`user-permissions-dialog.tsx`) that is also opened from the User Directory. `rbac-matrix.ts` holds the helpers (`groupByModule`, `filterPermissions`, `bulkResult`, `toggleOverride`).

**What the backend stores.** `roles`, `permissions`, `role_permissions`, `user_roles`, and `user_permissions` (one `GRANT` or `DENY` per user and permission). There is no department-level grant table.

**How the effective set is built.** `loadViewer` in `backend/src/auth/index.ts` reads the held roles and their granted codes, then applies the viewer's `GRANT` rows (add) and `DENY` rows (remove), and hands the result to the context as `viewer.permissions` with `viewer.roleGrants`. `resolveScope` (`backend/src/graphql/access.ts`) derives reach from the roles whose grants carry the operation's code; a capability that arrived only as an override falls back to the operation's broadest documented scope. `authorize` gates on the code, then on the scope.

**Where departments come from.** `departments` is ordinary dynamic data (`DEPARTMENT | DIVISION`, parent, manager, `is_active`, soft delete) managed in Org Structure; `user.department_id` is a required FK. Nothing in RBAC references it.

**Existing guards.** `writeRolePermissions`/`viewerWouldLoseRbac` and `updateUserPermissions` refuse changes that would strip the acting administrator's own `settings.rbac.manage`, recomputed from the full matrix; every write records a `settings` audit event.

The user resolved the four open choices: department grants are persisted and inherited; roles stay as a base layer edited from the person's dialog; the person dialog manages roles **and** overrides; Apply saves the whole set.

## Goals / Non-Goals

**Goals:**

- A department's permission set is real, persisted, editable by an administrator, and effective for its members without a deployment.
- RBAC reads as two browsable sections (Department, Personal) — a grid of cards and a detail dialog — instead of a matrix.
- One Apply per dialog writes the whole working set; no per-row Grant/Revoke and no second confirmation step.
- Roles remain the base layer: visible per person, editable from the same dialog.
- Every change stays audited, live-published, and self-lockout-safe across all three layers.

**Non-Goals:**

- No department-level data-scope field: reach is derived (see D3).
- No change to how Org Structure creates or edits departments.
- No new permission codes: the catalog is unchanged.
- No removal of the existing GraphQL role, permission, or per-user operations — the UI stops using some of them, the contract keeps them (the contract diff notes the additions only).

## Decisions

### D1 — Department permissions are a grant-only set, replaced as a whole

New table `department_permissions (id, department_id → departments ON DELETE CASCADE, permission_id → permissions ON DELETE CASCADE, granted_at)` with `UNIQUE (department_id, permission_id)` and an index on `permission_id`, mirroring `role_permissions`. A department therefore holds a set, not a set of allow/deny overrides.

Why grant-only: a department is a *base* layer like a role, and "Apply replaces the set" is the semantics a role editor already has. Removal of a capability a role hands out stays with the person's `DENY`, which is already modelled and tested. The trade-off — an administrator cannot strip a role-granted code from a whole department in one action — is accepted and stated in the UI copy ("Personal deny removes it for one person").

Data scope is not stored per department: the layer grants capabilities, not a new reach model (D3).

### D2 — Three layers, most specific last

The effective set becomes:

```
role grants
  ∪ department grants            (the viewer's own department)
  + personal GRANTs
  − personal DENYs               (always last, always wins)
```

`loadViewer` reads the viewer's `department_id`, joins `department_permissions` for it, and folds those codes in between the role grants and the personal overrides. The same merge exists in `listUserPermissions` (the surface's own read of a person) and in `viewerWouldLoseRbac`, so the UI's "effective" listing and the server's decision cannot diverge.

A personal `DENY` still removes a code the department grants — the scenario the user asked for — and a personal `GRANT` still adds a code the department withholds. Nothing applies across departments: the join is keyed by the caller's own department id.

### D3 — A department-sourced capability acts at department reach

`resolveScope` keeps deriving reach from role grants first. When no held role carries the operation's code, the capability arrived through the department layer or a personal override; the two are distinguishable because the viewer now carries `departmentGrants: ReadonlySet<string>` beside `roleGrants`.

- capability only through the **department** → `DEPARTMENT_ONLY` when the operation's scope map supports it; otherwise the operation's broadest documented scope (a company-wide read has no narrower documented reach).
- capability only through a **personal grant** → today's behaviour (broadest documented scope), unchanged.

Alternative considered: reuse the override branch for both and give department grants the broadest scope. Rejected — it would let one department's grant read every department's records, which is not what "settings for this department" should mean.

### D4 — Two sections, cards, dialogs, one Apply

`RbacPanel` becomes a section switch (Department | Personal) over two grids:

- **Department** card: name, `Department`/`Division` badge, code, member count, granted count. Data: one new query (`rbacDepartments`) returning every department with the two counts, so the grid is one round trip.
- **Personal** card: full name, user code, department name, held role codes, override count. Data: one new query (`rbacPeople`) over the same filters the user directory uses (search, department), paged like `users`.

Both grids support search; the person grid adds a department filter. Cards are buttons that open a `Dialog` (shadcn `Dialog`, already used across settings).

Dialog contents:

| Dialog | Body | Footer |
| --- | --- | --- |
| Department | Module-grouped permission checklist; each row shows the code, its description, and whether the state comes from this department or not | `Cancel`, `Apply` (disabled until dirty) |
| Personal | **Roles** block: held roles with edit; `New role`. **Permissions** block: every catalog code grouped by module with three states — `Inherited` (from role/department), `Allow`, `Deny` | `Cancel`, `Apply` (disabled until dirty) |

Apply sends the whole working set in one mutation. On success the dialog closes, the grid refreshes from the live area `users`, and a toast reports the outcome; on failure the dialog stays open with the server's reason (the existing error-text helper). The separate `pending → confirm` state in today's panel is deleted: Apply *is* the confirmation.

Module grouping, the code+description row, and the counts reuse `groupByModule` from `rbac-matrix.ts`; `filterPermissions`, `bulkResult`, and the matrix-only helpers go away with the table.

### D5 — Roles are the base layer inside the person dialog

The person dialog lists the roles the person holds with their granted counts, plus a `New role` action; selecting a role opens the existing create/edit form (name, description, data scope, permission set) in a nested dialog, and custom roles carry a delete action with the existing safeguards. This preserves every capability the matrix had (create/edit/delete, per-role permission set) without a global table, and answers "why does this person have this permission" from one place.

The User Directory keeps its existing per-user permission entry as-is — the same dialog component, now also the RBAC Personal editor — so no capability is lost there.

### D6 — Self-lockout guard spans all three layers

The guard recomputes the actor's effective set through `roles ∪ department ∪ personal` before writing:

- role edit: today's check, with the department layer added to the recomputation;
- person edit: refuse a personal deny of `settings.rbac.manage` on oneself (today's check), and refuse an Apply that would drop the actor's last source of it;
- department edit: refuse when the actor belongs to that department and the new set removes `settings.rbac.manage` while no role or personal grant keeps it.

Each refusal is a `RULE_VIOLATION` with an explanation, and the stored sets stay unchanged.

### D7 — GraphQL surface

Reads:

- `rbacDepartments: [RbacDepartment!]!` — every department with `memberCount` and `grantedCount`.
- `rbacPeople(filter, offset, limit): RbacPersonConnection!` — name, user code, department, `roleCodes`, `overrideCount`.
- `departmentPermissions(departmentId: ID!): DepartmentPermissions!` — `departmentId`, `codes`, and the resolved `effective`/`memberCount` for context.

Writes:

- `updateDepartmentPermissions(input: { departmentId, codes }): DepartmentPermissions!` — declarative replace, `NOT_FOUND` for an unknown department, `VALIDATION_FAILED` for an unknown code, `RULE_VIOLATION` for the self-lockout, one audit entry, one live change on `users`.

`userPermissions` and `updateUserPermissions` keep their shape; the person dialog now sends roles and overrides in one save, so `updateUserPermissions` gains an optional `roleCodes` field written in the same transaction (assign/unassign), refused when it would remove a person's last role. Existing callers that omit it are unaffected.

Every new operation is registered in `OPERATIONS` under the `settings.rbac.manage` permission and in `MUTATION_AREAS` on the `shoptify`-style change-area map (`users`), so the audit and live paths are the same ones the current RBAC writes use.

### D8 — Tests pin the behaviour, not the layout

- Backend: persistence test for the new table (unique pair, cascade from department and permission); `loadViewer` merge unit test (role ∪ department ± personal); `resolveScope` test for department-only reach; self-lockout test per layer; contract test for the three new operations and their failure codes (unknown department, unknown code, refusal for a non-technical caller).
- Frontend unit: card view-model/progress helpers (`departmentCard`, `personCard`, tri-state derivation) — the dialog's state machine tested without a browser.
- Playwright (`settings/rbac-matrix.spec.ts` rewritten as `rbac-settings.spec.ts`): the two grids render; a department's set is applied and one member's protected call changes while another department's does not; a person's deny lifts one account; a custom role created from the person dialog grants its members the code — the same effects today's spec asserts, driven through the new surface.

## Risks / Trade-offs

- **A department grant widens access silently** → The card shows the granted count, the audit entry records old/new codes, and the operation is restricted to RBAC-manage holders. The seeded department sets stay empty, so nothing changes for existing data until an administrator applies one.
- **Removing the matrix makes "which roles have this code" harder to answer** → The person dialog's role block answers it per person, and the permission rows show the inherited state per module. A cross-role view can come back as a filter later; it is not in this change.
- **Grant-only departments cannot strip a role code** → Accepted in D1; a personal deny covers the individual case. If a department-wide deny is needed later, it is an additive table column, not a redesign.
- **Big UI replacement in one change** → The effects are asserted end-to-end (member gains/loses a capability) rather than by asserting table cells, so a layout change cannot pass while enforcement breaks.
- **`updateUserPermissions` grows a `roleCodes` field** → Optional and additive; the current dialog and tests keep working until the new dialog sends it.

## Migration Plan

1. Generate the migration with `cd backend && bun run db:generate`, review the SQL (table, unique index, two cascading FKs, permission index), then `bun run db:migrate`.
2. No backfill: existing databases start with no department grants, so every viewer's effective set is unchanged until an administrator applies one.
3. Rollback: drop the table and revert the code; role and personal data are untouched by the change.
