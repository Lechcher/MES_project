import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import {
	shoptifyFulfillments,
	shoptifyOrders,
	shoptifyStores,
	systemAuditLogs,
	user,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { DomainError } from "../../graphql/errors";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import {
	archiveOrder,
	buildFulfillmentPlan,
	cancelOrder,
	fulfillOrder,
	getOrderDetail,
	holdOrder,
	markOrderPaid,
	releaseOrderHold,
	unarchiveOrder,
} from "./orders-admin";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "c".repeat(64);
const SHOP = "orders.myshopify.com";
const GID = "gid://shopify/Order/7001";

beforeEach(() => {
	resetAdminCache();
});

async function setup(groups: string[] = ["ORDERS"]) {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-9",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Order Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_orders", decodeTokenEncryptionKey(KEY)),
		managedGroups: groups,
	});
	const orderId = crypto.randomUUID();
	await db.insert(shoptifyOrders).values({
		id: orderId,
		storeId,
		shopifyOrderId: "7001",
		orderNumber: "#7001",
		financialStatus: "paid",
		fulfillmentStatus: "unfulfilled",
		orderStatus: "OPEN",
		totalPrice: 12550,
		currency: "USD",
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
			userCode: "ADMIN-9",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, orderId, config, ctx };
}

type Body = { query?: string; variables?: Record<string, unknown> };

