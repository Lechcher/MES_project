/**
 * Role-aware app navigation for the shell.
 *
 * Mirrors the documented Layer-1 app access matrix
 * (`API_CONTACT_SPECIFICATION.md` §4.5) so the dashboard launcher and the top
 * navigation render exactly the apps a role may open. The API stays the
 * authority for data access; this module only decides what the shell offers.
 */

import {
  appAllowedByPermissions,
  canCreateTicket,
  canFileViolation,
  canReviewBugReports,
  canReviewViolation,
  canSeeApprovalBoard,
  type SettingsMenu,
  settingsMenusFor,
  settingsMenusForPermissions,
} from "./queries/access";
import type { MesViewer } from "./session";

export const MES_ROLE_CODES = [
  "SUPER_ADMIN",
  "TECH_LEAD",
  "HR_MANAGER",
  "DEPT_HEAD",
  "EMPLOYEE",
] as const;

export type MesRoleCode = (typeof MES_ROLE_CODES)[number];

export const MES_MODULE_CODES = [
  "jobs",
  "planning",
  "performance",
  "settings",
  "audit-log",
  "telegram",
  "shoptify",
  "bug-reports",
] as const;

export type MesModuleCode = (typeof MES_MODULE_CODES)[number];

/** A role may reach an app at a data scope, at the user directory only, at its own account only, or not at all. */
export type MesAppAccess =
  | "ALL"
  | "COMPANY_WIDE"
  | "DEPARTMENT_ONLY"
  | "PERSONAL"
  | "USER_DIRECTORY_ONLY"
  | "ACCOUNT_ONLY"
  | "HIDDEN";

/** Layer-1 app access matrix (`API_CONTACT_SPECIFICATION.md` §4.5). */
export const MES_APP_ACCESS: Record<
  MesModuleCode,
  Record<MesRoleCode, MesAppAccess>
> = {
  jobs: {
    SUPER_ADMIN: "ALL",
    TECH_LEAD: "ALL",
    HR_MANAGER: "COMPANY_WIDE",
    DEPT_HEAD: "DEPARTMENT_ONLY",
    EMPLOYEE: "PERSONAL",
  },
  planning: {
    SUPER_ADMIN: "ALL",
    TECH_LEAD: "ALL",
    HR_MANAGER: "COMPANY_WIDE",
    DEPT_HEAD: "DEPARTMENT_ONLY",
    EMPLOYEE: "PERSONAL",
  },
  performance: {
    SUPER_ADMIN: "ALL",
    TECH_LEAD: "ALL",
    HR_MANAGER: "COMPANY_WIDE",
    DEPT_HEAD: "DEPARTMENT_ONLY",
    EMPLOYEE: "PERSONAL",
  },
  settings: {
    SUPER_ADMIN: "ALL",
    TECH_LEAD: "ALL",
    HR_MANAGER: "USER_DIRECTORY_ONLY",
    // Every signed-in user manages their own credentials here; the tabs they
    // see inside Settings are decided by `settingsMenusFor`.
    DEPT_HEAD: "ACCOUNT_ONLY",
    EMPLOYEE: "ACCOUNT_ONLY",
  },
  "audit-log": {
    SUPER_ADMIN: "ALL",
    TECH_LEAD: "ALL",
    HR_MANAGER: "HIDDEN",
    DEPT_HEAD: "HIDDEN",
    EMPLOYEE: "HIDDEN",
  },
  // The Telegram module is viewer-personal: every authenticated role manages
  // its own linked accounts, so no role is excluded from the launcher.
  telegram: {
    SUPER_ADMIN: "PERSONAL",
    TECH_LEAD: "PERSONAL",
    HR_MANAGER: "PERSONAL",
    DEPT_HEAD: "PERSONAL",
    EMPLOYEE: "PERSONAL",
  },
  // Commerce touches store credentials and money: the seeded matrix grants
  // the technical roles. The matrix is data — adjust in Settings.
  shoptify: {
    SUPER_ADMIN: "ALL",
    TECH_LEAD: "ALL",
    HR_MANAGER: "HIDDEN",
    DEPT_HEAD: "HIDDEN",
    EMPLOYEE: "HIDDEN",
  },
  // Bug reports are viewer-personal at the app level: every signed-in role
  // files reports and reads back its own. The review history inside the app
  // is permission-gated, not app-gated — the shell only decides what it
  // offers.
  "bug-reports": {
    SUPER_ADMIN: "PERSONAL",
    TECH_LEAD: "PERSONAL",
    HR_MANAGER: "PERSONAL",
    DEPT_HEAD: "PERSONAL",
    EMPLOYEE: "PERSONAL",
  },
};

