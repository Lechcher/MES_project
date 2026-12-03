/**
 * In-app notification inbox resolvers.
 *
 * Four operations over the calling viewer's own items: the list, the unread
 * count, and the two read-state mutations. The server-side scoping is what is
 * under test — a second account's items must be unreachable through every
 * one of them, and a foreign or unknown id must fail neutrally rather than
 * reveal that the item exists.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { type Auth, createAuth } from "../../auth";
import { type AppConfig, loadConfig } from "../../config";
import {
	departments,
	roles,
	session,
	user,
	userNotifications,
	userRoles,
} from "../../db/schema";
import { createTestDatabase, type TestDatabase } from "../../db/test-db";
import { executeGraphQL } from "../index";

const VIEWER_ID = "inbox-viewer";
const OTHER_ID = "inbox-other";

let testDb: TestDatabase;
let db: TestDatabase["db"];
let config: AppConfig;
let auth: Auth;
let token: string;
let otherToken: string;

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

/** Insert one inbox item; returns its id. */
async function item(
	id: string,
	userId: string,
	options: { template?: string; read?: boolean; minutesAgo?: number } = {},
): Promise<string> {
	await db.insert(userNotifications).values({
		id,
		userId,
		template: options.template ?? "TASK_APPROVED",
		payload: JSON.stringify({ taskId: id, taskCode: "T-9001" }),
		relatedType: "task",
		relatedId: id,
		readAt: options.read ? new Date(Date.now() - 60_000) : null,
		createdAt: new Date(Date.now() - (options.minutesAgo ?? 0) * 60_000),
	});
	return id;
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
		.values({ id: "dept-inbox", code: "INB", name: "Inbox" });
	await db.insert(roles).values({
		id: "role-inbox-employee",
		code: "EMPLOYEE",
		name: "Employee",
	});
	await db.insert(user).values([
		{
			id: VIEWER_ID,
			name: "Inbox Viewer",
			email: "viewer@example.test",
			userCode: "INB-001",
			departmentId: "dept-inbox",
			isActive: true,
			emailVerified: true,
		},
		{
			id: OTHER_ID,
			name: "Inbox Other",
			email: "other@example.test",
			userCode: "INB-002",
			departmentId: "dept-inbox",
			isActive: true,
			emailVerified: true,
		},
	]);
	await db.insert(userRoles).values([
		{
			id: "ur-inbox-viewer",
			userId: VIEWER_ID,
			roleId: "role-inbox-employee",
		},
		{ id: "ur-inbox-other", userId: OTHER_ID, roleId: "role-inbox-employee" },
	]);

	for (const [which, userId] of [
		["viewer", VIEWER_ID],
		["other", OTHER_ID],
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
		if (which === "viewer") token = sessionToken;
		else otherToken = sessionToken;
	}
});

afterAll(async () => {
	await testDb.close();
});

describe("inboxItems", () => {
	test("lists only the caller's items, newest first", async () => {
		await item("inb-v-1", VIEWER_ID, { minutesAgo: 30 });
		await item("inb-v-2", VIEWER_ID, { minutesAgo: 10 });
		await item("inb-o-1", OTHER_ID, { minutesAgo: 5 });

		const result = await execute(
			{ query: "{ inboxItems { nodes { id template } pageInfo { totalCount hasNextPage } } }" },
			token,
		);
		expect(result.errors).toBeUndefined();
		const data = result.data as {
			inboxItems: {
				nodes: { id: string; template: string }[];
				pageInfo: { totalCount: number; hasNextPage: boolean };
			};
		};
		expect(data.inboxItems.nodes.map((node) => node.id)).toEqual([
			"inb-v-2",
			"inb-v-1",
		]);
		expect(data.inboxItems.nodes[0]?.template).toBe("TASK_APPROVED");
		expect(data.inboxItems.pageInfo.totalCount).toBe(2);
		expect(data.inboxItems.pageInfo.hasNextPage).toBe(false);
	});

	test("filters to unread only", async () => {
		await item("inb-v-read", VIEWER_ID, { read: true });

		const result = await execute(
			{
				query:
					"{ inboxItems(unreadOnly: true) { nodes { id } pageInfo { totalCount } } }",
			},
			token,
		);
		expect(result.errors).toBeUndefined();
		const data = result.data as {
			inboxItems: { nodes: { id: string }[]; pageInfo: { totalCount: number } };
		};
		expect(data.inboxItems.nodes.map((node) => node.id)).not.toContain(
			"inb-v-read",
		);
		expect(data.inboxItems.pageInfo.totalCount).toBe(2);
	});

	test("refuses an unauthenticated caller", async () => {
		const result = await execute({ query: "{ inboxItems { nodes { id } } }" });
		expect(result.errors?.length).toBeGreaterThan(0);
	});
});

