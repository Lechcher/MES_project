# Design

## Context

See `proposal.md` for motivation. The state this design builds on:

- `backend/src/graphql/access.ts` holds `OPERATIONS`: every policy is a hardcoded
  role list plus a per-role scope map, and `authorize()` matches
  `viewer.roleCodes` against it. The DB matrix (`roles`, `permissions`,
  `role_permissions`, `user_roles`) is managed by Settings but never read at
  request time, so the screens' promises ("adjustable in the RBAC matrix") are
  only UI-level today.
- The viewer (`backend/src/auth/index.ts` → `loadViewer`) resolves
  `roleCodes` through `user_roles` — already many-to-many, so a user can hold
  several roles; the loader is the natural place to resolve the effective set.
- The catalog is 24 codes (no `bug-reports.*`, no `shoptify.*` codes seeded;
  `bug-reports.*` codes are already named by the specs). `RoleCode` is a TS
  union of the five system codes (`backend/src/db/enums.ts`); migrations live
  in `backend/drizzle/` (latest `0013`); seed is `backend/src/db/seed.ts`;
  mutation → live-area mapping is the guarded central table
  `backend/src/graphql/change-areas.ts`.
- Frontend gating is role-coded in `frontend/src/lib/mes/navigation.ts`
  (`settingsMenusFor`), and `frontend/src/components/settings/rbac.tsx` renders
  the checkbox matrix.

## Goals / Non-Goals

**Goals:**
- One enforcement path: effective permission set = role grants + user grants
  − user denies, resolved per request and reused by menus, screens, and the
  server.
- Custom roles and per-user overrides as first-class, audited data.
- A management surface that shows the whole truth (matrix, roles, overrides)
  and prevents self-lockout.

**Non-Goals:**
- Data scopes do not become per-operation data; they stay role-derived (see
  Decision 3). No department/team delegation.
- Existing permission codes are not renamed or re-scoped; only additions.
- Session-only/self-service operations (login, viewer, own password/email
  change, own Telegram link, own inbox) stay session-gated and get no code.

## Decisions

### 1. Effective permission set is resolved once per request
`loadViewer` extends the viewer with `permissions: ReadonlySet<string>` —
union of `role_permissions` over the viewer's roles, plus rows in the new
`user_permissions` with effect `GRANT`, minus rows with effect `DENY` (deny
wins). The set is computed with the same per-request memo cache the context
already provides (`cached()` keyed by `"permissions:<userId>"`), so
`authorize()` stays O(1) and the bounded-query requirement holds.
*Alternative:* resolve inside `authorize()` per call — rejected: hundreds of
operations per request would each re-query.

### 2. Every protected operation declares exactly one permission code
`OperationPolicy` gains `permission: string` and `authorize()` checks
`viewer.permissions.has(policy.permission)`, denying with `FORBIDDEN`
(carrying `requiredPermission` in the error extensions, replacing
`requiredRoles`). The ~100 operations map onto an extended catalog; gaps found
while mapping (bug reports, commerce, bot settings) become new codes rather
than role lists. Scope maps stay keyed by the five system role codes.
*Alternative:* keep role lists as a fallback for unmapped operations —
rejected: the matrix would still be partly fiction, and the coverage test
would never force the mapping to be finished.

### 3. Scopes stay role-derived, with an explicit resolution rule
For an operation: if any held role is listed in the policy's scope map, the
effective scope is the **broadest** among them (single-role callers — every
documented account — behave exactly as today; replaces today's order-dependent
first-match). If the permission is held only through a per-user override, the
scope is the operation's default privileged scope (the broadest its policy
defines) — a grant that could not act would be hollow, and the override is an
explicit, audited single-account decision. A custom role carries its own
selected data scope (system role scopes stay in code, unchanged by data).
*Alternative:* narrowest-among-roles — rejected: it would silently narrow
today's multi-role holders and make custom roles useless; fully data-driven
scopes — rejected as out of scope (Non-Goals).

### 4. Custom roles: two new columns, a loosened code type
`roles` gains `is_system` (seeded `TRUE` for the five; refuse edit/delete of
system rows in the domain) and `data_scope` (one of the four scope codes,
default `PERSONAL`; meaningful for custom roles). `RoleCode` stays a union of
the five system codes for the code paths that legitimately enumerate them
(`access.ts` scope maps, Telegram role menus); new role rows travel as
`string` codes (`RoleRef`). The UI creates roles with code/name/description/
scope/permissions; the domain rejects duplicate codes and unknown permissions
(`VALIDATION_FAILED`).