function transport(
	payloadFor: (body: Body) => unknown,
	seen: { bodies: Body[] },
) {
	return (async (_input: string | URL | Request, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body ?? "{}")) as Body;
		seen.bodies.push(body);
		return new Response(JSON.stringify(payloadFor(body)), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as unknown as typeof fetch;
}

const orderNode = {
	id: GID,
	name: "#7001",
	email: "buyer@example.com",
	phone: null,
	note: "Leave at the door",
	tags: ["vip"],
	displayFinancialStatus: "PARTIALLY_PAID",
	displayFulfillmentStatus: "PARTIALLY_FULFILLED",
	returnStatus: "RETURN_REQUESTED",
	currencyCode: "USD",
	presentmentCurrencyCode: "VND",
	cancelledAt: null as string | null,
	closedAt: null as string | null,
	createdAt: "2026-12-01T08:00:00Z",
	subtotalPriceSet: { shopMoney: { amount: "100.00", currencyCode: "USD" } },
	totalDiscountsSet: { shopMoney: { amount: "10.00", currencyCode: "USD" } },
	totalShippingPriceSet: { shopMoney: { amount: "15.00", currencyCode: "USD" } },
	totalTaxSet: { shopMoney: { amount: "20.50", currencyCode: "USD" } },
	totalPriceSet: {
		shopMoney: { amount: "125.50", currencyCode: "USD" },
		presentmentMoney: { amount: "3125000.00", currencyCode: "VND" },
	},
	totalRefundedSet: { shopMoney: { amount: "5.00", currencyCode: "USD" } },
	totalOutstandingSet: { shopMoney: { amount: "5.00", currencyCode: "USD" } },
	customer: {
		displayName: "Buyer One",
		email: "buyer@example.com",
		phone: "+84900000000",
	},
	shippingAddress: {
		name: "Buyer One",
		address1: "1 Main St",
		city: "Hanoi",
		country: "Vietnam",
		zip: "100000",
	},
	billingAddress: null,
	lineItems: {
		nodes: [
			{
				id: "gid://shopify/LineItem/11",
				title: "Desk Lamp",
				sku: "LAMP-1",
				quantity: 2,
				originalUnitPriceSet: {
					shopMoney: { amount: "50.00", currencyCode: "USD" },
				},
				discountedTotalSet: {
					shopMoney: { amount: "90.00", currencyCode: "USD" },
				},
			},
		],
	},
	fulfillments: [
		{
			id: "gid://shopify/Fulfillment/21",
			status: "SUCCESS",
			displayStatus: "FULFILLED",
			trackingInfo: [
				{ company: "GHN", number: "TRACK-1", url: "https://track/1" },
			],
			totalQuantity: 1,
			createdAt: "2026-12-02T08:00:00Z",
		},
	],
	refunds: [
		{
			id: "gid://shopify/Refund/31",
			note: "Damaged",
			totalRefundedSet: {
				shopMoney: { amount: "5.00", currencyCode: "USD" },
			},
			createdAt: "2026-12-03T08:00:00Z",
		},
	],
	returns: {
		nodes: [
			{
				id: "gid://shopify/Return/41",
				name: "#R1",
				status: "RETURN_REQUESTED",
				totalQuantity: 1,
				createdAt: "2026-12-04T08:00:00Z",
			},
		],
	},
	risk: {
		recommendation: "INVESTIGATE",
		assessments: [{ riskLevel: "HIGH" }],
	},
	events: {
		nodes: [
			{
				id: "gid://shopify/Event/51",
				action: "CREATE",
				message: "Order created",
				createdAt: "2026-12-01T08:00:00Z",
			},
		],
	},
	fulfillmentOrders: {
		nodes: [
			{
				id: "gid://shopify/FulfillmentOrder/61",
				status: "OPEN",
				lineItems: {
					nodes: [
						{
							id: "gid://shopify/FulfillmentOrderLineItem/71",
							sku: "LAMP-1",
							productTitle: "Desk Lamp",
							remainingQuantity: 1,
							totalQuantity: 2,
						},
					],
				},
				fulfillmentHolds: [] as { id: string }[],
			},
		],
	},
};

const op = (body: Body) => {
	const query = body.query ?? "";
	const match = /(?:query|mutation)\s+(\w+)/.exec(query);
	return match?.[1] ?? "";
};

describe("order detail", () => {
	test("maps money, presentment, history, and risk", async () => {
		const { db, orderId, config, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const detail = await getOrderDetail(ctx, orderId, {
			fetchImpl: transport(() => ({ data: { order: orderNode } }), seen),
		});

		expect(detail.total).toBe(12550);
		expect(detail.subtotal).toBe(10000);
		expect(detail.discountTotal).toBe(1000);
		expect(detail.shipping).toBe(1500);
		expect(detail.tax).toBe(2050);
		expect(detail.refunded).toBe(500);
		expect(detail.outstanding).toBe(500);
		expect(detail.presentmentCurrency).toBe("VND");
		expect(detail.presentmentTotal).toBe(312500000);
		expect(detail.lineItems[0]).toMatchObject({
			title: "Desk Lamp",
			quantity: 2,
			originalUnitPrice: 5000,
			discountedTotal: 9000,
		});
		expect(detail.risk).toEqual({
			recommendation: "INVESTIGATE",
			level: "HIGH",
		});
		expect(detail.returns[0]).toMatchObject({
			status: "RETURN_REQUESTED",
			totalQuantity: 1,
		});
		expect(detail.events[0]?.message).toBe("Order created");
		expect(detail.fulfillmentGroups[0]?.lineItems[0]?.remainingQuantity).toBe(
			1,
		);
		expect(detail.fulfillments[0]?.trackingNumber).toBe("TRACK-1");

		// The display statuses land on the mirror; money stays the webhook's.
		const [row] = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.id, orderId));
		expect(row.paymentStatus).toBe("PARTIALLY_PAID");
		expect(row.returnStatus).toBe("RETURN_REQUESTED");
		expect(row.fulfillmentStatus).toBe("PARTIALLY_FULFILLED");
		expect(row.totalPrice).toBe(12550);
		expect(seen.bodies[0]?.variables?.id).toBe(GID);
	});

	test("reports a missing order with the scope hint", async () => {
		const { orderId, ctx } = await setup();
		const error = await getOrderDetail(ctx, orderId, {
			fetchImpl: transport(() => ({ data: { order: null } }), {
				bodies: [],
			}),
		}).catch((thrown: unknown) => thrown);
		expect(error).toBeInstanceOf(DomainError);
		expect((error as DomainError).message).toContain("read_all_orders");
	});
});

