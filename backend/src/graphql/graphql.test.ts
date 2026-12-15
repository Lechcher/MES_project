/**
 * GraphQL transport conformance.
 *
 * Exercises the versioned endpoint's observable behavior: the JSON envelope,
 * variable handling, partial results, introspection, and the authentication and
 * validation failures the contract requires.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Auth, createAuth } from "../auth";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { roles, session, user, userPermissions, userRoles } from "../db/schema";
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
let token: string;

const VIEWER_ID = crypto.randomUUID();

function request(body: unknown, bearer?: string): Request {
	return new Request("http://localhost:3001/api/v1/graphql", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
		},
		body: JSON.stringify(body),
	});
}

function execute(body: unknown, bearer?: string) {
	return executeGraphQL(body as never, {
		db,
		config,
		request: request(body, bearer),
		auth,
	});
}

/** The test config with only the production flag flipped: the validation
 * rules read `isProduction`, so this exercises the production gate without
 * needing a full production deployment configuration. */
function productionConfig(): AppConfig {
	return {
		...config,
		env: "production",
		isProduction: true,
		isDevelopment: false,
		isTest: false,
	};
}

function executeProduction(body: unknown, bearer?: string) {
	return executeGraphQL(body as never, {
		db,
		config: productionConfig(),
		request: request(body, bearer),
		auth,
	});
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
	});
	auth = createAuth(db, config);

	const departmentId = crypto.randomUUID();
	// The role carries its documented default grants: authorization reads
	// the permission matrix, so a grant-less role would grant nothing.
	await insertRoleWithDefaultGrants(db, "EMPLOYEE");

	// The department table is required by the user's foreign key.
	const { departments } = await import("../db/schema");
	await db.insert(departments).values({
		id: departmentId,
		code: "ENG",
		name: "Engineering",
	});

	await db.insert(user).values({
		id: VIEWER_ID,
		name: "Test Employee",
		email: "employee@example.test",
		userCode: "T-0001",
		departmentId,
		isActive: true,
		emailVerified: true,
	});

	const [role] = await db.select().from(roles);
	await db.insert(userRoles).values({
		id: crypto.randomUUID(),
		userId: VIEWER_ID,
		roleId: role.id,
	});

	token = `token-${crypto.randomUUID()}`;
	await db.insert(session).values({
		id: crypto.randomUUID(),
		token,
		userId: VIEWER_ID,
		expiresAt: new Date(Date.now() + 60 * 60 * 1000),
		createdAt: new Date(),
		updatedAt: new Date(),
		ipAddress: null,
		userAgent: null,
	});
});

afterAll(async () => {
	await testDb.close();
});

