import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyAutomationRules,
	shoptifyCustomers,
	shoptifyFulfillments,
	shoptifyOrderExpenses,
	shoptifyOrders,
	shoptifyPayouts,
	shoptifyProducts,
	shoptifyRefunds,
	shoptifySessions,
	shoptifyStores,
	shoptifyVariants,
	systemAuditLogs,
	user,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { ingestProductWebhook } from "./catalog";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import { ingestOrderWebhook, ingestRefundWebhook } from "./orders";
import { deleteStore, restoreStore, setStoreGroups } from "./store-lifecycle";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const ENCRYPTION_KEY = "a".repeat(64);
const TOKEN = "shpat_lifecycle_token";
const TUNNEL = "https://tunnel.example.com/api/v1/shoptify/oauth/callback";

async function freshDatabase(): Promise<DatabaseHandle> {
	const test = await createTestDatabase();
	open.push(test);
	return test.db;
}

async function setup() {
	const db = await freshDatabase();
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-1",
		departmentId: TEST_DEPARTMENT_ID,
	});
	return {
		db,
		adminId,
		config: loadConfig({
			NODE_ENV: "test",
			SHOPIFY_TOKEN_ENCRYPTION_KEY: ENCRYPTION_KEY,
		}),
		webhookConfig: loadConfig({
			NODE_ENV: "test",
			SHOPIFY_API_KEY: "api-key",
			SHOPIFY_API_SECRET: "api-secret",
			SHOPIFY_TOKEN_ENCRYPTION_KEY: ENCRYPTION_KEY,
			SHOPIFY_OAUTH_CALLBACK_URL: TUNNEL,
		}),
	};
}

function viewerFor(
	db: DatabaseHandle,
	adminId: string,
	config = loadConfig({ NODE_ENV: "test" }),
) {
	return createContext({
		db,
		config,
		request: { ipAddress: null, userAgent: "test" },
		viewer: {
			id: adminId,
			userCode: "ADMIN-1",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
}

async function addStore(
	db: DatabaseHandle,
	options: {
		id?: string;
		shopDomain: string;
		groups?: string[];
		isActive?: boolean;
	},
): Promise<string> {
	const id = options.id ?? crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id,
		name: options.shopDomain,
		shopDomain: options.shopDomain,
		accessToken: encryptToken(TOKEN, decodeTokenEncryptionKey(ENCRYPTION_KEY)),
		isActive: options.isActive ?? true,
		...(options.groups ? { managedGroups: options.groups } : {}),
	});
	return id;
}

const auditRows = async (db: DatabaseHandle) =>
	db
		.select()
		.from(systemAuditLogs)
		.where(eq(systemAuditLogs.moduleCode, "shoptify"));

describe("setStoreGroups", () => {
	test("stores the canonical order and audits the before/after sets", async () => {
		const { db, adminId, config } = await setup();
		const storeId = await addStore(db, {
			shopDomain: "a.myshopify.com",
			groups: ["ORDERS", "CATALOG", "CUSTOMERS", "FINANCE", "AUTOMATION"],
		});
		const ctx = viewerFor(db, adminId, config);

		const updated = await setStoreGroups(ctx, {
			storeId,
			groups: ["FINANCE", "ORDERS", "FINANCE"],
		});

		expect(updated.managedGroups).toEqual(["ORDERS", "FINANCE"]);
		const [row] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.id, storeId));
		expect(row?.managedGroups).toEqual(["ORDERS", "FINANCE"]);

		const events = (await auditRows(db)).filter(
			(event) => event.action === "shoptify.store.groups.update",
		);
		expect(events).toHaveLength(1);
		expect(JSON.parse(events[0]?.oldData ?? "{}")).toEqual({
			managedGroups: [
				"ORDERS",
				"CATALOG",
				"CUSTOMERS",
				"FINANCE",
				"AUTOMATION",
			],
		});
		expect(JSON.parse(events[0]?.newData ?? "{}")).toEqual({
			managedGroups: ["ORDERS", "FINANCE"],
		});
	});

	test("rejects an empty or unknown set without changing the store", async () => {
		const { db, adminId, config } = await setup();
		const storeId = await addStore(db, { shopDomain: "b.myshopify.com" });
		const ctx = viewerFor(db, adminId, config);

		await expect(
			setStoreGroups(ctx, { storeId, groups: [] }),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		await expect(
			setStoreGroups(ctx, { storeId, groups: ["ORDERS", "GROWTH"] }),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

		const [row] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.id, storeId));
		expect(row?.managedGroups).toEqual([
			"ORDERS",
			"CATALOG",
			"CUSTOMERS",
			"FINANCE",
			"AUTOMATION",
			"DISCOUNTS",
			"ANALYTICS",
		]);
	});
});

