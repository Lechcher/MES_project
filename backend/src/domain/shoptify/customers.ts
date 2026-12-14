/**
 * Customers domain: cross-store aggregation and risk flags.
 *
 * One person, one profile: profiles are keyed by contact identifiers
 * (email first, phone as fallback) so orders from two stores for the same
 * customer land on one row. Aggregates (order count, total spend) are
 * recomputed from the order rows on demand — they are cheap for the volumes
 * this module handles and never drift.
 */

import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyCustomers,
	shoptifyOrders,
	shoptifyStores,
} from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import { recordAuditEvent } from "../audit";
import { toCustomer } from "./shapes";
import { storesManagingGroup } from "./store-groups";

/** Orders that contribute to customer aggregates: active CUSTOMERS stores. */
function contributedByManagedStore() {
	return sql`exists (
		select 1 from shoptify_orders o
		join shoptify_stores s on s.id = o.store_id
		where (o.customer_email = ${shoptifyCustomers.email} or o.customer_phone = ${shoptifyCustomers.phone})
			and s.is_active = true
			and s.managed_groups @> array['CUSTOMERS']::text[]
	)`;
}

/** Filter shape shared by the GraphQL input and the domain. */
export interface CustomerFilter {
	isBlacklisted?: boolean;
	isHighRisk?: boolean;
	search?: string;
}

/** Fields a store's customer resource contributes to the aggregated profile. */
export interface ShopifyCustomerSnapshot {
	email?: string | null;
	phone?: string | null;
	displayName?: string | null;
	locale?: string | null;
	state?: string | null;
}

function cleaner(value: string | null | undefined): string | null {
	const trimmed = value?.trim() ?? "";
	return trimmed === "" ? null : trimmed;
}

function latestDate(
	left: Date | null | undefined,
	right: Date | null | undefined,
): Date | null {
	if (!left) return right ?? null;
	if (!right) return left;
	return right > left ? right : left;
}

/**
 * Fold one store customer into its aggregated profile.
 *
 * The profile is keyed by email first and phone second; a payload with neither
 * is skipped, exactly like a guest checkout. Values the payload omits are left
 * untouched, so an update from a store that hides one field cannot erase it.
 * Order-derived aggregates are never written here.
 */
export async function upsertCustomerFromShopify(
	db: DatabaseHandle,
	snapshot: ShopifyCustomerSnapshot,
): Promise<{ customerId: string; created: boolean }> {
	const email = cleaner(snapshot.email);
	const phone = cleaner(snapshot.phone);
	if (!email && !phone) return { customerId: "", created: false };

	const conditions = [];
	if (email) conditions.push(eq(shoptifyCustomers.email, email));
	if (phone) conditions.push(eq(shoptifyCustomers.phone, phone));
	const [existing] = await db
		.select()
		.from(shoptifyCustomers)
		.where(or(...conditions))
		.limit(1);

	const changes: Partial<typeof shoptifyCustomers.$inferInsert> = {};
	if (snapshot.displayName !== undefined)
		changes.displayName = cleaner(snapshot.displayName);
	if (snapshot.locale !== undefined) changes.locale = cleaner(snapshot.locale);
	if (snapshot.state !== undefined) changes.state = cleaner(snapshot.state);

	if (existing) {
		// Fill a missing identifier without replacing one the profile already
		// carries; a store update must not swap the key another store uses.
		if (email && !existing.email) changes.email = email;
		if (phone && !existing.phone) changes.phone = phone;
		if (Object.keys(changes).length > 0) {
			await db
				.update(shoptifyCustomers)
				.set({ ...changes, updatedAt: new Date() })
				.where(eq(shoptifyCustomers.id, existing.id));
		}
		return { customerId: existing.id, created: false };
	}

	const customerId = crypto.randomUUID();
	await db.insert(shoptifyCustomers).values({
		id: customerId,
		email,
		phone,
		displayName: changes.displayName ?? null,
		locale: changes.locale ?? null,
		state: changes.state ?? null,
	});
	return { customerId, created: true };
}

/**
 * Fold one ingested order into its customer profile.
 *
 * Upserts the profile by contact identifier, then recomputes the aggregates
 * from all of the customer's orders. Called from the order listener so every
 * ingested order refreshes the profile.
 */
export async function refreshCustomerForOrder(
	db: DatabaseHandle,
	input: {
		email?: string | null;
		phone?: string | null;
		orderTotal: number;
	},
): Promise<{ customerId: string; created: boolean }> {
	const email = input.email?.trim() ?? "";
	const phone = input.phone?.trim() ?? "";
	if (email === "" && phone === "") {
		// Guest checkouts with no contact identifiers stay out of profiles.
		return { customerId: "", created: false };
	}

	const conditions = [];
	if (email !== "") conditions.push(eq(shoptifyCustomers.email, email));
	if (phone !== "") conditions.push(eq(shoptifyCustomers.phone, phone));
	const [existing] = await db
		.select()
		.from(shoptifyCustomers)
		.where(and(...conditions))
		.limit(1);

	let customerId: string;
	let created = false;
	if (existing) {
		customerId = existing.id;
	} else {
		customerId = crypto.randomUUID();
		created = true;
		await db.insert(shoptifyCustomers).values({
			id: customerId,
			email: email === "" ? null : email,
			phone: phone === "" ? null : phone,
		});
	}

	await recomputeCustomerTotals(db, customerId);
	return { customerId, created };
}

