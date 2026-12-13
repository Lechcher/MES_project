/**
 * Orders domain: ingestion, cross-store listing, annotations, bulk
 * fulfillment, and refunds.
 *
 * Ingestion is driven by the webhook bus (see `subscriptions.ts`): every
 * write is idempotent on `(store, shopify_order_id)` so a duplicate delivery
 * is a no-op rather than a second row. Fulfillment writes go to Shopify
 * through the per-store Admin API client and land locally in the same
 * operation, with per-order failures collected instead of aborting the batch.
 */

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyAbandonedCheckouts,
	shoptifyFulfillments,
	shoptifyOrderDiscounts,
	shoptifyOrderExpenses,
	shoptifyOrderLineItems,
	shoptifyOrders,
	shoptifyRefunds,
	shoptifyStores,
} from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import { recordAuditEvent } from "../audit";
import {
	createStoreClient,
	decodeTokenEncryptionKey,
	decryptToken,
	requireShopifySettings,
} from "./core";
import { buildFulfillmentPlan } from "./orders-admin";
import { toMinorUnits, toOrder } from "./shapes";
import { storeManagesGroup, storesManagingGroup } from "./store-groups";
import type { AdminApiClient } from "./types";
import type { WebhookPayload } from "./webhooks";

/** The admin's order views, as the board offers them. */
export const ORDER_VIEWS = [
	"ALL",
	"OPEN",
	"UNFULFILLED",
	"UNPAID",
	"ARCHIVED",
] as const;
export type OrderView = (typeof ORDER_VIEWS)[number];

/** Payment statuses the admin's `Unpaid` view selects; `EXPIRED` is excluded. */
export const UNPAID_PAYMENT_STATUSES = [
	"AUTHORIZED",
	"PENDING",
	"PARTIALLY_PAID",
] as const;

/** Filter shape shared by the GraphQL input and the domain. */
export interface OrderFilter {
	storeId?: string;
	/** The admin view; translates into the status conditions below. */
	view?: OrderView;
	financialStatus?: string;
	fulfillmentStatus?: string;
	orderStatus?: string;
	paymentStatus?: string;
	returnStatus?: string;
	hasException?: boolean;
	createdAfter?: Date;
	createdBefore?: Date;
	search?: string;
}

export interface OrderFlagsInput {
	orderId: string;
	tags?: string[] | null;
	note?: string | null;
	hasException?: boolean;
	exceptionReason?: string | null;
}

export interface FulfillmentItemInput {
	orderId: string;
	trackingCompany: string;
	trackingNumber: string;
	trackingUrl?: string | null;
}

export interface BulkFulfillOutcome {
	succeeded: string[];
	failed: { orderId: string; message: string }[];
}

/** A store row as the client factory sees it: token still encrypted at rest. */
export interface StoreClientInput {
	shopDomain: string;
	/** AES-256-GCM ciphertext; unwrapped by the default factory only. */
	accessToken: string;
}

/**
 * Builds the Admin API client for a store. Injectable so tests never touch
 * Shopify or the token key; the default unwraps the token from config.
 */
export type StoreClientFactory = (store: StoreClientInput) => AdminApiClient;

/** Dependencies that touch Shopify; injectable in tests. */
export interface OrderDependencies {
	db: DatabaseHandle;
	config: AppConfig;
	clientFactory?: StoreClientFactory;
}

/** Resolve an active store's row by shop domain (webhook ingestion path). */
export async function findStoreByDomain(
	db: DatabaseHandle,
	shopDomain: string,
): Promise<{ id: string } | null> {
	const [store] = await db
		.select({ id: shoptifyStores.id })
		.from(shoptifyStores)
		.where(eq(shoptifyStores.shopDomain, shopDomain))
		.limit(1);
	return store ?? null;
}

/**
 * Upsert an order from an `orders/*` webhook payload.
 *
 * Idempotent on `(store, shopify_order_id)`: a duplicate delivery updates
 * the existing row instead of creating a second one.
 */