describe("order lifecycle", () => {
	test("archives through orderClose and refreshes the mirror", async () => {
		const { db, storeId, orderId, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const fetchImpl = transport((body) => {
			if (op(body) === "CloseOrder") {
				return {
					data: { orderClose: { order: { id: GID }, userErrors: [] } },
				};
			}
			return { data: { order: { ...orderNode, closedAt: "2026-12-05T09:00:00Z" } } };
		}, seen);

		const detail = await archiveOrder(
			ctx,
			{ storeId, orderId },
			{ fetchImpl },
		);

		expect(detail.orderStatus).toBe("ARCHIVED");
		expect(op(seen.bodies[0] ?? {})).toBe("CloseOrder");
		expect(seen.bodies[0]?.variables?.input).toEqual({ id: GID });
		const [row] = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.id, orderId));
		expect(row.orderStatus).toBe("ARCHIVED");
		const audits = await db
			.select()
			.from(systemAuditLogs)
			.where(eq(systemAuditLogs.action, "shoptify.order.archive"));
		expect(audits).toHaveLength(1);
	});

	test("unarchives through orderOpen", async () => {
		const { storeId, orderId, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const fetchImpl = transport((body) => {
			if (op(body) === "OpenOrder") return { data: { orderOpen: { order: { id: GID }, userErrors: [] } } };
			return { data: { order: orderNode } };
		}, seen);
		const detail = await unarchiveOrder(ctx, { storeId, orderId }, { fetchImpl });
		expect(detail.orderStatus).toBe("OPEN");
		expect(op(seen.bodies[0] ?? {})).toBe("OpenOrder");
	});

	test("marks an order paid and audits it", async () => {
		const { db, storeId, orderId, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const fetchImpl = transport((body) => {
			if (op(body) === "MarkOrderPaid") return { data: { orderMarkAsPaid: { order: { id: GID }, userErrors: [] }, }, };
			return { data: { order: { ...orderNode, displayFinancialStatus: "PAID" }, }, };
		}, seen);
		await markOrderPaid(ctx, { storeId, orderId }, { fetchImpl });
		const [row] = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.id, orderId));
		expect(row.paymentStatus).toBe("PAID");
		const audits = await db
			.select()
			.from(systemAuditLogs)
			.where(eq(systemAuditLogs.action, "shoptify.order.mark_paid"));
		expect(audits).toHaveLength(1);
	});

	test("refuses a cancel without a reason before calling Shopify", async () => {
		const { storeId, orderId, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const error = await cancelOrder(
			ctx,
			{
				storeId,
				orderId,
				reason: "SOMETHING" as never,
				restock: true,
			},
			{ fetchImpl: transport(() => ({ data: {} }), seen) },
		).catch((thrown: unknown) => thrown);
		expect(error).toBeInstanceOf(DomainError);
		expect(
			((error as DomainError).details?.fields as
				| { field: string }[]
				| undefined)?.[0]?.field,
		).toBe("reason");
		expect(seen.bodies).toHaveLength(0);
	});

	test("cancels without a refund and mirrors the cancellation", async () => {
		const { db, storeId, orderId, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const fetchImpl = transport((body) => {
			if (op(body) === "CancelOrder") return { data: { orderCancel: { job: { id: "job-1" }, orderCancelUserErrors: [] }, }, };
			return { data: { order: { ...orderNode, cancelledAt: "2026-12-06T10:00:00Z", closedAt: "2026-12-06T10:00:00Z", }, }, };
		}, seen);

		const detail = await cancelOrder(
			ctx,
			{
				storeId,
				orderId,
				reason: "CUSTOMER",
				restock: true,
				notifyCustomer: true,
			},
			{ fetchImpl },
		);

		expect(detail.orderStatus).toBe("CANCELED");
		const body = seen.bodies[0];
		expect(body?.variables).toMatchObject({
			orderId: GID,
			reason: "CUSTOMER",
			restock: true,
			notifyCustomer: true,
		});
		expect(body?.variables?.refundMethod).toBeUndefined();
		const [row] = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.id, orderId));
		expect(row.orderStatus).toBe("CANCELED");
	});

	test("a store refusal leaves the mirror unchanged", async () => {
		const { db, storeId, orderId, ctx } = await setup();
		const error = await cancelOrder(
			ctx,
			{ storeId, orderId, reason: "OTHER", restock: false },
			{
				fetchImpl: transport(
					() => ({
						data: {
							orderCancel: {
								job: null,
								orderCancelUserErrors: [
									{ field: ["orderId"], message: "Order already cancelled" },
								],
							},
						},
					}),
					{ bodies: [] },
				),
			},
		).catch((thrown: unknown) => thrown);
		expect(error).toBeInstanceOf(DomainError);
		expect((error as DomainError).message).toContain("already cancelled");
		const [row] = await db
			.select()
			.from(shoptifyOrders)
			.where(eq(shoptifyOrders.id, orderId));
		expect(row.orderStatus).toBe("OPEN");
		expect(row.paymentStatus).toBeNull();
	});
});

