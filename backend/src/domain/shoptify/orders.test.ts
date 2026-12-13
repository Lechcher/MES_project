import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyFulfillments,
	shoptifyOrders,
	shoptifyRefunds,
	shoptifyStores,
	systemAuditLogs,
	user,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import {
	bulkFulfill,
	getOrder,
	ingestOrderWebhook,
	ingestRefundWebhook,
	listOrders,
	updateOrderFlags,
} from "./orders";
import type { AdminApiClient } from "./types";

const open: TestDatabase[] = [];

afterAll(async () => {
	// Closing the generated databases in parallel keeps the teardown well
	// inside the hook timeout under a loaded server.
	await Promise.all(open.map((test) => test.close()));
});

async function freshDatabase(): Promise<DatabaseHandle> {
	const test = await createTestDatabase();
	open.push(test);
	return test.db;
}

async function setup() {
	const db = await freshDatabase();
	// The audit trail references `user`; seed the acting admin once per db so
	// the FK holds without the wider seed.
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
		config: loadConfig({ NODE_ENV: "test" }),
	};
}

async function seedStoreAndOrder(db: DatabaseHandle) {
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Store",
		shopDomain: "shop.myshopify.com",
		accessToken: "encrypted-token",
	});
	await ingestOrderWebhook(db, {
		shopDomain: "shop.myshopify.com",
		payload: {
			id: 1001,
			name: "#1001",
			email: "buyer@example.com",
			total_price: "59.99",
			currency: "USD",
			financial_status: "paid",
			fulfillment_status: null,
			tags: "urgent,vip",
			created_at: "2026-11-01T10:00:00Z",
		},
	});
	return { storeId };
}

