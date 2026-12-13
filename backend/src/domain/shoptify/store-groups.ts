/**
 * Store management groups: the domain vocabulary behind `managed_groups`.
 *
 * A connected store manages a non-empty subset of `SHOPTIFY_STORE_GROUPS`.
 * Reads only surface data from active stores managing the matching group;
 * ingestion keeps running regardless, so re-enabling a group restores history.
 * These helpers keep the rule in one place so every domain applies it the same
 * way.
 */

import { and, arrayContains, eq } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import { SHOPTIFY_STORE_GROUPS, type ShoptifyStoreGroup } from "../../db/enums";
import { shoptifyStores } from "../../db/schema";
import { DomainError } from "../../graphql/errors";

/** The five codes, in canonical display order. */
export const STORE_GROUPS = SHOPTIFY_STORE_GROUPS;

export function isStoreGroup(value: unknown): value is ShoptifyStoreGroup {
	return (
		typeof value === "string" &&
		(SHOPTIFY_STORE_GROUPS as readonly string[]).includes(value)
	);
}

/**
 * Validate a requested group set and return it in canonical order.
 *
 * Empty, unknown, and duplicate values all fail validation: a store that
 * manages nothing is archived instead, and silently dropping a typo would hide
 * the mistake.
 */
export function normalizeStoreGroups(
	values: readonly string[],
): ShoptifyStoreGroup[] {
	if (values.length === 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"A store must manage at least one group. Archive it instead of removing every group.",
		);
	}
	const unique = new Set<string>();
	for (const value of values) {
		if (!isStoreGroup(value)) {
			throw new DomainError(
				"VALIDATION_FAILED",
				`Unknown management group: ${String(value)}. Use one of ${SHOPTIFY_STORE_GROUPS.join(", ")}.`,
			);
		}
		unique.add(value);
	}
	return SHOPTIFY_STORE_GROUPS.filter((group) => unique.has(group));
}

/** Ids of active stores managing `group` — the predicate every list uses. */
export function storesManagingGroup(
	db: DatabaseHandle,
	group: ShoptifyStoreGroup,
) {
	return db
		.select({ id: shoptifyStores.id })
		.from(shoptifyStores)
		.where(
			and(
				eq(shoptifyStores.isActive, true),
				arrayContains(shoptifyStores.managedGroups, [group]),
			),
		);
}

/** Whether one store is active and manages `group`. */
export async function storeManagesGroup(
	db: DatabaseHandle,
	storeId: string,
	group: ShoptifyStoreGroup,
): Promise<boolean> {
	const [row] = await db
		.select({
			isActive: shoptifyStores.isActive,
			managedGroups: shoptifyStores.managedGroups,
		})
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, storeId))
		.limit(1);
	return Boolean(row?.isActive && row.managedGroups.includes(group));
}

/**
 * Assert a store manages `group` before a write.
 *
 * Reads that resolve a single row use the boolean form and return `null`
 * instead, so a hidden store's identifiers never leak existence.
 */
export async function assertStoreManagesGroup(
	db: DatabaseHandle,
	storeId: string,
	group: ShoptifyStoreGroup,
): Promise<void> {
	if (await storeManagesGroup(db, storeId, group)) return;
	throw new DomainError(
		"VALIDATION_FAILED",
		`This store does not manage ${group.toLowerCase()} data. Enable the ${group} group for it in Shopify Stores first.`,
	);
}
