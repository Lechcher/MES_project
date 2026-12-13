/**
 * The admin-equivalent order surface: full detail reads, lifecycle writes,
 * partial fulfilment, and fulfillment holds.
 *
 * Reads are live Shopify reads through the shared 30-second cache; writes are
 * Shopify-first and re-read the order afterwards, so the local mirror never
 * claims a state the store did not accept. The mirror keeps only what the
 * board, filters, and analytics query in SQL — the timeline, returns, and risk
 * stay live so they cannot drift.
 */

import { and, eq } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import { shoptifyFulfillments, shoptifyOrders } from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import {
	type AdminDeps,
	adminRead,
	adminWrite,
	rejectUserErrors,
	type ShopifyUserError,
} from "./admin";
import { toMinorUnits } from "./shapes";

/** Shopify's own status vocabulary, confirmed at the pinned API version. */
export type OrderStatus = "OPEN" | "ARCHIVED" | "CANCELED";

/** Cancel reasons Shopify accepts; the store requires one. */
export const CANCEL_REASONS = [
	"CUSTOMER",
	"DECLINED",
	"FRAUD",
	"INVENTORY",
	"STAFF",
	"OTHER",
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

/** MES hold phrases mapped onto Shopify's fulfillment-hold vocabulary. */
export const HOLD_REASON_MAP = {
	PAYMENT_PENDING: "AWAITING_PAYMENT",
	HIGH_RISK: "HIGH_RISK_OF_FRAUD",
	ADDRESS_ISSUE: "INCORRECT_ADDRESS",
	OUT_OF_STOCK: "INVENTORY_OUT_OF_STOCK",
	DELIVERY_DATE_UNKNOWN: "UNKNOWN_DELIVERY_DATE",
	CUSTOMER_REQUEST: "OTHER",
	OTHER: "OTHER",
} as const;
export type HoldReason = keyof typeof HOLD_REASON_MAP;
export const HOLD_REASONS = Object.keys(HOLD_REASON_MAP) as HoldReason[];

export interface OrderMoney {
	/** Minor units in `currency`. */
	amount: number;
	currency: string;
}

export interface OrderDetailLineItem {
	id: string;
	title: string;
	sku: string | null;
	quantity: number;
	/** Unit price captured when the order was placed. */
	originalUnitPrice: number;
	discountedTotal: number;
	currency: string;
}

export interface OrderDetailFulfillment {
	id: string;
	status: string | null;
	displayStatus: string | null;
	trackingCompany: string | null;
	trackingNumber: string | null;
	trackingUrl: string | null;
	totalQuantity: number | null;
	createdAt: Date | null;
}

export interface OrderDetailRefund {
	id: string;
	amount: number;
	currency: string;
	note: string | null;
	createdAt: Date | null;
}

export interface OrderDetailReturn {
	id: string;
	name: string;
	status: string | null;
	totalQuantity: number | null;
	createdAt: Date | null;
}

export interface OrderDetailRisk {
	recommendation: string | null;
	level: string | null;
}

export interface OrderDetailEvent {
	id: string;
	action: string | null;
	message: string | null;
	createdAt: Date | null;
}

export interface FulfillmentGroupLine {
	id: string;
	sku: string | null;
	productTitle: string | null;
	remainingQuantity: number;
	totalQuantity: number;
}

export interface OrderFulfillmentGroup {
	id: string;
	status: string;
	lineItems: FulfillmentGroupLine[];
}

export interface OrderDetail {
	/** The MES order id; the Shopify gid stays in shopifyOrderId. */
	id: string;
	storeId: string;
	shopifyOrderId: string;
	orderNumber: string | null;
	orderStatus: OrderStatus;
	paymentStatus: string | null;
	fulfillmentStatus: string | null;
	returnStatus: string | null;
	currency: string;
	presentmentCurrency: string | null;
	subtotal: number;
	discountTotal: number;
	shipping: number;
	tax: number;
	total: number;
	refunded: number;
	outstanding: number;
	presentmentTotal: number | null;
	customerName: string | null;
	customerEmail: string | null;
	customerPhone: string | null;
	shippingAddress: unknown | null;
	billingAddress: unknown | null;
	tags: string[];
	note: string | null;
	lineItems: OrderDetailLineItem[];
	fulfillments: OrderDetailFulfillment[];
	refunds: OrderDetailRefund[];
	returns: OrderDetailReturn[];
	risk: OrderDetailRisk | null;
	events: OrderDetailEvent[];
	fulfillmentGroups: OrderFulfillmentGroup[];
	shopifyCreatedAt: Date | null;
	cancelledAt: Date | null;
	closedAt: Date | null;
}

interface MoneyBag {
	shopMoney?: { amount?: string; currencyCode?: string };
	presentmentMoney?: { amount?: string; currencyCode?: string };
}

interface RawAddress {
	name?: string | null;
	company?: string | null;
	address1?: string | null;
	address2?: string | null;
	city?: string | null;
	province?: string | null;
	country?: string | null;
	zip?: string | null;
	phone?: string | null;
}

interface RawLineItem {
	id?: string;
	title?: string;
	sku?: string | null;
	quantity?: number;
	originalUnitPriceSet?: MoneyBag;
	discountedTotalSet?: MoneyBag;
}

interface RawFulfillment {
	id?: string;
	status?: string | null;
	displayStatus?: string | null;
	trackingInfo?: { company?: string | null; number?: string | null; url?: string | null }[];
	totalQuantity?: number | null;
	createdAt?: string | null;
}

interface RawRefund {
	id?: string;
	note?: string | null;
	totalRefundedSet?: MoneyBag;
	createdAt?: string | null;
}

interface RawReturn {
	id?: string;
	name?: string;
	status?: string | null;
	totalQuantity?: number | null;
	createdAt?: string | null;
}

interface RawEvent {
	id?: string;
	action?: string | null;
	message?: string | null;
	createdAt?: string | null;
}

interface RawFulfillmentOrder {
	id?: string;
	status?: string;
	lineItems?: {
		nodes?: {
			id?: string;
			sku?: string | null;
			productTitle?: string | null;
			remainingQuantity?: number;
			totalQuantity?: number;
		}[];
	};
	fulfillmentHolds?: { id?: string }[];
}

interface RawOrder {
	id?: string;
	name?: string | null;
	email?: string | null;
	phone?: string | null;
	note?: string | null;
	tags?: string[];
	displayFinancialStatus?: string | null;
	displayFulfillmentStatus?: string | null;
	returnStatus?: string | null;
	currencyCode?: string;
	presentmentCurrencyCode?: string | null;
	cancelledAt?: string | null;
	closedAt?: string | null;
	createdAt?: string | null;
	subtotalPriceSet?: MoneyBag;
	totalDiscountsSet?: MoneyBag;
	totalShippingPriceSet?: MoneyBag;
	totalTaxSet?: MoneyBag;
	totalPriceSet?: MoneyBag;
	totalRefundedSet?: MoneyBag;
	totalOutstandingSet?: MoneyBag;
	customer?: {
		displayName?: string | null;
		email?: string | null;
		phone?: string | null;
	} | null;
	shippingAddress?: RawAddress | null;
	billingAddress?: RawAddress | null;
	lineItems?: { nodes?: RawLineItem[] };
	fulfillments?: RawFulfillment[];
	refunds?: RawRefund[];
	returns?: { nodes?: RawReturn[] };
	risk?: {
		recommendation?: string | null;
		assessments?: { riskLevel?: string | null }[];
	} | null;
	events?: { nodes?: RawEvent[] };
	fulfillmentOrders?: { nodes?: RawFulfillmentOrder[] };
}

const DETAIL_QUERY = /* GraphQL */ `
	query OrderDetail($id: ID!, $eventCount: Int!) {
		order(id: $id) {
			id
			name
			email
			phone
			note
			tags
			displayFinancialStatus
			displayFulfillmentStatus
			returnStatus
			currencyCode
			presentmentCurrencyCode
			cancelledAt
			closedAt
			createdAt
			subtotalPriceSet { shopMoney { amount currencyCode } }
			totalDiscountsSet { shopMoney { amount currencyCode } }
			totalShippingPriceSet { shopMoney { amount currencyCode } }
			totalTaxSet { shopMoney { amount currencyCode } }
			totalPriceSet {
				shopMoney { amount currencyCode }
				presentmentMoney { amount currencyCode }
			}
			totalRefundedSet { shopMoney { amount currencyCode } }
			totalOutstandingSet { shopMoney { amount currencyCode } }
			customer { displayName email phone }
			shippingAddress { name company address1 address2 city province country zip phone }
			billingAddress { name company address1 address2 city province country zip phone }
			lineItems(first: 100) {
				nodes {
					id
					title
					sku
					quantity
					originalUnitPriceSet { shopMoney { amount currencyCode } }
					discountedTotalSet { shopMoney { amount currencyCode } }
				}
			}
			fulfillments(first: 50) {
				id
				status
				displayStatus
				trackingInfo(first: 1) { company number url }
				totalQuantity
				createdAt
			}
			refunds(first: 50) {
				id
				note
				totalRefundedSet { shopMoney { amount currencyCode } }
				createdAt
			}
			returns(first: 20) {
				nodes { id name status totalQuantity createdAt }
			}
			risk { recommendation assessments { riskLevel } }
			events(first: $eventCount, reverse: true, sortKey: CREATED_AT) {
				nodes { id action message createdAt }
			}
			fulfillmentOrders(first: 20) {
				nodes {
					id
					status
					lineItems(first: 50) {
						nodes { id sku productTitle remainingQuantity totalQuantity }
					}
					fulfillmentHolds { id }
				}
			}
		}
	}
`;

const FULFILLMENT_ORDERS_QUERY = /* GraphQL */ `
	query OrderFulfillmentOrders($id: ID!) {
		order(id: $id) {
			fulfillmentOrders(first: 20) {
				nodes {
					id
					status
					lineItems(first: 50) {
						nodes { id sku productTitle remainingQuantity totalQuantity }
					}
					fulfillmentHolds { id }
				}
			}
		}
	}
`;

const FULFILLMENT_CREATE = /* GraphQL */ `
	mutation FulfillOrderItems($fulfillment: FulfillmentInput!) {
		fulfillmentCreate(fulfillment: $fulfillment) {
			fulfillment { id status }
			userErrors { field message }
		}
	}
`;

const ORDER_CLOSE = /* GraphQL */ `
	mutation CloseOrder($input: OrderCloseInput!) {
		orderClose(input: $input) {
			order { id closedAt }
			userErrors { field message }
		}
	}
`;

const ORDER_OPEN = /* GraphQL */ `
	mutation OpenOrder($input: OrderOpenInput!) {
		orderOpen(input: $input) {
			order { id closedAt }
			userErrors { field message }
		}
	}
`;

const ORDER_MARK_PAID = /* GraphQL */ `
	mutation MarkOrderPaid($input: OrderMarkAsPaidInput!) {
		orderMarkAsPaid(input: $input) {
			order { id displayFinancialStatus }
			userErrors { field message }
		}
	}
`;

const ORDER_CANCEL = /* GraphQL */ `
	mutation CancelOrder(
		$orderId: ID!
		$reason: OrderCancelReason!
		$restock: Boolean!
		$notifyCustomer: Boolean
		$staffNote: String
	) {
		orderCancel(
			orderId: $orderId
			reason: $reason
			restock: $restock
			notifyCustomer: $notifyCustomer
			staffNote: $staffNote
		) {
			job { id }
			orderCancelUserErrors { field message }
		}
	}
`;

const FULFILLMENT_ORDER_HOLD = /* GraphQL */ `
	mutation HoldFulfillment($id: ID!, $hold: FulfillmentOrderHoldInput!) {
		fulfillmentOrderHold(id: $id, fulfillmentHold: $hold) {
			fulfillmentOrder { id status }
			userErrors { field message }
		}
	}
`;

const FULFILLMENT_ORDER_RELEASE = /* GraphQL */ `
	mutation ReleaseFulfillment($id: ID!, $holdIds: [ID!]) {
		fulfillmentOrderReleaseHold(id: $id, holdIds: $holdIds) {
			fulfillmentOrder { id status }
			userErrors { field message }
		}
	}
`;

function money(bag: MoneyBag | undefined, fallbackCurrency: string): OrderMoney {
	return {
		amount: toMinorUnits(bag?.shopMoney?.amount ?? "0"),
		currency: bag?.shopMoney?.currencyCode ?? fallbackCurrency,
	};
}

function toAddress(value: RawAddress | null | undefined): unknown | null {
	if (!value) return null;
	if (
		!value.address1 &&
		!value.city &&
		!value.name &&
		!value.country &&
		!value.zip
	) {
		return null;
	}
	return value;
}

function toDate(value: string | null | undefined): Date | null {
	if (!value) return null;
	const date = new Date(value);
	return Number.isNaN(date.getTime()) ? null : date;
}

/** Derive the admin order status from the live cancellation/closure times. */
export function orderStatusOf(
	cancelledAt: Date | null,
	closedAt: Date | null,
): OrderStatus {
	if (cancelledAt) return "CANCELED";
	if (closedAt) return "ARCHIVED";
	return "OPEN";
}

function toDetail(
	id: string,
	storeId: string,
	raw: RawOrder,
): OrderDetail {
	const currency = raw.currencyCode ?? "USD";
	const cancelledAt = toDate(raw.cancelledAt);
	const closedAt = toDate(raw.closedAt);
	const presentmentTotalBag = raw.totalPriceSet?.presentmentMoney;
	const presentmentCurrency = raw.presentmentCurrencyCode ?? null;
	return {
		id,
		storeId,
		shopifyOrderId: (raw.id ?? "").split("/").pop() ?? "",
		orderNumber: raw.name ?? null,
		orderStatus: orderStatusOf(cancelledAt, closedAt),
		paymentStatus: raw.displayFinancialStatus ?? null,
		fulfillmentStatus: raw.displayFulfillmentStatus ?? null,
		returnStatus: raw.returnStatus ?? null,
		currency,
		presentmentCurrency:
			presentmentCurrency && presentmentCurrency !== currency
				? presentmentCurrency
				: null,
		subtotal: money(raw.subtotalPriceSet, currency).amount,
		discountTotal: money(raw.totalDiscountsSet, currency).amount,
		shipping: money(raw.totalShippingPriceSet, currency).amount,
		tax: money(raw.totalTaxSet, currency).amount,
		total: money(raw.totalPriceSet, currency).amount,
		refunded: money(raw.totalRefundedSet, currency).amount,
		outstanding: money(raw.totalOutstandingSet, currency).amount,
		presentmentTotal:
			presentmentCurrency && presentmentCurrency !== currency
				? toMinorUnits(presentmentTotalBag?.amount ?? "0")
				: null,
		customerName: raw.customer?.displayName ?? null,
		customerEmail: raw.email ?? raw.customer?.email ?? null,
		customerPhone: raw.phone ?? raw.customer?.phone ?? null,
		shippingAddress: toAddress(raw.shippingAddress),
		billingAddress: toAddress(raw.billingAddress),
		tags: raw.tags ?? [],
		note: raw.note ?? null,
		lineItems: (raw.lineItems?.nodes ?? []).map((line) => ({
			id: line.id ?? "",
			title: line.title ?? "Item",
			sku: line.sku ?? null,
			quantity: line.quantity ?? 0,
			originalUnitPrice: money(line.originalUnitPriceSet, currency).amount,
			discountedTotal: money(line.discountedTotalSet, currency).amount,
			currency,
		})),
		fulfillments: (raw.fulfillments ?? []).map((fulfillment) => {
			const tracking = fulfillment.trackingInfo?.[0];
			return {
				id: fulfillment.id ?? "",
				status: fulfillment.status ?? null,
				displayStatus: fulfillment.displayStatus ?? null,
				trackingCompany: tracking?.company ?? null,
				trackingNumber: tracking?.number ?? null,
				trackingUrl: tracking?.url ?? null,
				totalQuantity: fulfillment.totalQuantity ?? null,
				createdAt: toDate(fulfillment.createdAt),
			};
		}),
		refunds: (raw.refunds ?? []).map((refund) => ({
			id: refund.id ?? "",
			amount: money(refund.totalRefundedSet, currency).amount,
			currency,
			note: refund.note ?? null,
			createdAt: toDate(refund.createdAt),
		})),
		returns: (raw.returns?.nodes ?? []).map((entry) => ({
			id: entry.id ?? "",
			name: entry.name ?? "Return",
			status: entry.status ?? null,
			totalQuantity: entry.totalQuantity ?? null,
			createdAt: toDate(entry.createdAt),
		})),
		risk: raw.risk
			? {
					recommendation: raw.risk.recommendation ?? null,
					level: raw.risk.assessments?.[0]?.riskLevel ?? null,
				}
			: null,
		events: (raw.events?.nodes ?? []).map((event) => ({
			id: event.id ?? "",
			action: event.action ?? null,
			message: event.message ?? null,
			createdAt: toDate(event.createdAt),
		})),
		fulfillmentGroups: (raw.fulfillmentOrders?.nodes ?? []).map((group) => ({
			id: group.id ?? "",
			status: group.status ?? "OPEN",
			lineItems: (group.lineItems?.nodes ?? []).map((line) => ({
				id: line.id ?? "",
				sku: line.sku ?? null,
				productTitle: line.productTitle ?? null,
				remainingQuantity: line.remainingQuantity ?? 0,
				totalQuantity: line.totalQuantity ?? 0,
			})),
		})),
		shopifyCreatedAt: toDate(raw.createdAt),
		cancelledAt,
		closedAt,
	};
}

function orderGid(shopifyOrderId: string): string {
	return shopifyOrderId.startsWith("gid://")
		? shopifyOrderId
		: `gid://shopify/Order/${shopifyOrderId}`;
}

async function readDetail(
	deps: AdminDeps,
	input: {
		storeId: string;
		orderId: string;
		shopifyOrderId: string;
		eventLimit?: number;
	},
): Promise<OrderDetail> {
	const data = await adminRead<{ order?: RawOrder | null }>(deps, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		key: `detail:${input.shopifyOrderId}`,
		document: DETAIL_QUERY,
		variables: {
			id: orderGid(input.shopifyOrderId),
			eventCount: Math.min(Math.max(input.eventLimit ?? 20, 1), 50),
		},
	});
	if (!data.order) {
		throw new DomainError(
			"NOT_FOUND",
			"Shopify did not return this order. It may have been deleted, or the app's token may lack the read_all_orders scope for orders older than 60 days.",
		);
	}
	return toDetail(input.orderId, input.storeId, data.order);
}

