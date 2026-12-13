/**
 * Bug report resolvers.
 *
 * Six operations over the bug-report module: filing, the caller's own list,
 * the reviewer's list, one report's detail, and the two review mutations.
 * What is under test is the server-side contract — the viewer scoping lives
 * in the arguments' absence, review operations are refused for a caller
 * without review permissions, a foreign report answers like one that does
 * not exist, and the write failures carry their documented codes.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type Auth, createAuth } from "../../auth";
import { type AppConfig, loadConfig } from "../../config";
import { defaultPermissionsFor } from "../../db/permission-matrix";
import {
	attachments,
	bugReports,
	departments,
	roles,
	session,
	user,
	userRoles,
} from "../../db/schema";
import {
	createTestDatabase,
	insertRoleWithDefaultGrants,
	type TestDatabase,
} from "../../db/test-db";
import { executeGraphQL } from "../index";

const REPORTER_ID = "br-reporter";
const OTHER_ID = "br-other";
const REVIEWER_ID = "br-reviewer";

let testDb: TestDatabase;
let db: TestDatabase["db"];
let config: AppConfig;
let auth: Auth;
let reporterToken: string;
let otherToken: string;
let reviewerToken: string;

async function execute(
	body: { query: string; variables?: Record<string, unknown> },
	bearer?: string,
) {
	const request = new Request("http://localhost:3001/api/v1/graphql", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
		},
		body: JSON.stringify(body),
	});
	return executeGraphQL(body as never, {
		db,
		config,
		request,
		auth,
	});
}

/** A pending-slot upload owned by the given account. */
async function pendingImage(ownerId: string, name: string): Promise<string> {
	const id = `attachment-${crypto.randomUUID()}`;
	await db.insert(attachments).values({
		id,
		ownerType: "PENDING",
		ownerId,
		url: `pending/${ownerId}/${name}`,
		fileName: name,
		mimeType: "image/png",
		sizeBytes: 1024,
		uploadedBy: ownerId,
	});
	return id;
}

/** File one report through the API; returns its id. */
async function fileReport(bearer: string, title: string): Promise<string> {
	const evidenceId = await pendingImage(
		bearer === reporterToken
			? REPORTER_ID
			: bearer === reviewerToken
				? REVIEWER_ID
				: OTHER_ID,
		"evidence.png",
	);
	const result = await execute(
		{
			query: `mutation ($input: FileBugReportInput!) {
			  fileBugReport(input: $input) { id state reporterId title location evidence { id } }
			}`,
			variables: {
				input: {
					title,
					location: "Somewhere",
					evidenceAttachmentIds: [evidenceId],
				},
			},
		},
		bearer,
	);
	if (result.errors) throw new Error(JSON.stringify(result.errors));
	return (result.data as { fileBugReport: { id: string } }).fileBugReport.id;
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
	});
	auth = createAuth(db, config);

	await db
		.insert(departments)
		.values({ id: "dept-br", code: "BR", name: "Bug Reports" });
	// The roles carry their documented default grants: authorization reads
	// the permission matrix, so a grant-less role would grant nothing.
	await insertRoleWithDefaultGrants(db, "EMPLOYEE", {
		id: "role-br-employee",
	});
	await insertRoleWithDefaultGrants(db, "TECH_LEAD", { id: "role-br-tech" });
	await db.insert(user).values([
		{
			id: REPORTER_ID,
			name: "Rita Reporter",
			email: "reporter@example.test",
			userCode: "BR-001",
			departmentId: "dept-br",
			isActive: true,
			emailVerified: true,
		},
		{
			id: OTHER_ID,
			name: "Oscar Other",
			email: "other@example.test",
			userCode: "BR-002",
			departmentId: "dept-br",
			isActive: true,
			emailVerified: true,
		},
		{
			id: REVIEWER_ID,
			name: "Terry Tech",
			email: "tech@example.test",
			userCode: "BR-003",
			departmentId: "dept-br",
			isActive: true,
			emailVerified: true,
		},
	]);
	await db.insert(userRoles).values([
		{ id: "ur-br-reporter", userId: REPORTER_ID, roleId: "role-br-employee" },
		{ id: "ur-br-other", userId: OTHER_ID, roleId: "role-br-employee" },
		{ id: "ur-br-reviewer", userId: REVIEWER_ID, roleId: "role-br-tech" },
	]);

	for (const [which, userId] of [
		["reporter", REPORTER_ID],
		["other", OTHER_ID],
		["reviewer", REVIEWER_ID],
	] as const) {
		const sessionToken = `token-${crypto.randomUUID()}`;
		await db.insert(session).values({
			id: crypto.randomUUID(),
			token: sessionToken,
			userId,
			expiresAt: new Date(Date.now() + 60 * 60 * 1000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: null,
			userAgent: null,
		});
		if (which === "reporter") reporterToken = sessionToken;
		else if (which === "other") otherToken = sessionToken;
		else reviewerToken = sessionToken;
	}
});

afterAll(async () => {
	await testDb.close();
});

