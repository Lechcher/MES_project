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
	addDiscountCodes,
	bulkDiscounts,
	compileDiscountQuery,
	createDiscount,
	deactivateDiscount,
	deleteDiscount,
	deleteDiscountCodes,
	discountCodeBulkStatus,
	discountJobStatus,
	duplicateDiscount,
	getDiscount,
	listDiscountCodes,
	listDiscounts,
	tagDiscounts,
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

type Body = { query?: string; variables?: Record<string, unknown> };
type Seen = { bodies: Body[] };

function transport(payloadFor: (body: Body) => unknown, seen: Seen = { bodies: [] }) {
	return (async (_input: string | URL | Request, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body ?? "{}")) as Body;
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
	title: "Save 10",
	status: "ACTIVE",
	startsAt: "2026-12-01T00:00:00Z",
	endsAt: "2026-12-31T00:00:00Z",
	createdAt: "2026-11-01T00:00:00Z",
	summary: "10% off",
	tags: ["promo"],
	discountClasses: ["PRODUCT"],
	usageLimit: 100,
	asyncUsageCount: 4,
	appliesOncePerCustomer: true,
	combinesWith: {
		productDiscounts: true,
		orderDiscounts: false,
		shippingDiscounts: false,
	},
	context: {
		__typename: "DiscountCustomerSegments",
		segments: [{ id: "gid://shopify/Segment/1", name: "VIP" }],
	},
	customerGets: {
		items: {
			__typename: "DiscountProducts",
			products: {
				nodes: [{ id: "gid://shopify/Product/1", title: "Snowboard" }],
			},
			productVariants: { nodes: [] },
		},
		value: { __typename: "DiscountPercentage", percentage: 0.1 },
	},
	codesCount: { count: 1 },
	codes: {
		nodes: [
			{
				id: "gid://shopify/DiscountRedeemCode/1",
				code: "SAVE10",
				asyncUsageCount: 4,
				createdAt: "2026-11-01T00:00:00Z",
			},
		],
	},
	totalSales: { amount: "40.00", currencyCode: "USD" },
	shareableUrls: [],
};

const automaticBasic = {
	__typename: "DiscountAutomaticBasic",
	title: "Spend 50 save 5",
	status: "EXPIRED",
	startsAt: "2026-11-01T00:00:00Z",
	endsAt: "2026-11-30T00:00:00Z",
	createdAt: "2026-10-01T00:00:00Z",
	summary: "5 off",
	tags: [],
	discountClasses: ["ORDER"],
	asyncUsageCount: 9,
	combinesWith: {
		productDiscounts: false,
		orderDiscounts: false,
		shippingDiscounts: false,
	},
	context: { __typename: "DiscountBuyerSelectionAll", all: "ALL" },
	customerGets: {
		items: { __typename: "AllDiscountItems", allItems: true },
		value: {
			__typename: "DiscountAmount",
			amount: { amount: "5.00", currencyCode: "USD" },
			appliesOnEachItem: false,
		},
	},
};

const automaticBxgy = {
	__typename: "DiscountAutomaticBxgy",
	title: "Buy one get one",
	status: "ACTIVE",
	startsAt: "2026-12-01T00:00:00Z",
	endsAt: null,
	createdAt: "2026-11-01T00:00:00Z",
	summary: "Buy 1 get 1 free",
	tags: [],
	discountClasses: ["PRODUCT"],
	asyncUsageCount: 2,
	usesPerOrderLimit: 3,
	combinesWith: {
		productDiscounts: false,
		orderDiscounts: false,
		shippingDiscounts: false,
	},
	context: { __typename: "DiscountBuyerSelectionAll", all: "ALL" },
	customerBuys: {
		isOneTimePurchase: true,
		isSubscription: false,
		items: { __typename: "AllDiscountItems", allItems: true },
		value: { __typename: "DiscountQuantity", quantity: 2 },
	},
	customerGets: {
		items: { __typename: "AllDiscountItems", allItems: true },
		value: {
			__typename: "DiscountOnQuantity",
			quantity: { quantity: 1 },
			effect: { __typename: "DiscountPercentage", percentage: 1 },
		},
	},
};