/**
 * Copy the live status dimensions onto the mirror row.
 *
 * Money and customer fields stay untouched: the webhook payload owns those,
 * and a write-back here would risk overwriting a newer delivery.
 */
export async function mirrorOrderStatus(
	db: DatabaseHandle,
	detail: OrderDetail,
): Promise<void> {
	await db
		.update(shoptifyOrders)
		.set({
			orderStatus: detail.orderStatus,
			paymentStatus: detail.paymentStatus,
			returnStatus: detail.returnStatus,
			fulfillmentStatus: detail.fulfillmentStatus,
			cancelledAt: detail.cancelledAt,
			closedAt: detail.closedAt,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(shoptifyOrders.id, detail.id),
				eq(shoptifyOrders.storeId, detail.storeId),
			),
		);
}

/** The mirror row for one order, scoped to its store and the viewer's access. */
async function orderRow(
	ctx: ViewerContext,
	orderId: string,
): Promise<{ id: string; storeId: string; shopifyOrderId: string }> {
	const [row] = await ctx.db
		.select({
			id: shoptifyOrders.id,
			storeId: shoptifyOrders.storeId,
			shopifyOrderId: shoptifyOrders.shopifyOrderId,
		})
		.from(shoptifyOrders)
		.where(eq(shoptifyOrders.id, orderId))
		.limit(1);
	if (!row) throw new DomainError("NOT_FOUND", "Order not found.");
	return row;
}