export interface MesAppDescriptor {
  code: MesModuleCode;
  /** Full name shown on the dashboard launcher. */
  name: string;
  /** Short label shown in the top navigation. */
  shortLabel: string;
  href: string;
  description: string;
}

/** Apps in launcher order; consumers filter this by the viewer's role. */
export const MES_APPS: MesAppDescriptor[] = [
  {
    code: "jobs",
    name: "Jobs & Projects",
    shortLabel: "Jobs",
    href: "/jobs",
    description: "Ticket lifecycle, progress, and acceptance.",
  },
  {
    code: "planning",
    name: "Planning & Attendance",
    shortLabel: "Planning",
    href: "/planning",
    description: "Matrix work calendar, attendance, and leave.",
  },
  {
    code: "performance",
    name: "Performance & Audit",
    shortLabel: "Performance",
    href: "/performance",
    description: "Personal KPI dashboard and audit tables.",
  },
  {
    code: "settings",
    name: "Settings & IAM",
    shortLabel: "Settings",
    href: "/settings",
    description: "IAM, RBAC, and system configuration.",
  },
  {
    code: "audit-log",
    name: "Audit Log",
    shortLabel: "Audit Log",
    href: "/audit-log",
    description: "Immutable system activity and per-module summaries.",
  },
  {
    code: "telegram",
    name: "Telegram",
    shortLabel: "Telegram",
    href: "/telegram",
    description: "Your linked Telegram accounts, side by side.",
  },
  {
    code: "shoptify",
    name: "Shopify Stores",
    shortLabel: "Shopify",
    href: "/shoptify",
    description: "Multi-store orders, catalog, customers, and finance.",
  },
  {
    code: "bug-reports",
    name: "Bug Reports",
    shortLabel: "Bug Reports",
    href: "/bug-reports",
    description: "Report the errors you hit and follow their fixes.",
  },
];

/** All localized message keys a navigation destination may carry. */
export type MesNavLabelKey =
  | "shell.nav.jobsOverview"
  | `shell.apps.${MesModuleCode}.short`
  | "jobs.list.createNew"
  | "planning.view.tabCalendar"
  | "planning.view.tabLeave"
  | "planning.view.tabBoard"
  | "planning.view.tabAttendance"
  | "planning.view.createLeave"
  | "performance.view.tabPersonal"
  | "performance.view.tabAudit"
  | "performance.view.tabViolations"
  | "settings.view.menuUsers"
  | "settings.view.menuOrg"
  | "settings.view.menuRbac"
  | "settings.view.menuTelegram"
  | "settings.view.menuAudit"
  | "settings.view.menuAccount"
  | "shoptify.title"
  | "shoptify.orders.title"
  | "shoptify.products.title"
  | "shoptify.discounts.title"
  | "shoptify.analytics.title"
  | "shoptify.catalog.title"
  | "shoptify.customers.title"
  | "shoptify.finance.title"
  | "shoptify.automation.title"
  | "bugReports.tabs.report"
  | "bugReports.tabs.mine"
  | "bugReports.tabs.review";

/** One directly reachable destination in the global app switcher. */
export interface MesNavDestination {
  id: string;
  href: string;
  /** Fully qualified next-intl message key. */
  labelKey: MesNavLabelKey;
  /** First-level module tab represented by this destination, when applicable. */
  tab?: string;
  /** The module's existing default when no authorized `tab` value is present. */
  isDefault?: boolean;
}

export interface MesTabDestination extends MesNavDestination {
  tab: string;
}