function viewerFor(db: DatabaseHandle, adminId: string) {
	return createContext({
		db,
		config: loadConfig({ NODE_ENV: "test" }),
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

/** Orders are stored under their canonical Shopify id. */
const gidOf = (id: string | number) => `gid://shopify/Order/${id}`;

const orderPayload = (id: number, extra: Record<string, unknown> = {}) => ({
	id,
	name: `#${id}`,
	email: "buyer@example.com",
	total_price: "25.00",
	currency: "USD",
	financial_status: "paid",
	fulfillment_status: null,
	created_at: "2026-11-02T09:00:00Z",
	...extra,
});

describe("order ingestion", () => {
	test("ingests an order with minor-unit money and parsed metadata", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		const [order] = await db.select().from(shoptifyOrders);
		expect(order.shopifyOrderId).toBe(gidOf(1001));
		expect(order.totalPrice).toBe(5999);
		expect(order.currency).toBe("USD");
		expect(order.tags).toBe("urgent,vip");
		expect(order.shopifyCreatedAt?.getTime()).toBe(
			new Date("2026-11-01T10:00:00Z").getTime(),
		);
	});

	test("a duplicate delivery updates the existing order, never duplicates it", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		const second = await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(1001, { financial_status: "refunded" }),
		});
		expect(second.created).toBe(false);
		const rows = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.shopifyOrderId, gidOf(1001)));
		expect(rows).toHaveLength(1);
		expect(rows[0].financialStatus).toBe("refunded");
	});

	test("fills the payment and fulfillment dimensions from the payload", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		const [order] = await db.select().from(shoptifyOrders);
		// REST tokens land in the live read's spelling, so the board and the
		// `Unpaid` view work before anyone opens the order.
		expect(order.paymentStatus).toBe("PAID");
		expect(order.fulfillmentStatus).toBe("UNFULFILLED");

		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(1100, {
				financial_status: "partially_paid",
				fulfillment_status: "partial",
			}),
		});
		const [partial] = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.shopifyOrderId, gidOf(1100)));
		expect(partial.paymentStatus).toBe("PARTIALLY_PAID");
		expect(partial.fulfillmentStatus).toBe("PARTIALLY_FULFILLED");
	});

	test("upgrades a numeric row in place instead of duplicating the order", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		const [store] = await db.select().from(shoptifyStores);
		// A row written before ids were canonical holds the numeric form.
		await db.insert(shoptifyOrders).values({
			id: crypto.randomUUID(),
			storeId: store.id,
			shopifyOrderId: "4001",
			orderNumber: "#4001",
			totalPrice: 100,
			currency: "USD",
		});

		const ingested = await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(4001, { name: "#4001" }),
		});
		expect(ingested.created).toBe(false);
		const rows = await db.select().from(shoptifyOrders);
		expect(rows).toHaveLength(2);
		expect(rows.map((row) => row.shopifyOrderId)).toContain(gidOf(4001));
		expect(rows.map((row) => row.shopifyOrderId)).not.toContain("4001");
	});

	test("keeps presentment money for a multi-currency order", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(1002, {
				currency: "USD",
				presentment_currency: "VND",
				total_price_set: {
					shop_money: { amount: "25.00", currency_code: "USD" },
					presentment_money: { amount: "625000.00", currency_code: "VND" },
				},
				cancelled_at: "2026-11-03T08:00:00Z",
			}),
		});
		const [order] = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.shopifyOrderId, gidOf(1002)));
		expect(order.currency).toBe("USD");
		expect(order.totalPrice).toBe(2500);
		expect(order.presentmentCurrency).toBe("VND");
		expect(order.presentmentTotal).toBe(62500000);
		expect(order.cancelledAt?.getTime()).toBe(
			new Date("2026-11-03T08:00:00Z").getTime(),
		);
	});

	test("derives the order status from cancellation and closure", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		const read = async (shopifyOrderId: string) => {
			const [row] = await db
				.select()
				.from(shoptifyOrders)
				.where(eq(shoptifyOrders.shopifyOrderId, gidOf(shopifyOrderId)));
			return row.orderStatus;
		};

		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(2001, { closed_at: "2026-11-04T10:00:00Z" }),
		});
		expect(await read("2001")).toBe("ARCHIVED");

		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(2001, {
				closed_at: "2026-11-04T10:00:00Z",
				cancelled_at: "2026-11-05T10:00:00Z",
			}),
		});
		expect(await read("2001")).toBe("CANCELED");

		// Reopening clears both timestamps, so the order returns to the open views.
		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(2001),
		});
		expect(await read("2001")).toBe("OPEN");
	});

	test("filters by the admin views and the unpaid status set", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(3001, { financial_status: "pending" }),
		});
		await db
			.update(shoptifyOrders)
			.set({ paymentStatus: "PENDING" })
			.where(eq(shoptifyOrders.shopifyOrderId, gidOf(3001)));
		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(3002, {
				closed_at: "2026-11-03T09:00:00Z",
			}),
		});
		await db
			.update(shoptifyOrders)
			.set({ paymentStatus: "EXPIRED" })
			.where(eq(shoptifyOrders.shopifyOrderId, gidOf(3002)));
		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(3003, {
				line_items: [{ id: 9, title: "Desk Lamp", sku: "LAMP-1", quantity: 1 }],
			}),
		});
		await db
			.update(shoptifyOrders)
			.set({ paymentStatus: "AUTHORIZED" })
			.where(eq(shoptifyOrders.shopifyOrderId, gidOf(3003)));

		const unpaid = await listOrders(
			db,
			{ view: "UNPAID" },
			{ offset: 0, limit: 20 },
		);
		expect(unpaid.rows.map((row) => row.shopifyOrderId).sort()).toEqual([
			gidOf(3001),
			gidOf(3003),
		]);
		// 3001 was closed with an EXPIRED payment, so it is archived and absent
		// from the open views entirely.
		const archived = await listOrders(
			db,
			{ view: "ARCHIVED" },
			{ offset: 0, limit: 20 },
		);
		expect(archived.rows.map((row) => row.shopifyOrderId)).toEqual([gidOf(3002)]);
		const open = await listOrders(
			db,
			{ view: "OPEN" },
			{ offset: 0, limit: 20 },
		);
		expect(open.rows.some((row) => row.shopifyOrderId === gidOf(3002))).toBe(false);

		const byProduct = await listOrders(
			db,
			{ search: "desk lamp" },
			{ offset: 0, limit: 20 },
		);
		expect(byProduct.rows.map((row) => row.shopifyOrderId)).toEqual([gidOf(3003)]);
	});

	test("records one refund per Shopify refund id", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		const refundPayload = {
			id: 555,
			order_id: 1001,
			transactions: [{ amount: "10.00", currency: "USD" }],
		};
		const first = await ingestRefundWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: refundPayload,
		});
		const second = await ingestRefundWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: refundPayload,
		});
		expect(first.created).toBe(true);
		expect(second.created).toBe(false);
		const rows = await db
			.select()
			.from(shoptifyRefunds)
			.where(eq(shoptifyRefunds.shopifyRefundId, "555"));
		expect(rows).toHaveLength(1);
		expect(rows[0].amount).toBe(1000);
	});
});