/**
 * Refuse a store/order mismatch before any call.
 *
 * The store id comes from the client, the gid from the mirror row: using the
 * client's store with the row's gid would let one store's token act on another
 * store's order.
 */
function assertSameStore(
	inputStoreId: string,
	row: { storeId: string },
): void {
	if (inputStoreId !== row.storeId) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"This order belongs to a different store. Reload the board and try again.",
		);
	}
}

/** Read one order's full detail and keep the mirror's statuses true. */
export async function getOrderDetail(
	ctx: ViewerContext,
	orderId: string,
	deps: LifecycleDeps = {},
): Promise<OrderDetail> {
	const row = await orderRow(ctx, orderId);
	const detail = await readDetail(
		readDeps(ctx, deps),
		{
			storeId: row.storeId,
			orderId: row.id,
			shopifyOrderId: row.shopifyOrderId,
		},
	);
	await mirrorOrderStatus(ctx.db, detail);
	return detail;
}

/** Re-read after a write so the response and the mirror show store state. */
async function rereadAfterWrite(
	ctx: ViewerContext,
	orderId: string,
	storeId: string,
	shopifyOrderId: string,
	deps: LifecycleDeps = {},
): Promise<OrderDetail> {
	const detail = await readDetail(readDeps(ctx, deps), {
		storeId,
		orderId,
		shopifyOrderId,
	});
	await mirrorOrderStatus(ctx.db, detail);
	return detail;
}

