/**
 * Commerce analytics: dashboard aggregation over MES's own data, plus the
 * explicit recent-order backfill that fills line items for orders ingested
 * before this surface existed.
 *
 * Every dashboard query is scoped to active stores managing `ANALYTICS`; the
 * dashboard never mixes a store the operator excluded from this group.
 */

import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyAbandonedCheckouts,
	shoptifyCustomers,
	shoptifyOrderDiscounts,
	shoptifyOrderLineItems,
	shoptifyOrders,
	shoptifyStores,
	shoptifyVariants,
} from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { recordAuditEvent } from "../audit";
import { type AdminDeps, adminRead } from "./admin";
import { ingestOrderWebhook } from "./orders";
import { storesManagingGroup } from "./store-groups";

export interface AnalyticsFilter {
	storeId?: string | null;
	/** Inclusive start (ISO); defaults to 30 days before `to`. */
	from?: string | null;
	/** Inclusive end (ISO); defaults to now. */
	to?: string | null;
}

export interface CommerceAnalytics {
	eligibleStores: number;
	revenue: number;
	orderCount: number;
	averageOrderValue: number;
	ordersByStatus: { status: string; count: number; revenue: number }[];
	topProducts: {
		title: string;
		sku: string | null;
		units: number;
		revenue: number;
	}[];
	discountUsage: { code: string; orders: number; amount: number }[];
	customerGrowth: { period: string; count: number }[];
	inventoryRisk: {
		variantId: string;
		storeId: string;
		storeName: string;
		sku: string | null;
		available: number;
		minimum: number;
	}[];
	abandoned: { count: number; value: number };
}

function range(filter: AnalyticsFilter): { from: Date; to: Date } {
	const to = filter.to ? new Date(filter.to) : new Date();
	const from = filter.from
		? new Date(filter.from)
		: new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);
	return { from, to };
}

async function eligibleStoreIds(
	db: DatabaseHandle,
	filter: AnalyticsFilter,
): Promise<string[]> {
	const rows = await db
		.select({ id: shoptifyStores.id })
		.from(shoptifyStores)
		.where(
			and(
				eq(shoptifyStores.isActive, true),
				inArray(shoptifyStores.id, storesManagingGroup(db, "ANALYTICS")),
				filter.storeId ? eq(shoptifyStores.id, filter.storeId) : undefined,
			),
		);
	return rows.map((row) => row.id);
}