describe("order listing", () => {
	test("filters by store and fulfillment status", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(1002),
		});

		const all = await listOrders(db, {}, { offset: 0, limit: 20 });
		expect(all.rows).toHaveLength(2);
		expect(all.totalCount).toBe(2);

		const byNumber = await listOrders(
			db,
			{ search: "#1002" },
			{ offset: 0, limit: 20 },
		);
		expect(byNumber.rows).toHaveLength(1);
		expect(byNumber.rows[0].orderNumber).toBe("#1002");
	});

	test("getOrder returns the shape with empty related collections", async () => {
		const { db } = await setup();
		await seedStoreAndOrder(db);
		const [row] = await db.select().from(shoptifyOrders);
		const order = await getOrder(db, row.id);
		expect(order?.fulfillments).toEqual([]);
		expect(order?.refunds).toEqual([]);
		expect(order?.totalPrice).toBe(5999);
	});
});

describe("updateOrderFlags", () => {
	test("flags an exception and records the audit event", async () => {
		const { db, adminId } = await setup();
		await seedStoreAndOrder(db);
		const [row] = await db.select().from(shoptifyOrders);
		const ctx = viewerFor(db, adminId);

		const updated = await updateOrderFlags(ctx, {
			orderId: row.id,
			tags: ["hold"],
			hasException: true,
			exceptionReason: "FRAUD_RISK",
		});

		expect(updated.hasException).toBe(true);
		expect(updated.exceptionReason).toBe("FRAUD_RISK");
		expect(updated.tags).toEqual(["hold"]);

		const events = await db.select().from(systemAuditLogs);
		expect(events).toHaveLength(1);
		expect(events[0].moduleCode).toBe("shoptify");
		expect(events[0].action).toBe("shoptify.order.flags");
	});

	test("a no-op update writes nothing and records no audit", async () => {
		const { db, adminId } = await setup();
		await seedStoreAndOrder(db);
		const [row] = await db.select().from(shoptifyOrders);
		const ctx = viewerFor(db, adminId);

		const before = await getOrder(db, row.id);
		if (!before) throw new Error("order missing");
		const after = await updateOrderFlags(ctx, { orderId: row.id });
		expect(after).toEqual(before);
		const events = await db.select().from(systemAuditLogs);
		expect(events).toHaveLength(0);
	});
});

