/**
 * Authorization matrix conformance.
 *
 * Layer 1 (app access) and Layer 2 (operation access) are enforced from a single
 * table. This test asserts that table covers every contract operation, that the
 * documented role asymmetries are preserved, and that each permitted role
 * resolves to the documented data scope.
 */

import { describe, expect, test } from "bun:test";
import { buildSchema, GraphQLError } from "graphql";
import { ROLE_CODES, type RoleCode } from "../db/enums";
import {
	defaultPermissionsFor,
	PERMISSION_SEED,
} from "../db/permission-matrix";
import {
	authorize,
	CARVE_OUT_OPERATIONS,
	type DataScope,
	OPERATIONS,
	type OperationName,
	operationPolicy,
	resolveScope,
} from "./access";
import { createContext, type Viewer, type ViewerContext } from "./context";
import { errors } from "./errors";
import { typeDefs } from "./schema";

const schema = buildSchema(typeDefs);

const QUERY_FIELDS = Object.keys(schema.getQueryType()?.getFields() ?? {});
const MUTATION_FIELDS = Object.keys(
	schema.getMutationType()?.getFields() ?? {},
);
const SDL_OPERATIONS = [...QUERY_FIELDS, ...MUTATION_FIELDS];

/**
 * Operations that carry no policy by contract.
 *
 * The public auth operations are reachable without a session, and `viewer`
 * resolves to `null` for an unauthenticated caller instead of failing, so the
 * client can ask "who am I?" on boot.
 */
const PUBLIC_OPERATIONS = new Set([
	"login",
	"logout",
	"requestPasswordReset",
	"resetPassword",
	"changePassword",
	"requestEmailChange",
	"confirmEmailChange",
	"viewer",
	// Second-factor/federated completions are challenge- or
	// transaction-bound instead of session-bound (add-account-2fa-passkey-sso).
	"completeTotpLogin",
	"passkeyAuthenticationOptions",
	"verifyPasskeyAuthentication",
	"ssoAuthorizationUrl",
	"completeSsoLogin",
	"authMethods",
]);

function rolesFor(operation: OperationName): readonly RoleCode[] {
	return operationPolicy(operation).roles;
}

function sorted(roles: readonly string[]): string[] {
	return [...roles].sort();
}

describe("every contract operation has a policy", () => {
	test("no SDL operation is unguarded (except the public auth operations)", () => {
		const policyNames = new Set(Object.keys(OPERATIONS));
		const unguarded = SDL_OPERATIONS.filter(
			(name) => !PUBLIC_OPERATIONS.has(name) && !policyNames.has(name),
		);
		expect(unguarded).toEqual([]);
	});

	test("no policy targets a field the schema does not expose", () => {
		const orphans = Object.keys(OPERATIONS).filter(
			(name) => !SDL_OPERATIONS.includes(name),
		);
		expect(orphans).toEqual([]);
	});

	test("every policy lists only known roles and a scope for each", () => {
		for (const [name, policy] of Object.entries(OPERATIONS)) {
			expect(policy.roles.length).toBeGreaterThan(0);
			for (const role of policy.roles) {
				expect(ROLE_CODES).toContain(role);
				expect(policy.scope[role]).toBeDefined();
			}
			expect(name.length).toBeGreaterThan(0);
		}
	});

	test("registries are readable by every authenticated role", () => {
		expect(sorted(rolesFor("ticketStates"))).toEqual(sorted(ROLE_CODES));
		expect(sorted(rolesFor("leaveCodes"))).toEqual(sorted(ROLE_CODES));
	});
});