const freeShipping = {
	__typename: "DiscountCodeFreeShipping",
	title: "Free shipping",
	status: "SCHEDULED",
	startsAt: "2027-01-01T00:00:00Z",
	endsAt: null,
	createdAt: "2026-12-01T00:00:00Z",
	summary: "Free shipping",
	tags: [],
	discountClasses: ["SHIPPING"],
	usageLimit: 50,
	asyncUsageCount: 0,
	combinesWith: {
		productDiscounts: false,
		orderDiscounts: false,
		shippingDiscounts: false,
	},
	context: { __typename: "DiscountBuyerSelectionAll", all: "ALL" },
	minimumRequirement: {
		__typename: "DiscountMinimumQuantity",
		greaterThanOrEqualToQuantity: 3,
	},
	destinationSelection: {
		__typename: "DiscountCountryAll",
		allCountries: true,
	},
	maximumShippingPrice: { amount: "1.00", currencyCode: "USD" },
	appliesOnOneTimePurchase: true,
	appliesOnSubscription: false,
	codesCount: { count: 1 },
	codes: { nodes: [] },
	totalSales: { amount: "0.00", currencyCode: "USD" },
	shareableUrls: [],
};

function discountNode(id: string, discount: unknown) {
	return { id, discount };
}

describe("discount reads", () => {
	test("maps methods, types, values, eligibility, and combinations", async () => {
		const { db, storeId, config } = await setup();
		const page = await listDiscounts(
			{
				db,
				config,
				fetchImpl: transport((body) =>
					body.query?.includes("discountNodesCount")
						? { data: { discountNodesCount: { count: 3 } } }
						: {
								data: {
									discountNodes: {
										nodes: [
											discountNode("gid://shopify/DiscountNode/1", codeBasic),
											discountNode("gid://shopify/DiscountNode/2", automaticBxgy),
											discountNode("gid://shopify/DiscountNode/3", freeShipping),
										],
										pageInfo: { hasNextPage: false, endCursor: null },
									},
								},
							},
				),
			},
			{ storeId, view: "ALL" },
		);
		expect(page.nodes.map((row) => row.kind)).toEqual([
			"CODE_BASIC",
			"AUTOMATIC_BXGY",
			"CODE_FREE_SHIPPING",
		]);
		expect(page.nodes[0]?.percentage).toBe(10);
		expect(page.nodes[0]?.eligibility.customerSegments[0]?.title).toBe("VIP");
		expect(page.nodes[0]?.combinations.productDiscounts).toBe(true);
		expect(page.nodes[1]?.customerBuys?.quantity).toBe(2);
		expect(page.nodes[1]?.getQuantity).toBe(1);
		expect(page.nodes[2]?.minimum).toEqual({
			kind: "QUANTITY",
			amount: null,
			currency: null,
			quantity: 3,
		});
		expect(page.nodes[2]?.destination).toEqual({ all: true, countries: [] });
		expect(page.nodes[2]?.maximumShippingPrice).toBe(100);
		expect(page.totalCount).toBe(3);
	});

	test("composes the view and search into one query", () => {
		expect(compileDiscountQuery("ALL", null)).toBeNull();
		expect(compileDiscountQuery("ACTIVE", "sale")).toBe("status:active sale");
		expect(compileDiscountQuery("EXPIRED", "  ")).toBe("status:expired");
		expect(compileDiscountQuery(null, "code:SAVE")).toBe("code:SAVE");
	});

	test("sorts used counts inside the fetched page", async () => {
		const { db, storeId, config } = await setup();
		const seen: Seen = { bodies: [] };
		const page = await listDiscounts(
			{
				db,
				config,
				fetchImpl: transport(
					(body) =>
						body.query?.includes("discountNodesCount")
							? { data: { discountNodesCount: { count: 2 } } }
							: {
									data: {
										discountNodes: {
											nodes: [
												discountNode("gid://shopify/DiscountNode/1", codeBasic),
												discountNode("gid://shopify/DiscountNode/2", automaticBasic),
											],
											pageInfo: { hasNextPage: false, endCursor: null },
										},
									},
								},
					seen,
				),
			},
			{ storeId, sortKey: "USED", direction: "ASC" },
		);
		expect(page.nodes.map((row) => row.usageCount)).toEqual([4, 9]);
		expect(page.usedSortInPage).toBe(true);
		expect(seen.bodies[0]?.variables?.sortKey).toBe("UPDATED_AT");
	});

	test("reads a Buy X get Y detail with its destination and app read-only state", async () => {
		const { db, storeId, config } = await setup();
		const deps = {
			db,
			config,
			fetchImpl: transport((body) =>
				body.variables?.id === "gid://shopify/DiscountNode/app"
					? {
							data: {
								discountNode: discountNode("gid://shopify/DiscountNode/app", {
									__typename: "DiscountCodeApp",
									title: "App discount",
									status: "ACTIVE",
									appDiscountType: { appKey: "x" },
									codesCount: { count: 0 },
									asyncUsageCount: 0,
								}),
							},
						}
					: {
							data: {
								discountNode: discountNode(
									"gid://shopify/DiscountNode/2",
									automaticBxgy,
								),
							},
						},
			),
		};
		const bxgy = await getDiscount(
			deps,
			storeId,
			"gid://shopify/DiscountNode/2",
		);
		expect(bxgy?.type).toBe("BUY_X_GET_Y");
		expect(bxgy?.customerBuys?.quantity).toBe(2);
		expect(bxgy?.usesPerOrderLimit).toBe(3);
		expect(bxgy?.readOnly).toBe(false);
		const app = await getDiscount(
			deps,
			storeId,
			"gid://shopify/DiscountNode/app",
		);
		expect(app?.source).toBe("APP");
		expect(app?.readOnlyReason).toBe("APP_OWNED");
	});

	test("audits a discount write with its resource type", async () => {
		const { db, ctx, storeId } = await setup();
		const fetchImpl = transport(() => ({
			data: {
				discountCodeBasicCreate: {
					codeDiscountNode: { id: "gid://shopify/DiscountCodeNode/1" },
					userErrors: [],
				},
			},
		}));
		await createDiscount(
			ctx,
			{
				storeId,
				method: "CODE",
				type: "AMOUNT_OFF_ORDER",
				title: "Save 10",
				code: "SAVE10",
				percentage: 10,
				startsAt: "2026-12-01T00:00:00Z",
			},
			{ fetchImpl },
		);
		const rows = await db.select().from(systemAuditLogs);
		expect(rows.map((row) => [row.action, row.resourceType])).toEqual([
			["shoptify.discount.create", "shoptify_discount"],
		]);
	});
});