/**
 * Module destinations in menu order. Layer-2 entries are filtered separately
 * so the shell, module views, and active-link resolver share one catalog.
 */
export const MES_NAV_DESTINATIONS: Record<
  MesModuleCode,
  readonly MesNavDestination[]
> = {
  jobs: [
    {
      id: "overview",
      href: "/jobs",
      labelKey: "shell.nav.jobsOverview",
      isDefault: true,
    },
    { id: "new", href: "/jobs/new", labelKey: "jobs.list.createNew" },
  ],
  planning: [
    {
      id: "calendar",
      href: "/planning?tab=calendar",
      labelKey: "planning.view.tabCalendar",
      tab: "calendar",
      isDefault: true,
    },
    {
      id: "leave",
      href: "/planning?tab=leave",
      labelKey: "planning.view.tabLeave",
      tab: "leave",
    },
    {
      id: "board",
      href: "/planning?tab=board",
      labelKey: "planning.view.tabBoard",
      tab: "board",
    },
    {
      id: "attendance",
      href: "/planning?tab=attendance",
      labelKey: "planning.view.tabAttendance",
      tab: "attendance",
    },
    {
      id: "leave-new",
      href: "/planning/leave/new",
      labelKey: "planning.view.createLeave",
    },
  ],
  performance: [
    {
      id: "personal",
      href: "/performance?tab=personal",
      labelKey: "performance.view.tabPersonal",
      tab: "personal",
      isDefault: true,
    },
    {
      id: "audit",
      href: "/performance?tab=audit",
      labelKey: "performance.view.tabAudit",
      tab: "audit",
    },
    {
      id: "violations",
      href: "/performance?tab=violations",
      labelKey: "performance.view.tabViolations",
      tab: "violations",
    },
  ],
  settings: [
    {
      id: "users",
      href: "/settings?tab=users",
      labelKey: "settings.view.menuUsers",
      tab: "users",
      isDefault: true,
    },
    {
      id: "org",
      href: "/settings?tab=org",
      labelKey: "settings.view.menuOrg",
      tab: "org",
    },
    {
      id: "rbac",
      href: "/settings?tab=rbac",
      labelKey: "settings.view.menuRbac",
      tab: "rbac",
    },
    {
      id: "telegram",
      href: "/settings?tab=telegram",
      labelKey: "settings.view.menuTelegram",
      tab: "telegram",
    },
    {
      id: "audit",
      href: "/settings?tab=audit",
      labelKey: "settings.view.menuAudit",
      tab: "audit",
    },
    {
      id: "account",
      href: "/settings?tab=account",
      labelKey: "settings.view.menuAccount",
      tab: "account",
    },
  ],
  "audit-log": [
    {
      id: "overview",
      href: "/audit-log",
      labelKey: "shell.apps.audit-log.short",
      isDefault: true,
    },
  ],
  telegram: [
    {
      id: "workspace",
      href: "/telegram",
      labelKey: "shell.apps.telegram.short",
      isDefault: true,
    },
  ],
  shoptify: [
    {
      id: "stores",
      href: "/shoptify",
      labelKey: "shoptify.title",
      isDefault: true,
    },
    {
      id: "orders",
      href: "/shoptify/orders",
      labelKey: "shoptify.orders.title",
    },
    {
      id: "products",
      href: "/shoptify/catalog",
      labelKey: "shoptify.products.title",
    },
    {
      id: "customers",
      href: "/shoptify/customers",
      labelKey: "shoptify.customers.title",
    },
    {
      id: "discounts",
      href: "/shoptify/discounts",
      labelKey: "shoptify.discounts.title",
    },
    {
      id: "analytics",
      href: "/shoptify/analytics",
      labelKey: "shoptify.analytics.title",
    },
    {
      id: "finance",
      href: "/shoptify/finance",
      labelKey: "shoptify.finance.title",
    },
    {
      id: "automation",
      href: "/shoptify/automation",
      labelKey: "shoptify.automation.title",
    },
  ],
  "bug-reports": [
    {
      id: "report",
      href: "/bug-reports?tab=report",
      labelKey: "bugReports.tabs.report",
      tab: "report",
      isDefault: true,
    },
    {
      id: "mine",
      href: "/bug-reports?tab=mine",
      labelKey: "bugReports.tabs.mine",
      tab: "mine",
    },
    {
      id: "review",
      href: "/bug-reports?tab=review",
      labelKey: "bugReports.tabs.review",
      tab: "review",
    },
  ],
};

