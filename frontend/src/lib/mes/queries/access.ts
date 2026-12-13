/**
 * Role and scope helpers derived from `API_CONTACT_SPECIFICATION.md` §4.
 *
 * The viewer's roles come from `useViewer()`; these helpers map a role code to
 * the Layer-1 app access, the Layer-2 actions, and the data scope the screens
 * must render. Screens hide what a role may not see rather than disabling it.
 */

import type { RoleCode } from "./types";

export const ROLE_CODES: RoleCode[] = [
  "SUPER_ADMIN",
  "TECH_LEAD",
  "HR_MANAGER",
  "DEPT_HEAD",
  "EMPLOYEE",
];

export type DataScope = "ALL" | "COMPANY_WIDE" | "DEPARTMENT_ONLY" | "PERSONAL";

export const DATA_SCOPE_BY_ROLE: Record<RoleCode, DataScope> = {
  SUPER_ADMIN: "ALL",
  TECH_LEAD: "ALL",
  HR_MANAGER: "COMPANY_WIDE",
  DEPT_HEAD: "DEPARTMENT_ONLY",
  EMPLOYEE: "PERSONAL",
};

export function dataScopeFor(role: RoleCode | null): DataScope {
  return role ? DATA_SCOPE_BY_ROLE[role] : "PERSONAL";
}

/** Roles that may both approve (`APP`) and return (`REJ`) a `PEN` ticket. */
const APPROVER_ROLES: RoleCode[] = [
  "SUPER_ADMIN",
  "TECH_LEAD",
  "HR_MANAGER",
  "DEPT_HEAD",
];

/** Roles that may cancel any in-scope ticket. */
const CANCELLER_ROLES: RoleCode[] = APPROVER_ROLES;

/** Roles that may create a ticket. */
const CREATOR_ROLES: RoleCode[] = APPROVER_ROLES;

function has(roles: RoleCode[], role: RoleCode | null): boolean {
  return role !== null && roles.includes(role);
}

/* ────────────────────────────── Jobs ────────────────────────────── */

export function canCreateTicket(role: RoleCode | null): boolean {
  return has(CREATOR_ROLES, role);
}

export function canApproveOrReturn(role: RoleCode | null): boolean {
  return has(APPROVER_ROLES, role);
}

/**
 * Cancel is offered to the approver roles and to an `EMPLOYEE` for their own
 * ticket only (API contract; see design decision 9).
 */
export function canCancelTicket(
  role: RoleCode | null,
  isOwnTicket: boolean,
): boolean {
  if (has(CANCELLER_ROLES, role)) return true;
  return role === "EMPLOYEE" && isOwnTicket;
}

/* ──────────────────────────── Planning ──────────────────────────── */

export function canSeeApprovalBoard(role: RoleCode | null): boolean {
  return role !== null && role !== "EMPLOYEE";
}

/**
 * Bug-report review: reading every filed report, claiming one, and resolving
 * one. Reserved to the technical roles, like the RBAC and webhook settings
 * (`API_CONTACT_SPECIFICATION.md` §6.9). Filing is open to every role, so it
 * has no helper.
 */
export function canReviewBugReports(role: RoleCode | null): boolean {
  return role === "SUPER_ADMIN" || role === "TECH_LEAD";
}

/** Whether a permission set opens the bug-report review surface. */
export function canReviewBugReportsWithCodes(
  codes: readonly string[],
): boolean {
  return codes.includes("bug-reports.review.read");
}

/**
 * The reviewer check for a viewer: the effective permission set decides when
 * the session carries one, and the documented role defaults stand otherwise.
 */
export function canReviewerSeeReviewHistory(
  codes: readonly string[] | undefined,
  role: RoleCode | null,
): boolean {
  if (codes && codes.length > 0) return canReviewBugReportsWithCodes(codes);
  return canReviewBugReports(role);
}

/**
 * Schedule writes (create, edit, move, duplicate, delete, import). Company-wide
 * planners write anywhere; a `DEPT_HEAD` only within their own department.
 * Pass the task's (or target row's) department to check a specific write.
 */
export function canWriteSchedule(
  role: RoleCode | null,
  viewerDepartmentId?: string | null,
  targetDepartmentId?: string | null,
): boolean {
  if (role === "DEPT_HEAD") {
    return (
      targetDepartmentId === undefined ||
      (Boolean(viewerDepartmentId) && targetDepartmentId === viewerDepartmentId)
    );
  }
  return has(APPROVER_ROLES, role);
}

/** `UAL`/`USL` penalty assignment is restricted to `SUPER_ADMIN` and `HR_MANAGER`. */
export function canAssignPenaltyLeave(role: RoleCode | null): boolean {
  return role === "SUPER_ADMIN" || role === "HR_MANAGER";
}

/** The company-wide calendar (with a department filter) vs a scoped calendar. */
export function seesCompanyCalendar(role: RoleCode | null): boolean {
  const scope = dataScopeFor(role);
  return scope === "ALL" || scope === "COMPANY_WIDE";
}

