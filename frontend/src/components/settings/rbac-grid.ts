/**
 * Pure state helpers for the RBAC Department/Personal grids.
 *
 * The grids and their dialogs keep their arithmetic here so the components
 * stay rendering and the rules — search matching, the three permission
 * states, and the "dirty" check an Apply depends on — stay testable without a
 * browser.
 */

import type {
  PermissionRef,
  RbacDepartmentView,
  RoleDetail,
} from "@/lib/mes/queries/types";

/** The three states one permission row can show. */
export type PermissionState = "INHERITED" | "ALLOW" | "DENY";

/** Module display order (the seven modules the catalog covers). */
export const RBAC_MODULE_ORDER = [
  "jobs",
  "planning",
  "performance",
  "settings",
  "audit-log",
  "shoptify",
  "bug-reports",
] as const;

export interface PermissionGroup {
  moduleCode: string;
  permissions: PermissionRef[];
}

/** Group permissions by module, in display order, dropping empty modules. */
export function groupByModule(
  permissions: readonly PermissionRef[],
): PermissionGroup[] {
  return RBAC_MODULE_ORDER.map((moduleCode) => ({
    moduleCode,
    permissions: permissions.filter(
      (permission) => permission.moduleCode === moduleCode,
    ),
  })).filter((group) => group.permissions.length > 0);
}

/** Where an inherited capability came from, for the row's hint. */
export type InheritedSource = "ROLE" | "DEPARTMENT" | null;

/** Keep only the departments matching a name or code search. */
export function filterDepartments(
  rows: readonly RbacDepartmentView[],
  query: string,
): RbacDepartmentView[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [...rows];
  return rows.filter(
    (row) =>
      row.name.toLowerCase().includes(needle) ||
      row.code.toLowerCase().includes(needle),
  );
}

/** The state a permission row shows for one person. */
export function permissionState(
  code: string,
  grants: ReadonlySet<string>,
  denies: ReadonlySet<string>,
): PermissionState {
  if (denies.has(code)) return "DENY";
  if (grants.has(code)) return "ALLOW";
  return "INHERITED";
}

/** Where an inherited code comes from: the department first, then a role. */
export function inheritedSource(
  code: string,
  roleGrants: ReadonlySet<string>,
  departmentGrants: ReadonlySet<string>,
): InheritedSource {
  if (departmentGrants.has(code)) return "DEPARTMENT";
  if (roleGrants.has(code)) return "ROLE";
  return null;
}

/**
 * The codes a working role set grants, read from the role catalogue so the
 * dialog reflects a role change before it is saved.
 */
export function roleGrantCodes(
  roleCodes: Iterable<string>,
  roles: readonly RoleDetail[],
): Set<string> {
  const byCode = new Map(roles.map((role) => [role.code, role] as const));
  const codes = new Set<string>();
  for (const roleCode of roleCodes) {
    for (const permission of byCode.get(roleCode)?.permissions ?? []) {
      codes.add(permission.code);
    }
  }
  return codes;
}

/** A copy of the states with one row set — `INHERITED` drops the entry. */
export function setPermissionState(
  states: ReadonlyMap<string, PermissionState>,
  code: string,
  next: PermissionState,
): Map<string, PermissionState> {
  const copy = new Map(states);
  if (next === "INHERITED") copy.delete(code);
  else copy.set(code, next);
  return copy;
}

/** The states a person's saved overrides produce. */
export function statesFromOverrides(
  grants: readonly string[],
  denies: readonly string[],
): Map<string, PermissionState> {
  const states = new Map<string, PermissionState>();
  for (const code of grants) states.set(code, "ALLOW");
  for (const code of denies) states.set(code, "DENY");
  return states;
}

/** Split a working state map into the declarative grants and denies. */
export function overridesFromStates(
  states: ReadonlyMap<string, PermissionState>,
): {
  grants: string[];
  denies: string[];
} {
  const grants: string[] = [];
  const denies: string[] = [];
  for (const [code, state] of states) {
    if (state === "ALLOW") grants.push(code);
    if (state === "DENY") denies.push(code);
  }
  return { grants: grants.sort(), denies: denies.sort() };
}

/** True when two permission-state maps differ. */
export function statesDirty(
  initial: ReadonlyMap<string, PermissionState>,
  current: ReadonlyMap<string, PermissionState>,
): boolean {
  if (initial.size !== current.size) return true;
  for (const [code, state] of current) {
    if (initial.get(code) !== state) return true;
  }
  return false;
}

/* ─────────────────────────── Department set ─────────────────────────── */

/** Toggle one code in a working set, returning a copy. */
export function toggleCode(
  codes: ReadonlySet<string>,
  code: string,
): Set<string> {
  const copy = new Set(codes);
  if (copy.has(code)) copy.delete(code);
  else copy.add(code);
  return copy;
}

/** True when the two code sets differ (order does not matter). */
export function setsDirty(
  initial: ReadonlySet<string>,
  current: ReadonlySet<string>,
): boolean {
  if (initial.size !== current.size) return true;
  for (const code of current) if (!initial.has(code)) return true;
  return false;
}

/**
 * True when the two role sets differ. Roles are the dialog's other working
 * set, so Apply stays available until both roles and overrides match their
 * saved state.
 */
export function roleSetsDirty(
  initial: ReadonlySet<string>,
  current: ReadonlySet<string>,
): boolean {
  return setsDirty(initial, current);
}

/** Every permission's module label, kept beside the catalogue it groups. */
export function moduleCodes(catalog: readonly PermissionRef[]): string[] {
  return [...new Set(catalog.map((permission) => permission.moduleCode))];
}
