import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../../config";
import { shoptifyStores, systemAuditLogs, user } from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import {
	activateDiscount,
	createDiscount,
	deactivateDiscount,
	deleteDiscount,
	getDiscount,
	listDiscounts,
	updateDiscount,
} from "./discounts-surface";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "e".repeat(64);
const SHOP = "discounts.myshopify.com";

beforeEach(() => {
	resetAdminCache();
});

type Seen = {
	bodies: { query?: string; variables?: Record<string, unknown> }[];
};

function transport(
	payloadFor: (body: {
		query?: string;
		variables?: Record<string, unknown>;
	}) => unknown,
	seen: Seen = { bodies: [] },
) {
	return (async (_input: string | URL | Request, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body ?? "{}")) as {
			query?: string;
			variables?: Record<string, unknown>;
		};
		seen.bodies.push(body);
		return new Response(JSON.stringify(payloadFor(body)), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as unknown as typeof fetch;
}

async function setup(groups: string[] = ["DISCOUNTS"]) {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-5",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Discount Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_discounts", decodeTokenEncryptionKey(KEY)),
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
			userCode: "ADMIN-5",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, config, ctx };
}

const codeBasic = {
	__typename: "DiscountCodeBasic",
	id: "gid://shopify/DiscountCodeNode/1",
	title: "Save 10",
	status: "ACTIVE",
	startsAt: "2026-12-01T00:00:00Z",
	endsAt: "2026-12-31T00:00:00Z",
	summary: "10% off",
	usageLimit: 100,
	asyncUsageCount: 4,
	codes: { nodes: [{ code: "SAVE10" }] },
	customerGets: { value: { percentage: 0.1 } },
};

const automaticBasic = {
	__typename: "DiscountAutomaticBasic",
	id: "gid://shopify/DiscountAutomaticNode/2",
	title: "Spend 50 save 5",
	status: "EXPIRED",
	startsAt: "2026-11-01T00:00:00Z",
	endsAt: "2026-11-30T00:00:00Z",
	summary: "5 off",
	usageLimit: null,
	asyncUsageCount: 9,
	customerGets: {
		value: { amount: { amount: "5.00", currencyCode: "USD" } },
	},
};

/** The list returns a DiscountNode whose `discount` union holds the content. */
const node = (discount: { id: string }) => ({ id: discount.id, discount });

const freeShipping = {
	__typename: "DiscountAutomaticFreeShipping",
	id: "gid://shopify/DiscountAutomaticNode/3",
	title: "Free shipping",
	status: "SCHEDULED",
	startsAt: "2027-01-01T00:00:00Z",
	endsAt: null,
	summary: "Free shipping",
};