function isRoleCode(value: string): value is MesRoleCode {
  return (MES_ROLE_CODES as readonly string[]).includes(value);
}

/** The viewer's primary role code, or `null` before sign-in. */
export function primaryRoleCode(viewer: MesViewer | null): MesRoleCode | null {
  const code = viewer?.roles[0]?.code;
  return code && isRoleCode(code) ? code : null;
}

/** The viewer's effective permission codes, or an empty set. */
function permissionCodesOf(viewer: MesViewer | null): readonly string[] {
  return viewer?.permissionCodes ?? [];
}

/**
 * The Settings access a permission set opens: the full technical set, the
 * user directory only, or the account tab only.
 */
function settingsAccessForCodes(codes: readonly string[]): MesAppAccess {
  const menus = settingsMenusForPermissions(codes);
  if (
    menus.includes("rbac") ||
    menus.includes("org") ||
    menus.includes("telegram") ||
    menus.includes("audit")
  ) {
    return "ALL";
  }
  if (menus.includes("users")) return "USER_DIRECTORY_ONLY";
  return "ACCOUNT_ONLY";
}

export function appAccessFor(
  viewer: MesViewer | null,
  app: MesModuleCode,
): MesAppAccess {
  const role = primaryRoleCode(viewer);
  const codes = permissionCodesOf(viewer);

  // The matrix decides visibility; reach stays role-derived, with a custom
  // role (no documented role code) defaulting to the personal scope.
  if (codes.length > 0) {
    if (!appAllowedByPermissions(app, codes)) return "HIDDEN";
    if (app === "settings") return settingsAccessForCodes(codes);
    return role ? MES_APP_ACCESS[app][role] : "PERSONAL";
  }

  if (!role) return "HIDDEN";
  return MES_APP_ACCESS[app][role];
}

export function canViewApp(
  viewer: MesViewer | null,
  app: MesModuleCode,
): boolean {
  return appAccessFor(viewer, app) !== "HIDDEN";
}

/** Launcher description, specialised for HR's user-directory-only Settings. */
export function appDescriptionFor(
  viewer: MesViewer | null,
  app: MesAppDescriptor,
): string {
  if (
    app.code === "settings" &&
    appAccessFor(viewer, "settings") === "USER_DIRECTORY_ONLY"
  ) {
    return "User Directory only.";
  }
  if (
    app.code === "settings" &&
    appAccessFor(viewer, "settings") === "ACCOUNT_ONLY"
  ) {
    return "Your account only.";
  }
  return app.description;
}

/** The apps the viewer may open, in launcher order. */
export function visibleApps(viewer: MesViewer | null): MesAppDescriptor[] {
  return MES_APPS.filter((app) => canViewApp(viewer, app.code));
}

function destinationAllowed(
  viewer: MesViewer | null,
  app: MesModuleCode,
  destination: MesNavDestination,
): boolean {
  const role = primaryRoleCode(viewer);
  const codes = permissionCodesOf(viewer);
  const byPermission = codes.length > 0;

  if (app === "jobs" && destination.id === "new") {
    return byPermission
      ? codes.includes("jobs.ticket.create")
      : canCreateTicket(role);
  }
  if (app === "planning" && destination.tab === "board") {
    return byPermission
      ? codes.includes("planning.leave.approve")
      : canSeeApprovalBoard(role);
  }
  if (app === "performance" && destination.tab === "violations") {
    return byPermission
      ? codes.includes("performance.violation.create") ||
          codes.includes("performance.violation.approve")
      : canFileViolation(role) || canReviewViolation(role);
  }
  if (app === "settings") {
    return byPermission
      ? settingsMenusForPermissions(codes).includes(
          destination.tab as SettingsMenu,
        )
      : settingsMenusFor(role).includes(destination.tab as SettingsMenu);
  }
  if (app === "bug-reports" && destination.tab === "review") {
    return byPermission
      ? codes.includes("bug-reports.review.read")
      : canReviewBugReports(role);
  }
  return true;
}