interface LifecycleDeps {
	fetchImpl?: typeof fetch;
}

/** Read dependencies for a viewer, with an optional injected transport. */
function readDeps(
	ctx: ViewerContext,
	deps: LifecycleDeps = {},
): AdminDeps {
	return { db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl };
}

/** Archive an order (`orderClose` at the pinned API version). */
export async function archiveOrder(
	ctx: ViewerContext,
	input: { storeId: string; orderId: string },
	deps: LifecycleDeps = {},
): Promise<OrderDetail> {
	const row = await orderRow(ctx, input.orderId);
	assertSameStore(input.storeId, row);
	const data = await adminWrite<{
		orderClose?: {
			order?: { id?: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: ORDER_CLOSE,
		variables: { input: { id: orderGid(row.shopifyOrderId) } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.order.archive",
			resourceType: "shoptify_order",
			resourceId: row.id,
		},
	});
	rejectUserErrors(data.orderClose?.userErrors, "Could not archive the order");
	return rereadAfterWrite(ctx, row.id, input.storeId, row.shopifyOrderId, deps);
}

/** Unarchive an order (`orderOpen` at the pinned API version). */
export async function unarchiveOrder(
	ctx: ViewerContext,
	input: { storeId: string; orderId: string },
	deps: LifecycleDeps = {},
): Promise<OrderDetail> {
	const row = await orderRow(ctx, input.orderId);
	assertSameStore(input.storeId, row);
	const data = await adminWrite<{
		orderOpen?: {
			order?: { id?: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: ORDER_OPEN,
		variables: { input: { id: orderGid(row.shopifyOrderId) } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.order.unarchive",
			resourceType: "shoptify_order",
			resourceId: row.id,
		},
	});
	rejectUserErrors(data.orderOpen?.userErrors, "Could not unarchive the order");
	return rereadAfterWrite(ctx, row.id, input.storeId, row.shopifyOrderId, deps);
}

/** Mark an order paid outside checkout (`orderMarkAsPaid`). */
export async function markOrderPaid(
	ctx: ViewerContext,
	input: { storeId: string; orderId: string },
	deps: LifecycleDeps = {},
): Promise<OrderDetail> {
	const row = await orderRow(ctx, input.orderId);
	assertSameStore(input.storeId, row);
	const data = await adminWrite<{
		orderMarkAsPaid?: {
			order?: { id?: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: ORDER_MARK_PAID,
		variables: { input: { id: orderGid(row.shopifyOrderId) } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.order.mark_paid",
			resourceType: "shoptify_order",
			resourceId: row.id,
		},
	});
	rejectUserErrors(data.orderMarkAsPaid?.userErrors, "Could not mark the order paid");
	return rereadAfterWrite(ctx, row.id, input.storeId, row.shopifyOrderId, deps);
}

export interface CancelOrderInput {
	storeId: string;
	orderId: string;
	reason: CancelReason;
	restock: boolean;
	notifyCustomer?: boolean | null;
	staffNote?: string | null;
}

/**
 * Cancel an order without refunding it.
 *
 * `refundMethod` is deliberately omitted: refunds stay in Shopify admin, and
 * the Cancel dialog says so. `restock` is required by the store, so it is
 * always sent.
 */
export async function cancelOrder(
	ctx: ViewerContext,
	input: CancelOrderInput,
	deps: LifecycleDeps = {},
): Promise<OrderDetail> {
	if (!CANCEL_REASONS.includes(input.reason)) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Choose a cancel reason before cancelling the order.",
			{ fields: [{ field: "reason", message: "A cancel reason is required." }] },
		);
	}
	const row = await orderRow(ctx, input.orderId);
	assertSameStore(input.storeId, row);
	const data = await adminWrite<{
		orderCancel?: {
			job?: { id?: string } | null;
			orderCancelUserErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: ORDER_CANCEL,
		variables: {
			orderId: orderGid(row.shopifyOrderId),
			reason: input.reason,
			restock: input.restock,
			notifyCustomer: input.notifyCustomer ?? null,
			staffNote: input.staffNote?.trim() ? input.staffNote.trim() : null,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.order.cancel",
			resourceType: "shoptify_order",
			resourceId: row.id,
			newData: {
				reason: input.reason,
				restock: input.restock,
				notifyCustomer: input.notifyCustomer ?? false,
			},
		},
	});
	rejectUserErrors(data.orderCancel?.orderCancelUserErrors, "Could not cancel the order");
	return rereadAfterWrite(ctx, row.id, input.storeId, row.shopifyOrderId, deps);
}

/** The fulfilment plan for an order: its open fulfillment orders and remains. */
export async function fulfillmentPlan(
	deps: AdminDeps,
	input: { storeId: string; shopifyOrderId: string },
): Promise<OrderFulfillmentGroup[]> {
	const data = await adminRead<{ order?: { fulfillmentOrders?: { nodes?: RawFulfillmentOrder[] } } | null }>(
		deps,
		{
			storeId: input.storeId,
			group: "ORDERS",
			area: "orders",
			key: `fulfillment-orders:${input.shopifyOrderId}`,
			document: FULFILLMENT_ORDERS_QUERY,
			variables: { id: orderGid(input.shopifyOrderId) },
		},
	);
	return (data.order?.fulfillmentOrders?.nodes ?? []).map((group) => ({
		id: group.id ?? "",
		status: group.status ?? "OPEN",
		lineItems: (group.lineItems?.nodes ?? []).map((line) => ({
			id: line.id ?? "",
			sku: line.sku ?? null,
			productTitle: line.productTitle ?? null,
			remainingQuantity: line.remainingQuantity ?? 0,
			totalQuantity: line.totalQuantity ?? 0,
		})),
	}));
}

export interface FulfillLineInput {
	/** Fulfillment-order line-item id, as returned by the detail read. */
	lineItemId: string;
	quantity: number;
}

export interface FulfillOrderInput {
	storeId: string;
	orderId: string;
	/** Omitted = fulfil every remaining unit of every open group. */
	items?: FulfillLineInput[] | null;
	trackingCompany: string;
	trackingNumber: string;
	trackingUrl?: string | null;
	notifyCustomer?: boolean | null;
}

export interface FulfillOrderResult {
	fulfillmentId: string;
	status: string | null;
	/** Units actually sent, per group. */
	quantities: { fulfillmentOrderId: string; quantity: number }[];
}

/**
 * Build the store's fulfilment payload from the plan.
 *
 * Shared by the whole-order bulk path and the line-item path so both send the
 * same shape; requested quantities are validated against what the plan still
 * allows, and an unknown or over-sized request is refused before any call.
 */
export function buildFulfillmentPlan(
	groups: readonly OrderFulfillmentGroup[],
	requested?: readonly FulfillLineInput[] | null,
): { fulfillmentOrderId: string; fulfillmentOrderLineItems: { id: string; quantity: number }[] }[] {
	const open = groups.filter(
		(group) =>
			(group.status === "OPEN" || group.status === "IN_PROGRESS") &&
			group.lineItems.some((line) => line.remainingQuantity > 0),
	);
	const byLine = new Map<string, { groupId: string; remaining: number }>();
	for (const group of open) {
		for (const line of group.lineItems) {
			if (line.remainingQuantity > 0) {
				byLine.set(line.id, {
					groupId: group.id,
					remaining: line.remainingQuantity,
				});
			}
		}
	}

	if (open.length === 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The order has no open fulfillment orders to fulfil.",
		);
	}

	if (!requested || requested.length === 0) {
		return open
			.map((group) => ({
				fulfillmentOrderId: group.id,
				fulfillmentOrderLineItems: group.lineItems
					.filter((line) => line.remainingQuantity > 0)
					.map((line) => ({
						id: line.id,
						quantity: line.remainingQuantity,
					})),
			}))
			.filter((group) => group.fulfillmentOrderLineItems.length > 0);
	}

	const grouped = new Map<
		string,
		{ id: string; quantity: number }[]
	>();
	for (const item of requested) {
		const known = byLine.get(item.lineItemId);
		if (!known) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"That line item is not fulfillable on this order any more. Reopen the order and try again.",
				{
					fields: [
						{
							field: "items.lineItemId",
							message: `Unknown or fully fulfilled line item: ${item.lineItemId}`,
						},
					],
				},
			);
		}
		const quantity = Math.trunc(item.quantity);
		if (quantity <= 0 || quantity > known.remaining) {
			throw new DomainError(
				"VALIDATION_FAILED",
				`This order allows at most ${known.remaining} unit(s) of that line item.`,
				{
					fields: [
						{
							field: "items.quantity",
							message: `Quantity must be between 1 and ${known.remaining}.`,
						},
					],
				},
			);
		}
		const bucket = grouped.get(known.groupId) ?? [];
		bucket.push({ id: item.lineItemId, quantity });
		grouped.set(known.groupId, bucket);
	}

	return [...grouped.entries()].map(([fulfillmentOrderId, lines]) => ({
		fulfillmentOrderId,
		fulfillmentOrderLineItems: lines,
	}));
}