/* ─────────────────────────── Performance ────────────────────────── */

/** The audit row grains a role may select on the audit surface. */
export type AuditScopeCode =
  | "company"
  | "department"
  | "employees-in-department";

/** The authorized source for company-wide employee rows. */
export type AuditCompanySource =
  /** `kpiAuditLevel1Company` — the company-wide per-employee roll-up. */
  | "level1"
  /** `kpiAuditLevel3Employee` — the same rows, department-scoped server-side. */
  | "level3"
  /** `personalKpiDashboard` — the viewer's own summary only. */
  | "personal";

/** The authorized source for department-wide rows, or `null` when there is none. */
export type AuditDepartmentSource = "level2" | null;

/** The authorized source for the per-department employee grain. */
export type AuditEmployeeListSource =
  /** `kpiAuditLevel3Employee` — the same rows the server scopes for a `DEPT_HEAD`. */
  | "level3"
  /** No authorized per-department employee read. */
  | null;

export interface AuditScope {
  /** The scopes the role may select; empty for a personal-scoped viewer. */
  readonly scopes: readonly AuditScopeCode[];
  readonly companySource: AuditCompanySource;
  readonly departmentSource: AuditDepartmentSource;
  /** The authorized read for the per-department employee grain. */
  readonly employeeListSource: AuditEmployeeListSource;
  /**
   * Whether the viewer picks the department themselves. A `DEPT_HEAD`'s
   * department is forced by the server, so the selector is disabled for them.
   */
  readonly canChooseDepartment: boolean;
}

/**
 * Which audit rows a role may read.
 *
 * Every role reaches the audit surface; the API contract still decides which
 * rows come back. `SUPER_ADMIN`/`TECH_LEAD`/`HR_MANAGER` read both grains and
 * any department, a `DEPT_HEAD` reads their own department's employees
 * (Level 3, scoped server-side) and cannot read the department roll-up, and an
 * `EMPLOYEE` reads only their own summary. A scope with no authorized source
 * has no selector.
 */
export function auditScopeFor(role: RoleCode | null): AuditScope {
  const scope = dataScopeFor(role);
  if (scope === "PERSONAL") {
    return {
      scopes: [],
      companySource: "personal",
      departmentSource: null,
      employeeListSource: null,
      canChooseDepartment: false,
    };
  }
  if (scope === "DEPARTMENT_ONLY") {
    return {
      scopes: ["company", "employees-in-department"],
      companySource: "level3",
      departmentSource: null,
      employeeListSource: "level3",
      canChooseDepartment: false,
    };
  }
  return {
    scopes: ["company", "department", "employees-in-department"],
    companySource: "level1",
    departmentSource: "level2",
    employeeListSource: "level3",
    canChooseDepartment: true,
  };
}

/* ─────────────────────── Violation tickets ──────────────────────── */

/** Roles that may file a violation ticket. */
const VIOLATION_FILING_ROLES: RoleCode[] = [
  "DEPT_HEAD",
  "HR_MANAGER",
  "SUPER_ADMIN",
];

/** Privilege order between the three filing roles. */
const VIOLATION_ROLE_RANK: Partial<Record<RoleCode, number>> = {
  DEPT_HEAD: 1,
  HR_MANAGER: 2,
  SUPER_ADMIN: 3,
};

/** Whether the role may file a violation ticket. */
export function canFileViolation(role: RoleCode | null): boolean {
  return has(VIOLATION_FILING_ROLES, role);
}

/** Whether the role may decide one at all (only the two higher roles). */
export function canReviewViolation(role: RoleCode | null): boolean {
  return role === "HR_MANAGER" || role === "SUPER_ADMIN";
}

/**
 * Whether `reviewer` may decide a ticket filed by `issuer`.
 *
 * The order is `SUPER_ADMIN` > `HR_MANAGER` > `DEPT_HEAD` and only a strictly
 * higher role decides, so a `DEPT_HEAD`'s ticket is decided by either higher
 * role and an `HR_MANAGER`'s only by `SUPER_ADMIN` — and nobody decides their
 * own ticket.
 */
export function canDecideViolation(
  reviewer: RoleCode | null,
  issuer: RoleCode | null,
): boolean {
  if (!reviewer || !issuer) return false;
  if (!canReviewViolation(reviewer)) return false;
  const reviewerRank = VIOLATION_ROLE_RANK[reviewer] ?? 0;
  const issuerRank = VIOLATION_ROLE_RANK[issuer] ?? 0;
  return reviewerRank > issuerRank;
}

/** The highest violation rank a set of role codes carries. */
export function violationRankOf(roleCodes: readonly RoleCode[]): number {
  return roleCodes.reduce(
    (best, code) => Math.max(best, VIOLATION_ROLE_RANK[code] ?? 0),
    0,
  );
}