describe("restoreStore", () => {
	const probeOk = (async () =>
		new Response(JSON.stringify({ data: { shop: { name: "Store" } } }), {
			status: 200,
			headers: { "content-type": "application/json" },
		})) as unknown as typeof fetch;

	test("reactivates an archived store whose token still works", async () => {
		const { db, adminId, config } = await setup();
		const storeId = await addStore(db, {
			shopDomain: "restore.myshopify.com",
			isActive: false,
		});
		const ctx = viewerFor(db, adminId, config);

		const restored = await restoreStore(ctx, storeId, {
			fetchImpl: probeOk,
		});

		expect(restored.isActive).toBe(true);
		const [row] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.id, storeId));
		expect(row?.isActive).toBe(true);
		expect(
			(await auditRows(db)).some(
				(event) => event.action === "shoptify.store.restore",
			),
		).toBe(true);
	});

	test("keeps the store archived when Shopify rejects the token", async () => {
		const { db, adminId, config } = await setup();
		const storeId = await addStore(db, {
			shopDomain: "revoked.myshopify.com",
			isActive: false,
		});
		const ctx = viewerFor(db, adminId, config);
		const rejected = (async () =>
			new Response(JSON.stringify({ errors: [{ message: "unauthorized" }] }), {
				status: 200,
				headers: { "content-type": "application/json" },
			})) as unknown as typeof fetch;

		await expect(
			restoreStore(ctx, storeId, { fetchImpl: rejected }),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

		const [row] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.id, storeId));
		expect(row?.isActive).toBe(false);
	});
});

async function seedStoreData(
	db: DatabaseHandle,
	storeId: string,
	shop: string,
) {
	await ingestOrderWebhook(db, {
		shopDomain: shop,
		payload: {
			id: 5001,
			name: "#5001",
			email: "buyer@example.com",
			total_price: "120.00",
			currency: "USD",
			financial_status: "paid",
		},
	});
	await ingestRefundWebhook(db, {
		shopDomain: shop,
		payload: {
			id: 9001,
			order_id: 5001,
			transactions: [{ amount: "10.00", currency: "USD" }],
		},
	});
	await ingestProductWebhook(db, {
		shopDomain: shop,
		payload: {
			id: 7001,
			title: "Desk Lamp",
			variants: [{ id: 8001, sku: "LAMP", price: "19.99" }],
		},
	});
	const [order] = await db
		.select()
		.from(shoptifyOrders)
		.where(eq(shoptifyOrders.storeId, storeId));
	await db.insert(shoptifyFulfillments).values({
		id: crypto.randomUUID(),
		orderId: order?.id ?? "",
		shopifyFulfillmentId: "f-1",
	});
	await db.insert(shoptifyPayouts).values({
		id: crypto.randomUUID(),
		storeId,
		shopifyPayoutId: "p-1",
		amount: 5000,
		currency: "USD",
	});
	await db.insert(shoptifyOrderExpenses).values({
		id: crypto.randomUUID(),
		orderId: order?.id ?? "",
		revenue: 12000,
		netProfit: 8000,
	});
	await db.insert(shoptifyAutomationRules).values({
		id: crypto.randomUUID(),
		name: "Scoped rule",
		storeId,
		triggerEvent: "ORDER_CREATED",
	});
	await db.insert(shoptifySessions).values({
		id: crypto.randomUUID(),
		shop,
		state: "state",
		accessToken: "session-token",
	});
}