/** Fulfil the chosen quantities and mirror the result. */
export async function fulfillOrder(
	ctx: ViewerContext,
	input: FulfillOrderInput,
	deps: LifecycleDeps = {},
): Promise<{ result: FulfillOrderResult; detail: OrderDetail }> {
	const row = await orderRow(ctx, input.orderId);
	assertSameStore(input.storeId, row);
	const plan = buildFulfillmentPlan(
		await fulfillmentPlan(readDeps(ctx, deps), {
			storeId: input.storeId,
			shopifyOrderId: row.shopifyOrderId,
		}),
		input.items,
	);
	const quantities = plan.map((group) => ({
		fulfillmentOrderId: group.fulfillmentOrderId,
		quantity: group.fulfillmentOrderLineItems.reduce(
			(sum, line) => sum + line.quantity,
			0,
		),
	}));

	const data = await adminWrite<{
		fulfillmentCreate?: {
			fulfillment?: { id?: string; status?: string | null } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: FULFILLMENT_CREATE,
		variables: {
			fulfillment: {
				lineItemsByFulfillmentOrder: plan,
				trackingInfo: {
					company: input.trackingCompany,
					number: input.trackingNumber,
					url: input.trackingUrl ?? null,
				},
				notifyCustomer: input.notifyCustomer ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.order.fulfill",
			resourceType: "shoptify_order",
			resourceId: row.id,
			newData: {
				quantities,
				trackingCompany: input.trackingCompany,
				trackingNumber: input.trackingNumber,
			},
		},
	});
	rejectUserErrors(data.fulfillmentCreate?.userErrors, "Could not fulfil the order");
	const fulfillmentId = data.fulfillmentCreate?.fulfillment?.id;
	if (!fulfillmentId) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify accepted the fulfillment but returned no id.",
		);
	}

	await ctx.db.insert(shoptifyFulfillments).values({
		id: crypto.randomUUID(),
		orderId: row.id,
		shopifyFulfillmentId: fulfillmentId.split("/").pop() ?? fulfillmentId,
		trackingCompany: input.trackingCompany,
		trackingNumber: input.trackingNumber,
		trackingUrl: input.trackingUrl ?? null,
		shipmentStatus: "SUCCESS",
	});

	const detail = await rereadAfterWrite(
		ctx,
		row.id,
		input.storeId,
		row.shopifyOrderId,
		deps,
	);
	return {
		result: {
			fulfillmentId,
			status: data.fulfillmentCreate?.fulfillment?.status ?? null,
			quantities,
		},
		detail,
	};
}