describe("discount writes", () => {
	test("creates a percentage code discount with all-customers eligibility", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({
				data: {
					discountCodeBasicCreate: {
						codeDiscountNode: { id: "gid://shopify/DiscountCodeNode/1" },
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
				method: "CODE",
				type: "AMOUNT_OFF_ORDER",
				title: "Save 10",
				code: "SAVE10",
				percentage: 10,
				startsAt: "2026-12-01T00:00:00Z",
				usageLimit: 100,
				tags: ["promo"],
			},
			{ fetchImpl },
		);
		const input = seen.bodies[0]?.variables?.input as any;
		expect(input.code).toBe("SAVE10");
		expect(input.customerGets.value).toEqual({ percentage: 0.1 });
		expect(input.customerGets.items).toEqual({ all: true });
		expect(input.context).toEqual({ all: "ALL" });
		expect(input.usageLimit).toBe(100);
		expect(input.tags).toEqual(["promo"]);
		expect(seen.bodies[0]?.query).toContain("discountCodeBasicCreate");
	});

	test("creates an automatic free-shipping discount with its destination and rate", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({
				data: {
					discountAutomaticFreeShippingCreate: {
						automaticDiscountNode: { id: "gid://shopify/DiscountAutomaticNode/3" },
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
				minimum: { kind: "QUANTITY", quantity: 3 },
				destination: {
					all: true,
					maximumRate: 100,
					oneTimePurchase: true,
					subscription: false,
				},
			},
			{ fetchImpl },
		);
		const input = seen.bodies[0]?.variables?.input as any;
		expect(input.code).toBeUndefined();
		expect(input.usageLimit).toBeUndefined();
		expect(input.destination).toEqual({ all: true });
		expect(input.maximumShippingPrice).toBe("1.00");
		expect(input.minimumRequirement).toEqual({
			quantity: { greaterThanOrEqualToQuantity: "3" },
		});
		expect(input.appliesOnOneTimePurchase).toBe(true);
		expect(input.appliesOnSubscription).toBe(false);
	});

	test("creates a Buy X get Y discount with its buy and get sides", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({
				data: {
					discountCodeBxgyCreate: {
						codeDiscountNode: { id: "gid://shopify/DiscountCodeNode/4" },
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
				method: "CODE",
				type: "BUY_X_GET_Y",
				title: "Buy 3 save 30",
				code: "BXGY30",
				startsAt: "2026-12-01T00:00:00Z",
				customerBuys: {
					quantity: 3,
					oneTimePurchase: true,
					items: { all: false, productIds: ["gid://shopify/Product/1"] },
				},
				customerGets: {
					quantity: 1,
					percentage: 30,
					items: { all: false, productIds: ["gid://shopify/Product/2"] },
				},
				usesPerOrderLimit: 2,
			},
			{ fetchImpl },
		);
		const input = seen.bodies[0]?.variables?.input as any;
		expect(input.customerBuys.value).toEqual({ quantity: "3" });
		expect(input.customerBuys.items.products.productsToAdd).toEqual([
			"gid://shopify/Product/1",
		]);
		expect(input.customerGets.value).toEqual({
			discountOnQuantity: { quantity: "1", effect: { percentage: 0.3 } },
		});
		expect(input.usesPerOrderLimit).toBe(2);
		expect(seen.bodies[0]?.query).toContain("discountCodeBxgyCreate");
	});

	test("updates selections by sending add and remove deltas", async () => {
		const { db, ctx, storeId, config } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			(body) => {
				if (body.query?.includes("query DiscountNode")) {
					return {
						data: {
							discountNode: discountNode("gid://shopify/DiscountCodeNode/1", codeBasic),
						},
					};
				}
				return {
					data: {
						discountCodeBasicUpdate: {
							codeDiscountNode: { id: "gid://shopify/DiscountCodeNode/1" },
							userErrors: [],
						},
					},
				};
			},
			seen,
		);
		await updateDiscount(
			ctx,
			{
				storeId,
				id: "gid://shopify/DiscountCodeNode/1",
				method: "CODE",
				type: "AMOUNT_OFF_PRODUCTS",
				title: "Save 10",
				startsAt: "2026-12-01T00:00:00Z",
				percentage: 10,
				eligibility: { all: false, segmentIds: [], customerIds: [] },
				items: {
					all: false,
					productIds: ["gid://shopify/Product/2"],
					variantIds: [],
					collectionIds: [],
				},
			},
			{ fetchImpl },
		);
		const input = seen.bodies.at(-1)?.variables?.input as any;
		expect(input.context.customerSegments.remove).toEqual([
			"gid://shopify/Segment/1",
		]);
		expect(input.customerGets.items.products.productsToAdd).toEqual([
			"gid://shopify/Product/2",
		]);
		expect(input.customerGets.items.products.productsToRemove).toEqual([
			"gid://shopify/Product/1",
		]);
	});

	test("refuses changing the method or type of an existing discount", async () => {
		const { ctx, storeId } = await setup();
		const fetchImpl = transport(() => ({
			data: {
				discountNode: discountNode("gid://shopify/DiscountCodeNode/1", codeBasic),
			},
		}));
		await expect(
			updateDiscount(
				ctx,
				{
					storeId,
					id: "gid://shopify/DiscountCodeNode/1",
					method: "AUTOMATIC",
					type: "BUY_X_GET_Y",
					title: "Nope",
					startsAt: "2026-12-01T00:00:00Z",
				},
				{ fetchImpl },
			),
		).rejects.toMatchObject({ code: "CONFLICT" });
	});

	test("duplicates a code discount with a fresh code and refuses app or expired records", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			(body) => {
				if (body.query?.includes("CheckCode")) {
					return { data: { codeDiscountNodeByCode: null } };
				}
				if (body.query?.includes("query DiscountNode")) {
					return {
						data: {
							discountNode: discountNode("gid://shopify/DiscountCodeNode/1", codeBasic),
						},
					};
				}
				return {
					data: {
						discountCodeBasicCreate: {
							codeDiscountNode: { id: "gid://shopify/DiscountCodeNode/9" },
							userErrors: [],
						},
					},
				};
			},
			seen,
		);
		await duplicateDiscount(
			ctx,
			{ storeId, id: "gid://shopify/DiscountCodeNode/1" },
			{ fetchImpl },
		);
		const create = seen.bodies.find((body) =>
			body.query?.includes("discountCodeBasicCreate"),
		);
		expect((create?.variables?.input as any).code).toBe("SAVE10-COPY");

		const appFetch = transport(() => ({
			data: {
				discountNode: discountNode("gid://shopify/DiscountNode/app", {
					__typename: "DiscountCodeApp",
					title: "App",
					status: "ACTIVE",
				}),
			},
		}));
		await expect(
			duplicateDiscount(
				ctx,
				{ storeId, id: "gid://shopify/DiscountNode/app" },
				{ fetchImpl: appFetch },
			),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});

	test("guards state changes for expired discounts", async () => {
		const { ctx, storeId } = await setup();
		const fetchImpl = transport(() => ({
			data: {
				discountNode: discountNode(
					"gid://shopify/DiscountAutomaticNode/2",
					automaticBasic,
				),
			},
		}));
		await expect(
			deactivateDiscount(
				ctx,
				{ storeId, id: "gid://shopify/DiscountAutomaticNode/2" },
				{ fetchImpl },
			),
		).rejects.toMatchObject({ code: "CONFLICT" });
		await expect(
			deleteDiscount(
				ctx,
				{ storeId, id: "gid://shopify/DiscountAutomaticNode/2" },
				{ fetchImpl },
			),
		).rejects.toMatchObject({ code: "CONFLICT" });
	});

	test("activates a discount and writes one audit row", async () => {
		const { db, ctx, storeId } = await setup();
		const fetchImpl = transport((body) => {
			if (body.query?.includes("query DiscountNode")) {
				return {
					data: {
						discountNode: discountNode("gid://shopify/DiscountCodeNode/1", codeBasic),
					},
				};
			}
			return { data: { discountCodeActivate: { userErrors: [] } } };
		});
		expect(
			await activateDiscount(
				ctx,
				{ storeId, id: "gid://shopify/DiscountCodeNode/1" },
				{ fetchImpl },
			),
		).toBe(true);
		expect(
			(await db.select().from(systemAuditLogs)).map((row) => row.action),
		).toEqual(["shoptify.discount.activate"]);
	});
});

describe("discount codes", () => {
	test("lists a code discount's codes", async () => {
		const { db, storeId, config } = await setup();
		const page = await listDiscountCodes(
			{
				db,
				config,
				fetchImpl: transport(() => ({
					data: {
						discountNode: discountNode(
							"gid://shopify/DiscountCodeNode/1",
							codeBasic,
						),
					},
				})),
			},
			{ storeId, discountId: "gid://shopify/DiscountCodeNode/1" },
		);
		expect(page.nodes).toEqual([
			{
				id: "gid://shopify/DiscountRedeemCode/1",
				code: "SAVE10",
				usageCount: 4,
				createdAt: "2026-11-01T00:00:00Z",
			},
		]);
		expect(page.totalCount).toBe(1);
	});

	test("adds codes in bulk and reads the creation status", async () => {
		const { db, ctx, storeId, config } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			(body) => {
				if (body.query?.includes("discountRedeemCodeBulkAdd")) {
					return {
						data: {
							discountRedeemCodeBulkAdd: {
								bulkCreation: { id: "gid://shopify/DiscountRedeemCodeBulkCreation/1" },
								userErrors: [],
							},
						},
					};
				}
				return {
					data: {
						discountRedeemCodeBulkCreation: {
							id: "gid://shopify/DiscountRedeemCodeBulkCreation/1",
							done: true,
							importedCount: 1,
							failedCount: 1,
							codes: {
								nodes: [
									{ code: "A", errors: [] },
									{ code: "B", errors: [{ field: "code", message: "Taken" }] },
								],
							},
						},
					},
				};
			},
			seen,
		);
		const id = await addDiscountCodes(
			ctx,
			{
				storeId,
				discountId: "gid://shopify/DiscountCodeNode/1",
				codes: ["A", "B"],
			},
			{ fetchImpl },
		);
		expect(id).toBe("gid://shopify/DiscountRedeemCodeBulkCreation/1");
		expect((seen.bodies[0]?.variables?.codes as any[])[1]).toEqual({ code: "B" });
		const status = await discountCodeBulkStatus(
			{ db, config, fetchImpl },
			{ storeId, id },
		);
		expect(status.importedCount).toBe(1);
		expect(status.failedCount).toBe(1);
		expect(status.codes[1]?.errors[0]).toContain("Taken");
	});

	test("deletes code ids through the redeem-code mutation", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({
				data: {
					discountCodeRedeemCodeBulkDelete: {
						job: { id: "gid://shopify/Job/5" },
						userErrors: [],
					},
				},
			}),
			seen,
		);
		const job = await deleteDiscountCodes(
			ctx,
			{
				storeId,
				discountId: "gid://shopify/DiscountCodeNode/1",
				codeIds: ["gid://shopify/DiscountRedeemCode/1"],
			},
			{ fetchImpl },
		);
		expect(job).toBe("gid://shopify/Job/5");
		expect(seen.bodies[0]?.variables?.ids).toEqual([
			"gid://shopify/DiscountRedeemCode/1",
		]);
	});
});

