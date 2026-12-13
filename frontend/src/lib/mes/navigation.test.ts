/**
 * Role-aware navigation tests.
 *
 * The launcher is the only way into the apps once the top-nav link strip is
 * gone (openspec/changes/remove-app-nav-panel-links), so what it offers per
 * role is behavior worth pinning — including the viewer-personal Telegram
 * module, which every authenticated role may open. Settings is special: every
 * authenticated role reaches it for the Account tab, and the technical menus
 * stay where they were.
 */

import { describe, expect, test } from "bun:test";
import {
  activeNavDestination,
  appAccessFor,
  appDescriptionFor,
  canViewApp,
  defaultTabFor,
  isActiveNavDestination,
  isActiveNavLink,
  MES_APP_ACCESS,
  MES_APPS,
  MES_MODULE_CODES,
  type MesModuleCode,
  resolveAllowedTab,
  tabDestinationsFor,
  visibleApps,
  visibleDestinationsFor,
} from "./navigation";
import type { MesViewer } from "./session";

function viewer(role: string, permissionCodes: string[] = []): MesViewer {
  return {
    id: `u-${role}`,
    userCode: `U-${role}`,
    fullName: role,
    email: `${role}@mes.local`,
    departmentId: null,
    isActive: true,
    roles: [{ code: role, name: role }],
    permissionCodes,
  };
}

/** A viewer with an effective permission set, like the session now carries. */
function permissionViewer(
  roleCode: string | null,
  permissionCodes: string[],
): MesViewer {
  return {
    id: `u-perm`,
    userCode: "U-perm",
    fullName: "Permission Viewer",
    email: "perm@mes.local",
    departmentId: null,
    isActive: true,
    roles: roleCode ? [{ code: roleCode, name: roleCode }] : [],
    permissionCodes,
  };
}

const ROLES = [
  "SUPER_ADMIN",
  "TECH_LEAD",
  "HR_MANAGER",
  "DEPT_HEAD",
  "EMPLOYEE",
];

describe("MES_APPS", () => {
  test("carries a descriptor for every module code", () => {
    for (const code of MES_MODULE_CODES) {
      expect(
        MES_APPS.some((app) => app.code === code),
        `${code} has no launcher descriptor`,
      ).toBe(true);
    }
  });

  test("telegram is viewer-personal for every role", () => {
    for (const role of ROLES) {
      expect(appAccessFor(viewer(role), "telegram")).toBe("PERSONAL");
      expect(canViewApp(viewer(role), "telegram")).toBe(true);
    }
  });

  test("telegram appears in every role's launcher", () => {
    for (const role of ROLES) {
      const codes = visibleApps(viewer(role)).map((app) => app.code);
      expect(codes).toContain("telegram");
    }
  });

  test("bug-reports is viewer-personal for every role", () => {
    for (const role of ROLES) {
      expect(appAccessFor(viewer(role), "bug-reports")).toBe("PERSONAL");
      expect(canViewApp(viewer(role), "bug-reports")).toBe(true);
    }
  });

  test("the employee launcher adds Settings and still hides the technical apps", () => {
    const codes = visibleApps(viewer("EMPLOYEE")).map((app) => app.code);
    expect(codes).toEqual([
      "jobs",
      "planning",
      "performance",
      "settings",
      "telegram",
      "bug-reports",
    ]);
  });

  test("the admin launcher carries every module", () => {
    expect(visibleApps(viewer("SUPER_ADMIN"))).toHaveLength(
      MES_MODULE_CODES.length,
    );
  });
});

describe("settings access", () => {
  test("every authenticated role can open the Settings app", () => {
    for (const role of ROLES) {
      expect(canViewApp(viewer(role), "settings")).toBe(true);
    }
  });

  test("employee and department head reach Settings at the account scope", () => {
    expect(MES_APP_ACCESS.settings.EMPLOYEE).toBe("ACCOUNT_ONLY");
    expect(MES_APP_ACCESS.settings.DEPT_HEAD).toBe("ACCOUNT_ONLY");
  });

  test("HR keeps the user-directory scope", () => {
    expect(MES_APP_ACCESS.settings.HR_MANAGER).toBe("USER_DIRECTORY_ONLY");
  });

  test("the launcher description names the account scope in English", () => {
    const settings = MES_APPS.find((app) => app.code === "settings");
    if (!settings) throw new Error("settings app descriptor missing");
    expect(appDescriptionFor(viewer("EMPLOYEE"), settings)).toBe(
      "Your account only.",
    );
    expect(appDescriptionFor(viewer("SUPER_ADMIN"), settings)).toBe(
      settings.description,
    );
  });

  test("the launcher lists Settings for every role", () => {
    const codes = visibleApps(viewer("EMPLOYEE")).map((app) => app.code);
    expect(codes).toContain("settings");
  });

  test("the other apps keep their documented scopes", () => {
    expect(MES_APP_ACCESS["audit-log"].EMPLOYEE).toBe("HIDDEN");
    expect(MES_APP_ACCESS.jobs.EMPLOYEE).toBe("PERSONAL");
    expect(appAccessFor(viewer("SUPER_ADMIN"), "audit-log")).toBe("ALL");
  });

  test("no viewer sees any app", () => {
    expect(visibleApps(null)).toEqual([]);
    expect(appAccessFor(null, "settings")).toBe("HIDDEN");
  });
});