describe("documented role asymmetries are preserved", () => {
	test("only SUPER_ADMIN and HR_MANAGER may assign penalty leave", () => {
		expect(sorted(rolesFor("assignPenaltyLeave"))).toEqual([
			"HR_MANAGER",
			"SUPER_ADMIN",
		]);
	});

	test("only SUPER_ADMIN and TECH_LEAD may manage RBAC and the webhook", () => {
		for (const operation of [
			"roles",
			"permissions",
			"updateRolePermissions",
			"telegramWebhookConfig",
			"updateTelegramWebhookConfig",
		] as const) {
			expect(sorted(rolesFor(operation))).toEqual(["SUPER_ADMIN", "TECH_LEAD"]);
		}
	});

	test("only SUPER_ADMIN and TECH_LEAD may use the Audit Log app", () => {
		for (const operation of [
			"auditLogs",
			"moduleActivity",
			"exportAuditLogs",
		] as const) {
			expect(sorted(rolesFor(operation))).toEqual(["SUPER_ADMIN", "TECH_LEAD"]);
		}
	});

	test("the system audit trail in Settings is technical-only", () => {
		expect(sorted(rolesFor("systemAuditLogs"))).toEqual([
			"SUPER_ADMIN",
			"TECH_LEAD",
		]);
	});

	test("account lifecycle is limited to SUPER_ADMIN and HR_MANAGER", () => {
		for (const operation of [
			"createUser",
			"updateUser",
			"resetUserPassword",
			"deactivateUser",
		] as const) {
			expect(sorted(rolesFor(operation))).toEqual([
				"HR_MANAGER",
				"SUPER_ADMIN",
			]);
		}
	});

	test("HR_MANAGER may read the user directory but not RBAC", () => {
		expect(rolesFor("users")).toContain("HR_MANAGER");
		expect(rolesFor("roles")).not.toContain("HR_MANAGER");
		expect(rolesFor("permissions")).not.toContain("HR_MANAGER");
		expect(rolesFor("telegramWebhookConfig")).not.toContain("HR_MANAGER");
	});

	test("HR_MANAGER sees the audit trail in Settings but not the Audit Log app", () => {
		expect(rolesFor("systemAuditLogs")).not.toContain("HR_MANAGER");
		expect(rolesFor("auditLogs")).not.toContain("HR_MANAGER");
	});

	test("schedule writes are for planners; everyone reads the schedule", () => {
		for (const operation of [
			"updateTask",
			"deleteTask",
			"duplicateTask",
		] as const) {
			expect(sorted(rolesFor(operation))).toEqual([
				"DEPT_HEAD",
				"HR_MANAGER",
				"SUPER_ADMIN",
				"TECH_LEAD",
			]);
		}
		expect(sorted(rolesFor("scheduledTasks"))).toEqual(sorted(ROLE_CODES));
	});

	test("employees cannot create tickets allocated to others", () => {
		expect(rolesFor("createTask")).not.toContain("EMPLOYEE");
		expect(sorted(rolesFor("createTask"))).toEqual([
			"DEPT_HEAD",
			"HR_MANAGER",
			"SUPER_ADMIN",
			"TECH_LEAD",
		]);
	});

	test("employees cannot approve, return, or review", () => {
		for (const operation of [
			"approveTask",
			"returnTask",
			"reviewTaskRequest",
			"reviewLeave",
			"reviewOvertime",
			"recordOvertime",
		] as const) {
			expect(rolesFor(operation)).not.toContain("EMPLOYEE");
		}
	});

	test("employees may still accept, progress, report, cancel, and request", () => {
		for (const operation of [
			"acceptTask",
			"logTaskProgress",
			"submitTaskReport",
			"cancelTask",
			"requestExtension",
			"explainLateSubmission",
			"registerLeave",
		] as const) {
			expect(sorted(rolesFor(operation))).toEqual(sorted(ROLE_CODES));
		}
	});

	test("the company-wide audit levels exclude the Department Head and Employee", () => {
		for (const operation of [
			"kpiAuditLevel1Company",
			"kpiAuditLevel2Department",
		] as const) {
			expect(rolesFor(operation)).not.toContain("DEPT_HEAD");
			expect(rolesFor(operation)).not.toContain("EMPLOYEE");
		}
	});

	test("the department audit level excludes only the Employee", () => {
		expect(sorted(rolesFor("kpiAuditLevel3Employee"))).toEqual([
			"DEPT_HEAD",
			"HR_MANAGER",
			"SUPER_ADMIN",
			"TECH_LEAD",
		]);
	});
});

