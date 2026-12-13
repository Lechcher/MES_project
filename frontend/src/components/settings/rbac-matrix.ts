/**
 * Pure matrix arithmetic for the RBAC management surface.
 *
 * The table's grouping, filtering, and the bulk writes' result sets live here
 * so the component stays rendering and this stays testable without a browser.
 */

import type { PermissionRef } from "@/lib/mes/queries/types";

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

/**
 * The rows a search keeps: a case-insensitive match on the code, its
 * description, or the module code. An empty query keeps every row.
 */
export function filterPermissions(
  permissions: readonly PermissionRef[],
  query: string,
): PermissionRef[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [...permissions];
  return permissions.filter(
    (permission) =>
      permission.code.toLowerCase().includes(needle) ||
      (permission.description ?? "").toLowerCase().includes(needle) ||
      permission.moduleCode.toLowerCase().includes(needle),
  );
}

/**
 * The permission set a bulk write leaves behind: grant adds the codes to the
 * current set, revoke removes them. The result is sorted and duplicate-free,
 * which is what the declarative mutation writes.
 */
export function bulkResult(
  current: readonly string[],
  codes: readonly string[],
  mode: "grant" | "revoke",
): string[] {
  const next = new Set(current);
  if (mode === "grant") {
    for (const code of codes) next.add(code);
  } else {
    for (const code of codes) next.delete(code);
  }
  return [...next].sort();
}

/**
 * The per-user override working set after one toggle: a code is never both
 * granted and denied — the other box clears, because the write is one
 * declarative set per effect.
 */
export function toggleOverride(
  grants: ReadonlySet<string>,
  denies: ReadonlySet<string>,
  code: string,
  effect: "grant" | "deny",
  on: boolean,
): { grants: Set<string>; denies: Set<string> } {
  const nextGrants = new Set(grants);
  const nextDenies = new Set(denies);
  nextGrants.delete(code);
  nextDenies.delete(code);
  if (effect === "grant" && on) nextGrants.add(code);
  if (effect === "deny" && on) nextDenies.add(code);
  return { grants: nextGrants, denies: nextDenies };
}
