/**
 * Telegram notification engine.
 *
 * Documented workflow events become notification records whose delivery outcome
 * is recorded separately from the domain change. A missing or disabled
 * configuration, a disabled environment, and a failing destination must each be
 * recorded as a failure — never as a successful delivery.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import {
	notifications,
	telegramWebhookConfig,
	user,
	userNotifications,
} from "../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../db/test-db";
import { createContext, type ViewerContext } from "../graphql/context";
import {
	assertSafeNotificationWebhookUrl,
	dispatchNotification,
	NOTIFICATION_TEMPLATES,
	notify,
} from "./notifications";

let testDb: TestDatabase;

let db: DatabaseHandle;
let testConfig: AppConfig;
let outboundConfig: AppConfig;

function context(config: AppConfig): ViewerContext {
	return createContext({
		db,
		config,
		request: { ipAddress: "203.0.113.7", userAgent: "bun-test" },
	});
}

async function setWebhook(values: {
	webhookUrl: string | null;
	isEnabled: boolean;
}): Promise<void> {
	await db.delete(telegramWebhookConfig);
	await db.insert(telegramWebhookConfig).values({
		id: crypto.randomUUID(),
		botToken: "bot-token",
		alertGroupChatId: "-1001234567890",
		webhookUrl: values.webhookUrl,
		isEnabled: values.isEnabled,
	});
	// The engine reads the config per dispatch, so no cache to invalidate.
}

async function readNotification(id: string) {
	const [row] = await db
		.select()
		.from(notifications)
		.where(eq(notifications.id, id));
	return row;
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	testConfig = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
	});
	// `development` keeps outbound delivery enabled, with an explicit secret.
	outboundConfig = loadConfig({
		NODE_ENV: "development",
		BETTER_AUTH_SECRET: "a-development-secret-for-tests",
		BETTER_AUTH_URL: "http://localhost:3001",
		MES_DATABASE_URL: testDb.connectionString,
	});
});

afterAll(async () => {
	await testDb.close();
});

describe("unconfigured and disabled delivery", () => {
	test("records FAILED when no webhook is configured", async () => {
		await setWebhook({ webhookUrl: null, isEnabled: false });

		const { id, status } = await dispatchNotification(context(outboundConfig), {
			template: "TASK_APPROVED",
			relatedType: "TASK",
			relatedId: crypto.randomUUID(),
			payload: { taskCode: "T-1000" },
		});

		expect(status).toBe("FAILED");
		const row = await readNotification(id);
		expect(row.status).toBe("FAILED");
		expect(row.errorMessage).toContain("not enabled or not configured");
		expect(row.attempts).toBe(1);
		expect(row.sentAt).toBeNull();
	});

	test("records FAILED when the configuration is disabled", async () => {
		await setWebhook({
			webhookUrl: "http://127.0.0.1:1/unused",
			isEnabled: false,
		});

		const { id, status } = await dispatchNotification(context(outboundConfig), {
			template: "LEAVE_APPROVED",
		});

		expect(status).toBe("FAILED");
		expect((await readNotification(id)).errorMessage).toContain("not enabled");
	});

	test("records FAILED when the environment disables outbound delivery", async () => {
		// Enabled configuration, but the test environment must not call out.
		await setWebhook({
			webhookUrl: "http://127.0.0.1:1/unused",
			isEnabled: true,
		});

		const { id, status } = await dispatchNotification(context(testConfig), {
			template: "TASK_CANCELLED",
		});

		expect(status).toBe("FAILED");
		const row = await readNotification(id);
		expect(row.errorMessage).toContain("disabled in this environment");
		expect(row.status).not.toBe("SENT");
	});
});

describe("delivery against a destination", () => {
	test("records SENT only when the destination accepts the request", async () => {
		const received: unknown[] = [];
		const server = Bun.serve({
			port: 0,
			async fetch(request) {
				received.push(await request.json());
				return new Response("ok", { status: 200 });
			},
		});

		try {
			await setWebhook({
				webhookUrl: `http://127.0.0.1:${server.port}/hook`,
				isEnabled: true,
			});

			const relatedId = crypto.randomUUID();
			const { id, status } = await dispatchNotification(
				context(outboundConfig),
				{
					template: "TASK_APPROVED",
					relatedType: "TASK",
					relatedId,
					payload: { taskCode: "T-2000" },
				},
			);

			expect(status).toBe("SENT");
			const row = await readNotification(id);
			expect(row.status).toBe("SENT");
			expect(row.sentAt).not.toBeNull();
			expect(row.errorMessage).toBeNull();
			expect(row.template).toBe("TASK_APPROVED");
			expect(row.channel).toBe("TELEGRAM");
			expect(row.recipient).toBe("-1001234567890");
			expect(row.relatedType).toBe("TASK");
			expect(row.relatedId).toBe(relatedId);
			expect(received).toHaveLength(1);
			expect(received[0]).toMatchObject({ taskCode: "T-2000" });
		} finally {
			server.stop(true);
		}
	});

	test("records FAILED and the reason when the destination rejects", async () => {
		const server = Bun.serve({
			port: 0,
			fetch() {
				return new Response("nope", { status: 500 });
			},
		});

		try {
			await setWebhook({
				webhookUrl: `http://127.0.0.1:${server.port}/hook`,
				isEnabled: true,
			});

			const { id, status } = await dispatchNotification(
				context(outboundConfig),
				{ template: "TASK_RETURNED" },
			);

			expect(status).toBe("FAILED");
			const row = await readNotification(id);
			expect(row.status).toBe("FAILED");
			expect(row.errorMessage).toContain("500");
			expect(row.sentAt).toBeNull();
		} finally {
			server.stop(true);
		}
	});

	test("records FAILED when the destination is unreachable", async () => {
		// Port 1 is reserved and refuses connections.
		await setWebhook({
			webhookUrl: "http://127.0.0.1:1/hook",
			isEnabled: true,
		});

		const { id, status } = await dispatchNotification(context(outboundConfig), {
			template: "EXTENSION_REQUESTED",
		});

		expect(status).toBe("FAILED");
		const row = await readNotification(id);
		expect(row.status).toBe("FAILED");
		expect(row.errorMessage?.length ?? 0).toBeGreaterThan(0);
	});
});

describe("best-effort dispatch", () => {
	test("notify never throws, even when delivery fails", async () => {
		await setWebhook({
			webhookUrl: "http://127.0.0.1:1/hook",
			isEnabled: true,
		});

		const before = (await db.select().from(notifications)).length;
		await notify(context(outboundConfig), { template: "TASK_ACCEPTED" });

		expect((await db.select().from(notifications)).length).toBe(before + 1);
	});
});

describe("completion-request notification templates", () => {
	const COMPLETION_TEMPLATES = [
		"TASK_COMPLETION_REQUESTED",
		"TASK_COMPLETION_APPROVED",
		"TASK_COMPLETION_REJECTED",
	] as const;

	test("records a notification with the task and actor payload", async () => {
		await setWebhook({ webhookUrl: null, isEnabled: false });
		const taskId = crypto.randomUUID();
		const actorId = crypto.randomUUID();

		for (const template of COMPLETION_TEMPLATES) {
			const { id } = await dispatchNotification(context(outboundConfig), {
				template,
				relatedType: "Task",
				relatedId: taskId,
				payload: { taskId, taskCode: "T-3000", actorId },
			});
			const row = await readNotification(id);
			expect(row.template).toBe(template);
			expect(row.relatedType).toBe("Task");
			expect(row.relatedId).toBe(taskId);
			expect(JSON.parse(row.payload ?? "{}")).toMatchObject({
				taskId,
				taskCode: "T-3000",
				actorId,
			});
		}
	});

	test("notify records a pending one for each template", async () => {
		await setWebhook({
			webhookUrl: "http://127.0.0.1:1/hook",
			isEnabled: true,
		});
		const before = (await db.select().from(notifications)).length;
		for (const template of COMPLETION_TEMPLATES) {
			await notify(context(outboundConfig), { template });
		}
		expect((await db.select().from(notifications)).length).toBe(before + 3);
	});
});

/** A bare recipient account, so items have a user to name. */
async function createAccount(id: string): Promise<string> {
	await db
		.insert(user)
		.values({
			id,
			name: `Account ${id}`,
			email: `${id}@mes.local`,
			userCode: id,
			departmentId: TEST_DEPARTMENT_ID,
			emailVerified: true,
			isActive: true,
		})
		.onConflictDoNothing();
	return id;
}