export async function commerceAnalytics(
	db: DatabaseHandle,
	filter: AnalyticsFilter,
): Promise<CommerceAnalytics> {
	const storeIds = await eligibleStoreIds(db, filter);
	const { from, to } = range(filter);
	if (storeIds.length === 0) {
		return {
			eligibleStores: 0,
			revenue: 0,
			orderCount: 0,
			averageOrderValue: 0,
			ordersByStatus: [],
			topProducts: [],
			discountUsage: [],
			customerGrowth: [],
			inventoryRisk: [],
			abandoned: { count: 0, value: 0 },
		};
	}

	const orderWindow = and(
		inArray(shoptifyOrders.storeId, storeIds),
		gte(shoptifyOrders.createdAt, from),
		lte(shoptifyOrders.createdAt, to),
	);

	const statusRows = await db
		.select({
			status: sql<string>`coalesce(${shoptifyOrders.financialStatus}, 'UNKNOWN')`,
			count: sql<number>`count(*)`,
			revenue: sql<number>`coalesce(sum(${shoptifyOrders.totalPrice}), 0)`,
		})
		.from(shoptifyOrders)
		.where(orderWindow)
		.groupBy(sql`coalesce(${shoptifyOrders.financialStatus}, 'UNKNOWN')`);

	const ordersByStatus = statusRows.map((row) => ({
		status: row.status,
		count: Number(row.count),
		revenue: Number(row.revenue),
	}));
	const orderCount = ordersByStatus.reduce((sum, row) => sum + row.count, 0);
	const revenue = ordersByStatus
		.filter((row) => row.status.toUpperCase() !== "REFUNDED")
		.reduce((sum, row) => sum + row.revenue, 0);

	const productRows = await db
		.select({
			title: shoptifyOrderLineItems.title,
			sku: shoptifyOrderLineItems.sku,
			units: sql<number>`coalesce(sum(${shoptifyOrderLineItems.quantity}), 0)`,
			revenue: sql<number>`coalesce(sum(${shoptifyOrderLineItems.quantity} * ${shoptifyOrderLineItems.price}), 0)`,
		})
		.from(shoptifyOrderLineItems)
		.innerJoin(
			shoptifyOrders,
			eq(shoptifyOrderLineItems.orderId, shoptifyOrders.id),
		)
		.where(orderWindow)
		.groupBy(shoptifyOrderLineItems.title, shoptifyOrderLineItems.sku)
		.orderBy(
			desc(
				sql`sum(${shoptifyOrderLineItems.quantity} * ${shoptifyOrderLineItems.price})`,
			),
		)
		.limit(10);

	const discountRows = await db
		.select({
			code: shoptifyOrderDiscounts.code,
			orders: sql<number>`count(distinct ${shoptifyOrderDiscounts.orderId})`,
			amount: sql<number>`coalesce(sum(${shoptifyOrderDiscounts.amount}), 0)`,
		})
		.from(shoptifyOrderDiscounts)
		.innerJoin(
			shoptifyOrders,
			eq(shoptifyOrderDiscounts.orderId, shoptifyOrders.id),
		)
		.where(orderWindow)
		.groupBy(shoptifyOrderDiscounts.code)
		.orderBy(desc(sql`count(distinct ${shoptifyOrderDiscounts.orderId})`))
		.limit(10);

	const growthRows = await db
		.select({
			period: sql<string>`to_char(date_trunc('month', ${shoptifyCustomers.createdAt}), 'YYYY-MM')`,
			count: sql<number>`count(*)`,
		})
		.from(shoptifyCustomers)
		.where(
			and(
				gte(shoptifyCustomers.createdAt, from),
				lte(shoptifyCustomers.createdAt, to),
				sql`exists (
					select 1 from shoptify_orders o
					where o.store_id in (${sql.join(
						storeIds.map((id) => sql`${id}`),
						sql`, `,
					)})
					and (o.customer_email = ${shoptifyCustomers.email} or o.customer_phone = ${shoptifyCustomers.phone})
				)`,
			),
		)
		.groupBy(sql`date_trunc('month', ${shoptifyCustomers.createdAt})`)
		.orderBy(sql`date_trunc('month', ${shoptifyCustomers.createdAt})`);

	const riskRows = await db
		.select({
			variantId: shoptifyVariants.id,
			storeId: shoptifyVariants.storeId,
			storeName: shoptifyStores.name,
			sku: shoptifyVariants.sku,
			available: shoptifyVariants.availableQuantity,
			minimum: shoptifyVariants.minStockLevel,
		})
		.from(shoptifyVariants)
		.innerJoin(shoptifyStores, eq(shoptifyVariants.storeId, shoptifyStores.id))
		.where(
			and(
				inArray(shoptifyVariants.storeId, storeIds),
				sql`${shoptifyVariants.minStockLevel} is not null`,
				sql`${shoptifyVariants.availableQuantity} < ${shoptifyVariants.minStockLevel}`,
			),
		)
		.orderBy(sql`${shoptifyVariants.availableQuantity} asc`)
		.limit(20);

	const [abandonedRow] = await db
		.select({
			count: sql<number>`count(*)`,
			value: sql<number>`coalesce(sum(${shoptifyAbandonedCheckouts.total}), 0)`,
		})
		.from(shoptifyAbandonedCheckouts)
		.where(
			and(
				inArray(shoptifyAbandonedCheckouts.storeId, storeIds),
				gte(shoptifyAbandonedCheckouts.createdAt, from),
				lte(shoptifyAbandonedCheckouts.createdAt, to),
			),
		);

	return {
		eligibleStores: storeIds.length,
		revenue,
		orderCount,
		averageOrderValue: orderCount === 0 ? 0 : Math.round(revenue / orderCount),
		ordersByStatus,
		topProducts: productRows.map((row) => ({
			title: row.title,
			sku: row.sku,
			units: Number(row.units),
			revenue: Number(row.revenue),
		})),
		discountUsage: discountRows.map((row) => ({
			code: row.code,
			orders: Number(row.orders),
			amount: Number(row.amount),
		})),
		customerGrowth: growthRows.map((row) => ({
			period: row.period,
			count: Number(row.count),
		})),
		inventoryRisk: riskRows.map((row) => ({
			variantId: row.variantId,
			storeId: row.storeId,
			storeName: row.storeName,
			sku: row.sku,
			available: row.available,
			minimum: row.minimum ?? 0,
		})),
		abandoned: {
			count: Number(abandonedRow?.count ?? 0),
			value: Number(abandonedRow?.value ?? 0),
		},
	};
}