describe("bug report operations", () => {
	test("filing creates an OPEN report attributed to the caller", async () => {
		const id = await fileReport(
			reporterToken,
			"Export returns an empty spreadsheet",
		);
		const result = await execute(
			{
				query: `query ($id: ID!) { bugReport(id: $id) { id state title location evidence { fileName } } }`,
				variables: { id },
			},
			reporterToken,
		);
		expect(result.errors).toBeUndefined();
		const data = result.data as {
			bugReport: {
				state: string;
				title: string;
				location: string;
				evidence: { fileName: string | null }[];
			};
		};
		expect(data.bugReport.state).toBe("OPEN");
		expect(data.bugReport.title).toBe("Export returns an empty spreadsheet");
		expect(data.bugReport.evidence).toHaveLength(1);
	});

	test("a filing without evidence fails with a validation error", async () => {
		const result = await execute(
			{
				query: `mutation ($input: FileBugReportInput!) {
				  fileBugReport(input: $input) { id }
				}`,
				variables: {
					input: {
						title: "Broken",
						location: "Somewhere",
						evidenceAttachmentIds: [],
					},
				},
			},
			reporterToken,
		);
		expect(result.errors?.[0]?.extensions?.code).toBe("VALIDATION_FAILED");
	});

	test("a reporter's list holds only their own reports", async () => {
		await fileReport(reporterToken, "Mine one");
		await fileReport(reporterToken, "Mine two");
		await fileReport(otherToken, "Theirs");

		const result = await execute(
			{
				query: `{ myBugReports { nodes { title } pageInfo { totalCount } } }`,
			},
			reporterToken,
		);
		expect(result.errors).toBeUndefined();
		const data = result.data as {
			myBugReports: {
				nodes: { title: string }[];
				pageInfo: { totalCount: number };
			};
		};
		expect(data.myBugReports.pageInfo.totalCount).toBe(3);
		expect(data.myBugReports.nodes.map((node) => node.title)).not.toContain(
			"Theirs",
		);
	});

	test("the all-reports read is refused for a non-reviewer", async () => {
		const result = await execute(
			{ query: `{ bugReports { nodes { id } } }` },
			reporterToken,
		);
		expect(result.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
	});

	test("a reviewer reads every report, newest first, paginated", async () => {
		await fileReport(otherToken, "First other");
		await new Promise((resolve) => setTimeout(resolve, 5));
		await fileReport(reporterToken, "Later mine");

		const result = await execute(
			{
				query: `{ bugReports(limit: 2) { nodes { title } pageInfo { totalCount hasNextPage } } }`,
			},
			reviewerToken,
		);
		expect(result.errors).toBeUndefined();
		const data = result.data as {
			bugReports: {
				nodes: { title: string }[];
				pageInfo: { totalCount: number; hasNextPage: boolean };
			};
		};
		expect(data.bugReports.nodes[0]?.title).toBe("Later mine");
		expect(data.bugReports.pageInfo.hasNextPage).toBe(true);
		expect(data.bugReports.pageInfo.totalCount).toBeGreaterThan(2);
	});

	test("a foreign report answers like one that does not exist", async () => {
		const id = await fileReport(otherToken, "Their own");
		const result = await execute(
			{
				query: `query ($id: ID!) { bugReport(id: $id) { id } }`,
				variables: { id },
			},
			reporterToken,
		);
		expect(result.errors?.[0]?.extensions?.code).toBe("NOT_FOUND");

		const unknown = await execute(
			{
				query: `query ($id: ID!) { bugReport(id: $id) { id } }`,
				variables: { id: "no-such-report" },
			},
			reviewerToken,
		);
		expect(unknown.errors?.[0]?.extensions?.code).toBe("NOT_FOUND");
	});

	test("a non-reviewer cannot claim or resolve", async () => {
		const id = await fileReport(reporterToken, "Unclaimable by them");
		const claim = await execute(
			{
				query: `mutation ($id: ID!) { claimBugReport(id: $id) { id } }`,
				variables: { id },
			},
			otherToken,
		);
		expect(claim.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");

		const resolve = await execute(
			{
				query: `mutation ($id: ID!, $input: ResolveBugReportInput!) {
				  resolveBugReport(id: $id, input: $input) { id }
				}`,
				variables: {
					id,
					input: {
						fixedTitle: "Fix",
						fixedContent: "Fixed it.",
						afterFixAttachmentIds: [
							await pendingImage(OTHER_ID, "after-fix.png"),
						],
					},
				},
			},
			otherToken,
		);
		expect(resolve.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
	});

	test("claim and resolve walk the lifecycle with stable failure codes", async () => {
		const id = await fileReport(reporterToken, "Walk the lifecycle");

		const claimed = await execute(
			{
				query: `mutation ($id: ID!) { claimBugReport(id: $id) { state claimedBy } }`,
				variables: { id },
			},
			reviewerToken,
		);
		expect(claimed.errors).toBeUndefined();
		expect(
			(claimed.data as { claimBugReport: { state: string; claimedBy: string } })
				.claimBugReport.state,
		).toBe("IN_PROGRESS");

		// A second claim is an invalid transition.
		const again = await execute(
			{
				query: `mutation ($id: ID!) { claimBugReport(id: $id) { state } }`,
				variables: { id },
			},
			reviewerToken,
		);
		expect(again.errors?.[0]?.extensions?.code).toBe(
			"STATE_TRANSITION_INVALID",
		);

		// An incomplete fix record fails validation.
		const incomplete = await execute(
			{
				query: `mutation ($id: ID!, $input: ResolveBugReportInput!) {
				  resolveBugReport(id: $id, input: $input) { id }
				}`,
				variables: {
					id,
					input: {
						fixedTitle: "Fix",
						fixedContent: "",
						afterFixAttachmentIds: [],
					},
				},
			},
			reviewerToken,
		);
		expect(incomplete.errors?.[0]?.extensions?.code).toBe("VALIDATION_FAILED");

		const afterFixId = await pendingImage(REVIEWER_ID, "after-fix.png");
		const resolved = await execute(
			{
				query: `mutation ($id: ID!, $input: ResolveBugReportInput!) {
				  resolveBugReport(id: $id, input: $input) {
				    state fixedTitle fixedContent resolvedBy evidence { fileName }
				  }
				}`,
				variables: {
					id,
					input: {
						fixedTitle: "Empty export",
						fixedContent:
							"The export ignored the date filter; it now applies it.",
						afterFixAttachmentIds: [afterFixId],
					},
				},
			},
			reviewerToken,
		);
		expect(resolved.errors).toBeUndefined();
		const data = resolved.data as {
			resolveBugReport: {
				state: string;
				fixedTitle: string;
				evidence: { fileName: string | null }[];
			};
		};
		expect(data.resolveBugReport.state).toBe("FIXED");
		expect(data.resolveBugReport.fixedTitle).toBe("Empty export");
		expect(data.resolveBugReport.evidence).toHaveLength(2);

		// A fixed report cannot be resolved again.
		const twice = await execute(
			{
				query: `mutation ($id: ID!, $input: ResolveBugReportInput!) {
				  resolveBugReport(id: $id, input: $input) { id }
				}`,
				variables: {
					id,
					input: {
						fixedTitle: "Again",
						fixedContent: "Rewrote everything.",
						afterFixAttachmentIds: [
							await pendingImage(REVIEWER_ID, "after-fix.png"),
						],
					},
				},
			},
			reviewerToken,
		);
		expect(twice.errors?.[0]?.extensions?.code).toBe(
			"STATE_TRANSITION_INVALID",
		);
	});
});
describe("RBAC management operations over the API", () => {
	test("a matrix revoke and a per-user override change the next operation", async () => {
		// The reviewer reads every report through the badge review read.
		const before = await execute(
			{ query: "{ bugReports { nodes { id } } }" },
			reviewerToken,
		);
		expect(before.errors).toBeUndefined();

		// The administer-tech revokes review read from TECH_LEAD through the
		// API: the reviewer's next call is denied, without a redeploy.
		const revoke = await execute(
			{
				query: `mutation Update($codes: [String!]!) {
					updateRolePermissions(input: { roleId: "role-br-tech", permissionCodes: $codes }) { code }
				}`,
				variables: {
					codes: [...defaultPermissionsFor(["TECH_LEAD"])].filter(
						(code) => code !== "bug-reports.review.read",
					),
				},
			},
			reviewerToken,
		);
		expect(revoke.errors).toBeUndefined();
		const denied = await execute(
			{ query: "{ bugReports { nodes { id } } }" },
			reviewerToken,
		);
		expect(denied.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
		expect(denied.errors?.[0]?.message).toContain("bugReports");

		// A per-user grant lifts exactly one account back: the reviewer reads
		// again, while the reporter — same API call, different account — stays
		// without the capability.
		const override = await execute(
			{
				query: `mutation Grant($input: UpdateUserPermissionsInput!) {
					updateUserPermissions(input: $input) { userId grants denies effective }
				}`,
				variables: {
					input: {
						userId: REVIEWER_ID,
						grants: ["bug-reports.review.read"],
						denies: [],
					},
				},
			},
			reviewerToken,
		);
		expect(override.errors).toBeUndefined();
		const data = override.data as {
			updateUserPermissions: { grants: string[]; effective: string[] };
		};
		expect(data.updateUserPermissions.grants).toEqual([
			"bug-reports.review.read",
		]);
		expect(data.updateUserPermissions.effective).toContain(
			"bug-reports.review.read",
		);
		const allowed = await execute(
			{ query: "{ bugReports { nodes { id } } }" },
			reviewerToken,
		);
		expect(allowed.errors).toBeUndefined();

		const other = await execute(
			{
				query: `mutation Grant($input: UpdateUserPermissionsInput!) {
					updateUserPermissions(input: $input) { userId }
				}`,
				variables: {
					input: { userId: OTHER_ID, grants: [], denies: [] },
				},
			},
			reviewerToken,
		);
		expect(other.errors).toBeUndefined();
		const reporterStillDenied = await execute(
			{ query: "{ bugReports { nodes { id } } }" },
			reporterToken,
		);
		expect(reporterStillDenied.errors?.[0]?.extensions?.code).toBe("FORBIDDEN");
	});
});