describe("unreadInboxCount", () => {
	test("counts only the caller's unread items", async () => {
		await item("inb-o-unread", OTHER_ID);

		const result = await execute({ query: "{ unreadInboxCount }" }, token);
		expect(result.errors).toBeUndefined();
		expect((result.data as { unreadInboxCount: number }).unreadInboxCount).toBe(
			2,
		);
	});
});

describe("markInboxItemRead", () => {
	test("marks one item read and keeps its read time on a repeat", async () => {
		await item("inb-v-mark", VIEWER_ID);

		const first = await execute(
			{
				query:
					"mutation { markInboxItemRead(id: \"inb-v-mark\") { id readAt } }",
			},
			token,
		);
		expect(first.errors).toBeUndefined();
		const firstReadAt = (first.data as { markInboxItemRead: { readAt: string } })
			.markInboxItemRead.readAt;
		expect(firstReadAt).not.toBeNull();

		const second = await execute(
			{
				query:
					"mutation { markInboxItemRead(id: \"inb-v-mark\") { id readAt } }",
			},
			token,
		);
		expect(second.errors).toBeUndefined();
		expect(
			(second.data as { markInboxItemRead: { readAt: string } }).markInboxItemRead
				.readAt,
		).toBe(firstReadAt);
	});

	test("a foreign item fails neutrally and changes nothing", async () => {
		await item("inb-o-foreign", OTHER_ID);

		const result = await execute(
			{
				query:
					"mutation { markInboxItemRead(id: \"inb-o-foreign\") { id } }",
			},
			token,
		);
		expect(result.errors?.[0]?.message).toContain("not found");

		const [row] = await db
			.select()
			.from(userNotifications)
			.where(eq(userNotifications.id, "inb-o-foreign"));
		expect(row?.readAt).toBeNull();
	});

	test("an unknown id fails with the same not-found error", async () => {
		const result = await execute(
			{
				query:
					"mutation { markInboxItemRead(id: \"no-such-item\") { id } }",
			},
			token,
		);
		expect(result.errors?.[0]?.message).toContain("not found");
	});
});

describe("markAllInboxItemsRead", () => {
	test("marks the caller's unread items and leaves other viewers alone", async () => {
		await item("inb-v-bulk", VIEWER_ID);
		const otherBefore = await execute(
			{ query: "{ unreadInboxCount }" },
			otherToken,
		);

		const result = await execute(
			{ query: "mutation { markAllInboxItemsRead }" },
			token,
		);
		expect(result.errors).toBeUndefined();
		const marked = (result.data as { markAllInboxItemsRead: number })
			.markAllInboxItemsRead;
		expect(marked).toBeGreaterThanOrEqual(1);

		const ownCount = await execute({ query: "{ unreadInboxCount }" }, token);
		expect(
			(ownCount.data as { unreadInboxCount: number }).unreadInboxCount,
		).toBe(0);

		const otherAfter = await execute(
			{ query: "{ unreadInboxCount }" },
			otherToken,
		);
		expect(otherAfter.data).toEqual(otherBefore.data);
	});
});