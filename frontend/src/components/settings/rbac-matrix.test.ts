/**
 * RBAC matrix arithmetic — grouping, filtering, bulk writes, overrides.
 *
 * The management surface's decisions live in pure helpers so the table,
 * counts, and confirm step can be pinned without a browser; the Playwright
 * spec drives the same writes through the API.
 */

import { describe, expect, test } from "bun:test";
import type { PermissionRef } from "@/lib/mes/queries/types";
import {
  bulkResult,
  filterPermissions,
  groupByModule,
  RBAC_MODULE_ORDER,
  toggleOverride,
} from "./rbac-matrix";

function permission(
  code: string,
  moduleCode: string,
  description: string | null = null,
): PermissionRef {
  return { id: `perm-${code}`, code, moduleCode, description };
}

const CATALOG: PermissionRef[] = [
  permission("jobs.ticket.create", "jobs", "Create / allocate a ticket (REQ)."),
  permission("jobs.ticket.view", "jobs"),
  permission(
    "planning.leave.register",
    "planning",
    "Register a leave request.",
  ),
  permission("settings.rbac.manage", "settings", "Manage RBAC authorization."),
  permission("auditlog.view", "audit-log"),
  permission(
    "bug-reports.report.create",
    "bug-reports",
    "File an error report.",
  ),
];

describe("groupByModule", () => {
  test("groups in module display order and drops empty modules", () => {
    const groups = groupByModule(CATALOG);
    expect(groups.map((group) => group.moduleCode)).toEqual([
      "jobs",
      "planning",
      "settings",
      "audit-log",
      "bug-reports",
    ]);
    // performance and shoptify hold no rows and are dropped.
    expect(groups.some((group) => group.moduleCode === "performance")).toBe(
      false,
    );
    expect(groups.some((group) => group.moduleCode === "shoptify")).toBe(false);
    expect(groups[0]?.permissions).toHaveLength(2);
  });

  test("keeps every catalog code the matrix shows", () => {
    const grouped = groupByModule(CATALOG).flatMap(
      (group) => group.permissions,
    );
    expect(grouped).toHaveLength(CATALOG.length);
  });

  test("module order covers all seven documented modules", () => {
    expect(RBAC_MODULE_ORDER).toEqual([
      "jobs",
      "planning",
      "performance",
      "settings",
      "audit-log",
      "shoptify",
      "bug-reports",
    ]);
  });
});

describe("filterPermissions", () => {
  test("an empty query keeps every row", () => {
    expect(filterPermissions(CATALOG, "   ")).toHaveLength(CATALOG.length);
  });

  test("matches the code case-insensitively", () => {
    const rows = filterPermissions(CATALOG, "RBAC");
    expect(rows.map((row) => row.code)).toEqual(["settings.rbac.manage"]);
  });

  test("matches the description and the module", () => {
    expect(filterPermissions(CATALOG, "leave request")).toHaveLength(1);
    expect(filterPermissions(CATALOG, "audit-log")).toHaveLength(1);
    expect(filterPermissions(CATALOG, "ticket")).toHaveLength(2);
  });

  test("no match keeps nothing, not everything", () => {
    expect(filterPermissions(CATALOG, "zzz-nothing")).toHaveLength(0);
  });
});

describe("bulkResult", () => {
  const current = ["jobs.ticket.create", "settings.rbac.manage"];

  test("grant adds the codes and stays duplicate-free", () => {
    expect(bulkResult(current, ["auditlog.view"], "grant")).toEqual([
      "auditlog.view",
      "jobs.ticket.create",
      "settings.rbac.manage",
    ]);
    // Re-granting changes nothing.
    expect(bulkResult(current, ["jobs.ticket.create"], "grant")).toEqual(
      [...current].sort(),
    );
  });

  test("revoke removes exactly the named codes", () => {
    expect(bulkResult(current, ["settings.rbac.manage"], "revoke")).toEqual([
      "jobs.ticket.create",
    ]);
  });

  test("the result is what the declarative mutation writes", () => {
    const next = bulkResult(
      current,
      ["auditlog.view", "bug-reports.report.create"],
      "grant",
    );
    expect(next).toContain("auditlog.view");
    expect(next).toContain("bug-reports.report.create");
    expect(next).toHaveLength(4);
  });
});

describe("toggleOverride", () => {
  test("a grant and a deny are never both held for one code", () => {
    const on = toggleOverride(
      new Set(),
      new Set(),
      "auditlog.view",
      "grant",
      true,
    );
    expect(on.grants.has("auditlog.view")).toBe(true);
    expect(on.denies.has("auditlog.view")).toBe(false);

    const flipped = toggleOverride(
      on.grants,
      on.denies,
      "auditlog.view",
      "deny",
      true,
    );
    expect(flipped.grants.has("auditlog.view")).toBe(false);
    expect(flipped.denies.has("auditlog.view")).toBe(true);
  });

  test("unchecking clears the effect", () => {
    const cleared = toggleOverride(
      new Set(["jobs.ticket.view"]),
      new Set(),
      "jobs.ticket.view",
      "grant",
      false,
    );
    expect(cleared.grants.size).toBe(0);
  });

  test("other codes are untouched", () => {
    const next = toggleOverride(
      new Set(["jobs.ticket.view"]),
      new Set(["settings.rbac.manage"]),
      "auditlog.view",
      "grant",
      true,
    );
    expect(next.grants.has("jobs.ticket.view")).toBe(true);
    expect(next.denies.has("settings.rbac.manage")).toBe(true);
  });
});