export interface HoldOrderInput {
	storeId: string;
	orderId: string;
	reason: HoldReason;
	reasonNotes?: string | null;
	notifyMerchant?: boolean | null;
}

/** Hold every open fulfillment order so no fulfilment can be created. */
export async function holdOrder(
	ctx: ViewerContext,
	input: HoldOrderInput,
	deps: LifecycleDeps = {},
): Promise<{ held: string[]; detail: OrderDetail }> {
	const shopifyReason = HOLD_REASON_MAP[input.reason];
	if (!shopifyReason) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Choose one of: ${HOLD_REASONS.join(", ")}.`,
			{ fields: [{ field: "reason", message: "Unknown hold reason." }] },
		);
	}
	const row = await orderRow(ctx, input.orderId);
	assertSameStore(input.storeId, row);
	const groups = await fulfillmentPlan(readDeps(ctx, deps), {
		storeId: input.storeId,
		shopifyOrderId: row.shopifyOrderId,
	});
	const open = groups.filter(
		(group) =>
			(group.status === "OPEN" || group.status === "IN_PROGRESS") &&
			group.lineItems.some((line) => line.remainingQuantity > 0),
	);
	if (open.length === 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The order has nothing left to hold: it is already fulfilled.",
		);
	}

	const held: string[] = [];
	for (const group of open) {
		const data = await adminWrite<{
			fulfillmentOrderHold?: {
				fulfillmentOrder?: { id?: string } | null;
				userErrors?: ShopifyUserError[];
			};
		}>(ctx, {
			storeId: input.storeId,
			group: "ORDERS",
			area: "orders",
			document: FULFILLMENT_ORDER_HOLD,
			variables: {
				id: group.id,
				hold: {
					reason: shopifyReason,
					reasonNotes: input.reasonNotes?.trim() || null,
					notifyMerchant: input.notifyMerchant ?? null,
				},
			},
			fetchImpl: deps.fetchImpl,
			audit: {
				action: "shoptify.order.hold",
				resourceType: "shoptify_order",
				resourceId: row.id,
				newData: {
					fulfillmentOrderId: group.id,
					reason: input.reason,
				},
			},
		});
		rejectUserErrors(
			data.fulfillmentOrderHold?.userErrors,
			"Could not hold the fulfillment",
		);
		held.push(group.id);
	}

	const detail = await rereadAfterWrite(
		ctx,
		row.id,
		input.storeId,
		row.shopifyOrderId,
		deps,
	);
	return { held, detail };
}

/** Release every hold on the order's open fulfillment orders. */
export async function releaseOrderHold(
	ctx: ViewerContext,
	input: { storeId: string; orderId: string },
	deps: LifecycleDeps = {},
): Promise<{ released: string[]; detail: OrderDetail }> {
	const row = await orderRow(ctx, input.orderId);
	assertSameStore(input.storeId, row);
	const data = await adminRead<{
		order?: { fulfillmentOrders?: { nodes?: RawFulfillmentOrder[] } } | null;
	}>(readDeps(ctx, deps), {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		key: `fulfillment-orders:${row.shopifyOrderId}`,
		document: FULFILLMENT_ORDERS_QUERY,
		variables: { id: orderGid(row.shopifyOrderId) },
	});

	const withHolds = (data.order?.fulfillmentOrders?.nodes ?? [])
		.map((group) => ({
			id: group.id ?? "",
			holdIds: (group.fulfillmentHolds ?? [])
				.map((hold) => hold.id)
				.filter((id): id is string => Boolean(id)),
		}))
		.filter((group) => group.id !== "" && group.holdIds.length > 0);
	if (withHolds.length === 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The order has no fulfillment hold to release.",
		);
	}

	const released: string[] = [];
	for (const group of withHolds) {
		const result = await adminWrite<{
			fulfillmentOrderReleaseHold?: {
				fulfillmentOrder?: { id?: string } | null;
				userErrors?: ShopifyUserError[];
			};
		}>(ctx, {
			storeId: input.storeId,
			group: "ORDERS",
			area: "orders",
			document: FULFILLMENT_ORDER_RELEASE,
			variables: { id: group.id, holdIds: group.holdIds },
			fetchImpl: deps.fetchImpl,
			audit: {
				action: "shoptify.order.release",
				resourceType: "shoptify_order",
				resourceId: row.id,
				newData: { fulfillmentOrderId: group.id, holdIds: group.holdIds },
			},
		});
		rejectUserErrors(
			result.fulfillmentOrderReleaseHold?.userErrors,
			"Could not release the fulfillment hold",
		);
		released.push(group.id);
	}

	const detail = await rereadAfterWrite(
		ctx,
		row.id,
		input.storeId,
		row.shopifyOrderId,
		deps,
	);
	return { released, detail };
}
