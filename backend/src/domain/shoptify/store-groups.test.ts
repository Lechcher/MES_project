import { afterAll, describe, expect, test } from "bun:test";
import type { DatabaseHandle } from "../../db";
import type { SHOPTIFY_STORE_GROUPS } from "../../db/enums";
import { shoptifyStores } from "../../db/schema";
import { createTestDatabase, type TestDatabase } from "../../db/test-db";
import {
	assertStoreManagesGroup,
	normalizeStoreGroups,
	storeManagesGroup,
	storesManagingGroup,
} from "./store-groups";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

async function freshDatabase(): Promise<DatabaseHandle> {
	const test = await createTestDatabase();
	open.push(test);
	return test.db;
}

async function addStore(
	db: DatabaseHandle,
	options: {
		id: string;
		groups?: (typeof SHOPTIFY_STORE_GROUPS)[number][];
		isActive?: boolean;
	},
): Promise<void> {
	await db.insert(shoptifyStores).values({
		id: options.id,
		name: options.id,
		shopDomain: `${options.id}.myshopify.com`,
		accessToken: "encrypted",
		isActive: options.isActive ?? true,
		...(options.groups ? { managedGroups: options.groups } : {}),
	});
}

describe("storesManagingGroup", () => {
	test("returns only active stores managing the group", async () => {
		const db = await freshDatabase();
		await addStore(db, { id: "orders-store", groups: ["ORDERS"] });
		await addStore(db, { id: "catalog-store", groups: ["CATALOG"] });
		await addStore(db, {
			id: "archived-store",
			groups: ["ORDERS"],
			isActive: false,
		});

		const rows = await storesManagingGroup(db, "ORDERS");

		expect(rows.map((row) => row.id)).toEqual(["orders-store"]);
	});
});

describe("storeManagesGroup", () => {
	test("is true only for an active store that manages the group", async () => {
		const db = await freshDatabase();
		await addStore(db, { id: "active", groups: ["ORDERS", "FINANCE"] });
		await addStore(db, { id: "archived", groups: ["ORDERS"], isActive: false });

		expect(await storeManagesGroup(db, "active", "ORDERS")).toBe(true);
		expect(await storeManagesGroup(db, "active", "CATALOG")).toBe(false);
		expect(await storeManagesGroup(db, "archived", "ORDERS")).toBe(false);
		expect(await storeManagesGroup(db, "missing", "ORDERS")).toBe(false);
	});

	test("assertStoreManagesGroup refuses a store outside the group", async () => {
		const db = await freshDatabase();
		await addStore(db, { id: "catalog", groups: ["CATALOG"] });

		await expect(
			assertStoreManagesGroup(db, "catalog", "ORDERS"),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		await expect(
			assertStoreManagesGroup(db, "catalog", "CATALOG"),
		).resolves.toBeUndefined();
	});
});

describe("normalizeStoreGroups", () => {
	test("dedupes and returns canonical order", () => {
		expect(
			normalizeStoreGroups(["FINANCE", "ORDERS", "FINANCE", "AUTOMATION"]),
		).toEqual(["ORDERS", "FINANCE", "AUTOMATION"]);
	});

	test("rejects an empty set and unknown codes", () => {
		expect(() => normalizeStoreGroups([])).toThrow(/at least one group/i);
		expect(() => normalizeStoreGroups(["ORDERS", "GROWTH"])).toThrow(
			/Unknown management group/i,
		);
	});
});