describe("isActiveNavLink", () => {
  test("the dashboard href matches only the dashboard", () => {
    expect(isActiveNavLink("/", "/")).toBe(true);
    expect(isActiveNavLink("/jobs", "/")).toBe(false);
    expect(isActiveNavLink("/performance", "/")).toBe(false);
  });

  test("an app href matches its own screen", () => {
    expect(isActiveNavLink("/jobs", "/jobs")).toBe(true);
    expect(isActiveNavLink("/planning", "/planning")).toBe(true);
    expect(isActiveNavLink("/settings", "/settings")).toBe(true);
  });

  test("an app href stays current through the screens nested under it", () => {
    expect(isActiveNavLink("/jobs/new", "/jobs")).toBe(true);
    expect(isActiveNavLink("/planning/leave/new", "/planning")).toBe(true);
    expect(isActiveNavLink("/settings/users", "/settings")).toBe(true);
  });

  test("a prefixed-but-different route is not current", () => {
    expect(isActiveNavLink("/jobs-archive", "/jobs")).toBe(false);
    expect(isActiveNavLink("/jobsx", "/jobs")).toBe(false);
  });

  test("another app's screen is never current", () => {
    expect(isActiveNavLink("/performance", "/jobs")).toBe(false);
    expect(isActiveNavLink("/telegram", "/planning")).toBe(false);
  });
});