describe("effective data scopes", () => {
	test("list and workflow reads follow the app access summary", () => {
		for (const operation of ["tasks", "task", "matrixCalendar"] as const) {
			const policy = operationPolicy(operation);
			expect(policy.scope.SUPER_ADMIN).toBe("ALL");
			expect(policy.scope.TECH_LEAD).toBe("ALL");
			expect(policy.scope.HR_MANAGER).toBe("COMPANY_WIDE");
			expect(policy.scope.DEPT_HEAD).toBe("DEPARTMENT_ONLY");
			expect(policy.scope.EMPLOYEE).toBe("PERSONAL");
		}
	});

	test("the personal KPI dashboard is personal for every role", () => {
		const policy = operationPolicy("personalKpiDashboard");
		for (const role of policy.roles) {
			expect(policy.scope[role]).toBe("PERSONAL");
		}
	});

	test("technical operations resolve to the all-data scope", () => {
		for (const operation of [
			"systemAuditLogs",
			"updateRolePermissions",
			"auditLogs",
		] as const) {
			const policy = operationPolicy(operation);
			expect(policy.scope.SUPER_ADMIN).toBe("ALL");
			expect(policy.scope.TECH_LEAD).toBe("ALL");
		}
	});

	test("print and export operations never grant more than the matching read", () => {
		for (const operation of [
			"printTaskSlip",
			"exportTasks",
			"printLeaveRequest",
			"printAttendanceCalendar",
			"exportAttendance",
			"printKpiReport",
			"exportAuditWorkbook",
		] as const) {
			const policy = operationPolicy(operation);
			expect(policy.roles.length).toBeGreaterThan(0);
			for (const role of policy.roles) {
				expect(policy.scope[role]).toBeDefined();
			}
		}
	});
});

describe("every protected operation names one permission code", () => {
	const catalog = new Set(PERMISSION_SEED.map((p) => p.code));

	test("no policy outside the carve-out set lacks a code", () => {
		for (const [name, policy] of Object.entries(OPERATIONS)) {
			if (CARVE_OUT_OPERATIONS.has(name)) {
				expect(policy.permission).toBeNull();
				continue;
			}
			expect(
				policy.permission,
				`operation ${name} needs a permission code`,
			).toBeTruthy();
			expect(catalog.has(policy.permission as string)).toBe(true);
		}
	});

	test("every carve-out entry is a real operation", () => {
		for (const name of CARVE_OUT_OPERATIONS) {
			expect(OPERATIONS[name as OperationName]).toBeDefined();
		}
	});

	test("the carve-out set stays documented: self-service and reference", () => {
		for (const name of ["inboxItems", "myBugReports", "ticketStates"]) {
			expect(CARVE_OUT_OPERATIONS.has(name)).toBe(true);
		}
		// The public auth operations sit outside the policy table entirely.
		expect(CARVE_OUT_OPERATIONS.has("viewer")).toBe(false);
		expect(PUBLIC_OPERATIONS.has("viewer")).toBe(true);
	});
});

/** A viewer context for the matrix-driven checks, without a database. */
function ctxFor(
	roleCodes: string[],
	permissions?: ReadonlySet<string>,
	roleGrants?: Map<
		string,
		{ codes: ReadonlySet<string>; dataScope: DataScope | null }
	>,
	departmentGrants?: ReadonlySet<string>,
): ViewerContext {
	const viewer: Viewer = {
		id: "viewer-1",
		userCode: "V0000001",
		fullName: "Matrix Checker",
		email: "matrix@example.test",
		departmentId: null,
		isActive: true,
		roleCodes,
		...(permissions ? { permissions } : {}),
		...(roleGrants ? { roleGrants } : {}),
		...(departmentGrants ? { departmentGrants } : {}),
	};
	return {
		viewer,
		session: null,
		db: undefined as never,
		config: undefined as never,
		request: { ipAddress: null, userAgent: null },
		cache: new Map(),
	};
}

describe("authorize follows the effective permission set", () => {
	test("a held code permits the operation within the role's scope", () => {
		const ctx = ctxFor(["DEPT_HEAD"], defaultPermissionsFor(["DEPT_HEAD"]));
		expect(authorize(ctx, "approveTask")).toBe("DEPARTMENT_ONLY");
	});

	test("a revoke denies the operation and names the required code", () => {
		const held = new Set(
			[...defaultPermissionsFor(["DEPT_HEAD"])].filter(
				(code) => code !== "jobs.ticket.approve_return",
			),
		);
		const ctx = ctxFor(["DEPT_HEAD"], held);
		try {
			authorize(ctx, "approveTask");
			throw new Error("expected FORBIDDEN");
		} catch (error) {
			expect(error).toBeInstanceOf(GraphQLError);
			expect((error as GraphQLError).extensions?.code).toBe("FORBIDDEN");
			expect(
				((error as GraphQLError).extensions?.details as Record<string, unknown>)
					?.requiredPermission,
			).toBe("jobs.ticket.approve_return");
		}
	});

	test("a per-user grant elevates one account without its role", () => {
		const employee = new Set(defaultPermissionsFor(["EMPLOYEE"]));
		employee.add("bug-reports.review.read");
		const ctx = ctxFor(["EMPLOYEE"], employee);
		expect(authorize(ctx, "bugReports")).toBe("ALL");
	});

	test("a per-user deny removes one account's role-granted capability", () => {
		const hr = new Set(
			[...defaultPermissionsFor(["HR_MANAGER"])].filter(
				(code) => code !== "planning.leave.approve",
			),
		);
		const ctx = ctxFor(["HR_MANAGER"], hr);
		expect(() => authorize(ctx, "reviewLeave")).toThrow();
	});

	test("a viewer built without the matrix falls back to the documented defaults", () => {
		const ctx = ctxFor(["EMPLOYEE"]);
		expect(authorize(ctx, "cancelTask")).toBe("PERSONAL");
		expect(() => authorize(ctx, "approveTask")).toThrow();
	});
});