describe("request and response envelope", () => {
	test("executes a query and returns data in the documented envelope", async () => {
		const result = await execute(
			{
				query:
					"query { viewer { user { id fullName userCode department { code } roles { code } } } }",
			},
			token,
		);

		expect(result.errors).toBeUndefined();
		const data = result.data as {
			viewer: {
				user: {
					id: string;
					fullName: string;
					userCode: string;
					department: { code: string } | null;
					roles: { code: string }[];
				};
			};
		};
		expect(data.viewer.user.id).toBe(VIEWER_ID);
		expect(data.viewer.user.fullName).toBe("Test Employee");
		expect(data.viewer.user.userCode).toBe("T-0001");
		expect(data.viewer.user.department?.code).toBe("ENG");
		expect(data.viewer.user.roles.map((r) => r.code)).toEqual(["EMPLOYEE"]);
	});

	test("the viewer exposes the effective permission codes the server enforces", async () => {
		const result = await execute(
			{ query: "query { viewer { permissionCodes } }" },
			token,
		);
		expect(result.errors).toBeUndefined();
		const codes = (result.data as { viewer: { permissionCodes: string[] } })
			.viewer.permissionCodes;
		// The viewer holds the EMPLOYEE role's documented grants.
		expect(codes).toContain("jobs.ticket.view");
		expect(codes).toContain("jobs.ticket.cancel");
		// ...and not a capability the role does not grant.
		expect(codes).not.toContain("settings.rbac.manage");
	});

	test("an override moves the viewer's codes and the next operation alike", async () => {
		// Deny the role's cancel grant and grant review read directly.
		await db.insert(userPermissions).values([
			{
				id: crypto.randomUUID(),
				userId: VIEWER_ID,
				permissionId: "perm-jobs.ticket.cancel",
				effect: "DENY",
				setBy: null,
			},
			{
				id: crypto.randomUUID(),
				userId: VIEWER_ID,
				permissionId: "perm-bug-reports.review.read",
				effect: "GRANT",
				setBy: null,
			},
		]);
		const codes = (
			(await execute({ query: "query { viewer { permissionCodes } }" }, token))
				.data as { viewer: { permissionCodes: string[] } }
		).viewer.permissionCodes;
		expect(codes).not.toContain("jobs.ticket.cancel");
		expect(codes).toContain("bug-reports.review.read");

		// The very next operation follows the same set: the denied cancel is
		// refused, the granted review read is permitted.
		const denied = await execute(
			{
				query: `mutation { cancelTask(input: { taskId: "t-1", reason: "test" }) { id } }`,
			},
			token,
		);
		expect(denied.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
		const allowed = await execute(
			{ query: "{ bugReports { nodes { id } } }" },
			token,
		);
		expect(allowed.errors).toBeUndefined();
	});

	test("accepts variables and an operationName", async () => {
		const result = await execute(
			{
				query: `query Tasks($filter: TaskFilter) {
					tasks(filter: $filter, orderBy: END_DATE_ASC, limit: 2) {
						nodes { id state priority }
						pageInfo { offset limit totalCount hasNextPage }
					}
				}`,
				operationName: "Tasks",
				variables: { filter: { state: "ACT", isOverdue: false } },
			},
			token,
		);
		expect(result.errors).toBeUndefined();
		const connection = (
			result.data as {
				tasks: { nodes: unknown[]; pageInfo: { limit: number } };
			}
		).tasks;
		expect(Array.isArray(connection.nodes)).toBe(true);
		expect(connection.pageInfo.limit).toBe(2);
	});

	test("rejects a missing query field with a VALIDATION_FAILED code", async () => {
		const result = await execute({ variables: {} }, token);
		expect(result.data).toBeUndefined();
		expect(result.errors?.[0]?.message).toContain("`query` field is required");
		expect(result.errors?.[0]?.extensions?.code).toBe("VALIDATION_FAILED");
	});

	test("rejects an unknown field during validation", async () => {
		const result = await execute({ query: "{ notARealField }" }, token);
		expect(result.data).toBeUndefined();
		expect(result.errors?.length).toBeGreaterThan(0);
	});

	test("rejects an unknown argument before any resolver runs", async () => {
		const result = await execute(
			{ query: "query { viewer(unknownArgument: 1) { user { id } } }" },
			token,
		);
		expect(result.data).toBeUndefined();
		expect(result.errors?.[0]?.extensions?.code).toBe("VALIDATION_FAILED");
	});

	test("rejects a syntax error without executing", async () => {
		const result = await execute({ query: "query { viewer { " }, token);
		expect(result.data).toBeUndefined();
		expect(result.errors?.length).toBeGreaterThan(0);
	});

	test("allows introspection", async () => {
		const result = await execute(
			{ query: "{ __schema { queryType { name } } }" },
			token,
		);
		expect(result.errors).toBeUndefined();
		expect(
			(result.data as { __schema: { queryType: { name: string } } }).__schema
				.queryType.name,
		).toBe("Query");
	});

	test("allows __type introspection outside production", async () => {
		const result = await execute(
			{ query: '{ __type(name: "Query") { name } }' },
			token,
		);
		expect(result.errors).toBeUndefined();
		expect((result.data as { __type: { name: string } }).__type.name).toBe(
			"Query",
		);
	});

	test("production rejects __schema even for an authenticated caller", async () => {
		const result = await executeProduction(
			{ query: "{ __schema { queryType { name } } }" },
			token,
		);
		expect(result.data).toBeUndefined();
		expect(result.errors?.[0]?.extensions?.code).toBe("VALIDATION_FAILED");
	});

	test("production rejects __type even for an authenticated caller", async () => {
		const result = await executeProduction(
			{ query: '{ __type(name: "Query") { name } }' },
			token,
		);
		expect(result.data).toBeUndefined();
		expect(result.errors?.[0]?.extensions?.code).toBe("VALIDATION_FAILED");
	});

	test("production still executes ordinary operations", async () => {
		const result = await executeProduction(
			{ query: "{ viewer { user { id } } }" },
			token,
		);
		expect(result.errors).toBeUndefined();
		expect(
			(result.data as { viewer: { user: { id: string } } }).viewer.user.id,
		).toBe(VIEWER_ID);
	});

	test("production validation errors carry no field-name suggestion", async () => {
		const result = await executeProduction(
			{ query: "{ viewr { user { id } } }" },
			token,
		);
		expect(result.data).toBeUndefined();
		expect(result.errors?.[0]?.extensions?.code).toBe("VALIDATION_FAILED");
		expect(result.errors?.[0]?.message).toContain(
			'Cannot query field "viewr" on type "Query".',
		);
		expect(result.errors?.[0]?.message).not.toContain("Did you mean");
	});

	test("development validation errors may suggest the field name", async () => {
		const result = await execute({ query: "{ viewr { user { id } } }" }, token);
		expect(result.data).toBeUndefined();
		expect(result.errors?.[0]?.message).toContain("Did you mean");
	});
});

describe("partial results", () => {
	test("returns successful fields alongside the failing field's error", async () => {
		// `viewer` resolves for an EMPLOYEE, while `project` is refused. `project`
		// is nullable, so the response keeps the successful field and reports the
		// failure — the contract's partial-result behavior.
		const result = await execute(
			{
				query: `{
					viewer { user { id } }
					project(id: "00000000-0000-4000-8000-000000000000") { id }
				}`,
			},
			token,
		);

		expect((result.data as { viewer: unknown }).viewer).toBeDefined();
		expect((result.data as { project: unknown }).project).toBeNull();
		expect(result.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
	});
});

describe("authentication", () => {
	test("resolves viewer to null without a token", async () => {
		const result = await execute({ query: "{ viewer { user { id } } }" });
		expect(result.errors).toBeUndefined();
		expect((result.data as { viewer: unknown }).viewer).toBeNull();
	});

	test("rejects a protected query without a token", async () => {
		const result = await execute({ query: "{ ticketStates { code } }" });
		expect(result.errors?.[0]?.extensions?.code).toBe("UNAUTHENTICATED");
	});

	test("rejects a protected mutation without a token", async () => {
		const result = await execute({ query: "mutation { logout }" });
		expect(result.errors?.[0]?.extensions?.code).toBe("UNAUTHENTICATED");
	});

	test("rejects an unknown token", async () => {
		const result = await execute(
			{ query: "{ ticketStates { code } }" },
			"not-a-real-token",
		);
		expect(result.errors?.[0]?.extensions?.code).toBe("UNAUTHENTICATED");
	});

	test("rejects an expired session", async () => {
		const expired = `expired-${crypto.randomUUID()}`;
		await db.insert(session).values({
			id: crypto.randomUUID(),
			token: expired,
			userId: VIEWER_ID,
			expiresAt: new Date(Date.now() - 1000),
			createdAt: new Date(Date.now() - 2000),
			updatedAt: new Date(Date.now() - 2000),
			ipAddress: null,
			userAgent: null,
		});

		const result = await execute(
			{ query: "{ ticketStates { code } }" },
			expired,
		);
		expect(result.errors?.[0]?.extensions?.code).toBe("UNAUTHENTICATED");
	});
});

describe("registry reads", () => {
	test("an authenticated role can read the ticket-state registry", async () => {
		const result = await execute(
			{ query: "{ ticketStates { code name } }" },
			token,
		);
		expect(result.errors).toBeUndefined();
		expect(
			Array.isArray((result.data as { ticketStates: unknown[] }).ticketStates),
		).toBe(true);
	});

	test("an authenticated role can read the leave-code registry", async () => {
		const result = await execute(
			{ query: "{ leaveCodes { code payrollRule } }" },
			token,
		);
		expect(result.errors).toBeUndefined();
		expect(
			Array.isArray((result.data as { leaveCodes: unknown[] }).leaveCodes),
		).toBe(true);
	});
});
