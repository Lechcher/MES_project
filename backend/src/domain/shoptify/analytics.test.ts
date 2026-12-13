import { afterAll, describe, expect, test } from "bun:test";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyCustomers,
	shoptifyOrders,
	shoptifyProducts,
	shoptifyStores,
	shoptifyVariants,
	user,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { backfillRecentOrders, commerceAnalytics } from "./analytics";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import { ingestCheckoutWebhook, ingestOrderWebhook } from "./orders";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const SHOP = "analytics.myshopify.com";
const KEY = "f".repeat(64);

async function setup(
	groups: string[] = ["ORDERS", "CATALOG", "CUSTOMERS", "ANALYTICS"],
) {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-7",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Analytics Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_analytics", decodeTokenEncryptionKey(KEY)),
		managedGroups: groups,
	});
	const config = loadConfig({
		NODE_ENV: "test",
		SHOPIFY_TOKEN_ENCRYPTION_KEY: KEY,
	});
	const ctx = createContext({
		db,
		config,
		request: { ipAddress: null, userAgent: "test" },
		viewer: {
			id: adminId,
			userCode: "ADMIN-7",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, adminId, config, ctx };
}

const orderPayload = (id: number, extra: Record<string, unknown> = {}) => ({
	id,
	name: `#${id}`,
	email: "buyer@example.com",
	created_at: new Date().toISOString(),
	total_price: "100.00",
	currency: "USD",
	financial_status: "paid",
	line_items: [
		{
			id: `${id}-1`,
			title: "Desk Lamp",
			sku: "LAMP",
			quantity: 2,
			price: "40.00",
		},
	],
	discount_codes: [{ code: "SAVE10", amount: "10.00", type: "percentage" }],
	...extra,
});

async function seed(db: DatabaseHandle, storeId: string) {
	await ingestOrderWebhook(db, {
		shopDomain: SHOP,
		payload: orderPayload(1),
	});
	await ingestOrderWebhook(db, {
		shopDomain: SHOP,
		payload: orderPayload(2, { financial_status: "refunded" }),
	});
	await ingestCheckoutWebhook(db, {
		shopDomain: SHOP,
		payload: {
			id: 900,
			name: "#C900",
			total_price: "75.00",
			currency: "USD",
			created_at: new Date().toISOString(),
		},
	});
	const productId = crypto.randomUUID();
	await db.insert(shoptifyProducts).values({
		id: productId,
		storeId,
		shopifyProductId: "p-1",
		title: "Desk Lamp",
	});
	await db.insert(shoptifyVariants).values({
		id: crypto.randomUUID(),
		productId,
		storeId,
		shopifyVariantId: "v-1",
		sku: "LAMP",
		availableQuantity: 1,
		minStockLevel: 5,
	});
	await db.insert(shoptifyCustomers).values({
		id: crypto.randomUUID(),
		email: "buyer@example.com",
		totalOrdersCount: 2,
		totalSpent: 20000,
	});
}

describe("commerceAnalytics", () => {
	test("aggregates revenue, statuses, products, discounts, growth, risk, and abandoned value", async () => {
		const { db, storeId, config } = await setup();
		await seed(db, storeId);

		const dashboard = await commerceAnalytics(db, {
			storeId,
			from: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
			to: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
		});

		expect(dashboard.eligibleStores).toBe(1);
		expect(dashboard.orderCount).toBe(2);
		// The refunded order is excluded from revenue.
		expect(dashboard.revenue).toBe(10000);
		expect(dashboard.averageOrderValue).toBe(5000);
		expect(dashboard.ordersByStatus.map((row) => row.status).sort()).toEqual([
			"paid",
			"refunded",
		]);
		expect(dashboard.topProducts[0]).toMatchObject({
			title: "Desk Lamp",
			units: 4,
			revenue: 16000,
		});
		expect(dashboard.discountUsage[0]).toMatchObject({
			code: "SAVE10",
			orders: 2,
			amount: 2000,
		});
		expect(dashboard.customerGrowth[0]?.count).toBe(1);
		expect(dashboard.inventoryRisk[0]).toMatchObject({
			sku: "LAMP",
			available: 1,
			minimum: 5,
		});
		expect(dashboard.abandoned).toEqual({ count: 1, value: 7500 });
	});

	test("returns an explicit empty result when no store manages ANALYTICS", async () => {
		const { db, storeId } = await setup(["ORDERS"]);
		await seed(db, storeId);

		const dashboard = await commerceAnalytics(db, {});
		expect(dashboard.eligibleStores).toBe(0);
		expect(dashboard.orderCount).toBe(0);
		expect(dashboard.topProducts).toEqual([]);
	});

	test("scopes an explicit store that does not manage ANALYTICS to nothing", async () => {
		const { db, storeId } = await setup(["ORDERS"]);
		const dashboard = await commerceAnalytics(db, { storeId });
		expect(dashboard.eligibleStores).toBe(0);
	});
});

describe("backfillRecentOrders", () => {
	test("imports line items from one Shopify page and audits the run", async () => {
		const { db, ctx, storeId } = await setup();
		resetAdminCache();
		const fetchImpl = (async () =>
			new Response(
				JSON.stringify({
					data: {
						orders: {
							nodes: [
								{
									id: "gid://shopify/Order/500",
									name: "#500",
									email: "buyer@example.com",
									createdAt: new Date().toISOString(),
									displayFinancialStatus: "PAID",
									totalPriceSet: {
										shopMoney: { amount: "88.00", currencyCode: "USD" },
									},
									lineItems: {
										nodes: [
											{
												id: "gid://shopify/LineItem/1",
												title: "Chair",
												sku: "CHAIR",
												quantity: 1,
												originalUnitPriceSet: {
													shopMoney: { amount: "88.00", currencyCode: "USD" },
												},
											},
										],
									},
									discountCodes: ["WELCOME"],
								},
							],
							pageInfo: { hasNextPage: false, endCursor: null },
						},
					},
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			)) as unknown as typeof fetch;

		const result = await backfillRecentOrders(
			ctx,
			{ storeId, days: 30 },
			{ fetchImpl },
		);
		expect(result.imported).toBe(1);
		const [stored] = await db.select().from(shoptifyOrders);
		expect(stored?.orderNumber).toBe("#500");
		const dashboard = await commerceAnalytics(db, {
			storeId,
			from: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
		});
		expect(dashboard.topProducts[0]).toMatchObject({
			title: "Chair",
			units: 1,
		});
		expect(dashboard.discountUsage[0]?.code).toBe("WELCOME");
	});
});
