import { afterAll, describe, expect, test } from "bun:test";
import { loadConfig } from "../../config";
import { shoptifyOrders, shoptifyStores, user } from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { decodeTokenEncryptionKey, encryptToken } from "../../domain/shoptify/core";
import { createContext } from "../context";
import {
	shoptifySurfaceMutation,
	shoptifySurfaceQuery,
} from "./shoptify-surfaces";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

async function setup(
	roleCodes: ("SUPER_ADMIN" | "TECH_LEAD" | "HR_MANAGER" | "EMPLOYEE")[],
	env: Record<string, string> = {},
) {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const viewerId = crypto.randomUUID();
	await db.insert(user).values({
		id: viewerId,
		name: "Viewer",
		email: "viewer@example.com",
		userCode: "V-2",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const ctx = createContext({
		db,
		config: loadConfig({ NODE_ENV: "test", ...env }),
		request: { ipAddress: null, userAgent: "test" },
		viewer: {
			id: viewerId,
			userCode: "V-2",
			fullName: "Viewer",
			email: "viewer@example.com",
			departmentId: null,
			isActive: true,
			roleCodes,
		},
	});
	return { db, ctx, contextValue: { ctx } };
}

describe("commerce management resolver authorization", () => {
	test("a caller without commerce access is denied every surface read", async () => {
		const { contextValue } = await setup(["EMPLOYEE"]);
		for (const [name, resolver] of Object.entries(shoptifySurfaceQuery)) {
			await expect(
				resolver(null, queryArgsFor(name), contextValue, null),
			).rejects.toThrow(/permission/);
		}
	});

	test("a caller without commerce access is denied every surface write", async () => {
		const { contextValue } = await setup(["HR_MANAGER"]);
		for (const [name, resolver] of Object.entries(shoptifySurfaceMutation)) {
			await expect(
				resolver(null, mutationArgsFor(name), contextValue, null),
			).rejects.toThrow(/permission/);
		}
	});

	test("a granted role reads the analytics dashboard", async () => {
		const { db, contextValue } = await setup(["TECH_LEAD"]);
		await db.insert(shoptifyStores).values({
			id: crypto.randomUUID(),
			name: "Analytics",
			shopDomain: "analytics.myshopify.com",
			accessToken: "encrypted-token",
			managedGroups: ["ORDERS", "CATALOG", "CUSTOMERS", "ANALYTICS"],
		});

		const dashboard = (await shoptifySurfaceQuery.shoptifyCommerceAnalytics(
			null,
			{ filter: {} },
			contextValue,
			null,
		)) as { eligibleStores: number; orderCount: number };
		expect(dashboard.eligibleStores).toBe(1);
		expect(dashboard.orderCount).toBe(0);
	});

	test("a store outside the group is refused by the dashboard, not by permission", async () => {
		const { db, contextValue } = await setup(["TECH_LEAD"]);
		const storeId = crypto.randomUUID();
		await db.insert(shoptifyStores).values({
			id: storeId,
			name: "Orders only",
			shopDomain: "orders.myshopify.com",
			accessToken: "encrypted-token",
			managedGroups: ["ORDERS"],
		});

		const dashboard = (await shoptifySurfaceQuery.shoptifyCommerceAnalytics(
			null,
			{ filter: { storeId } },
			contextValue,
			null,
		)) as { eligibleStores: number };
		expect(dashboard.eligibleStores).toBe(0);
	});

	test("an authorized caller still cannot act on an unknown order", async () => {
		const { contextValue } = await setup(["TECH_LEAD"]);
		await expect(
			shoptifySurfaceMutation.shoptifyOrderArchive(
				null,
				{ input: { storeId: "s", orderId: "missing" } },
				contextValue,
				null,
			),
		).rejects.toThrow(/Order not found/);
		await expect(
			shoptifySurfaceQuery.shoptifyOrderDetail(
				null,
				{ orderId: "missing" },
				contextValue,
				null,
			),
		).rejects.toThrow(/Order not found/);
	});

	test("an archived store is refused before any order is read", async () => {
		const key = "d".repeat(64);
		const { db, contextValue } = await setup(["TECH_LEAD"], {
			SHOPIFY_TOKEN_ENCRYPTION_KEY: key,
		});
		const storeId = crypto.randomUUID();
		await db.insert(shoptifyStores).values({
			id: storeId,
			name: "Archived",
			shopDomain: "archived.myshopify.com",
			accessToken: encryptToken("shpat_archived", decodeTokenEncryptionKey(key)),
			isActive: false,
		});
		const orderId = crypto.randomUUID();
		await db.insert(shoptifyOrders).values({
			id: orderId,
			storeId,
			shopifyOrderId: "1",
			totalPrice: 100,
			currency: "USD",
		});
		await expect(
			shoptifySurfaceQuery.shoptifyOrderDetail(
				null,
				{ orderId },
				contextValue,
				null,
			),
		).rejects.toThrow(/archived/);
	});

	test("an unauthenticated request is refused before any data is touched", async () => {
		const { db } = await setup(["TECH_LEAD"]);
		const contextValue = {
			ctx: createContext({
				db,
				config: loadConfig({ NODE_ENV: "test" }),
				request: { ipAddress: null, userAgent: "test" },
			}),
		};
		await expect(
			shoptifySurfaceQuery.shoptifyCommerceAnalytics(
				null,
				{ filter: {} },
				contextValue,
				null,
			),
		).rejects.toThrow(/Authentication is required/);
	});
});

function queryArgsFor(name: string): Record<string, unknown> {
	switch (name) {
		case "shoptifyVariantInventory":
			return { storeId: "s", variantId: "v" };
		case "shoptifyLocations":
			return { storeId: "s" };
		case "shoptifySegmentMembers":
			return { storeId: "s", segmentId: "seg" };
		case "shoptifyCommerceAnalytics":
			return { filter: {} };
		default:
			return { storeId: "s", id: "i" };
	}
}

/** Minimal well-formed args per mutation, for the authorization sweep. */
function mutationArgsFor(name: string): Record<string, unknown> {
	switch (name) {
		case "shoptifyCollectionDelete":
		case "shoptifyTransferReady":
		case "shoptifyTransferCancel":
		case "shoptifyGiftCardDeactivate":
		case "shoptifySegmentDelete":
			return { storeId: "s", id: "i" };
		case "shoptifyDraftCreate":
			return {
				input: { storeId: "s", lineItems: [{ title: "x", quantity: 1 }] },
			};
		case "shoptifyDraftUpdate":
			return {
				input: {
					storeId: "s",
					id: "i",
					lineItems: [{ title: "x", quantity: 1 }],
				},
			};
		case "shoptifyDraftComplete":
		case "shoptifyDraftDelete":
		case "shoptifySegmentUpdate":
		case "shoptifyCompanyUpdate":
			return { input: { storeId: "s", id: "i" } };
		case "shoptifyCollectionCreate":
			return { input: { storeId: "s", title: "x" } };
		case "shoptifyCollectionUpdate":
			return { input: { storeId: "s", id: "i", title: "x" } };
		case "shoptifyCollectionSetProducts":
			return { input: { storeId: "s", id: "i", productIds: [], mode: "ADD" } };
		case "shoptifyAdjustInventory":
			return {
				input: { storeId: "s", variantId: "v", locationId: "l", delta: 1 },
			};
		case "shoptifyTransferCreate":
			return {
				input: {
					storeId: "s",
					originLocationId: "a",
					destinationLocationId: "b",
					lineItems: [],
				},
			};
		case "shoptifyTransferSetItems":
			return { input: { storeId: "s", id: "i", lineItems: [] } };
		case "shoptifyTransferEdit":
			return { input: { storeId: "s", id: "i" } };
		case "shoptifyGiftCardIssue":
			return { input: { storeId: "s", amount: 100, currency: "USD" } };
		case "shoptifyGiftCardAdjust":
			return {
				input: {
					storeId: "s",
					id: "i",
					amount: 100,
					currency: "USD",
					mode: "CREDIT",
				},
			};
		case "shoptifySegmentCreate":
			return { input: { storeId: "s", name: "n", query: "q" } };
		case "shoptifyCompanyCreate":
			return { input: { storeId: "s", name: "n" } };
		case "shoptifyDiscountCreate":
			return {
				input: {
					storeId: "s",
					kind: "CODE_BASIC",
					title: "t",
					startsAt: "2026-01-01T00:00:00.000Z",
				},
			};
		case "shoptifyDiscountUpdate":
			return {
				input: {
					storeId: "s",
					id: "i",
					kind: "CODE_BASIC",
					title: "t",
					startsAt: "2026-01-01T00:00:00.000Z",
				},
			};
		case "shoptifyDiscountActivate":
		case "shoptifyDiscountDeactivate":
		case "shoptifyDiscountDelete":
			return { input: { storeId: "s", id: "i", kind: "CODE_BASIC" } };
		case "shoptifyBackfillRecentOrders":
			return { input: { storeId: "s" } };
		default:
			return { input: { storeId: "s" } };
	}
}