describe("discount bulk actions", () => {
	test("splits a mixed selection and reports per-id results", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			(body) => {
				if (body.query?.includes("query DiscountNode")) {
					const id = String(body.variables?.id);
					return {
						data: {
							discountNode: discountNode(
								id,
								id.includes("Code") ? codeBasic : automaticBxgy,
							),
						},
					};
				}
				if (body.query?.includes("discountCodeBulkDeactivate")) {
					return {
						data: {
							discountCodeBulkDeactivate: {
								job: { id: "gid://shopify/Job/1" },
								userErrors: [],
							},
						},
					};
				}
				return {
					data: { discountAutomaticDeactivate: { userErrors: [] } },
				};
			},
			seen,
		);
		const outcome = await bulkDiscounts(
			ctx,
			{
				storeId,
				ids: [
					"gid://shopify/DiscountCodeNode/1",
					"gid://shopify/DiscountAutomaticNode/2",
				],
				action: "DEACTIVATE",
			},
			{ fetchImpl },
		);
		expect(outcome.jobId).toBe("gid://shopify/Job/1");
		expect(outcome.results.every((result) => result.ok)).toBe(true);
		expect(
			seen.bodies.some((body) => body.query?.includes("discountCodeBulkDeactivate")),
		).toBe(true);
	});

	test("bulk tags a selection and reports the compacted job", async () => {
		const { ctx, storeId } = await setup();
		const fetchImpl = transport(() => ({
			data: {
				discountBulkTagsAdd: {
					job: { id: "gid://shopify/Job/2" },
					userErrors: [],
				},
			},
		}));
		expect(
			await tagDiscounts(
				ctx,
				{
					storeId,
					ids: ["gid://shopify/DiscountCodeNode/1"],
					tags: ["winter"],
					mode: "ADD",
				},
				{ fetchImpl },
			),
		).toBe("gid://shopify/Job/2");
	});

	test("reads a job's done state", async () => {
		const { db, storeId, config } = await setup();
		const status = await discountJobStatus(
			{
				db,
				config,
				fetchImpl: transport(() => ({
					data: { job: { id: "gid://shopify/Job/2", done: true } },
				})),
			},
			{ storeId, id: "gid://shopify/Job/2" },
		);
		expect(status).toEqual({ id: "gid://shopify/Job/2", done: true });
	});
});