/** One recipient's items, oldest first. */
async function readInbox(userId: string) {
	return db
		.select()
		.from(userNotifications)
		.where(eq(userNotifications.userId, userId))
		.orderBy(userNotifications.createdAt, userNotifications.id);
}

describe("in-app inbox items", () => {
	test("an item is created for each recipient even when delivery is disabled", async () => {
		await setWebhook({ webhookUrl: null, isEnabled: false });
		const userA = await createAccount("un-a");
		const userB = await createAccount("un-b");

		const { status } = await dispatchNotification(context(outboundConfig), {
			template: "TASK_APPROVED",
			relatedType: "Task",
			relatedId: crypto.randomUUID(),
			payload: { taskCode: "T-4000" },
			// A duplicate recipient collapses: one item per user per event.
			recipientUserIds: [userA, userB, userA],
		});

		expect(status).toBe("FAILED");
		const rowsA = await readInbox(userA);
		expect(rowsA).toHaveLength(1);
		expect(rowsA[0]?.template).toBe("TASK_APPROVED");
		expect(rowsA[0]?.relatedType).toBe("Task");
		expect(rowsA[0]?.readAt).toBeNull();
		expect(rowsA[0]?.createdAt).toBeInstanceOf(Date);
		expect(JSON.parse(rowsA[0]?.payload ?? "{}")).toMatchObject({
			taskCode: "T-4000",
		});
		expect(await readInbox(userB)).toHaveLength(1);
	});

	test("a disabled environment still leaves the inbox item", async () => {
		// The test environment refuses outbound delivery outright; the
		// recipient's in-app receipt must not depend on it.
		await setWebhook({
			webhookUrl: "http://127.0.0.1:1/unused",
			isEnabled: true,
		});
		const userId = await createAccount("un-disabled-env");

		const { status } = await dispatchNotification(context(testConfig), {
			template: "LEAVE_APPROVED",
			recipientUserIds: [userId],
		});

		expect(status).toBe("FAILED");
		const rows = await readInbox(userId);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.template).toBe("LEAVE_APPROVED");
	});

	test("an event with no resolved recipients writes no item", async () => {
		await setWebhook({ webhookUrl: null, isEnabled: false });
		const before = (await db.select().from(userNotifications)).length;

		await dispatchNotification(context(outboundConfig), {
			template: "SHOPTIFY_LOW_STOCK",
			payload: { variantIds: ["v-1"] },
		});

		expect((await db.select().from(userNotifications)).length).toBe(before);
	});

	test("every documented template can address an inbox item", async () => {
		// The inbox write path accepts each documented event kind: the table's
		// check constraint and the resolver's message keys must not drift from
		// the domain's template list. SHOPTIFY_LOW_STOCK is deliberately
		// recipient-less — an operations alert, not a user event.
		await setWebhook({ webhookUrl: null, isEnabled: false });
		const userId = await createAccount("un-all-templates");
		const templates = Object.values(NOTIFICATION_TEMPLATES);

		for (const template of templates) {
			await dispatchNotification(context(outboundConfig), {
				template,
				recipientUserIds: [userId],
			});
		}

		const rows = await readInbox(userId);
		expect(rows.map((row) => row.template).sort()).toEqual(
			[...templates].sort(),
		);
	});

	test("a recipient's history is capped, oldest first", async () => {
		const userId = await createAccount("un-cap");
		// A full history for one recipient, back-dated so the order is fixed.
		const minute = 60_000;
		await db.insert(userNotifications).values(
			Array.from({ length: 100 }, (_unused, index) => ({
				id: `un-cap-${index}`,
				userId,
				template: "LEAVE_APPROVED",
				createdAt: new Date(Date.now() - (100 - index) * minute),
			})),
		);

		await dispatchNotification(context(outboundConfig), {
			template: "LEAVE_REJECTED",
			recipientUserIds: [userId],
		});

		const rows = await readInbox(userId);
		expect(rows).toHaveLength(100);
		// The oldest row made way for the new one; the rest kept their order.
		expect(rows[0]?.id).toBe("un-cap-1");
		expect(rows.at(-1)?.template).toBe("LEAVE_REJECTED");
		expect(rows.at(-1)?.readAt).toBeNull();

		// Another recipient's history is untouched by the pruning.
		const otherId = await createAccount("un-cap-other");
		await dispatchNotification(context(outboundConfig), {
			template: "LEAVE_APPROVED",
			recipientUserIds: [otherId],
		});
		expect(await readInbox(otherId)).toHaveLength(1);
	});
});