describe("fulfilment planning", () => {
	const group = (remaining: number, status = "OPEN") => [
		{
			id: "gid://shopify/FulfillmentOrder/61",
			status,
			lineItems: [
				{
					id: "gid://shopify/FulfillmentOrderLineItem/71",
					sku: "LAMP-1",
					productTitle: "Desk Lamp",
					remainingQuantity: remaining,
					totalQuantity: 2,
				},
			],
		},
	];

	test("whole-order fulfilment sends every remaining unit", () => {
		expect(buildFulfillmentPlan(group(2))).toEqual([
			{
				fulfillmentOrderId: "gid://shopify/FulfillmentOrder/61",
				fulfillmentOrderLineItems: [
					{ id: "gid://shopify/FulfillmentOrderLineItem/71", quantity: 2 },
				],
			},
		]);
	});

	test("line-item fulfilment sends only the requested quantity", () => {
		expect(
			buildFulfillmentPlan(group(2), [
				{ lineItemId: "gid://shopify/FulfillmentOrderLineItem/71", quantity: 1 },
			]),
		).toEqual([
			{
				fulfillmentOrderId: "gid://shopify/FulfillmentOrder/61",
				fulfillmentOrderLineItems: [
					{ id: "gid://shopify/FulfillmentOrderLineItem/71", quantity: 1 },
				],
			},
		]);
	});

	test("over-quantity is refused", () => {
		const error = (() => {
			try {
				buildFulfillmentPlan(group(1), [
					{ lineItemId: "gid://shopify/FulfillmentOrderLineItem/71", quantity: 2 },
				]);
			} catch (thrown) {
				return thrown as DomainError;
			}
			return null;
		})();
		expect((error?.details?.fields as { field: string }[] | undefined)?.[0]?.field).toBe("items.quantity");
	});

	test("unknown line item is refused", () => {
		const error = (() => {
			try {
				buildFulfillmentPlan(group(1), [
					{ lineItemId: "gid://shopify/FulfillmentOrderLineItem/999", quantity: 1 },
				]);
			} catch (thrown) {
				return thrown as DomainError;
			}
			return null;
		})();
		expect((error?.details?.fields as { field: string }[] | undefined)?.[0]?.field).toBe("items.lineItemId");
	});

	test("a fully fulfilled order has nothing to send", () => {
		const error = (() => {
			try {
				buildFulfillmentPlan(group(0));
			} catch (thrown) {
				return thrown as DomainError;
			}
			return null;
		})();
		expect(error?.message).toContain("no open fulfillment orders");
	});
});