/**
 * The order-status dimension from a webhook payload.
 *
 * Shopify reports cancellation and closure as timestamps rather than a status
 * token, so the status is derived: cancelled wins over closed (a cancelled
 * order is also closed), and neither means the order is open.
 */
export type OrderStatus = "OPEN" | "ARCHIVED" | "CANCELED";

export interface OrderStatusTimestamps {
	cancelledAt: Date | null;
	closedAt: Date | null;
}

function parsePayloadDate(value: unknown): Date | null {
	if (typeof value !== "string" || value.trim() === "") return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

/** Read the cancellation/closure timestamps a webhook payload carries. */
export function orderStatusTimestamps(
	payload: WebhookPayload,
): OrderStatusTimestamps {
	return {
		cancelledAt: parsePayloadDate(payload.cancelled_at),
		closedAt: parsePayloadDate(payload.closed_at),
	};
}

/** Derive the admin order status from those timestamps. */
export function orderStatusFrom(
	timestamps: OrderStatusTimestamps,
): OrderStatus {
	if (timestamps.cancelledAt) return "CANCELED";
	if (timestamps.closedAt) return "ARCHIVED";
	return "OPEN";
}

/**
 * The canonical Shopify order id.
 *
 * Backfills and live reads key orders by their GraphQL id, while the webhook
 * payload only carries the numeric id. Both must land on the same row, so the
 * numeric form is widened to the GID; a payload that already carries
 * `admin_graphql_api_id` wins because that is Shopify's own spelling.
 */
export function payloadOrderGid(payload: WebhookPayload, rawId: string): string {
	if (rawId.startsWith("gid://")) return rawId;
	const gid =
		typeof payload.admin_graphql_api_id === "string"
			? payload.admin_graphql_api_id.trim()
			: "";
	return gid.startsWith("gid://") ? gid : `gid://shopify/Order/${rawId}`;
}

/** REST financial tokens in the live read's `displayFinancialStatus` spelling. */
const PAYMENT_STATUS_TOKENS: Record<string, string> = {
	pending: "PENDING",
	authorized: "AUTHORIZED",
	partially_paid: "PARTIALLY_PAID",
	paid: "PAID",
	partially_refunded: "PARTIALLY_REFUNDED",
	refunded: "REFUNDED",
	voided: "VOIDED",
	expired: "EXPIRED",
};

/**
 * The payment dimension from a webhook payload.
 *
 * The REST token and the Admin API's display enum share one vocabulary, so the
 * webhook row carries the same value a live read would write back (and the
 * `Unpaid` view can select it without anyone opening the order first).
 */
export function paymentStatusFrom(payload: WebhookPayload): string | null {
	const raw =
		typeof payload.financial_status === "string"
			? payload.financial_status.trim().toLowerCase()
			: "";
	if (raw === "") return null;
	return PAYMENT_STATUS_TOKENS[raw] ?? raw.toUpperCase();
}

/** REST fulfillment tokens in the live read's `displayFulfillmentStatus` spelling. */
const FULFILLMENT_STATUS_TOKENS: Record<string, string> = {
	partial: "PARTIALLY_FULFILLED",
	fulfilled: "FULFILLED",
	restocked: "RESTOCKED",
};

/**
 * The fulfillment dimension from a webhook payload; an absent status means
 * nothing has shipped yet, which the Admin API calls `UNFULFILLED`.
 */
export function fulfillmentStatusFrom(payload: WebhookPayload): string {
	const raw =
		typeof payload.fulfillment_status === "string"
			? payload.fulfillment_status.trim().toLowerCase()
			: "";
	if (raw === "") return "UNFULFILLED";
	return FULFILLMENT_STATUS_TOKENS[raw] ?? raw.toUpperCase();
}

/** The customer's currency when they paid in one other than the shop's. */
function presentmentCurrency(payload: WebhookPayload): string | null {
	const currency = payload.presentment_currency;
	return typeof currency === "string" && currency !== "" ? currency : null;
}

/** What the customer actually paid, in minor units of presentment currency. */
function presentmentTotal(payload: WebhookPayload): number | null {
	const set = payload.total_price_set as
		| { presentment_money?: { amount?: string } }
		| undefined;
	const amount = set?.presentment_money?.amount;
	if (typeof amount !== "string" || amount === "") return null;
	const currency = presentmentCurrency(payload);
	const shopCurrency = typeof payload.currency === "string" ? payload.currency : null;
	if (!currency || (shopCurrency !== null && currency === shopCurrency)) {
		return null;
	}
	return toMinorUnits(amount);
}

/**
 * Replace an order's line items and discount codes from its payload.
 *
 * Delete-then-insert keeps a partial webhook from leaving stale rows and is
 * idempotent for re-delivery.
 */
async function replaceOrderDetail(
	db: DatabaseHandle,
	orderId: string,
	payload: WebhookPayload,
): Promise<void> {
	await db
		.delete(shoptifyOrderLineItems)
		.where(eq(shoptifyOrderLineItems.orderId, orderId));
	const lines = Array.isArray(payload.line_items)
		? (payload.line_items as Record<string, unknown>[])
		: [];
	if (lines.length > 0) {
		await db.insert(shoptifyOrderLineItems).values(
			lines.map((line, index) => ({
				id: crypto.randomUUID(),
				orderId,
				shopifyLineItemId: String(line.id ?? index),
				title: String(line.title ?? "Item"),
				sku: typeof line.sku === "string" ? line.sku : null,
				quantity: Number(line.quantity ?? 0),
				price: toMinorUnits(String(line.price ?? "0")),
			})),
		);
	}

	await db
		.delete(shoptifyOrderDiscounts)
		.where(eq(shoptifyOrderDiscounts.orderId, orderId));
	const discounts = Array.isArray(payload.discount_codes)
		? (payload.discount_codes as Record<string, unknown>[])
		: [];
	const seen = new Set<string>();
	const rows = discounts
		.map((discount) => ({
			code: String(discount.code ?? "").trim(),
			type: typeof discount.type === "string" ? discount.type : null,
			amount: toMinorUnits(String(discount.amount ?? "0")),
		}))
		.filter((discount) => discount.code !== "" && !seen.has(discount.code))
		.map((discount) => {
			seen.add(discount.code);
			return { id: crypto.randomUUID(), orderId, ...discount };
		});
	if (rows.length > 0) {
		await db.insert(shoptifyOrderDiscounts).values(rows);
	}
}

export async function ingestOrderWebhook(
	db: DatabaseHandle,
	input: { shopDomain: string; payload: WebhookPayload },
): Promise<{ orderId: string; created: boolean }> {
	const store = await findStoreByDomain(db, input.shopDomain);
	if (!store) return { orderId: "", created: false };

	const rawId = String(input.payload.id ?? "");
	if (rawId === "") {
		throw new Error("Order webhook payload carries no id.");
	}
	const shopifyOrderId = payloadOrderGid(input.payload, rawId);

	const timestamps = orderStatusTimestamps(input.payload);
	const values = {
		storeId: store.id,
		shopifyOrderId,
		orderNumber: (input.payload.name as string) ?? null,
		customerEmail: (input.payload.email as string) ?? null,
		customerPhone: (input.payload.phone as string) ?? null,
		shippingAddress: input.payload.shipping_address
			? JSON.stringify(input.payload.shipping_address)
			: null,
		financialStatus: (input.payload.financial_status as string) ?? null,
		fulfillmentStatus: fulfillmentStatusFrom(input.payload),
		orderStatus: orderStatusFrom(timestamps),
		paymentStatus: paymentStatusFrom(input.payload),
		totalPrice: toMinorUnits(input.payload.total_price as string),
		currency: (input.payload.currency as string) ?? "USD",
		presentmentCurrency: presentmentCurrency(input.payload),
		presentmentTotal: presentmentTotal(input.payload),
		cancelledAt: timestamps.cancelledAt,
		closedAt: timestamps.closedAt,
		tags: (input.payload.tags as string) ?? null,
		note: (input.payload.note as string) ?? null,
		shopifyCreatedAt: input.payload.created_at
			? new Date(String(input.payload.created_at))
			: null,
	};

	const [existing] = await db
		.select({ id: shoptifyOrders.id })
		.from(shoptifyOrders)
		.where(
			and(
				eq(shoptifyOrders.storeId, store.id),
				// A row written before ids were canonical still holds the
				// numeric form; match it so the update normalises it in place
				// instead of creating a second board row for the same order.
				inArray(shoptifyOrders.shopifyOrderId, [
					...new Set([shopifyOrderId, rawId]),
				]),
			),
		)
		.limit(1);

	if (existing) {
		await db
			.update(shoptifyOrders)
			.set({ ...values, updatedAt: new Date() })
			.where(eq(shoptifyOrders.id, existing.id));
		await replaceOrderDetail(db, existing.id, input.payload);
		await db
			.update(shoptifyStores)
			.set({ lastSyncAt: new Date() })
			.where(eq(shoptifyStores.id, store.id));
		return { orderId: existing.id, created: false };
	}

	const orderId = crypto.randomUUID();
	await db.insert(shoptifyOrders).values({ id: orderId, ...values });
	await replaceOrderDetail(db, orderId, input.payload);
	await db
		.update(shoptifyStores)
		.set({ lastSyncAt: new Date() })
		.where(eq(shoptifyStores.id, store.id));
	return { orderId, created: true };
}

const ABANDONED_RETENTION_DAYS = 90;

/**
 * Upsert an abandoned checkout summary from a `checkouts/*` webhook.
 *
 * These are dashboard inputs, never orders: the order board only shows real
 * orders. Rows older than Shopify's own 90-day retention are pruned.
 */
export async function ingestCheckoutWebhook(
	db: DatabaseHandle,
	input: { shopDomain: string; payload: WebhookPayload },
): Promise<{ checkoutId: string; created: boolean }> {
	const store = await findStoreByDomain(db, input.shopDomain);
	if (!store) return { checkoutId: "", created: false };
	const shopifyCheckoutId = String(
		input.payload.id ?? input.payload.token ?? "",
	);
	if (shopifyCheckoutId === "") {
		throw new Error("Checkout webhook payload carries no id.");
	}
	const [existing] = await db
		.select({ id: shoptifyAbandonedCheckouts.id })
		.from(shoptifyAbandonedCheckouts)
		.where(
			and(
				eq(shoptifyAbandonedCheckouts.storeId, store.id),
				eq(shoptifyAbandonedCheckouts.shopifyCheckoutId, shopifyCheckoutId),
			),
		)
		.limit(1);
	const values = {
		name: typeof input.payload.name === "string" ? input.payload.name : null,
		total: toMinorUnits(String(input.payload.total_price ?? "0")),
		currency:
			typeof input.payload.currency === "string"
				? input.payload.currency
				: "USD",
		recoveryUrl:
			typeof input.payload.abandoned_checkout_url === "string"
				? input.payload.abandoned_checkout_url
				: null,
		shopifyCreatedAt: input.payload.created_at
			? new Date(String(input.payload.created_at))
			: null,
		updatedAt: new Date(),
	};
	if (existing) {
		await db
			.update(shoptifyAbandonedCheckouts)
			.set(values)
			.where(eq(shoptifyAbandonedCheckouts.id, existing.id));
	} else {
		await db.insert(shoptifyAbandonedCheckouts).values({
			id: crypto.randomUUID(),
			storeId: store.id,
			shopifyCheckoutId,
			...values,
		});
	}

	const cutoff = new Date(
		Date.now() - ABANDONED_RETENTION_DAYS * 24 * 60 * 60 * 1000,
	);
	await db
		.delete(shoptifyAbandonedCheckouts)
		.where(sql`${shoptifyAbandonedCheckouts.createdAt} < ${cutoff}`);
	return { checkoutId: existing?.id ?? shopifyCheckoutId, created: !existing };
}

/**
 * Record a refund from a `refunds/create` webhook payload.
 *
 * Keyed on the Shopify refund id, so one refund webhook (which Shopify may
 * deliver more than once) is stored exactly once.
 */
export async function ingestRefundWebhook(
	db: DatabaseHandle,
	input: { shopDomain: string; payload: WebhookPayload },
): Promise<{ refundId: string; created: boolean }> {
	const store = await findStoreByDomain(db, input.shopDomain);
	if (!store) return { refundId: "", created: false };

	const shopifyRefundId = String(input.payload.id ?? "");
	if (shopifyRefundId === "") {
		throw new Error("Refund webhook payload carries no id.");
	}

	const refundOrderId = String(input.payload.order_id ?? "");
	// Refund payloads carry the numeric order id (their own
	// `admin_graphql_api_id` is the refund's), so the order GID is built here.
	const refundOrderGid = refundOrderId.startsWith("gid://")
		? refundOrderId
		: `gid://shopify/Order/${refundOrderId}`;
	const order = await db
		.select({ id: shoptifyOrders.id })
		.from(shoptifyOrders)
		.where(
			and(
				eq(shoptifyOrders.storeId, store.id),
				// Orders are stored under their canonical GID, so both
				// spellings are matched for rows written before normalisation.
				inArray(shoptifyOrders.shopifyOrderId, [
					...new Set([refundOrderId, refundOrderGid]),
				]),
			),
		)
		.limit(1);

	const transactions =
		(input.payload.transactions as { amount?: string; currency?: string }[]) ??
		[];
	const amount = toMinorUnits(transactions[0]?.amount ?? "0");

	if (!order[0]) {
		// A refund can precede the order webhook (out-of-order delivery);
		// the order will arrive with its financial status already reflecting
		// the refund, and no local refund row exists to store this against.
		return { refundId: "", created: false };
	}

	const [existing] = await db
		.select({ id: shoptifyRefunds.id })
		.from(shoptifyRefunds)
		.where(
			and(
				eq(shoptifyRefunds.orderId, order[0].id),
				eq(shoptifyRefunds.shopifyRefundId, shopifyRefundId),
			),
		)
		.limit(1);
	if (existing) return { refundId: existing.id, created: false };

	const refundId = crypto.randomUUID();
	await db.insert(shoptifyRefunds).values({
		id: refundId,
		orderId: order[0].id,
		shopifyRefundId,
		amount,
		currency: transactions[0]?.currency ?? "USD",
		reason: (input.payload.note as string) ?? null,
	});
	return { refundId, created: true };
}

export async function listOrders(
	db: DatabaseHandle,
	filter: OrderFilter,
	page: { offset: number; limit: number },
): Promise<{ rows: ReturnType<typeof toOrder>[]; totalCount: number }> {
	const conditions = [
		// Orders only exist for viewers while their store manages ORDERS;
		// webhooks keep ingesting regardless, so re-enabling restores history.
		inArray(shoptifyOrders.storeId, storesManagingGroup(db, "ORDERS")),
	];
	if (filter.storeId)
		conditions.push(eq(shoptifyOrders.storeId, filter.storeId));
	if (filter.financialStatus)
		conditions.push(eq(shoptifyOrders.financialStatus, filter.financialStatus));
	if (filter.fulfillmentStatus)
		conditions.push(
			// Webhooks store lowercase tokens, the live read stores enum names,
			// so the filter compares case-insensitively.
			sql`lower(${shoptifyOrders.fulfillmentStatus}) = lower(${filter.fulfillmentStatus})`,
		);
	if (filter.orderStatus)
		conditions.push(
			sql`upper(${shoptifyOrders.orderStatus}) = upper(${filter.orderStatus})`,
		);
	if (filter.paymentStatus)
		conditions.push(
			sql`upper(${shoptifyOrders.paymentStatus}) = upper(${filter.paymentStatus})`,
		);
	if (filter.returnStatus)
		conditions.push(
			sql`upper(${shoptifyOrders.returnStatus}) = upper(${filter.returnStatus})`,
		);
	if (filter.view && filter.view !== "ALL") {
		if (filter.view === "ARCHIVED") {
			conditions.push(sql`upper(${shoptifyOrders.orderStatus}) = 'ARCHIVED'`);
		} else {
			conditions.push(sql`upper(${shoptifyOrders.orderStatus}) = 'OPEN'`);
		}
		if (filter.view === "UNFULFILLED") {
			conditions.push(
				sql`coalesce(lower(${shoptifyOrders.fulfillmentStatus}), 'unfulfilled') not in ('fulfilled', 'not_required', 'fulfillment_not_required')`,
			);
		}
		if (filter.view === "UNPAID") {
			conditions.push(
				sql`upper(${shoptifyOrders.paymentStatus}) in ('AUTHORIZED', 'PENDING', 'PARTIALLY_PAID')`,
			);
		}
	}
	if (filter.hasException !== undefined)
		conditions.push(eq(shoptifyOrders.hasException, filter.hasException));
	if (filter.createdAfter)
		conditions.push(sql`${shoptifyOrders.createdAt} >= ${filter.createdAfter}`);
	if (filter.createdBefore)
		conditions.push(
			sql`${shoptifyOrders.createdAt} <= ${filter.createdBefore}`,
		);
	if (filter.search) {
		const like = `%${filter.search}%`;
		// `ilike`: PostgreSQL's LIKE is case-sensitive, and the search the
		// SQLite build served matched case-insensitively. A product title in
		// the order's line items also matches, the way the admin search does.
		conditions.push(
			sql`(
				${shoptifyOrders.orderNumber} ilike ${like}
				or ${shoptifyOrders.customerEmail} ilike ${like}
				or ${shoptifyOrders.customerPhone} ilike ${like}
				or exists (
					select 1 from ${shoptifyOrderLineItems}
					where ${shoptifyOrderLineItems.orderId} = ${shoptifyOrders.id}
						and ${shoptifyOrderLineItems.title} ilike ${like}
				)
			)`,
		);
	}

	const where = conditions.length > 0 ? and(...conditions) : undefined;
	const rows = await db
		.select()
		.from(shoptifyOrders)
		.where(where)
		.orderBy(desc(shoptifyOrders.createdAt))
		.limit(page.limit)
		.offset(page.offset);

	const [countRow] = await db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyOrders)
		.where(where);

	return {
		rows: rows.map((row) => toOrder(row)),
		totalCount: Number(countRow?.count ?? 0),
	};
}