describe("deleteStore", () => {
	test("refuses without the exact shop domain and deletes nothing", async () => {
		const { db, adminId, config } = await setup();
		const storeId = await addStore(db, { shopDomain: "confirm.myshopify.com" });
		const ctx = viewerFor(db, adminId, config);

		await expect(
			deleteStore(ctx, {
				storeId,
				confirmShopDomain: "wrong.myshopify.com",
			}),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

		expect(
			await db
				.select()
				.from(shoptifyStores)
				.where(eq(shoptifyStores.id, storeId)),
		).toHaveLength(1);
	});

	test("cascades rows, prunes orphan profiles, and audits counts", async () => {
		const { db, adminId, config } = await setup();
		const storeId = await addStore(db, { shopDomain: "gone.myshopify.com" });
		const otherId = await addStore(db, { shopDomain: "kept.myshopify.com" });
		await seedStoreData(db, storeId, "gone.myshopify.com");
		await ingestOrderWebhook(db, {
			shopDomain: "kept.myshopify.com",
			payload: {
				id: 5002,
				name: "#5002",
				email: "other@example.com",
				total_price: "40.00",
				currency: "USD",
			},
		});
		await db.insert(shoptifyCustomers).values([
			{
				id: crypto.randomUUID(),
				email: "buyer@example.com",
				totalOrdersCount: 1,
				totalSpent: 12000,
			},
			{
				id: crypto.randomUUID(),
				email: "other@example.com",
				totalOrdersCount: 1,
				totalSpent: 4000,
			},
		]);
		const ctx = viewerFor(db, adminId, config);

		const result = await deleteStore(ctx, {
			storeId,
			confirmShopDomain: "gone.myshopify.com",
		});

		expect(result.webhookCleanupFailed).toBe(false);
		expect(result.removed.orders).toBe(1);
		expect(result.removed.fulfillments).toBe(1);
		expect(result.removed.refunds).toBe(1);
		expect(result.removed.products).toBe(1);
		expect(result.removed.variants).toBe(1);
		expect(result.removed.payouts).toBe(1);
		expect(result.removed.orderExpenses).toBe(1);
		expect(result.removed.rules).toBe(1);
		expect(result.removed.sessions).toBe(1);
		expect(result.removed.customerProfiles).toBe(1);

		expect(
			await db
				.select()
				.from(shoptifyStores)
				.where(eq(shoptifyStores.id, storeId)),
		).toHaveLength(0);
		expect(
			await db
				.select()
				.from(shoptifyOrders)
				.where(eq(shoptifyOrders.storeId, storeId)),
		).toHaveLength(0);
		expect(
			await db
				.select()
				.from(shoptifyProducts)
				.where(eq(shoptifyProducts.storeId, storeId)),
		).toHaveLength(0);
		expect(
			await db
				.select()
				.from(shoptifyVariants)
				.where(eq(shoptifyVariants.storeId, storeId)),
		).toHaveLength(0);
		expect(
			await db
				.select()
				.from(shoptifyPayouts)
				.where(eq(shoptifyPayouts.storeId, storeId)),
		).toHaveLength(0);
		expect(
			await db
				.select()
				.from(shoptifySessions)
				.where(eq(shoptifySessions.shop, "gone.myshopify.com")),
		).toHaveLength(0);

		// The other store and its customer survive.
		expect(
			await db
				.select()
				.from(shoptifyStores)
				.where(eq(shoptifyStores.id, otherId)),
		).toHaveLength(1);
		const remainingCustomers = await db.select().from(shoptifyCustomers);
		expect(remainingCustomers.map((row) => row.email)).toEqual([
			"other@example.com",
		]);

		const deletion = (await auditRows(db)).find(
			(event) => event.action === "shoptify.store.delete",
		);
		expect(JSON.parse(deletion?.oldData ?? "{}")).toMatchObject({
			shopDomain: "gone.myshopify.com",
			removed: { orders: 1, products: 1, customerProfiles: 1 },
		});
		expect(JSON.stringify(deletion)).not.toContain(TOKEN);
	});

	test("reports a failed webhook cleanup without blocking deletion", async () => {
		const { db, adminId, webhookConfig } = await setup();
		const storeId = await addStore(db, {
			shopDomain: "cleanup.myshopify.com",
		});
		const ctx = viewerFor(db, adminId, webhookConfig);
		const failing = (async () => {
			throw new Error("network down");
		}) as unknown as typeof fetch;

		const result = await deleteStore(
			ctx,
			{ storeId, confirmShopDomain: "cleanup.myshopify.com" },
			{ fetchImpl: failing },
		);

		expect(result.webhookCleanupFailed).toBe(true);
		expect(
			await db
				.select()
				.from(shoptifyStores)
				.where(eq(shoptifyStores.id, storeId)),
		).toHaveLength(0);
	});

	test("deletes matching webhook subscriptions before dropping the row", async () => {
		const { db, adminId, webhookConfig } = await setup();
		const storeId = await addStore(db, {
			shopDomain: "webhooks.myshopify.com",
		});
		const ctx = viewerFor(db, adminId, webhookConfig);
		const deleted: string[] = [];
		const fetchImpl = (async (
			_input: string | URL | Request,
			init?: RequestInit,
		) => {
			const body = typeof init?.body === "string" ? init.body : "";
			if (body.includes("StoreWebhookSubscriptions")) {
				return new Response(
					JSON.stringify({
						data: {
							webhookSubscriptions: {
								nodes: [
									{
										id: "gid://shopify/WebhookSubscription/1",
										endpoint: {
											__typename: "WebhookHttpEndpoint",
											callbackUrl:
												"https://tunnel.example.com/api/v1/shoptify/webhooks",
										},
									},
									{
										id: "gid://shopify/WebhookSubscription/2",
										endpoint: {
											__typename: "WebhookHttpEndpoint",
											callbackUrl: "https://other.example.com/hook",
										},
									},
								],
							},
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (body.includes("DeleteStoreWebhook")) {
				const match = /"id":"([^"]+)"/.exec(body);
				if (match) deleted.push(match[1] ?? "");
				return new Response(
					JSON.stringify({
						data: {
							webhookSubscriptionDelete: {
								deletedWebhookSubscriptionId: "1",
								userErrors: [],
							},
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response("{}", { status: 200 });
		}) as unknown as typeof fetch;

		const result = await deleteStore(
			ctx,
			{ storeId, confirmShopDomain: "webhooks.myshopify.com" },
			{ fetchImpl },
		);

		expect(result.webhookCleanupFailed).toBe(false);
		expect(deleted).toEqual(["gid://shopify/WebhookSubscription/1"]);
	});
});
