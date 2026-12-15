import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyStores,
	user,
	userNotifications,
	userRoles,
} from "../../db/schema";
import {
	createTestDatabase,
	insertRoleWithDefaultGrants,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { resetAdminCache } from "./admin";
import { commerceEvent, notifyCommerce, usersWithPermission } from "./notify";
import { wireShoptifySubscriptions } from "./subscriptions";
import { createShoptifyEventBus, type ShoptifyEventBus } from "./webhooks";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const SHOP = "notify.myshopify.com";

beforeEach(() => {
	resetAdminCache();
});

async function setup(options: { active?: boolean } = {}) {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const config = loadConfig({ NODE_ENV: "test" });
	const adminId = crypto.randomUUID();
	const employeeId = crypto.randomUUID();
	await db.insert(user).values([
		{
			id: adminId,
			name: "Admin",
			email: "admin@example.com",
			userCode: "ADMIN-6",
			departmentId: TEST_DEPARTMENT_ID,
		},
		{
			id: employeeId,
			name: "Employee",
			email: "employee@example.com",
			userCode: "EMP-6",
			departmentId: TEST_DEPARTMENT_ID,
		},
	]);
	await insertRoleWithDefaultGrants(db, "TECH_LEAD");
	await insertRoleWithDefaultGrants(db, "EMPLOYEE");
	await db.insert(userRoles).values([
		{ id: crypto.randomUUID(), userId: adminId, roleId: "role-TECH_LEAD" },
		{ id: crypto.randomUUID(), userId: employeeId, roleId: "role-EMPLOYEE" },
	]);
	await db.insert(shoptifyStores).values({
		id: crypto.randomUUID(),
		name: "Notify Store",
		shopDomain: SHOP,
		accessToken: "encrypted",
		isActive: options.active ?? true,
	});
	return { db, config, adminId, employeeId };
}

const inbox = (db: DatabaseHandle, userId: string) =>
	db
		.select()
		.from(userNotifications)
		.where(eq(userNotifications.userId, userId));

describe("recipient resolution", () => {
	test("addresses only users whose effective permissions hold the code", async () => {
		const { db, adminId, employeeId } = await setup();

		expect(await usersWithPermission(db, "shoptify.order.view")).toContain(
			adminId,
		);
		expect(await usersWithPermission(db, "shoptify.discount.manage")).toContain(
			adminId,
		);
		expect(await usersWithPermission(db, "shoptify.order.view")).not.toContain(
			employeeId,
		);
	});
});

describe("commerceEvent", () => {
	test("maps order, refund, checkout, customer, and discount topics", () => {
		expect(
			commerceEvent("orders/create", SHOP, { id: 1, name: "#1001" }),
		).toMatchObject({
			template: "SHOPTIFY_ORDER_CREATED",
			permission: "shoptify.order.view",
		});
		expect(
			commerceEvent("orders/paid", SHOP, { name: "#1001" })?.template,
		).toBe("SHOPTIFY_ORDER_PAID");
		expect(
			commerceEvent("refunds/create", SHOP, {
				order_id: 77,
				transactions: [{ amount: "10.00", currency: "USD" }],
			})?.payload,
		).toMatchObject({ amount: "10.00" });
		expect(
			commerceEvent("checkouts/create", SHOP, { total_price: "50.00" })
				?.template,
		).toBe("SHOPTIFY_ABANDONED_CHECKOUT");
		expect(
			commerceEvent("customers/create", SHOP, { email: "buyer@example.com" })
				?.template,
		).toBe("SHOPTIFY_CUSTOMER_CREATED");
		expect(
			commerceEvent("discounts/update", SHOP, { title: "Save 10" })?.payload,
		).toMatchObject({ discountTitle: "Save 10", action: "update" });
		expect(commerceEvent("collections/update", SHOP, {})).toBeNull();
	});

	test("a lifecycle change notifies with the order and no credential", () => {
		// MES lifecycle writes are echoed by the store as webhooks; this is the
		// notification those deliveries raise, carried without any token.
		const event = commerceEvent("orders/cancelled", SHOP, {
			id: 1,
			name: "#1001",
			total_price: "25.00",
			currency: "USD",
			access_token: "shpat_should_never_appear",
		});
		expect(event).toMatchObject({
			template: "SHOPTIFY_ORDER_CANCELLED",
			payload: {
				shopDomain: SHOP,
				orderNumber: "#1001",
				total: "25.00",
			},
		});
		expect(JSON.stringify(event)).not.toContain("shpat_should_never_appear");
	});
});

describe("notifyCommerce", () => {
	test("writes one inbox item for a permitted user", async () => {
		const { db, config, adminId } = await setup();

		await notifyCommerce(
			{ db, config },
			{
				shopDomain: SHOP,
				template: "SHOPTIFY_ORDER_CREATED",
				payload: { orderNumber: "#1001", shopDomain: SHOP },
				permission: "shoptify.order.view",
			},
		);

		const items = await inbox(db, adminId);
		expect(items).toHaveLength(1);
		expect(items[0]?.template).toBe("SHOPTIFY_ORDER_CREATED");
	});

	test("skips an archived store", async () => {
		const { db, config, adminId } = await setup({ active: false });

		await notifyCommerce(
			{ db, config },
			{
				shopDomain: SHOP,
				template: "SHOPTIFY_ORDER_CREATED",
				payload: {},
				permission: "shoptify.order.view",
			},
		);

		expect(await inbox(db, adminId)).toHaveLength(0);
	});
});

describe("webhook notification wiring", () => {
	async function wire(
		db: DatabaseHandle,
		config: ReturnType<typeof loadConfig>,
	): Promise<{ events: ShoptifyEventBus; close: () => void }> {
		const events = createShoptifyEventBus();
		const unsubscribes = wireShoptifySubscriptions(events, db, config);
		return {
			events,
			close: () => {
				for (const unsubscribe of unsubscribes) unsubscribe();
			},
		};
	}

	test("a discount webhook notifies the discount managers", async () => {
		const { db, config, adminId, employeeId } = await setup();
		const { events, close } = await wire(db, config);
		try {
			await events.emit(
				"webhook.discounts/update" as never,
				{
					shopDomain: SHOP,
					payload: { id: 9, title: "Save 10" },
				} as never,
			);
		} finally {
			close();
		}

		const items = await inbox(db, adminId);
		expect(items.map((item) => item.template)).toEqual([
			"SHOPTIFY_DISCOUNT_CHANGED",
		]);
		expect(await inbox(db, employeeId)).toHaveLength(0);
	});

	test("an archived store produces no inbox item", async () => {
		const { db, config, adminId } = await setup({ active: false });
		const { events, close } = await wire(db, config);
		try {
			await events.emit("webhook.orders/create", {
				shopDomain: SHOP,
				payload: { id: 1, name: "#1001" },
			});
		} finally {
			close();
		}
		expect(await inbox(db, adminId)).toHaveLength(0);
	});

	test("a retried delivery with the same webhook id publishes once", async () => {
		const { db, config } = await setup();
		const { close } = await wire(db, config);
		const seen = new Set<string>();
		let published = 0;
		const intake = {
			resolveStore: async () => ({ id: "s", webhookSecret: "secret" }),
			publish: async () => {
				published += 1;
			},
			seenWebhookId: async (id: string) => (seen.has(id) ? { id } : null),
			recordWebhookId: async (id: string) => {
				seen.add(id);
			},
		};
		const { createHmac } = await import("node:crypto");
		const rawBody = JSON.stringify({ id: 1, name: "#1001" });
		const hmac = createHmac("sha256", "secret")
			.update(rawBody)
			.digest("base64");
		const { intakeWebhook } = await import("./webhooks");
		try {
			for (let attempt = 0; attempt < 2; attempt += 1) {
				await intakeWebhook(intake, {
					rawBody,
					topic: "orders/create",
					shopDomain: SHOP,
					hmacHeader: hmac,
					webhookId: "wh-1",
					timestamp: String(Date.now()),
				});
			}
		} finally {
			close();
		}
		expect(published).toBe(1);
	});
});