export async function getOrder(
	db: DatabaseHandle,
	id: string,
): Promise<ReturnType<typeof toOrder> | null> {
	const [row] = await db
		.select()
		.from(shoptifyOrders)
		.where(eq(shoptifyOrders.id, id))
		.limit(1);
	if (!row) return null;
	if (!(await storeManagesGroup(db, row.storeId, "ORDERS"))) return null;
	const finance = await storeManagesGroup(db, row.storeId, "FINANCE");
	const [fulfillments, refunds, expenses] = await Promise.all([
		db
			.select()
			.from(shoptifyFulfillments)
			.where(eq(shoptifyFulfillments.orderId, id)),
		db.select().from(shoptifyRefunds).where(eq(shoptifyRefunds.orderId, id)),
		finance
			? db
					.select()
					.from(shoptifyOrderExpenses)
					.where(eq(shoptifyOrderExpenses.orderId, id))
			: Promise.resolve([]),
	]);
	return toOrder(row, {
		fulfillments,
		refunds,
		expense: expenses[0] ?? null,
	});
}

/** Set internal annotations and exception flags; audited per change. */
export async function updateOrderFlags(
	ctx: ViewerContext,
	input: OrderFlagsInput,
): Promise<ReturnType<typeof toOrder>> {
	const [existing] = await ctx.db
		.select()
		.from(shoptifyOrders)
		.where(eq(shoptifyOrders.id, input.orderId))
		.limit(1);
	if (!existing) {
		throw new DomainError("NOT_FOUND", "Order not found.");
	}
	if (!(await storeManagesGroup(ctx.db, existing.storeId, "ORDERS"))) {
		throw new DomainError("NOT_FOUND", "Order not found.");
	}

	const changes: Record<string, unknown> = {};
	if (input.tags !== undefined) changes.tags = input.tags?.join(",") ?? null;
	if (input.note !== undefined) changes.note = input.note;
	if (input.hasException !== undefined)
		changes.hasException = input.hasException;
	if (input.exceptionReason !== undefined)
		changes.exceptionReason = input.exceptionReason;

	if (Object.keys(changes).length > 0) {
		await ctx.db
			.update(shoptifyOrders)
			.set({ ...changes, updatedAt: new Date() })
			.where(eq(shoptifyOrders.id, input.orderId));
		await recordAuditEvent(ctx, {
			action: "shoptify.order.flags",
			moduleCode: "shoptify",
			resourceType: "shoptify_order",
			resourceId: input.orderId,
			oldData: {
				tags: existing.tags,
				note: existing.note,
				hasException: existing.hasException,
				exceptionReason: existing.exceptionReason,
			},
			newData: changes,
		});
	}

	const stored = await getOrder(ctx.db, input.orderId);
	if (!stored) {
		throw new DomainError("NOT_FOUND", "Order not found.");
	}
	return stored;
}

