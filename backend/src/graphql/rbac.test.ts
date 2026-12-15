/**
 * RBAC management contract: the department layer, the two grid feeds, and
 * the combined role-and-override save.
 *
 * Runs over the versioned GraphQL endpoint so the policy table, the resolvers,
 * the domain guards, the audit trail, and the change-area mapping are all
 * exercised together.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { ExecutionResult } from "graphql";
import { type Auth, createAuth } from "../auth";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import {
	departments,
	departmentPermissions,
	session,
	systemAuditLogs,
	user,
	userRoles,
} from "../db/schema";
import {
	createTestDatabase,
	insertRoleWithDefaultGrants,
	type TestDatabase,
} from "../db/test-db";
import { executeGraphQL } from "./index";

let testDb: TestDatabase;
let db: DatabaseHandle;
let auth: Auth;
let config: AppConfig;

const DEPT_A = crypto.randomUUID();
const DEPT_B = crypto.randomUUID();
const TECH_ID = crypto.randomUUID();
const HR_ID = crypto.randomUUID();
const EMPLOYEE_A_ID = crypto.randomUUID();
const EMPLOYEE_B_ID = crypto.randomUUID();

const tokens = new Map<string, string>();

async function addAccount(input: {
	id: string;
	email: string;
	name: string;
	userCode: string;
	departmentId: string;
	roleCode: string;
}) {
	await db.insert(user).values({
		id: input.id,
		name: input.name,
		email: input.email,
		userCode: input.userCode,
		departmentId: input.departmentId,
		isActive: true,
		emailVerified: true,
	});
	const [existing] = await db
		.select({ roleId: userRoles.roleId })
		.from(userRoles)
		.where(eq(userRoles.userId, input.id))
		.limit(1);
	if (existing) throw new Error("account already carries a role");
	await db.insert(userRoles).values({
		id: crypto.randomUUID(),
		userId: input.id,
		roleId: `role-${input.roleCode}`,
	});

	const token = `token-${crypto.randomUUID()}`;
	await db.insert(session).values({
		id: crypto.randomUUID(),
		token,
		userId: input.id,
		expiresAt: new Date(Date.now() + 60 * 60 * 1000),
		createdAt: new Date(),
		updatedAt: new Date(),
		ipAddress: null,
		userAgent: null,
	});
	tokens.set(input.id, token);
}

function execute(body: unknown, userId: string) {
	const token = tokens.get(userId);
	return executeGraphQL(body as never, {
		db,
		config,
		request: new Request("http://localhost:3001/api/v1/graphql", {
			method: "POST",
			headers: {
				"content-type": "application/json",
				...(token ? { authorization: `Bearer ${token}` } : {}),
			},
			body: JSON.stringify(body),
		}),
		auth,
	});
}

function errorCode(result: ExecutionResult): unknown {
	const extensions = result.errors?.[0]?.extensions as
		| Record<string, unknown>
		| undefined;
	return extensions?.code;
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
	});
	auth = createAuth(db, config);

	await db.insert(departments).values([
		{ id: DEPT_A, code: "DEPTA", name: "Department A" },
		{ id: DEPT_B, code: "DEPTB", name: "Department B" },
	]);
	await insertRoleWithDefaultGrants(db, "TECH_LEAD");
	await insertRoleWithDefaultGrants(db, "HR_MANAGER");
	await insertRoleWithDefaultGrants(db, "EMPLOYEE");

	await addAccount({
		id: TECH_ID,
		email: "tech@example.test",
		name: "Tech Lead",
		userCode: "R-0001",
		departmentId: DEPT_A,
		roleCode: "TECH_LEAD",
	});
	await addAccount({
		id: HR_ID,
		email: "hr@example.test",
		name: "HR Manager",
		userCode: "R-0002",
		departmentId: DEPT_A,
		roleCode: "HR_MANAGER",
	});
	await addAccount({
		id: EMPLOYEE_A_ID,
		email: "employee-a@example.test",
		name: "Employee A",
		userCode: "R-0003",
		departmentId: DEPT_A,
		roleCode: "EMPLOYEE",
	});
	await addAccount({
		id: EMPLOYEE_B_ID,
		email: "employee-b@example.test",
		name: "Employee B",
		userCode: "R-0004",
		departmentId: DEPT_B,
		roleCode: "EMPLOYEE",
	});
});

afterAll(async () => {
	await testDb.close();
});

describe("department permission settings", () => {
	test("a department's set is replaced, audited, and read back", async () => {
		const applied = await execute(
			{
				query: `mutation Apply($input: UpdateDepartmentPermissionsInput!) {
					updateDepartmentPermissions(input: $input) {
						departmentId
						codes
						memberCount
					}
				}`,
				variables: {
					input: {
						departmentId: DEPT_A,
						codes: ["planning.calendar.view", "settings.department.view"],
					},
				},
			},
			TECH_ID,
		);
		expect(applied.errors).toBeUndefined();
		expect(
			(
				applied.data as {
					updateDepartmentPermissions: { codes: string[]; memberCount: number };
				}
			).updateDepartmentPermissions.codes,
		).toEqual(["planning.calendar.view", "settings.department.view"]);

		const read = await execute(
			{
				query: `query Read($id: ID!) {
					departmentPermissions(departmentId: $id) { codes memberCount }
				}`,
				variables: { id: DEPT_A },
			},
			TECH_ID,
		);
		expect(read.errors).toBeUndefined();
		expect(
			(read.data as { departmentPermissions: { codes: string[] } })
				.departmentPermissions.codes,
		).toEqual(["planning.calendar.view", "settings.department.view"]);

		const events = await db.select().from(systemAuditLogs);
		const updates = events.filter(
			(row) => row.action === "department.permissions.update",
		);
		expect(updates).toHaveLength(1);
		expect(updates[0]?.resourceId).toBe(DEPT_A);
	});

	test("an unknown department is NOT_FOUND and an unknown code is refused", async () => {
		const missing = await execute(
			{
				query: `mutation Apply($input: UpdateDepartmentPermissionsInput!) {
					updateDepartmentPermissions(input: $input) { codes }
				}`,
				variables: { input: { departmentId: "no-such", codes: [] } },
			},
			TECH_ID,
		);
		expect(errorCode(missing)).toBe("NOT_FOUND");

		const badCode = await execute(
			{
				query: `mutation Apply($input: UpdateDepartmentPermissionsInput!) {
					updateDepartmentPermissions(input: $input) { codes }
				}`,
				variables: { input: { departmentId: DEPT_B, codes: ["nope.nope"] } },
			},
			TECH_ID,
		);
		expect(errorCode(badCode)).toBe("VALIDATION_FAILED");
		const stored = await db
			.select()
			.from(departmentPermissions)
			.where(eq(departmentPermissions.departmentId, DEPT_B));
		expect(stored).toHaveLength(0);
	});

	test("a non-technical role is FORBIDDEN from every RBAC operation", async () => {
		for (const body of [
			{ query: `{ rbacDepartments { id } }` },
			{ query: `{ rbacPeople { nodes { id } } }` },
			{ query: `{ departmentPermissions(departmentId: "${DEPT_A}") { codes } }` },
			{
				query: `mutation { updateDepartmentPermissions(input: { departmentId: "${DEPT_A}", codes: [] }) { codes } }`,
			},
			{
				query: `mutation { updateUserPermissions(input: { userId: "${HR_ID}", grants: [], denies: [] }) { userId } }`,
			},
		]) {
			const result = await execute(body, HR_ID);
			expect(errorCode(result)).toBe("FORBIDDEN");
		}
	});
});

describe("the two RBAC grid feeds", () => {
	test("the department feed carries member and granted counts", async () => {
		const result = await execute(
			{
				query: `{ rbacDepartments { id name departmentType memberCount grantedCount } }`,
			},
			TECH_ID,
		);
		expect(result.errors).toBeUndefined();
		const rows = (
			result.data as {
				rbacDepartments: Array<{
					id: string;
					memberCount: number;
					grantedCount: number;
				}>;
			}
		).rbacDepartments;
		// The migrated database also carries the `dept-unassigned`
		// placeholder; the two fixtures are the rows under test.
		expect(rows.length).toBeGreaterThanOrEqual(2);
		const a = rows.find((row) => row.id === DEPT_A);
		expect(a?.memberCount).toBe(3);
		expect(a?.grantedCount).toBe(2);
		const b = rows.find((row) => row.id === DEPT_B);
		expect(b?.memberCount).toBe(1);
		expect(b?.grantedCount).toBe(0);
	});

	test("the person feed is searchable and carries roles and override counts", async () => {
		const result = await execute(
			{
				query: `query People($filter: UserFilter) {
					rbacPeople(filter: $filter, offset: 0, limit: 10) {
						nodes {
							id
							userCode
							fullName
							department { name }
							roleCodes
							overrideCount
						}
						pageInfo { totalCount }
					}
				}`,
				variables: { filter: { search: "Employee" } },
			},
			TECH_ID,
		);
		expect(result.errors).toBeUndefined();
		const page = (
			result.data as {
				rbacPeople: {
					nodes: Array<{
						id: string;
						userCode: string;
						department: { name: string } | null;
						roleCodes: string[];
						overrideCount: number;
					}>;
					pageInfo: { totalCount: number };
				};
			}
		).rbacPeople;
		expect(page.pageInfo.totalCount).toBe(2);
		const employeeA = page.nodes.find((row) => row.id === EMPLOYEE_A_ID);
		expect(employeeA?.userCode).toBe("R-0003");
		expect(employeeA?.department?.name).toBe("Department A");
		expect(employeeA?.roleCodes).toEqual(["EMPLOYEE"]);
		expect(employeeA?.overrideCount).toBe(0);
	});
});

describe("the person save writes roles and overrides together", () => {
	test("roles and a deny land in one Apply", async () => {
		const result = await execute(
			{
				query: `mutation Save($input: UpdateUserPermissionsInput!) {
					updateUserPermissions(input: $input) {
						userId
						roleCodes
						departmentGrants
						grants
						denies
						effective
					}
				}`,
				variables: {
					input: {
						userId: EMPLOYEE_B_ID,
						grants: ["bug-reports.review.read"],
						denies: ["jobs.ticket.cancel"],
						roleCodes: ["EMPLOYEE"],
					},
				},
			},
			TECH_ID,
		);
		expect(result.errors).toBeUndefined();
		const saved = (
			result.data as {
				updateUserPermissions: {
					roleCodes: string[];
					grants: string[];
					denies: string[];
					effective: string[];
					departmentGrants: string[];
				};
			}
		).updateUserPermissions;
		expect(saved.roleCodes).toEqual(["EMPLOYEE"]);
		expect(saved.grants).toEqual(["bug-reports.review.read"]);
		expect(saved.denies).toEqual(["jobs.ticket.cancel"]);
		expect(saved.effective).not.toContain("jobs.ticket.cancel");
		// Department B grants nothing, so the department layer is empty.
		expect(saved.departmentGrants).toEqual([]);
	});

	test("saving no roles keeps the person's held roles", async () => {
		const result = await execute(
			{
				query: `mutation Save($input: UpdateUserPermissionsInput!) {
					updateUserPermissions(input: $input) { roleCodes denies }
				}`,
				variables: {
					input: {
						userId: EMPLOYEE_B_ID,
						grants: [],
						denies: [],
					},
				},
			},
			TECH_ID,
		);
		expect(result.errors).toBeUndefined();
		expect(
			(result.data as { updateUserPermissions: { roleCodes: string[] } })
				.updateUserPermissions.roleCodes,
		).toEqual(["EMPLOYEE"]);
	});

	test("an empty role list is refused and leaves the roles alone", async () => {
		const result = await execute(
			{
				query: `mutation Save($input: UpdateUserPermissionsInput!) {
					updateUserPermissions(input: $input) { roleCodes }
				}`,
				variables: {
					input: {
						userId: EMPLOYEE_B_ID,
						grants: [],
						denies: [],
						roleCodes: [],
					},
				},
			},
			TECH_ID,
		);
		expect(errorCode(result)).toBe("RULE_VIOLATION");
		const held = await db
			.select()
			.from(userRoles)
			.where(eq(userRoles.userId, EMPLOYEE_B_ID));
		expect(held).toHaveLength(1);
	});

	test("a department grant reaches its members' effective sets", async () => {
		const applied = await execute(
			{
				query: `mutation Apply($input: UpdateDepartmentPermissionsInput!) {
					updateDepartmentPermissions(input: $input) { codes }
				}`,
				variables: {
					input: {
						departmentId: DEPT_B,
						codes: ["settings.department.view"],
					},
				},
			},
			TECH_ID,
		);
		expect(applied.errors).toBeUndefined();

		const read = await execute(
			{
				query: `query Read($id: ID!) {
					userPermissions(userId: $id) { departmentGrants effective }
				}`,
				variables: { id: EMPLOYEE_B_ID },
			},
			TECH_ID,
		);
		expect(read.errors).toBeUndefined();
		const view = (
			read.data as {
				userPermissions: { departmentGrants: string[]; effective: string[] };
			}
		).userPermissions;
		expect(view.departmentGrants).toEqual(["settings.department.view"]);
		expect(view.effective).toContain("settings.department.view");
	});
});