describe("discounts", () => {
	test("lists code, automatic, and free-shipping discounts", async () => {
		const { db, storeId, config } = await setup();
		const page = await listDiscounts(
			{
				db,
				config,
				fetchImpl: transport(() => ({
					data: {
						discountNodes: {
							nodes: [
								node(codeBasic),
								node(automaticBasic),
								node(freeShipping),
							],
							pageInfo: { hasNextPage: false, endCursor: null },
						},
					},
				})),
			},
			{ storeId },
		);

		expect(page.nodes.map((node) => node.kind)).toEqual([
			"CODE_BASIC",
			"AUTOMATIC_BASIC",
			"AUTOMATIC_FREE_SHIPPING",
		]);
		expect(page.nodes[0]?.percentage).toBe(10);
		expect(page.nodes[0]?.code).toBe("SAVE10");
		expect(page.nodes[1]?.amount).toBe(500);
		expect(page.nodes[1]?.status).toBe("EXPIRED");
	});

	test("creates a percentage code discount", async () => {
		const { db, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({
				data: {
					discountCodeBasicCreate: {
						codeDiscountNode: { id: codeBasic.id },
						userErrors: [],
					},
				},
			}),
			seen,
		);

		const id = await createDiscount(
			ctx,
			{
				storeId,
				kind: "CODE_BASIC",
				title: "Save 10",
				code: "SAVE10",
				percentage: 10,
				startsAt: "2026-12-01T00:00:00Z",
				usageLimit: 100,
			},
			{ fetchImpl },
		);
		expect(id).toBe(codeBasic.id);

		const input = seen.bodies[0]?.variables?.input as {
			code: string;
			customerGets: { value: { percentage: number } };
			customerSelection: { all: boolean };
		};
		expect(input.code).toBe("SAVE10");
		expect(input.customerGets.value.percentage).toBe(0.1);
		expect(input.customerSelection.all).toBe(true);
		expect((await db.select().from(systemAuditLogs))[0]?.action).toBe(
			"shoptify.discount.create",
		);
	});

	test("creates an automatic free-shipping discount without a code", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({
				data: {
					discountAutomaticFreeShippingCreate: {
						automaticDiscountNode: { id: freeShipping.id },
						userErrors: [],
					},
				},
			}),
			seen,
		);

		await createDiscount(
			ctx,
			{
				storeId,
				kind: "AUTOMATIC_FREE_SHIPPING",
				title: "Free shipping",
				startsAt: "2027-01-01T00:00:00Z",
			},
			{ fetchImpl },
		);

		const input = seen.bodies[0]?.variables?.input as {
			code?: string;
			destination: { all: boolean };
		};
		expect(input.code).toBeUndefined();
		expect(input.destination.all).toBe(true);
	});

	test("updates, deactivates, and deletes a discount", async () => {
		const { db, ctx, storeId } = await setup();
		const fetchImpl = transport((body) => {
			if (body.query?.includes("DiscountUpdate")) {
				return {
					data: {
						discountAutomaticBasicUpdate: {
							automaticDiscountNode: { id: automaticBasic.id },
							userErrors: [],
						},
					},
				};
			}
			if (body.query?.includes("DiscountDeactivate")) {
				return {
					data: {
						discountAutomaticDeactivate: { userErrors: [] },
					},
				};
			}
			return {
				data: {
					discountAutomaticDelete: { userErrors: [] },
				},
			};
		});

		await updateDiscount(
			ctx,
			{
				storeId,
				id: automaticBasic.id,
				kind: "AUTOMATIC_BASIC",
				title: "Spend 60 save 6",
				amount: 600,
				currency: "USD",
				startsAt: "2026-11-01T00:00:00Z",
			},
			{ fetchImpl },
		);
		expect(
			await deactivateDiscount(
				ctx,
				{ storeId, id: automaticBasic.id, kind: "AUTOMATIC_BASIC" },
				{ fetchImpl },
			),
		).toBe(true);
		expect(
			await deleteDiscount(
				ctx,
				{ storeId, id: automaticBasic.id, kind: "AUTOMATIC_BASIC" },
				{ fetchImpl },
			),
		).toBe(true);

		expect(
			(await db.select().from(systemAuditLogs)).map((row) => row.action),
		).toEqual([
			"shoptify.discount.update",
			"shoptify.discount.deactivate",
			"shoptify.discount.delete",
		]);
	});

	test("reads one discount and activates it", async () => {
		const { db, ctx, storeId, config } = await setup();
		const fetchImpl = transport((body) => {
			if (body.query?.includes("query DiscountNode")) {
				return { data: { discountNode: node(codeBasic) } };
			}
			return { data: { discountCodeActivate: { userErrors: [] } } };
		});

		const one = await getDiscount(
			{ db, config, fetchImpl },
			storeId,
			codeBasic.id,
		);
		expect(one?.title).toBe("Save 10");
		expect(
			await activateDiscount(
				ctx,
				{ storeId, id: codeBasic.id, kind: "CODE_BASIC" },
				{ fetchImpl },
			),
		).toBe(true);
	});

	test("refuses a store outside DISCOUNTS", async () => {
		const { db, storeId, config } = await setup(["ORDERS"]);
		await expect(
			listDiscounts(
				{ db, config, fetchImpl: transport(() => ({})) },
				{ storeId },
			),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});
});