/**
 * Fulfill several orders across stores in one operation.
 *
 * Each order is an independent unit: its store client, its Shopify mutation,
 * and its local fulfillment row. A failure names its order and leaves the
 * rest of the batch intact.
 */
export async function bulkFulfill(
	deps: OrderDependencies,
	items: FulfillmentItemInput[],
): Promise<BulkFulfillOutcome> {
	const { db, config } = deps;

	const succeeded: string[] = [];
	const failed: { orderId: string; message: string }[] = [];

	for (const item of items) {
		try {
			const [order] = await db
				.select()
				.from(shoptifyOrders)
				.where(eq(shoptifyOrders.id, item.orderId))
				.limit(1);
			if (!order) throw new DomainError("NOT_FOUND", "Order not found.");
			if (!(await storeManagesGroup(db, order.storeId, "ORDERS"))) {
				throw new DomainError(
					"VALIDATION_FAILED",
					"The order's store does not manage orders.",
				);
			}

			const client = await resolveStoreClient(
				db,
				config,
				order.storeId,
				deps.clientFactory,
			);
			const shopifyFulfillmentId = await createFulfillmentInShopify(
				client,
				order.shopifyOrderId,
				item,
			);

			await db
				.insert(shoptifyFulfillments)
				.values({
					id: crypto.randomUUID(),
					orderId: order.id,
					shopifyFulfillmentId,
					trackingCompany: item.trackingCompany,
					trackingNumber: item.trackingNumber,
					trackingUrl: item.trackingUrl ?? null,
					shipmentStatus: "SUCCESS",
				})
				.onConflictDoUpdate({
					target: shoptifyFulfillments.id,
					set: { shopifyFulfillmentId, shipmentStatus: "SUCCESS" },
				});

			await db
				.update(shoptifyOrders)
				.set({ fulfillmentStatus: "FULFILLED", updatedAt: new Date() })
				.where(eq(shoptifyOrders.id, order.id));

			succeeded.push(order.id);
		} catch (error) {
			failed.push({
				orderId: item.orderId,
				message: (error as Error).message,
			});
		}
	}

	return { succeeded, failed };
}