describe("module destination catalog", () => {
  test("every module exposes its ordered destinations and exact hrefs", () => {
    const expected: Record<MesModuleCode, Array<[string, string]>> = {
      jobs: [
        ["overview", "/jobs"],
        ["new", "/jobs/new"],
      ],
      planning: [
        ["calendar", "/planning?tab=calendar"],
        ["leave", "/planning?tab=leave"],
        ["board", "/planning?tab=board"],
        ["attendance", "/planning?tab=attendance"],
        ["leave-new", "/planning/leave/new"],
      ],
      performance: [
        ["personal", "/performance?tab=personal"],
        ["audit", "/performance?tab=audit"],
        ["violations", "/performance?tab=violations"],
      ],
      settings: [
        ["users", "/settings?tab=users"],
        ["org", "/settings?tab=org"],
        ["rbac", "/settings?tab=rbac"],
        ["telegram", "/settings?tab=telegram"],
        ["audit", "/settings?tab=audit"],
        ["account", "/settings?tab=account"],
      ],
      "audit-log": [["overview", "/audit-log"]],
      telegram: [["workspace", "/telegram"]],
      shoptify: [
        ["stores", "/shoptify"],
        ["orders", "/shoptify/orders"],
        ["products", "/shoptify/catalog"],
        ["customers", "/shoptify/customers"],
        ["discounts", "/shoptify/discounts"],
        ["analytics", "/shoptify/analytics"],
        ["finance", "/shoptify/finance"],
        ["automation", "/shoptify/automation"],
      ],
      "bug-reports": [
        ["report", "/bug-reports?tab=report"],
        ["mine", "/bug-reports?tab=mine"],
        ["review", "/bug-reports?tab=review"],
      ],
    };

    for (const app of MES_MODULE_CODES) {
      expect(
        visibleDestinationsFor(viewer("SUPER_ADMIN"), app).map(
          (destination) => [destination.id, destination.href],
        ),
      ).toEqual(expected[app]);
    }
  });

  test("an employee receives only permitted destinations", () => {
    const employee = viewer("EMPLOYEE");
    const ids = (app: MesModuleCode) =>
      visibleDestinationsFor(employee, app).map(
        (destination) => destination.id,
      );

    expect(ids("jobs")).toEqual(["overview"]);
    expect(ids("planning")).toEqual([
      "calendar",
      "leave",
      "attendance",
      "leave-new",
    ]);
    expect(ids("performance")).toEqual(["personal", "audit"]);
    expect(ids("settings")).toEqual(["account"]);
    expect(ids("audit-log")).toEqual([]);
    expect(ids("telegram")).toEqual(["workspace"]);
    expect(ids("shoptify")).toEqual([]);
    expect(ids("bug-reports")).toEqual(["report", "mine"]);
  });

  test("existing dynamic permissions filter settings and violations", () => {
    expect(
      visibleDestinationsFor(viewer("HR_MANAGER"), "settings").map(
        (destination) => destination.id,
      ),
    ).toEqual(["users", "account"]);
    expect(
      tabDestinationsFor(viewer("HR_MANAGER"), "performance").map(
        (destination) => destination.tab,
      ),
    ).toEqual(["personal", "audit", "violations"]);
    expect(
      tabDestinationsFor(viewer("TECH_LEAD"), "performance").map(
        (destination) => destination.tab,
      ),
    ).toEqual(["personal", "audit"]);
    expect(visibleDestinationsFor(null, "jobs")).toEqual([]);
  });

  test("default tabs follow existing module and role behavior", () => {
    expect(defaultTabFor(viewer("SUPER_ADMIN"), "planning")).toBe("calendar");
    expect(defaultTabFor(viewer("SUPER_ADMIN"), "performance")).toBe(
      "personal",
    );
    expect(defaultTabFor(viewer("SUPER_ADMIN"), "settings")).toBe("users");
    expect(defaultTabFor(viewer("HR_MANAGER"), "settings")).toBe("users");
    expect(defaultTabFor(viewer("EMPLOYEE"), "settings")).toBe("account");
    expect(defaultTabFor(viewer("SUPER_ADMIN"), "bug-reports")).toBe("report");
    expect(defaultTabFor(viewer("EMPLOYEE"), "audit-log")).toBeNull();
  });

  test("requested tabs resolve only inside the authorized set", () => {
    const allowed = ["calendar", "leave"] as const;
    expect(resolveAllowedTab("leave", allowed, "calendar")).toBe("leave");
    expect(resolveAllowedTab("board", allowed, "calendar")).toBe("calendar");
    expect(resolveAllowedTab(null, allowed, "calendar")).toBe("calendar");
  });
});

describe("active module destinations", () => {
  test("create and record screens do not share the Jobs overview href", () => {
    const admin = viewer("SUPER_ADMIN");
    const destinations = visibleDestinationsFor(admin, "jobs");
    const overview = destinations.find((entry) => entry.id === "overview");
    const create = destinations.find((entry) => entry.id === "new");
    if (!overview || !create) throw new Error("Jobs destinations missing");

    expect(activeNavDestination(admin, "jobs", "/jobs/new")?.id).toBe("new");
    expect(activeNavDestination(admin, "jobs", "/jobs/tasks/1")?.id).toBe(
      "overview",
    );
    expect(
      isActiveNavDestination(admin, "jobs", "/jobs/new", "", overview),
    ).toBe(false);
    expect(isActiveNavDestination(admin, "jobs", "/jobs/new", "", create)).toBe(
      true,
    );
  });

  test("tab destinations use the effective tab and tabless default", () => {
    const admin = viewer("SUPER_ADMIN");
    expect(
      activeNavDestination(admin, "planning", "/planning", "tab=leave")?.id,
    ).toBe("leave");
    expect(activeNavDestination(admin, "planning", "/planning")?.id).toBe(
      "calendar",
    );
    expect(
      activeNavDestination(
        viewer("EMPLOYEE"),
        "planning",
        "/planning",
        "tab=board",
      )?.id,
    ).toBe("calendar");
    expect(
      activeNavDestination(
        viewer("EMPLOYEE"),
        "settings",
        "/settings",
        "tab=rbac",
      )?.id,
    ).toBe("account");
  });

  test("route-based child destinations match exactly", () => {
    const admin = viewer("SUPER_ADMIN");
    const destinations = visibleDestinationsFor(admin, "shoptify");
    const stores = destinations.find((entry) => entry.id === "stores");
    if (!stores) throw new Error("shoptify Stores destination missing");

    expect(
      activeNavDestination(admin, "shoptify", "/shoptify/orders")?.id,
    ).toBe("orders");
    expect(
      isActiveNavDestination(admin, "shoptify", "/shoptify/orders", "", stores),
    ).toBe(false);
    expect(
      activeNavDestination(admin, "bug-reports", "/bug-reports", "tab=review")
        ?.id,
    ).toBe("review");
  });
});

