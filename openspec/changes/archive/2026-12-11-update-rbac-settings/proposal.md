# Proposal

## Why

The Settings RBAC screen manages a permission matrix that the runtime never reads:
authorization is decided by hardcoded role lists in `backend/src/graphql/access.ts`, so
revoking a permission in Settings changes nothing until a deployment, and the catalog
itself has drifted from the enforced behavior (e.g. `cancelTask` is `ALL_ROLES` in code
but `EMPLOYEE` has no `jobs.ticket.cancel` grant; `bug-reports` and `shoptify` have no
permission codes at all). There is also no way to grant or deny an individual user a
permission outside their role, and roles cannot be added beyond the five fixed codes.
This change makes the permission matrix the single source of truth for authorization,
completes the catalog, reviews the seeded defaults, adds custom roles and per-user
overrides, and rebuilds the management surface around it.

## What Changes

- **BREAKING — authorization becomes data-driven.** Every operation gains a permission
  code; the server resolves the viewer's *effective permission set* per request —
  permissions from all held roles, plus per-user grants, minus per-user denies
  (deny wins) — and `authorize()` checks that set instead of hardcoded role lists.
  Data scopes stay role-derived: scope follows the viewer's roles (custom roles
  default to the narrowest scope, `PERSONAL`), so catalog changes never widen reach.
- **Permission catalog completed and reviewed.** The catalog grows so every documented
  operation across the seven modules (`jobs`, `planning`, `performance`, `settings`,
  `audit-log`, `shoptify`, `bug-reports`) maps to exactly one permission code; the
  existing 24 codes are kept and extended, not renamed. The five roles' seeded default
  grants are re-derived from the documented behavior (fixing the drift above), and the
  seed becomes the reviewed default matrix.
- **Custom roles.** Settings can create, edit, and delete roles beyond the five system
  codes; the role code stops being a fixed TypeScript union. The five system roles
  stay in place and cannot be deleted (their permissions remain matrix-editable).
- **Per-user permission overrides.** A new `user_permissions` table records a grant or
  deny per (user, permission); overrides are managed from Settings beside the user
  directory and take precedence over every role grant. The effective set is exposed to
  the client so menus follow it.
- **Management surface rebuilt.** The RBAC view becomes a roles × permissions matrix
  table grouped by module, with search/filter, granted counts, bulk grant/revoke per
  role or per module, a confirmation step before each change, a custom-roles section,
  and a per-user override editor.
- **Protection rules.** Self-lockout is prevented: no actor may revoke or deny their
  own RBAC-management permission or remove their own last role; a role cannot be
  deleted while it is a user's only role; system roles are delete-protected.
- **Audit and live updates.** Every matrix, role, and override change writes an audit
  entry with before/after values (extending the existing `role.permissions.update`
  action with `role.create`, `role.update`, `role.delete`, `user.permissions.update`)
  and publishes a live change so other admin sessions refresh.
- **Documentation.** `API_CONTACT_SPECIFICATION.md`, `SYSTEM_ARCHITECTURE.md`
  (authorization section), and the affected OpenSpec specs are updated to describe the
  matrix-driven model.

## Capabilities

### New Capabilities
<!-- none: the role/permission model, its storage, its management surface, and its
     enforcement all extend existing capabilities -->

### Modified Capabilities
- `core/authorization`: authorization evaluation reads the permission matrix plus
  per-user overrides instead of hardcoded role lists; role asymmetries become seeded
  matrix defaults; custom roles and user overrides participate in decisions; the
  already-promised "matrix is data, not code paths" behavior becomes enforced.
- `frontend/settings`: the RBAC view requirement is replaced by the matrix-table
  surface with custom roles and per-user overrides; Settings menu visibility follows
  the viewer's effective permissions rather than fixed role lists.
- `frontend/app-shell`: dashboard launcher and top-navigation visibility are granted by
  the permission matrix (per-app module access) instead of hardcoded role lists.
- `backend/persistence`: the durable-record set gains user permission overrides and
  custom (non-system) roles, with a versioned migration and reviewed seed defaults.
- `backend/graphql-api`: the Settings & IAM surface gains the documented role
  management and user-override operations, and the viewer exposes effective
  permissions.

## Impact

- **Backend authorization**: `backend/src/graphql/access.ts` (operation policies gain
  permission codes), `backend/src/auth/index.ts` (`loadViewer` resolves the effective
  permission set, cached per request), `backend/src/db/enums.ts` (`RoleCode` union),
  GraphQL execution context.
- **Backend settings**: `backend/src/domain/settings.ts`,
  `backend/src/graphql/resolvers/settings.ts`, `backend/src/graphql/schema.ts`,
  audit action codes; new unit/resolver tests beside them.
- **Database**: `backend/src/db/schema.ts` (new tables),
  a new migration in `backend/drizzle/` (`0014_*`),
  `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` (+ reviewed seed), test fixtures.
- **Frontend**: `frontend/src/components/settings/rbac.tsx` (rebuilt), Settings tab
  surface and user-directory override editor, `frontend/src/lib/mes/navigation.ts`
  (permission-driven gating), session/viewer query, `frontend/src/lib/mes/queries/`
  (new operations), i18n messages.
- **Docs**: `API_CONTACT_SPECIFICATION.md` (Settings & IAM operations, RBAC matrix),
  `SYSTEM_ARCHITECTURE.md` §8/§9.1, `SYSTEM_PROCESS_FLOW-en.md` RBAC section.
- **Not affected**: ticket/state vocabulary, leave codes, KPI scoring, existing e2e
  account fixtures' roles (the reviewed defaults are re-seeded, and the documented
  demo accounts keep one per system role).