/** The default factory: unwrap the encrypted token, build the real client. */
function defaultClientFactory(config: AppConfig): StoreClientFactory {
	return (store) => {
		const shopify = requireShopifySettings(config);
		const key = decodeTokenEncryptionKey(shopify.tokenEncryptionKey);
		return createStoreClient({
			shopDomain: store.shopDomain,
			accessToken: decryptToken(store.accessToken, key),
			apiVersion: "2026-10",
		});
	};
}

/**
 * Resolve the Admin API client for one order's store.
 *
 * An injected factory receives the row untouched (the token stays encrypted,
 * which is exactly why tests use it); the default unwraps it in memory.
 */
async function resolveStoreClient(
	db: DatabaseHandle,
	config: AppConfig,
	storeId: string,
	factory: StoreClientFactory | undefined,
): Promise<AdminApiClient> {
	const [store] = await db
		.select()
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, storeId))
		.limit(1);
	if (!store) throw new DomainError("NOT_FOUND", "Store not found.");
	const build = factory ?? defaultClientFactory(config);
	return build({
		shopDomain: store.shopDomain,
		accessToken: store.accessToken,
	});
}

/** Surface the first GraphQL error message, or the given fallback. */
function firstErrorMessage(errors: unknown, fallback: string): string {
	if (Array.isArray(errors)) {
		const first = errors[0] as { message?: string } | undefined;
		if (typeof first?.message === "string") return first.message;
	}
	return fallback;
}