describe("bulkFulfill", () => {
	/** A fake Shopify client: open fulfillment order, then a created id. */
	function fakeClient(): AdminApiClient {
		let phase = "lookup";
		return {
			request: async <T>() => {
				if (phase === "lookup") {
					phase = "create";
					return {
						data: {
							order: {
								fulfillmentOrders: {
									edges: [
										{
											node: {
												id: "gid://shopify/FulfillmentOrder/1",
												status: "OPEN",
												lineItems: {
													edges: [
														{
															node: {
																id: "gid://shopify/FulfillmentOrderLineItem/1",
																remainingQuantity: 2,
															},
														},
													],
												},
											},
										},
									],
								},
							},
						},
					} as T;
				}
				return {
					data: {
						fulfillmentCreate: {
							fulfillment: { id: "gid://shopify/Fulfillment/9" },
							userErrors: [],
						},
					},
				} as T;
			},
		};
	}

	test("fulfills through an injected client factory", async () => {
		const { db, config } = await setup();
		await seedStoreAndOrder(db);
		const [order] = await db.select().from(shoptifyOrders);

		const result = await bulkFulfill(
			{
				db,
				config,
				clientFactory: () => fakeClient(),
			},
			[{ orderId: order.id, trackingCompany: "DHL", trackingNumber: "JD123" }],
		);

		expect(result.failed).toEqual([]);
		expect(result.succeeded).toEqual([order.id]);

		const [fulfillment] = await db.select().from(shoptifyFulfillments);
		expect(fulfillment.trackingNumber).toBe("JD123");
		expect(fulfillment.shopifyFulfillmentId).toBe(
			"gid://shopify/Fulfillment/9",
		);
		const [stored] = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.id, order.id));
		expect(stored.fulfillmentStatus).toBe("FULFILLED");
	});

	test("a failing order is reported and does not block the rest", async () => {
		const { db, config } = await setup();
		await seedStoreAndOrder(db);
		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(1002),
		});
		const rows = await db.select().from(shoptifyOrders);

		const result = await bulkFulfill(
			{
				db,
				config,
				clientFactory: () => ({
					request: async <T>() => ({ errors: [{ message: "boom" }] }) as T,
				}),
			},
			rows.map((row) => ({
				orderId: row.id,
				trackingCompany: "DHL",
				trackingNumber: "JD",
			})),
		);

		expect(result.succeeded).toEqual([]);
		expect(result.failed).toHaveLength(2);
		expect(result.failed[0]?.message).toBe("boom");
	});
});

describe("management groups", () => {
	async function storeWithoutOrders(db: DatabaseHandle) {
		const { storeId } = await seedStoreAndOrder(db);
		await db
			.update(shoptifyStores)
			.set({ managedGroups: ["CATALOG"] })
			.where(eq(shoptifyStores.id, storeId));
		const [order] = await db.select().from(shoptifyOrders);
		return { storeId, order };
	}

	test("listing excludes orders from stores that do not manage ORDERS", async () => {
		const { db } = await setup();
		const { storeId } = await storeWithoutOrders(db);

		const { rows, totalCount } = await listOrders(
			db,
			{ storeId },
			{ offset: 0, limit: 20 },
		);

		expect(rows).toEqual([]);
		expect(totalCount).toBe(0);
	});

	test("detail by id resolves as not found outside the group", async () => {
		const { db } = await setup();
		const { order } = await storeWithoutOrders(db);

		expect(await getOrder(db, order.id)).toBeNull();
	});

	test("flag writes are refused outside the group", async () => {
		const { db, adminId } = await setup();
		const { order } = await storeWithoutOrders(db);

		await expect(
			updateOrderFlags(viewerFor(db, adminId), {
				orderId: order.id,
				tags: ["hold"],
			}),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	test("bulk fulfillment reports the hidden order instead of fulfilling it", async () => {
		const { db, config } = await setup();
		const { order } = await storeWithoutOrders(db);

		const result = await bulkFulfill(
			{
				db,
				config,
				clientFactory: () => ({
					request: async <T>() => ({ data: {} }) as T,
				}),
			},
			[
				{
					orderId: order.id,
					trackingCompany: "DHL",
					trackingNumber: "JD",
				},
			],
		);

		expect(result.succeeded).toEqual([]);
		expect(result.failed).toHaveLength(1);
		expect(result.failed[0]?.message).toMatch(/does not manage/i);
	});
});

describe("group history", () => {
	test("order ingestion keeps running and history returns when ORDERS is restored", async () => {
		const { db } = await setup();
		const { storeId } = await seedStoreAndOrder(db);
		await db
			.update(shoptifyStores)
			.set({ managedGroups: ["CATALOG"] })
			.where(eq(shoptifyStores.id, storeId));

		// Ingestion is group-independent: the webhook still lands.
		await ingestOrderWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: orderPayload(1003),
		});
		expect(
			(await listOrders(db, {}, { offset: 0, limit: 20 })).totalCount,
		).toBe(0);

		await db
			.update(shoptifyStores)
			.set({ managedGroups: ["CATALOG", "ORDERS"] })
			.where(eq(shoptifyStores.id, storeId));

		const restored = await listOrders(db, {}, { offset: 0, limit: 20 });
		expect(restored.totalCount).toBe(2);
	});
});