describe("fulfilment and holds", () => {
	test("fulfils one unit and records the partial fulfilment", async () => {
		const { db, storeId, orderId, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const fetchImpl = transport((body) => {
			if (op(body) === "FulfillOrderItems") {
				return {
					data: {
						fulfillmentCreate: {
							fulfillment: {
								id: "gid://shopify/Fulfillment/81",
								status: "SUCCESS",
							},
							userErrors: [],
						},
					},
				};
			}
			return { data: { order: orderNode } };
		}, seen);

		const { result } = await fulfillOrder(
			ctx,
			{
				storeId,
				orderId,
				items: [
					{
						lineItemId: "gid://shopify/FulfillmentOrderLineItem/71",
						quantity: 1,
					},
				],
				trackingCompany: "GHN",
				trackingNumber: "TRACK-9",
			},
			{ fetchImpl },
		);

		expect(result.quantities).toEqual([
			{ fulfillmentOrderId: "gid://shopify/FulfillmentOrder/61", quantity: 1 },
		]);
		const createBody = seen.bodies.find(
			(body) => op(body) === "FulfillOrderItems",
		);
		const fulfillment = createBody?.variables?.fulfillment as {
			lineItemsByFulfillmentOrder: {
				fulfillmentOrderLineItems: { quantity: number }[];
			}[];
			trackingInfo: { company: string; number: string };
		};
		expect(
			fulfillment.lineItemsByFulfillmentOrder[0]?.fulfillmentOrderLineItems[0]
				?.quantity,
		).toBe(1);
		expect(fulfillment.trackingInfo).toMatchObject({
			company: "GHN",
			number: "TRACK-9",
		});

		const rows = await db
			.select()
			.from(shoptifyFulfillments)
			.where(eq(shoptifyFulfillments.orderId, orderId));
		expect(rows[0]?.shopifyFulfillmentId).toBe("81");
	});

	test("holds every open fulfillment order with the mapped reason", async () => {
		const { storeId, orderId, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const fetchImpl = transport((body) => {
			if (op(body) === "HoldFulfillment") return { data: { fulfillmentOrderHold: { fulfillmentOrder: { id: "gid://shopify/FulfillmentOrder/61" }, userErrors: [], }, }, };
			return { data: { order: orderNode } };
		}, seen);

		const { held } = await holdOrder(
			ctx,
			{ storeId, orderId, reason: "HIGH_RISK" },
			{ fetchImpl },
		);
		expect(held).toEqual(["gid://shopify/FulfillmentOrder/61"]);
		const body = seen.bodies.find((entry) => op(entry) === "HoldFulfillment");
		expect(body?.variables).toMatchObject({
			id: "gid://shopify/FulfillmentOrder/61",
			hold: { reason: "HIGH_RISK_OF_FRAUD" },
		});
	});

	test("releases the hold ids the store reports", async () => {
		const { storeId, orderId, ctx } = await setup();
		const seen = { bodies: [] as Body[] };
		const fetchImpl = transport((body) => {
			if (op(body) === "OrderFulfillmentOrders") {
				return {
					data: {
						order: {
							fulfillmentOrders: {
								nodes: [
									{
										id: "gid://shopify/FulfillmentOrder/61",
										status: "OPEN",
										lineItems: { nodes: [] },
										fulfillmentHolds: [{ id: "gid://shopify/FulfillmentHold/91" }],
									},
								],
							},
						},
					},
				};
			}
			if (op(body) === "ReleaseFulfillment") {
				return {
					data: {
						fulfillmentOrderReleaseHold: {
							fulfillmentOrder: { id: "gid://shopify/FulfillmentOrder/61" },
							userErrors: [],
						},
					},
				};
			}
			return { data: { order: orderNode } };
		}, seen);

		const { released } = await releaseOrderHold(
			ctx,
			{ storeId, orderId },
			{ fetchImpl },
		);
		expect(released).toEqual(["gid://shopify/FulfillmentOrder/61"]);
		const body = seen.bodies.find((entry) => op(entry) === "ReleaseFulfillment");
		expect(body?.variables).toMatchObject({
			id: "gid://shopify/FulfillmentOrder/61",
			holdIds: ["gid://shopify/FulfillmentHold/91"],
		});
	});

	test("a store refusal on hold is reported, not swallowed", async () => {
		const { storeId, orderId, ctx } = await setup();
		const error = await holdOrder(
			ctx,
			{ storeId, orderId, reason: "OTHER" },
			{
				fetchImpl: transport(
					() => ({
						data: {
							fulfillmentOrderHold: {
								fulfillmentOrder: null,
								userErrors: [{ message: "Order already fulfilled" }],
							},
						},
					}),
					{ bodies: [] },
				),
			},
		).catch((thrown: unknown) => thrown);
		expect(error).toBeInstanceOf(DomainError);
		expect((error as DomainError).message).toContain("already fulfilled");
	});

	test("refuses a store/order mismatch", async () => {
		const { orderId, ctx } = await setup();
		const error = await archiveOrder(
			ctx,
			{ storeId: crypto.randomUUID(), orderId },
			{ fetchImpl: transport(() => ({ data: {} }), { bodies: [] }) },
		).catch((thrown: unknown) => thrown);
		expect(error).toBeInstanceOf(DomainError);
		expect((error as DomainError).message).toContain("different store");
	});
});