/** Shopify's response shapes for the fulfillment lookup and creation. */
interface FulfillmentOrderLineItemNode {
	id?: string;
	remainingQuantity?: number;
}

interface FulfillmentOrderNode {
	id?: string;
	status?: string;
	lineItems?: {
		edges?: { node?: FulfillmentOrderLineItemNode }[];
	};
}

interface FulfillmentOrdersData {
	order?: { fulfillmentOrders?: { edges?: { node?: FulfillmentOrderNode }[] } };
}

interface FulfillmentCreateData {
	fulfillmentCreate?: {
		fulfillment?: { id?: string };
		userErrors?: { message: string }[];
	};
}

/** Read the order's open fulfillment orders, then create the fulfillment. */
async function createFulfillmentInShopify(
	client: AdminApiClient,
	shopifyOrderId: string,
	item: FulfillmentItemInput,
): Promise<string> {
	const order = await client.request<FulfillmentOrdersData>(
		`query FulfillmentOrders($id: ID!) {
			order(id: $id) {
				fulfillmentOrders(first: 10) {
					edges {
						node {
							id
							status
							lineItems(first: 20) {
								edges {
									node {
										id
										remainingQuantity
									}
								}
							}
						}
					}
				}
			}
		}`,
		{ variables: { id: `gid://shopify/Order/${shopifyOrderId}` } },
	);
	if (order.errors) {
		throw new Error(
			firstErrorMessage(order.errors, "Fulfillment order lookup failed."),
		);
	}

	// One shared builder for the whole-order and line-item paths, so a bulk
	// fulfilment sends exactly what a single-order fulfilment would.
	const plan = buildFulfillmentPlan(
		(order.data?.order?.fulfillmentOrders?.edges ?? []).map((edge) => ({
			id: edge.node?.id ?? "",
			status: edge.node?.status ?? "OPEN",
			lineItems: (edge.node?.lineItems?.edges ?? []).map((line) => ({
				id: line.node?.id ?? "",
				sku: null,
				productTitle: null,
				remainingQuantity: line.node?.remainingQuantity ?? 0,
				totalQuantity: 0,
			})),
		})),
	);

	const created = await client.request<FulfillmentCreateData>(
		`mutation FulfillCreate($fulfillment: FulfillmentInput!) {
			fulfillmentCreate(fulfillment: $fulfillment) {
				fulfillment { id }
				userErrors { field message }
			}
		}`,
		{
			variables: {
				fulfillment: {
					lineItemsByFulfillmentOrder: plan,
					trackingInfo: {
						company: item.trackingCompany,
						number: item.trackingNumber,
						url: item.trackingUrl ?? null,
					},
				},
			},
		},
	);
	const userErrors = created.data?.fulfillmentCreate?.userErrors ?? [];
	if (userErrors.length > 0) {
		throw new Error(userErrors.map((e) => e.message).join("; "));
	}
	const fulfillmentId = created.data?.fulfillmentCreate?.fulfillment?.id;
	if (!fulfillmentId) {
		throw new Error("Shopify accepted the fulfillment but returned no id.");
	}
	return fulfillmentId;
}