### 5. Per-user overrides: declarative set, one row per (user, permission)
New table `user_permissions` (`user_id`, `permission_id`, `effect` ∈
`GRANT|DENY`, `set_by`, timestamps, unique on `(user_id, permission_id)`).
The API is declarative —
`updateUserPermissions(input: { userId, grants: [code!], denies: [code!] })`
replaces the whole override set in one transaction, mirroring the existing
`updateRolePermissions` pattern, so the UI edits a working set and saves once.
Cascades: user deletion removes their overrides; permission deletion is
refused (or cascades overrides — refuse at the API level since permissions are
catalog rows).

### 6. Reviewed default matrix
The seed keeps the 24 codes (unchanged semantics) and adds the missing ones;
defaults are re-derived from documented behavior, fixing the drift:
- `bug-reports.report.create` → every role; `bug-reports.review.read` /
  `.claim` / `.resolve` → technical roles (matches the spec's existing
  "RBAC revokes" scenarios).
- `shoptify.*` codes (store management, orders, products, customers, payouts,
  automation, OAuth connect, exports) → technical roles, matching the enforced
  behavior the commerce requirement already documents.
- `settings.telegram.manage` (bot settings/models/link management) → technical
  roles, split from `settings.webhook.manage` so the bot surface is grantable
  on its own.
- `jobs.ticket.cancel` → granted to `EMPLOYEE` (cancel is documented as an
  own-task action for every role), closing the code-vs-matrix drift.
- Audit actions `role.create`, `role.update`, `role.delete`,
  `user.permissions.update` join the existing `role.permissions.update`.

### 7. Protection rules (domain-enforced, tested directly)
- No actor may remove their own last path to RBAC management: revoking
  `settings.rbac.manage` from every role the actor holds, or denying it to
  themselves, is refused.
- A role that is any user's sole role cannot be deleted; system roles cannot
  be deleted or renamed.
- These run in `backend/src/domain/settings.ts` beside the existing guards
  (the "you cannot change your own roles" guard is the same shape).

### 8. Frontend: one data source, rebuilt surfaces
The viewer query returns effective permission codes; `navigation.ts` derives
app-launcher/nav/Settings-menu visibility from them (seeded defaults preserved
— see spec scenarios). `rbac.tsx` becomes a matrix table (shadcn table,
per-module groups, search/filter, granted counts, bulk grant/revoke,
confirm-before-change), a custom-roles section (create/edit/delete with a
scope selector), and a per-user override editor opened from the user
directory (effective-set list with grant/deny toggles over role-derived
permissions). New mutations register in `MUTATION_AREAS` (`users` area) so
other admin sessions follow live.

## Risks / Trade-offs

- **[Enforcement flip changes live behavior]** A seeded default that was
  wrong silently starts denying (or allowing) real operations → Mitigation:
  the reviewed matrix is re-derived from documented behavior and pinned by the
  existing end-to-end role scenarios (technical apps denied to HR, schedule
  write rules, commerce gating), which run against the new enforcement path.
- **[Multi-role viewers get broader scope]** (Decision 3's broadest rule) →
  accepted: today's first-match is order-dependent and untested for
  multi-role accounts; broadest is deterministic and matches union semantics.
- **[Override elevates reach for one account]** (Decision 3's override rule)
  → accepted, audit + deny-wins keep it accountable; the UI shows effective
  scope implications before saving.
- **[Catalog mapping is mechanical but wide]** (~100 operations) → Mitigation:
  map per module in separate tasks, keep the coverage test that fails on an
  unmapped operation as the progress signal.
- **[Seed review drifts from behavior again]** → Mitigation: a test asserts
  every seeded default matches the documented per-module role table in
  `SYSTEM_PROCESS_FLOW-en.md`, and matrix enforcement is proven by API tests,
  not code reading.

## Migration Plan

1. Migration `0014_user_permission_overrides.sql`: `user_permissions` table,
  `roles.is_system` + `roles.data_scope` (backfill the five system rows as
  `is_system = TRUE`, `data_scope = NULL`).
2. Update `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` (tables, new codes,
  reviewed defaults) and `backend/src/db/seed.ts` to match.
3. Enforcement flip lands behind the mapping tasks: each module's operations
  are switched to permission gating with its own coverage test, so a failure
  points at one module, not the whole surface.
4. Rollback: the migration is additive; reverting the enforcement change
  restores role-list policies (both policy shapes exist during the module
  tasks, with the role list kept until its module's mapping is verified).

## Open Questions

- Exact code names for the new `shoptify.*` / `bug-reports.*` catalog entries
  (granularity: one code per operation family vs per operation) — decided
  while mapping each module; does not change requirements.