describe("permission-driven visibility", () => {
  test("the seeded defaults stand when the viewer carries no set", () => {
    // No permission codes: the role defaults decide, exactly as before.
    expect(canViewApp(viewer("HR_MANAGER"), "audit-log")).toBe(false);
    expect(appAccessFor(viewer("HR_MANAGER"), "settings")).toBe(
      "USER_DIRECTORY_ONLY",
    );
  });

  test("HR keeps the user directory only under the effective set", () => {
    const hr = permissionViewer("HR_MANAGER", [
      "settings.users.manage",
      "jobs.ticket.view",
      "planning.calendar.view",
      "performance.kpi.view_personal",
      "bug-reports.report.create",
    ]);
    expect(canViewApp(hr, "settings")).toBe(true);
    expect(appAccessFor(hr, "settings")).toBe("USER_DIRECTORY_ONLY");
    expect(canViewApp(hr, "audit-log")).toBe(false);
    expect(visibleApps(hr).map((app) => app.code)).toEqual([
      "jobs",
      "planning",
      "performance",
      "settings",
      "telegram",
      "bug-reports",
    ]);
  });

  test("an admin's set opens the full Settings menu", () => {
    const admin = permissionViewer("SUPER_ADMIN", [
      "settings.users.manage",
      "settings.org.manage",
      "settings.rbac.manage",
      "settings.webhook.manage",
      "auditlog.view",
      "shoptify.order.view",
      "jobs.ticket.view",
    ]);
    expect(appAccessFor(admin, "settings")).toBe("ALL");
    expect(tabDestinationsFor(admin, "settings").map((tab) => tab.tab)).toEqual(
      ["users", "org", "rbac", "telegram", "audit", "account"],
    );
    expect(canViewApp(admin, "shoptify")).toBe(true);
    expect(canViewApp(admin, "audit-log")).toBe(true);
  });

  test("a per-user override opens the RBAC menu for one account", () => {
    // A Department Head the administrator granted the RBAC-manage code
    // directly: the menu opens for them alone.
    const elevated = permissionViewer("DEPT_HEAD", [
      "jobs.ticket.view",
      "planning.calendar.view",
      "performance.kpi.view_personal",
      "settings.rbac.manage",
    ]);
    expect(appAccessFor(elevated, "settings")).toBe("ALL");
    expect(
      tabDestinationsFor(elevated, "settings").map((tab) => tab.tab),
    ).toContain("rbac");
    // Their scope stays the department role's.
    expect(appAccessFor(elevated, "jobs")).toBe("DEPARTMENT_ONLY");
    // ...and an unelevated Department Head sees only their account tab.
    const plain = permissionViewer("DEPT_HEAD", [
      "jobs.ticket.view",
      "planning.calendar.view",
      "performance.kpi.view_personal",
    ]);
    expect(tabDestinationsFor(plain, "settings").map((tab) => tab.tab)).toEqual(
      ["account"],
    );
  });

  test("a custom role granted the audit code sees the Audit Log entry", () => {
    const auditor = permissionViewer("AUDITOR", [
      "auditlog.view",
      "settings.department.view",
    ]);
    expect(canViewApp(auditor, "audit-log")).toBe(true);
    // A custom role carries no documented scope: the narrowest applies.
    expect(appAccessFor(auditor, "audit-log")).toBe("PERSONAL");
    // Without the audit code the entry stays hidden.
    expect(
      canViewApp(
        permissionViewer("AUDITOR", ["jobs.ticket.view"]),
        "audit-log",
      ),
    ).toBe(false);
  });

  test("a matrix revoke closes the menu without a deployment", () => {
    const before = permissionViewer("TECH_LEAD", [
      "settings.rbac.manage",
      "jobs.ticket.view",
    ]);
    expect(
      tabDestinationsFor(before, "settings").map((tab) => tab.tab),
    ).toContain("rbac");
    // The permission disappears from the set — as a matrix revoke does.
    const after = permissionViewer("TECH_LEAD", ["jobs.ticket.view"]);
    expect(tabDestinationsFor(after, "settings").map((tab) => tab.tab)).toEqual(
      ["account"],
    );
  });
});