/* ─────────────────────── Permission-set gates ────────────────────── */

/**
 * Gates decided by the viewer's effective permission set instead of role
 * names. The seeded defaults above stay the fallback for a viewer built
 * without the set (tests, offline shells), so a matrix change or a per-user
 * override moves what the shell offers without a deployment.
 */

/** The permission code each Settings menu opens; `null` opens for everyone. */
export const SETTINGS_MENU_PERMISSIONS: Record<SettingsMenu, string | null> = {
  users: "settings.users.manage",
  org: "settings.org.manage",
  rbac: "settings.rbac.manage",
  telegram: "settings.webhook.manage",
  audit: "auditlog.view",
  account: null,
};

/** Settings menus the effective set opens, in display order. */
export function settingsMenusForPermissions(
  codes: readonly string[],
): SettingsMenu[] {
  const menus: SettingsMenu[] = [];
  for (const menu of ["users", "org", "rbac", "telegram", "audit"] as const) {
    const permission = SETTINGS_MENU_PERMISSIONS[menu];
    if (permission === null || codes.includes(permission)) menus.push(menu);
  }
  menus.push("account");
  return menus;
}

/** The permission code an app's module read opens; `null` opens for everyone. */
export const APP_VIEW_PERMISSIONS: Record<string, string | null> = {
  jobs: "jobs.ticket.view",
  planning: "planning.calendar.view",
  performance: "performance.kpi.view_personal",
  // Settings opens for every signed-in viewer: the Account tab is their own.
  settings: null,
  // The telegram module is viewer-personal: everyone links their own accounts.
  telegram: null,
  "audit-log": "auditlog.view",
  shoptify: "shoptify.order.view",
  // Every signed-in role files reports and reads back its own.
  "bug-reports": "bug-reports.report.create",
};

/** Whether the effective set opens an app's module. */
export function appAllowedByPermissions(
  moduleCode: string,
  codes: readonly string[],
): boolean {
  const permission = APP_VIEW_PERMISSIONS[moduleCode];
  return permission === null || codes.includes(permission);
}

/* ──────────────────────────── Settings ──────────────────────────── */

export type SettingsMenu =
  | "account"
  | "users"
  | "org"
  | "rbac"
  | "telegram"
  | "audit";

export const SETTINGS_MENU_LABELS: Record<SettingsMenu, string> = {
  account: "Account",
  users: "User Directory",
  org: "Org Structure",
  rbac: "RBAC",
  telegram: "Telegram Webhook",
  audit: "System Audit Logs",
};

/**
 * Settings menus the role may access, in display order.
 *
 * Every authenticated role manages its own credentials (`account`); the
 * administrative menus stay where they were. `EMPLOYEE` and `DEPT_HEAD` reach
 * Settings for the Account tab alone.
 */
export function settingsMenusFor(role: RoleCode | null): SettingsMenu[] {
  if (role === "SUPER_ADMIN" || role === "TECH_LEAD") {
    return ["users", "org", "rbac", "telegram", "audit", "account"];
  }
  if (role === "HR_MANAGER") return ["users", "account"];
  if (role === "DEPT_HEAD" || role === "EMPLOYEE") return ["account"];
  return [];
}

export function canViewSettingsApp(role: RoleCode | null): boolean {
  return settingsMenusFor(role).length > 0;
}

/* ──────────────────────────── Audit Log ─────────────────────────── */

export function canViewAuditLogApp(role: RoleCode | null): boolean {
  return role === "SUPER_ADMIN" || role === "TECH_LEAD";
}

/* ──────────────────────── Shopify Commerce ──────────────────────── */

/**
 * Commerce access: store credentials and money move through this app, so the
 * seeded matrix grants the technical roles. The server enforces the same
 * matrix per operation; this gate only decides what the route shell renders.
 */
export function canViewShoptifyApp(role: RoleCode | null): boolean {
  return role === "SUPER_ADMIN" || role === "TECH_LEAD";
}

/* ───────────────────────── Technical-role gate ───────────────────── */

/**
 * Roles whose work is technical administration.
 *
 * These are exactly the roles that reach the technical surfaces (Org
 * Structure, RBAC, System Audit Logs, the Audit Log app) — the places where
 * codes remain the record's content. Every other role reads the
 * natural-language view (see the `frontend/display-labels` capability).
 */
const TECHNICAL_ROLES: RoleCode[] = ["TECH_LEAD", "SUPER_ADMIN"];

export function isTechnicalViewer(role: RoleCode | null): boolean {
  return has(TECHNICAL_ROLES, role);
}

export const AUDIT_LOG_MODULES = [
  { code: "jobs", name: "Jobs & Projects" },
  { code: "planning", name: "Planning & Attendance" },
  { code: "performance", name: "Performance & Audit" },
  { code: "settings", name: "Settings & IAM" },
  { code: "audit-log", name: "Audit Log" },
] as const;
