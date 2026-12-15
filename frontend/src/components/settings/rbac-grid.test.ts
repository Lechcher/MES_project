/**
 * RBAC grid state helpers.
 *
 * Pins the search matching, the three permission states, the declarative
 * split into grants and denies, and the dirty checks the Apply button relies
 * on — none of which needs a browser.
 */

import { describe, expect, test } from "bun:test";
import type {
  PermissionRef,
  RbacDepartmentView,
  RoleDetail,
} from "@/lib/mes/queries/types";
import {
  filterDepartments,
  inheritedSource,
  overridesFromStates,
  permissionState,
  roleGrantCodes,
  roleSetsDirty,
  setPermissionState,
  setsDirty,
  statesDirty,
  statesFromOverrides,
  toggleCode,
} from "./rbac-grid";

function department(
  overrides: Partial<RbacDepartmentView> = {},
): RbacDepartmentView {
  return {
    id: "d1",
    code: "PROD",
    name: "Production",
    departmentType: "DEPARTMENT",
    memberCount: 3,
    grantedCount: 2,
    ...overrides,
  };
}

function roleTrust(): RoleDetail[] {
  return [
    {
      id: "r1",
      code: "EMPLOYEE",
      name: "Employee",
      description: null,
      isSystem: true,
      dataScope: null,
      memberCount: 4,
      permissions: [
        permission("jobs.ticket.view", "jobs"),
        permission("jobs.ticket.cancel", "jobs"),
      ],
    },
    {
      id: "r2",
      code: "DEPT_HEAD",
      name: "Department Head",
      description: null,
      isSystem: true,
      dataScope: null,
      memberCount: 1,
      permissions: [permission("jobs.ticket.view", "jobs")],
    },
  ];
}

function permission(code: string, moduleCode = "jobs"): PermissionRef {
  return { id: `perm-${code}`, code, moduleCode, description: null };
}

describe("card search", () => {
  test("departments match by name or code, case-insensitively", () => {
    const rows = [
      department(),
      department({ id: "d2", code: "OPS", name: "Operations" }),
    ];
    expect(filterDepartments(rows, "prod").map((row) => row.id)).toEqual([
      "d1",
    ]);
    expect(filterDepartments(rows, "OPS").map((row) => row.id)).toEqual(["d2"]);
    expect(filterDepartments(rows, "  ")).toHaveLength(2);
    expect(filterDepartments(rows, "nothing")).toHaveLength(0);
  });
});

describe("the three permission states", () => {
  test("a deny outranks an allow, and nothing means inherited", () => {
    expect(permissionState("a", new Set(), new Set())).toBe("INHERITED");
    expect(permissionState("a", new Set(["a"]), new Set())).toBe("ALLOW");
    expect(permissionState("a", new Set(["a"]), new Set(["a"]))).toBe("DENY");
    expect(permissionState("a", new Set(), new Set(["a"]))).toBe("DENY");
  });

  test("the inherited source prefers the department, then a role", () => {
    expect(inheritedSource("a", new Set(["a"]), new Set(["a"]))).toBe(
      "DEPARTMENT",
    );
    expect(inheritedSource("a", new Set(["a"]), new Set())).toBe("ROLE");
    expect(inheritedSource("a", new Set(), new Set())).toBeNull();
  });

  test("setting a row to inherited drops the explicit entry", () => {
    const states = new Map([["a", "ALLOW" as const]]);
    const allow = setPermissionState(states, "b", "DENY");
    expect(allow.get("b")).toBe("DENY");
    const cleared = setPermissionState(allow, "a", "INHERITED");
    expect(cleared.has("a")).toBe(false);
    expect(cleared.get("b")).toBe("DENY");
    // The original map is not mutated.
    expect(states.get("a")).toBe("ALLOW");
  });

  test("the working states split into declarative grants and denies", () => {
    const states = statesFromOverrides(
      ["bug-reports.review.read"],
      ["jobs.ticket.cancel"],
    );
    expect(overridesFromStates(states)).toEqual({
      grants: ["bug-reports.review.read"],
      denies: ["jobs.ticket.cancel"],
    });
  });

  test("dirty compares the saved and working states", () => {
    const initial = statesFromOverrides(["a"], []);
    expect(statesDirty(initial, statesFromOverrides(["a"], []))).toBe(false);
    expect(statesDirty(initial, statesFromOverrides([], []))).toBe(true);
    expect(statesDirty(initial, statesFromOverrides(["a", "b"], []))).toBe(
      true,
    );
    expect(statesDirty(initial, statesFromOverrides(["a"], ["b"]))).toBe(true);
  });
});

describe("working sets", () => {
  test("toggling adds and removes one code", () => {
    const initial = new Set(["a"]);
    const added = toggleCode(initial, "b");
    expect([...added].sort()).toEqual(["a", "b"]);
    const removed = toggleCode(added, "a");
    expect([...removed]).toEqual(["b"]);
    expect([...initial]).toEqual(["a"]);
  });

  test("dirty compares the saved and working code sets", () => {
    expect(setsDirty(new Set(["a", "b"]), new Set(["b", "a"]))).toBe(false);
    expect(setsDirty(new Set(["a"]), new Set(["a", "b"]))).toBe(true);
    expect(setsDirty(new Set(["a"]), new Set(["b"]))).toBe(true);
    expect(roleSetsDirty(new Set(["EMPLOYEE"]), new Set(["EMPLOYEE"]))).toBe(
      false,
    );
  });

  test("a role change re-derives the inherited codes", () => {
    const roles = roleTrust();
    const onlyEmployee = roleGrantCodes(["EMPLOYEE"], roles);
    expect([...onlyEmployee].sort()).toEqual([
      "jobs.ticket.cancel",
      "jobs.ticket.view",
    ]);
    const both = roleGrantCodes(["EMPLOYEE", "DEPT_HEAD"], roles);
    expect([...both].sort()).toEqual([
      "jobs.ticket.cancel",
      "jobs.ticket.view",
    ]);
    expect(roleGrantCodes([], roles).size).toBe(0);
    expect(roleGrantCodes(["UNKNOWN"], roles).size).toBe(0);
  });
});