describe("notification webhook URL validation (2026-12 audit N14)", () => {
	test("refuses internal, non-HTTPS, and credentialed destinations", async () => {
		for (const bad of [
			"http://169.254.169.254/latest/meta-data",
			"https://10.0.0.5/hook",
			"https://192.168.1.20/hook",
			"https://user:pass@hooks.example.com/hook",
			"https://hooks.example.com/hook#fragment",
			"http://hooks.example.com/hook",
			"not a url",
		]) {
			await expect(
				assertSafeNotificationWebhookUrl(bad, "literal"),
			).rejects.toThrow(/webhookUrl/);
		}
	});

	test("accepts a public HTTPS destination", async () => {
		await expect(
			assertSafeNotificationWebhookUrl(
				"https://hooks.example.com/notify",
				"literal",
			),
		).resolves.toContain("https://hooks.example.com/notify");
	});
});

describe("notification log", () => {
	test("keeps every attempt, in creation order", async () => {
		await setWebhook({ webhookUrl: null, isEnabled: false });
		await dispatchNotification(context(outboundConfig), {
			template: "LEAVE_REGISTERED",
		});
		await dispatchNotification(context(outboundConfig), {
			template: "PENALTY_LEAVE_ASSIGNED",
		});

		const rows = await db.select().from(notifications);
		expect(rows.length).toBeGreaterThanOrEqual(2);
		const ordered = [...rows].sort(
			(a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
		);
		expect(ordered.map((r) => r.createdAt.getTime())).toEqual(
			rows.map((r) => r.createdAt.getTime()).sort((a, b) => a - b),
		);
	});
});