/** Destinations the viewer may open within one app, in catalog order. */
export function visibleDestinationsFor(
  viewer: MesViewer | null,
  app: MesModuleCode,
): MesNavDestination[] {
  const role = primaryRoleCode(viewer);
  const codes = permissionCodesOf(viewer);
  if ((!role && codes.length === 0) || !canViewApp(viewer, app)) return [];
  return MES_NAV_DESTINATIONS[app].filter((destination) =>
    destinationAllowed(viewer, app, destination),
  );
}

/** The authorized first-level tabs within one app. */
export function tabDestinationsFor(
  viewer: MesViewer | null,
  app: MesModuleCode,
): MesTabDestination[] {
  return visibleDestinationsFor(viewer, app).filter(
    (destination): destination is MesTabDestination =>
      destination.tab !== undefined,
  );
}

/** The existing default tab, or the first authorized tab for dynamic menus. */
export function defaultTabFor(
  viewer: MesViewer | null,
  app: MesModuleCode,
): string | null {
  const tabs = tabDestinationsFor(viewer, app);
  return (
    tabs.find((destination) => destination.isDefault)?.tab ??
    tabs[0]?.tab ??
    null
  );
}

/** Resolve an untrusted tab value against exactly the tabs the viewer may use. */
export function resolveAllowedTab<T extends string>(
  requested: string | null,
  allowed: readonly T[],
  fallback: T,
): T {
  return requested !== null && allowed.includes(requested as T)
    ? (requested as T)
    : fallback;
}

function destinationPathname(href: string): string {
  return href.split("?", 1)[0];
}

/**
 * Resolve the exact destination current for a module. A missing, unknown, or
 * unauthorized tab resolves to the same default the module view renders.
 */
export function activeNavDestination(
  viewer: MesViewer | null,
  app: MesModuleCode,
  pathname: string,
  search = "",
): MesNavDestination | null {
  const destinations = visibleDestinationsFor(viewer, app);
  const tabDestinations = destinations.filter(
    (destination): destination is MesTabDestination =>
      destination.tab !== undefined,
  );
  const appDescriptor = MES_APPS.find((entry) => entry.code === app);
  if (!appDescriptor) return null;

  if (tabDestinations.length > 0 && pathname === appDescriptor.href) {
    const fallback = defaultTabFor(viewer, app);
    if (!fallback) return null;
    const requested = new URLSearchParams(search).get("tab");
    const effective = resolveAllowedTab(
      requested,
      tabDestinations.map((destination) => destination.tab),
      fallback,
    );
    return (
      tabDestinations.find((destination) => destination.tab === effective) ??
      null
    );
  }

  const exact = destinations.find(
    (destination) =>
      destination.tab === undefined &&
      destinationPathname(destination.href) === pathname,
  );
  if (exact) return exact;

  const moduleHome = destinations.find(
    (destination) =>
      destination.tab === undefined && destination.href === appDescriptor.href,
  );
  if (moduleHome && pathname.startsWith(`${appDescriptor.href}/`)) {
    return moduleHome;
  }
  return null;
}

/** Whether one destination is the module's currently resolved destination. */
export function isActiveNavDestination(
  viewer: MesViewer | null,
  app: MesModuleCode,
  pathname: string,
  search: string,
  destination: MesNavDestination,
): boolean {
  return (
    activeNavDestination(viewer, app, pathname, search)?.id === destination.id
  );
}

/**
 * Whether a shell navigation link points at the screen the viewer is on.
 *
 * The dashboard href matches exactly — a prefix rule would make it match every
 * screen — while every other href also covers its own subtree, so a link stays
 * current through the screens nested under it (for example `/jobs/new`).
 */
export function isActiveNavLink(pathname: string, href: string): boolean {
  if (href === "/") {
    return pathname === "/";
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}