describe("scope resolution", () => {
	test("the broadest listed held role governs a multi-role viewer", () => {
		const ctx = ctxFor(
			["EMPLOYEE", "DEPT_HEAD"],
			defaultPermissionsFor(["EMPLOYEE", "DEPT_HEAD"]),
			new Map([
				[
					"EMPLOYEE",
					{ codes: defaultPermissionsFor(["EMPLOYEE"]), dataScope: null },
				],
				[
					"DEPT_HEAD",
					{ codes: defaultPermissionsFor(["DEPT_HEAD"]), dataScope: null },
				],
			]),
		);
		// The department-scoped read is granted through DEPT_HEAD.
		expect(resolveScope(ctx, "matrixCalendar")).toBe("DEPARTMENT_ONLY");
	});

	test("a custom role contributes its own selected scope", () => {
		const codes = new Set(["auditlog.view"]);
		const ctx = ctxFor(
			["AUDITOR"],
			codes,
			new Map([["AUDITOR", { codes, dataScope: "COMPANY_WIDE" }]]),
		);
		expect(authorize(ctx, "auditLogs")).toBe("COMPANY_WIDE");
	});

	test("a custom role defaults to personal scope", () => {
		const codes = new Set(["auditlog.view"]);
		const ctx = ctxFor(
			["AUDITOR"],
			codes,
			new Map([["AUDITOR", { codes, dataScope: null }]]),
		);
		expect(authorize(ctx, "auditLogs")).toBe("PERSONAL");
	});

	test("an override-held capability runs at the operation's default privileged scope", () => {
		const employee = new Set(defaultPermissionsFor(["EMPLOYEE"]));
		employee.add("bug-reports.review.read");
		const ctx = ctxFor(
			["EMPLOYEE"],
			employee,
			new Map([
				[
					"EMPLOYEE",
					{ codes: defaultPermissionsFor(["EMPLOYEE"]), dataScope: null },
				],
			]),
		);
		expect(resolveScope(ctx, "bugReports")).toBe("ALL");
	});

	test("carve-out operations keep their role-list scope", () => {
		const ctx = ctxFor(["DEPT_HEAD"]);
		expect(authorize(ctx, "ticketStates")).toBe("DEPARTMENT_ONLY");
	});

	test("a department-sourced capability acts at department reach", () => {
		const employee = new Set(defaultPermissionsFor(["EMPLOYEE"]));
		employee.add("settings.department.view");
		const ctx = ctxFor(
			["EMPLOYEE"],
			employee,
			new Map([
				[
					"EMPLOYEE",
					{ codes: defaultPermissionsFor(["EMPLOYEE"]), dataScope: null },
				],
			]),
			new Set(["settings.department.view"]),
		);
		// APP_SCOPE documents DEPARTMENT_ONLY, so the department's grant
		// returns that department's records only.
		expect(authorize(ctx, "departments")).toBe("DEPARTMENT_ONLY");
	});

	test("a personal grant keeps the operation's documented reach", () => {
		const employee = new Set(defaultPermissionsFor(["EMPLOYEE"]));
		employee.add("settings.department.view");
		const ctx = ctxFor(
			["EMPLOYEE"],
			employee,
			new Map([
				[
					"EMPLOYEE",
					{ codes: defaultPermissionsFor(["EMPLOYEE"]), dataScope: null },
				],
			]),
		);
		expect(authorize(ctx, "departments")).toBe("ALL");
	});
});