/** Recompute one profile's order count and total spend from its orders. */
export async function recomputeCustomerTotals(
	db: DatabaseHandle,
	customerId: string,
): Promise<void> {
	const [customer] = await db
		.select()
		.from(shoptifyCustomers)
		.where(eq(shoptifyCustomers.id, customerId))
		.limit(1);
	if (!customer) return;

	const match = [];
	if (customer.email)
		match.push(eq(shoptifyOrders.customerEmail, customer.email));
	if (customer.phone)
		match.push(eq(shoptifyOrders.customerPhone, customer.phone));
	if (match.length === 0) return;

	const [totals] = await db
		.select({
			count: sql<number>`count(*)`,
			spent: sql<number>`coalesce(sum(${shoptifyOrders.totalPrice}), 0)`,
			lastOrderAt: sql<Date | null>`max(coalesce(${shoptifyOrders.shopifyCreatedAt}, ${shoptifyOrders.createdAt}))`,
		})
		.from(shoptifyOrders)
		.where(
			and(
				or(...match),
				inArray(shoptifyOrders.storeId, storesManagingGroup(db, "CUSTOMERS")),
			),
		);

	await db
		.update(shoptifyCustomers)
		.set({
			totalOrdersCount: Number(totals?.count ?? 0),
			totalSpent: Number(totals?.spent ?? 0),
			lastOrderAt: totals?.lastOrderAt ? new Date(totals.lastOrderAt) : null,
			updatedAt: new Date(),
		})
		.where(eq(shoptifyCustomers.id, customerId));
}

export async function listCustomers(
	db: DatabaseHandle,
	filter: CustomerFilter,
	page: { offset: number; limit: number },
): Promise<{ rows: ReturnType<typeof toCustomer>[]; totalCount: number }> {
	const conditions = [
		// A profile is only visible while at least one order behind it comes
		// from an active store managing CUSTOMERS.
		contributedByManagedStore(),
	];
	if (filter.isBlacklisted !== undefined)
		conditions.push(eq(shoptifyCustomers.isBlacklisted, filter.isBlacklisted));
	if (filter.isHighRisk !== undefined)
		conditions.push(eq(shoptifyCustomers.isHighRisk, filter.isHighRisk));
	if (filter.search) {
		const like = `%${filter.search}%`;
		// `ilike`: PostgreSQL's LIKE is case-sensitive, and the search the
		// SQLite build served matched case-insensitively.
		conditions.push(
			sql`(${shoptifyCustomers.email} ilike ${like} or ${shoptifyCustomers.phone} ilike ${like})`,
		);
	}

	const where = conditions.length > 0 ? and(...conditions) : undefined;
	const rows = await db
		.select()
		.from(shoptifyCustomers)
		.where(where)
		.orderBy(sql`coalesce(${shoptifyCustomers.totalSpent}, 0) desc`)
		.limit(page.limit)
		.offset(page.offset);

	const [countRow] = await db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyCustomers)
		.where(where);

	return {
		rows: rows.map(toCustomer),
		totalCount: Number(countRow?.count ?? 0),
	};
}

export interface CustomerFlagInput {
	customerId: string;
	isBlacklisted?: boolean;
	isHighRisk?: boolean;
	notes?: string | null;
}

/** Set blacklist/high-risk flags and notes; audited per change. */
export async function setCustomerFlags(
	ctx: ViewerContext,
	input: CustomerFlagInput,
): Promise<ReturnType<typeof toCustomer>> {
	const [existing] = await ctx.db
		.select()
		.from(shoptifyCustomers)
		.where(eq(shoptifyCustomers.id, input.customerId))
		.limit(1);
	if (!existing) {
		throw new DomainError("NOT_FOUND", "Customer not found.");
	}
	const [visible] = await ctx.db
		.select({ one: sql`1` })
		.from(shoptifyCustomers)
		.where(
			and(eq(shoptifyCustomers.id, existing.id), contributedByManagedStore()),
		)
		.limit(1);
	if (!visible) {
		throw new DomainError("NOT_FOUND", "Customer not found.");
	}

	const changes: Record<string, unknown> = {};
	if (input.isBlacklisted !== undefined)
		changes.isBlacklisted = input.isBlacklisted;
	if (input.isHighRisk !== undefined) changes.isHighRisk = input.isHighRisk;
	if (input.notes !== undefined) changes.notes = input.notes;

	if (Object.keys(changes).length > 0) {
		await ctx.db
			.update(shoptifyCustomers)
			.set({ ...changes, updatedAt: new Date() })
			.where(eq(shoptifyCustomers.id, input.customerId));
		await recordAuditEvent(ctx, {
			action: "shoptify.customer.flags",
			moduleCode: "shoptify",
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
			oldData: {
				isBlacklisted: existing.isBlacklisted,
				isHighRisk: existing.isHighRisk,
				notes: existing.notes,
			},
			newData: changes,
		});
	}

	const [updated] = await ctx.db
		.select()
		.from(shoptifyCustomers)
		.where(eq(shoptifyCustomers.id, input.customerId))
		.limit(1);
	if (!updated) throw new DomainError("NOT_FOUND", "Customer not found.");
	return toCustomer(updated);
}

/**
 * Recompute every profile's aggregates from the orders that count right now.
 *
 * Called when a store's CUSTOMERS membership changes and after a store is
 * deleted: stored totals are derived data, and both events change which orders
 * contribute.
 */
export async function recomputeAllCustomerTotals(
	db: DatabaseHandle,
): Promise<void> {
	const rows = await db
		.select({ id: shoptifyCustomers.id })
		.from(shoptifyCustomers);
	for (const row of rows) {
		await recomputeCustomerTotals(db, row.id);
	}
}