const ORDER_PAGE = /* GraphQL */ `
	query BackfillOrders($first: Int!, $after: String, $query: String) {
		orders(first: $first, after: $after, query: $query) {
			nodes {
				id
				name
				email
				phone
				createdAt
				displayFinancialStatus
				displayFulfillmentStatus
				totalPriceSet { shopMoney { amount currencyCode } }
				lineItems(first: 100) {
					nodes {
						id
						title
						sku
						quantity
						originalUnitPriceSet { shopMoney { amount currencyCode } }
					}
				}
				# 2026-10 returns the applied codes as plain strings, not nodes.
				discountCodes
			}
			pageInfo { hasNextPage endCursor }
		}
	}
`;

interface RawBackfillOrder {
	id: string;
	name?: string;
	email?: string | null;
	phone?: string | null;
	createdAt?: string;
	displayFinancialStatus?: string | null;
	displayFulfillmentStatus?: string | null;
	totalPriceSet?: { shopMoney?: { amount?: string; currencyCode?: string } };
	lineItems?: {
		nodes?: {
			id: string;
			title?: string;
			sku?: string | null;
			quantity?: number;
			originalUnitPriceSet?: {
				shopMoney?: { amount?: string; currencyCode?: string };
			};
		}[];
	};
	discountCodes?: (string | null)[];
}

/**
 * Re-read recent orders from Shopify and upsert their line items and discount
 * codes. Bounded by page count so one click cannot exhaust the cost budget.
 */
export async function backfillRecentOrders(
	ctx: ViewerContext,
	input: { storeId: string; days?: number; maxPages?: number },
	deps: { fetchImpl?: typeof fetch } = {},
): Promise<{ imported: number; pages: number }> {
	const [store] = await ctx.db
		.select()
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, input.storeId))
		.limit(1);
	if (!store) {
		throw new Error("Store not found.");
	}
	const days = Math.min(Math.max(input.days ?? 60, 1), 60);
	const maxPages = Math.min(Math.max(input.maxPages ?? 5, 1), 10);
	const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
	const page: AdminDeps = {
		db: ctx.db,
		config: ctx.config,
		fetchImpl: deps.fetchImpl,
	};

	let after: string | null = null;
	let imported = 0;
	let pages = 0;
	for (let index = 0; index < maxPages; index += 1) {
		const data: {
			orders?: {
				nodes?: RawBackfillOrder[];
				pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
			};
		} = await adminRead(page, {
			storeId: input.storeId,
			group: "ORDERS",
			area: "orders",
			key: `backfill-${index}`,
			document: ORDER_PAGE,
			variables: {
				first: 50,
				after,
				query: `created_at:>='${since}'`,
			},
		});
		const nodes = data.orders?.nodes ?? [];
		pages += 1;
		for (const node of nodes) {
			const money = node.totalPriceSet?.shopMoney;
			await ingestOrderWebhook(ctx.db, {
				shopDomain: store.shopDomain,
				payload: {
					id: node.id,
					name: node.name,
					email: node.email,
					phone: node.phone,
					created_at: node.createdAt,
					financial_status: node.displayFinancialStatus?.toLowerCase() ?? null,
					fulfillment_status:
						node.displayFulfillmentStatus?.toLowerCase() ?? null,
					total_price: money?.amount ?? "0",
					currency: money?.currencyCode ?? "USD",
					line_items: (node.lineItems?.nodes ?? []).map(
						(line: {
							id: string;
							title?: string;
							sku?: string | null;
							quantity?: number;
							originalUnitPriceSet?: {
								shopMoney?: { amount?: string; currencyCode?: string };
							};
						}) => ({
							id: line.id,
							title: line.title,
							sku: line.sku,
							quantity: line.quantity,
							price: line.originalUnitPriceSet?.shopMoney?.amount ?? "0",
						}),
					),
					discount_codes: (node.discountCodes ?? [])
						.filter((code): code is string => typeof code === "string")
						.map((code) => ({ code })),
				},
			});
			imported += 1;
		}
		if (!data.orders?.pageInfo?.hasNextPage) break;
		after = data.orders.pageInfo.endCursor ?? null;
		if (!after) break;
	}

	await recordAuditEvent(ctx, {
		action: "shoptify.orders.backfill",
		moduleCode: "shoptify",
		resourceType: "shoptify_store",
		resourceId: input.storeId,
		newData: { imported, pages, days },
	});
	return { imported, pages };
}
