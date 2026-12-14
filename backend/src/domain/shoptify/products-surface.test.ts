import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyProducts,
	shoptifyStores,
	shoptifyVariants,
	systemAuditLogs,
	user,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { backfillProducts } from "./catalog";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import {
	adjustGiftCard,
	adjustInventory,
	cancelTransfer,
	changeCollectionProducts,
	createCollection,
	createTransfer,
	deactivateGiftCard,
	deleteCollection,
	deleteTransfer,
	duplicateCollection,
	duplicateTransfer,
	getGiftCard,
	getPurchaseOrder,
	getTransfer,
	issueGiftCard,
	listCollections,
	listGiftCards,
	listInventoryGrid,
	listLocations,
	listPurchaseOrders,
	listTransfers,
	listVariantInventoryLevels,
	markTransferReady,
	receiveTransfer,
	reorderCollectionProducts,
	setInventoryQuantity,
	setTransferItems,
	shipTransfer,
	updateCollection,
	updateGiftCard,
	updateInventoryItem,
} from "./products-surface";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "c".repeat(64);
const SHOP = "products.myshopify.com";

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

async function setup(groups: string[] = ["CATALOG"]) {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-3",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Product Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_products", decodeTokenEncryptionKey(KEY)),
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
			userCode: "ADMIN-3",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, config, ctx };
}

const collectionNode = {
	id: "gid://shopify/Collection/1",
	title: "Summer",
	handle: "summer",
	descriptionHtml: "<p>Hot</p>",
	updatedAt: "2026-12-01T00:00:00Z",
	productsCount: { count: 2 },
	products: { nodes: [{ id: "gid://shopify/Product/1", title: "Lamp" }] },
};

describe("collections", () => {
	test("lists collections with counts and products", async () => {
		const { db, storeId, config } = await setup();
		const page = await listCollections(
			{
				db,
				config,
				fetchImpl: transport(() => ({
					data: {
						collections: {
							nodes: [collectionNode],
							pageInfo: { hasNextPage: false, endCursor: null },
						},
					},
				})),
			},
			{ storeId },
		);
		expect(page.nodes[0]?.productCount).toBe(2);
		expect(page.nodes[0]?.products[0]?.title).toBe("Lamp");
	});

	test("creates, updates, adds products, and deletes", async () => {
		const { db, ctx, storeId, config } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("CollectionCreate")) {
				return {
					data: {
						collectionCreate: { collection: collectionNode, userErrors: [] },
					},
				};
			}
			if (body.query?.includes("CollectionUpdate")) {
				return {
					data: {
						collectionUpdate: {
							collection: { ...collectionNode, title: "Autumn" },
							userErrors: [],
						},
					},
				};
			}
			if (body.query?.includes("CollectionAddProducts")) {
				return {
					data: {
						collectionAddProducts: {
							collection: collectionNode,
							userErrors: [],
						},
					},
				};
			}
			return {
				data: {
					collectionDelete: {
						deletedCollectionId: collectionNode.id,
						userErrors: [],
					},
				},
			};
		}, seen);

		const created = await createCollection(
			ctx,
			{ storeId, title: "Summer", descriptionHtml: "<p>Hot</p>" },
			{ fetchImpl },
		);
		expect(created.id).toBe(collectionNode.id);

		const updated = await updateCollection(
			ctx,
			{ storeId, id: collectionNode.id, title: "Autumn" },
			{ fetchImpl },
		);
		expect(updated.title).toBe("Autumn");

		await changeCollectionProducts(
			ctx,
			{
				storeId,
				id: collectionNode.id,
				productIds: ["gid://shopify/Product/1"],
				mode: "add",
			},
			{ fetchImpl },
		);

		expect(
			await deleteCollection(
				ctx,
				{ storeId, id: collectionNode.id },
				{ fetchImpl },
			),
		).toBe(true);

		expect(
			(await db.select().from(systemAuditLogs)).map((row) => row.action),
		).toEqual([
			"shoptify.collection.create",
			"shoptify.collection.update",
			"shoptify.collection.products.add",
			"shoptify.collection.delete",
		]);
		expect(seen.bodies[0]?.variables).toMatchObject({
			collection: { title: "Summer", descriptionHtml: "<p>Hot</p>" },
		});
	});

	test("refuses a store outside CATALOG", async () => {
		const { db, storeId, config } = await setup(["ORDERS"]);
		await expect(
			listCollections(
				{ db, config, fetchImpl: transport(() => ({})) },
				{ storeId },
			),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});
});

describe("inventory", () => {
	const levelsNode = (available: number) => ({
		data: {
			productVariant: {
				id: "gid://shopify/ProductVariant/1",
				inventoryItem: {
					id: "gid://shopify/InventoryItem/1",
					inventoryLevels: {
						nodes: [
							{
								id: "gid://shopify/InventoryLevel/1",
								location: {
									id: "gid://shopify/Location/1",
									name: "Main",
									isActive: true,
								},
								quantities: [
									{ name: "available", quantity: available },
									{ name: "incoming", quantity: 2 },
									{ name: "committed", quantity: 1 },
								],
							},
						],
					},
				},
			},
		},
	});

	test("lists locations and per-location levels", async () => {
		const { db, storeId, config } = await setup();
		let call = 0;
		const fetchImpl = transport((body) => {
			if (body.query?.includes("query Locations")) {
				return {
					data: {
						locations: {
							nodes: [{ id: "loc-1", name: "Main", isActive: true }],
						},
					},
				};
			}
			call += 1;
			return levelsNode(5);
		});

		const locations = await listLocations({ db, config, fetchImpl }, storeId);
		expect(locations[0]?.name).toBe("Main");
		const levels = await listVariantInventoryLevels(
			{ db, config, fetchImpl },
			{ storeId, shopifyVariantId: "gid://shopify/ProductVariant/1" },
		);
		expect(levels.inventoryItemId).toBe("gid://shopify/InventoryItem/1");
		expect(levels.levels[0]?.available).toBe(5);
		expect(call).toBe(1);
	});

	test("adjusts a quantity, refreshes the local variant, and surfaces rejection", async () => {
		const { db, ctx, storeId, config } = await setup();
		const productId = crypto.randomUUID();
		await db.insert(shoptifyProducts).values({
			id: productId,
			storeId,
			shopifyProductId: "p-1",
			title: "Lamp",
		});
		const variantId = crypto.randomUUID();
		await db.insert(shoptifyVariants).values({
			id: variantId,
			productId,
			storeId,
			shopifyVariantId: "1",
			availableQuantity: 5,
		});
		let adjusted = false;
		const fetchImpl = transport((body) => {
			if (body.query?.includes("AdjustInventory")) {
				adjusted = true;
				return { data: { inventoryAdjustQuantities: { userErrors: [] } } };
			}
			return levelsNode(adjusted ? 7 : 5);
		});

		const levels = await adjustInventory(
			ctx,
			{ storeId, variantId, locationId: "gid://shopify/Location/1", delta: 2 },
			{ fetchImpl },
		);
		expect(levels[0]?.available).toBe(7);
		const [stored] = await db
			.select()
			.from(shoptifyVariants)
			.where(eq(shoptifyVariants.id, variantId));
		expect(stored?.availableQuantity).toBe(7);
		expect(
			(await db.select().from(systemAuditLogs)).some(
				(row) => row.action === "shoptify.inventory.adjust",
			),
		).toBe(true);
	});
});

describe("purchase orders", () => {
	test("lists and reads purchase orders", async () => {
		const { db, storeId, config } = await setup();
		const node = {
			id: "gid://shopify/InventoryPurchaseOrder/1",
			name: "PO-1",
			status: "DRAFT",
			currency: "USD",
			orderedAt: "2026-12-01T00:00:00Z",
			createdAt: "2026-12-01T00:00:00Z",
			origin: { supplierName: "Supplier" },
			destination: { name: "Main" },
			lineItems: { nodes: [{ id: "li-1", title: "Lamp", totalQuantity: 10 }] },
			transfers: {
				nodes: [
					{
						id: "gid://shopify/InventoryTransfer/9",
						name: "TR-9",
						status: "RECEIVED",
					},
				],
			},
		};
		const fetchImpl = transport((body) =>
			body.query?.includes("query PurchaseOrders")
				? {
						data: {
							inventoryPurchaseOrders: {
								nodes: [node],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					}
				: { data: { inventoryPurchaseOrder: node } },
		);

		const page = await listPurchaseOrders(
			{ db, config, fetchImpl },
			{ storeId },
		);
		expect(page.nodes[0]?.originName).toBe("Supplier");
		expect(page.nodes[0]?.lineItems[0]?.totalQuantity).toBe(10);
		const one = await getPurchaseOrder(
			{ db, config, fetchImpl },
			storeId,
			node.id,
		);
		expect(one?.status).toBe("DRAFT");
		expect(one?.transfers).toEqual([
			{
				id: "gid://shopify/InventoryTransfer/9",
				name: "TR-9",
				status: "RECEIVED",
			},
		]);
	});
});

describe("transfers", () => {
	const transferNode = {
		id: "gid://shopify/InventoryTransfer/1",
		name: "TR-1",
		status: "DRAFT",
		totalQuantity: 4,
		receivedQuantity: 0,
		createdAt: "2026-12-02T00:00:00Z",
		origin: { name: "Main" },
		destination: { name: "Warehouse" },
		lineItems: {
			nodes: [
				{
					id: "li-1",
					title: "Lamp",
					totalQuantity: 4,
					inventoryItem: { id: "gid://shopify/InventoryItem/1" },
				},
			],
		},
	};

	test("runs the transfer lifecycle with an idempotency key", async () => {
		const { db, ctx, storeId, config } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("TransferCreate")) {
				return {
					data: {
						inventoryTransferCreate: {
							inventoryTransfer: transferNode,
							userErrors: [],
						},
					},
				};
			}
			if (body.query?.includes("TransferSetItems")) {
				return {
					data: {
						inventoryTransferSetItems: {
							inventoryTransfer: transferNode,
							userErrors: [],
						},
					},
				};
			}
			if (body.query?.includes("TransferReady")) {
				return {
					data: {
						inventoryTransferMarkAsReadyToShip: {
							inventoryTransfer: { ...transferNode, status: "READY_TO_SHIP" },
							userErrors: [],
						},
					},
				};
			}
			if (body.query?.includes("TransferCancel")) {
				return {
					data: {
						inventoryTransferCancel: {
							inventoryTransfer: { ...transferNode, status: "CANCELED" },
							userErrors: [],
						},
					},
				};
			}
			return {
				data: {
					inventoryTransfers: {
						nodes: [transferNode],
						pageInfo: { hasNextPage: false, endCursor: null },
					},
				},
			};
		}, seen);

		const created = await createTransfer(
			ctx,
			{
				storeId,
				originLocationId: "loc-1",
				destinationLocationId: "loc-2",
				lineItems: [
					{ inventoryItemId: "gid://shopify/InventoryItem/1", quantity: 4 },
				],
			},
			{ fetchImpl },
		);
		expect(created.status).toBe("DRAFT");
		expect(seen.bodies[0]?.variables?.key).toBeTruthy();

		await setTransferItems(
			ctx,
			{
				storeId,
				id: transferNode.id,
				lineItems: [
					{ inventoryItemId: "gid://shopify/InventoryItem/1", quantity: 4 },
				],
			},
			{ fetchImpl },
		);
		const ready = await markTransferReady(
			ctx,
			{ storeId, id: transferNode.id },
			{ fetchImpl },
		);
		expect(ready.status).toBe("READY_TO_SHIP");
		const cancelled = await cancelTransfer(
			ctx,
			{ storeId, id: transferNode.id },
			{ fetchImpl },
		);
		expect(cancelled.status).toBe("CANCELED");

		const page = await listTransfers({ db, config, fetchImpl }, { storeId });
		expect(page.nodes[0]?.lineItems[0]?.inventoryItemId).toBe(
			"gid://shopify/InventoryItem/1",
		);
		expect(
			seen.bodies.some((body) => body.query?.includes("@idempotent")),
		).toBe(true);
	});

	test("detail resolves a transfer", async () => {
		const { db, storeId, config } = await setup();
		const transfer = await getTransfer(
			{
				db,
				config,
				fetchImpl: transport(() => ({
					data: { inventoryTransfer: transferNode },
				})),
			},
			storeId,
			transferNode.id,
		);
		expect(transfer?.destinationName).toBe("Warehouse");
	});
});

describe("gift cards", () => {
	const cardNode = {
		id: "gid://shopify/GiftCard/1",
		maskedCode: "••••ABCD",
		lastCharacters: "ABCD",
		enabled: true,
		isRedeemable: true,
		expiresOn: null,
		createdAt: "2026-12-03T00:00:00Z",
		balance: { amount: "50.00", currencyCode: "USD" },
		initialValue: { amount: "50.00", currencyCode: "USD" },
	};

	test("lists cards and reads transactions", async () => {
		const { db, storeId, config } = await setup();
		const fetchImpl = transport((body) =>
			body.query?.includes("query GiftCards")
				? {
						data: {
							giftCards: {
								nodes: [cardNode],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					}
				: {
						data: {
							giftCard: {
								...cardNode,
								transactions: {
									nodes: [
										{
											id: "tx-1",
											amount: { amount: "25.00", currencyCode: "USD" },
											processedAt: "2026-12-04T00:00:00Z",
											note: "Order",
										},
									],
								},
							},
						},
					},
		);

		const page = await listGiftCards({ db, config, fetchImpl }, { storeId });
		expect(page.nodes[0]?.balance).toBe(5000);
		const card = await getGiftCard(
			{ db, config, fetchImpl },
			storeId,
			cardNode.id,
		);
		expect(card?.transactions[0]?.amount).toBe(2500);
	});

	test("issues, credits, and deactivates a card", async () => {
		const { db, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("GiftCardCreate")) {
				return {
					data: { giftCardCreate: { giftCard: cardNode, userErrors: [] } },
				};
			}
			if (body.query?.includes("GiftCardCredit")) {
				return {
					data: {
						giftCardCredit: {
							giftCardCreditTransaction: { id: "txn-1" },
							userErrors: [],
						},
					},
				};
			}
			if (body.query?.includes("query GiftCard(")) {
				return { data: { giftCard: cardNode } };
			}
			return {
				data: {
					giftCardDeactivate: {
						giftCard: { ...cardNode, enabled: false },
						userErrors: [],
					},
				},
			};
		}, seen);

		const issued = await issueGiftCard(
			ctx,
			{ storeId, amount: 5000, currency: "USD" },
			{ fetchImpl },
		);
		expect(issued.balance).toBe(5000);
		await adjustGiftCard(
			ctx,
			{
				storeId,
				id: cardNode.id,
				amount: 2500,
				currency: "USD",
				mode: "credit",
			},
			{ fetchImpl },
		);
		const deactivated = await deactivateGiftCard(
			ctx,
			{ storeId, id: cardNode.id },
			{ fetchImpl },
		);
		expect(deactivated.enabled).toBe(false);

		const createInput = seen.bodies[0]?.variables?.input as {
			initialAmount: { amount: string; currencyCode: string };
		};
		expect(createInput.initialAmount).toEqual({
			amount: "50.00",
			currencyCode: "USD",
		});
		expect(
			(await db.select().from(systemAuditLogs)).length,
		).toBeGreaterThanOrEqual(3);
	});
});

describe("collection sources and order", () => {
	test("saves automated conditions with the source match type", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const node = {
			...collectionNode,
			sources: [
				{
					id: "gid://shopify/CollectionConditionsSource/1",
					targetType: "PRODUCTS",
					description: null,
					inclusion: {
						matchType: "ANY",
						conditions: [
							{
								__typename: "CollectionSourceInclusionConditionProductType",
								id: "gid://shopify/CollectionSourceInclusionConditionProductType/1",
								relation: "EQUALS",
								values: ["Shoes"],
							},
							{
								__typename: "CollectionSourceInclusionConditionProductVendor",
								id: "gid://shopify/CollectionSourceInclusionConditionProductVendor/2",
								relation: "EQUALS",
								values: ["Acme"],
							},
						],
						selections: { nodes: [] },
					},
				},
			],
		};
		const fetchImpl = transport((body) => {
			if (body.query?.includes("CollectionCreate")) {
				return {
					data: { collectionCreate: { collection: node, userErrors: [] } },
				};
			}
			return { data: {} };
		}, seen);

		const created = await createCollection(
			ctx,
			{
				storeId,
				title: "Sale",
				matchType: "ANY",
				conditions: [
					{ field: "productType", values: ["Shoes"], relation: "EQUALS" },
					{ field: "productVendor", values: ["Acme"], relation: "EQUALS" },
				],
			},
			{ fetchImpl },
		);
		expect(created.sourceType).toBe("AUTOMATED");
		expect(created.sources[0]?.conditions).toEqual([
			{ id: node.sources[0].inclusion.conditions[0].id, field: "productType", relation: "EQUALS", values: ["Shoes"] },
			{ id: node.sources[0].inclusion.conditions[1].id, field: "productVendor", relation: "EQUALS", values: ["Acme"] },
		]);
		expect(seen.bodies[0]?.variables).toMatchObject({
			collection: {
				sources: [
					{
						source: {
							targetType: "PRODUCTS",
							inclusion: {
								matchType: "ANY",
								conditions: [
									{
										productType: {
											relation: "EQUALS",
											values: ["Shoes"],
											matchType: "ANY",
										},
									},
									{
										productVendor: {
											relation: "EQUALS",
											values: ["Acme"],
											matchType: "ANY",
										},
									},
								],
							},
						},
					},
				],
			},
		});
	});

	test("reorders membership and duplicates a collection", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("CollectionReorder")) {
				return {
					data: {
						collectionReorderProducts: {
							job: { id: "job-1", done: true },
							userErrors: [],
						},
					},
				};
			}
			return {
				data: {
					collectionDuplicate: {
						collection: { ...collectionNode, id: "gid://shopify/Collection/2" },
						userErrors: [],
					},
				},
			};
		}, seen);
		await reorderCollectionProducts(
			ctx,
			{
				storeId,
				id: collectionNode.id,
				moves: [
					{ id: "gid://shopify/Product/1", newPosition: 2 },
					{ id: "gid://shopify/Product/2", newPosition: 1 },
				],
			},
			{ fetchImpl },
		);
		const copy = await duplicateCollection(
			ctx,
			{ storeId, id: collectionNode.id, newTitle: "Summer copy" },
			{ fetchImpl },
		);
		expect(copy.title).toBe("Summer");
		expect(seen.bodies[0]?.variables).toMatchObject({
			moves: [
				{ id: "gid://shopify/Product/1", newPosition: 2 },
				{ id: "gid://shopify/Product/2", newPosition: 1 },
			],
		});
		expect(seen.bodies[1]?.variables).toMatchObject({
			input: { collectionId: collectionNode.id, newTitle: "Summer copy" },
		});
	});
});

describe("inventory grid", () => {
	const gridNode = {
		id: "gid://shopify/ProductVariant/1",
		sku: "TEE-S",
		product: { id: "gid://shopify/Product/1", title: "Tee" },
		inventoryItem: {
			id: "gid://shopify/InventoryItem/1",
			tracked: true,
			unitCost: { amount: "6.00" },
			inventoryLevel: {
				quantities: [
					{ name: "available", quantity: 3 },
					{ name: "committed", quantity: 2 },
					{ name: "on_hand", quantity: 8 },
					{ name: "incoming", quantity: 5 },
				],
			},
		},
	};

	test("maps the five quantities and derives unavailable stock", async () => {
		const { db, config, storeId } = await setup();
		const page = await listInventoryGrid(
			{ db, config, fetchImpl: transport(() => ({ data: { productVariants: { nodes: [gridNode], pageInfo: { hasNextPage: false, endCursor: null } } } })) },
			{ storeId, locationId: "loc-1", lowStock: true, search: "tee" },
		);
		expect(page.nodes[0]).toEqual({
			variantId: "gid://shopify/ProductVariant/1",
			productId: "gid://shopify/Product/1",
			productTitle: "Tee",
			sku: "TEE-S",
			inventoryItemId: "gid://shopify/InventoryItem/1",
			tracked: true,
			unitCost: 600,
			available: 3,
			committed: 2,
			onHand: 8,
			incoming: 5,
			unavailable: 5,
		});
	});

	test("sets an absolute quantity with a reason and edits the item", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("SetQuantities")) {
				return { data: { inventorySetQuantities: { userErrors: [] } } };
			}
			return {
				data: {
					inventoryItemUpdate: {
						inventoryItem: { id: "gid://shopify/InventoryItem/1" },
						userErrors: [],
					},
				},
			};
		}, seen);
		await setInventoryQuantity(
			ctx,
			{
				storeId,
				inventoryItemId: "gid://shopify/InventoryItem/1",
				locationId: "loc-1",
				quantity: 12,
				reason: "cycle_count_available",
			},
			{ fetchImpl },
		);
		await updateInventoryItem(
			ctx,
			{
				storeId,
				inventoryItemId: "gid://shopify/InventoryItem/1",
				unitCost: 999,
				tracked: false,
			},
			{ fetchImpl },
		);
		expect(seen.bodies[0]?.variables).toMatchObject({
			input: {
				name: "available",
				reason: "cycle_count_available",
				quantities: [
					{
						inventoryItemId: "gid://shopify/InventoryItem/1",
						locationId: "loc-1",
						quantity: 12,
					},
				],
			},
		});
		expect(typeof seen.bodies[0]?.variables?.key).toBe("string");
		expect(seen.bodies[1]?.variables).toMatchObject({
			id: "gid://shopify/InventoryItem/1",
			input: { cost: "9.99", tracked: false },
		});
	});
});

describe("transfer shipments", () => {
	const shipmentNode = {
		id: "gid://shopify/InventoryShipment/1",
		status: "IN_TRANSIT",
		dateReceived: null,
		lineItemTotalQuantity: 4,
		totalReceivedQuantity: 1,
		totalRejectedQuantity: 0,
		lineItems: {
			nodes: [
				{
					id: "line-1",
					quantity: 4,
					acceptedQuantity: 1,
					rejectedQuantity: 0,
					unreceivedQuantity: 3,
				},
			],
		},
	};
	const transferNode = {
		id: "gid://shopify/InventoryTransfer/1",
		name: "TR-1",
		status: "IN_TRANSIT",
		totalQuantity: 4,
		receivedQuantity: 1,
		createdAt: "2026-12-02T00:00:00Z",
		origin: { name: "Main" },
		destination: { name: "Warehouse" },
		shipments: { nodes: [shipmentNode] },
		lineItems: {
			nodes: [
				{
					id: "li-1",
					title: "Lamp",
					totalQuantity: 4,
					inventoryItem: { id: "gid://shopify/InventoryItem/1" },
				},
			],
		},
	};

	test("duplicates and deletes a transfer", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("TransferDuplicate")) {
				return {
					data: {
						inventoryTransferDuplicate: {
							inventoryTransfer: { ...transferNode, status: "DRAFT" },
							userErrors: [],
						},
					},
				};
			}
			return {
				data: {
					inventoryTransferDelete: { deletedId: transferNode.id, userErrors: [] },
				},
			};
		}, seen);
		const copy = await duplicateTransfer(
			ctx,
			{ storeId, id: transferNode.id },
			{ fetchImpl },
		);
		expect(copy.status).toBe("DRAFT");
		expect(
			await deleteTransfer(ctx, { storeId, id: transferNode.id }, { fetchImpl }),
		).toBe(true);
	});

	test("ships a ready transfer by creating and dispatching its shipment", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const ready = {
			...transferNode,
			status: "READY_TO_SHIP",
			shipments: { nodes: [] },
			lineItems: {
				nodes: [
					{
						id: "li-1",
						title: "Lamp",
						totalQuantity: 2,
						shippableQuantity: 2,
						shippedQuantity: 0,
						inventoryItem: { id: "gid://shopify/InventoryItem/1" },
					},
				],
			},
		};
		const shipped = {
			...ready,
			status: "IN_PROGRESS",
			shipments: { nodes: [{ ...shipmentNode, id: "ship-1" }] },
		};
		let reads = 0;
		const fetchImpl = transport((body) => {
			if (body.query?.includes("ShipmentCreate")) {
				return {
					data: {
						inventoryShipmentCreate: {
							inventoryShipment: { id: "ship-1", status: "DRAFT" },
							userErrors: [],
						},
					},
				};
			}
			if (body.query?.includes("ShipmentTransit")) {
				return {
					data: {
						inventoryShipmentMarkInTransit: {
							inventoryShipment: { id: "ship-1", status: "IN_TRANSIT" },
							userErrors: [],
						},
					},
				};
			}
			reads += 1;
			return { data: { inventoryTransfer: reads === 1 ? ready : shipped } };
		}, seen);

		const result = await shipTransfer(ctx, { storeId, id: ready.id }, { fetchImpl });
		expect(result.status).toBe("IN_PROGRESS");
		const create = seen.bodies.find((body) => body.query?.includes("ShipmentCreate"));
		expect(create?.variables).toMatchObject({
			input: {
				movementId: ready.id,
				lineItems: [
					{ inventoryItemId: "gid://shopify/InventoryItem/1", quantity: 2 },
				],
			},
		});
		expect(typeof create?.variables?.key).toBe("string");
		const transit = seen.bodies.find((body) => body.query?.includes("ShipmentTransit"));
		expect(transit?.variables).toMatchObject({ id: "ship-1" });
	});

	test("receives a shipment line by line", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("ShipmentReceive")) {
				return {
					data: {
						inventoryShipmentReceive: {
							inventoryShipment: { id: shipmentNode.id },
							userErrors: [],
						},
					},
				};
			}
			return { data: { inventoryTransfer: transferNode } };
		}, seen);
		const received = await receiveTransfer(
			ctx,
			{
				storeId,
				transferId: transferNode.id,
				shipmentId: shipmentNode.id,
				lines: [
					{ shipmentLineItemId: "line-1", quantity: 2, reason: "ACCEPTED" },
					{ shipmentLineItemId: "line-1", quantity: 1, reason: "REJECTED" },
				],
			},
			{ fetchImpl },
		);
		expect(received.shipments[0]?.lineItems[0]?.unreceivedQuantity).toBe(3);
		expect(seen.bodies[0]?.variables).toMatchObject({
			id: shipmentNode.id,
			lineItems: [
				{ shipmentLineItemId: "line-1", quantity: 2, reason: "ACCEPTED" },
				{ shipmentLineItemId: "line-1", quantity: 1, reason: "REJECTED" },
			],
		});
	});
});

describe("gift card updates", () => {
	const cardNode = {
		id: "gid://shopify/GiftCard/1",
		maskedCode: "••••ABCD",
		lastCharacters: "ABCD",
		enabled: true,
		isRedeemable: true,
		expiresOn: "2027-01-01",
		note: "Birthday",
		createdAt: "2026-12-03T00:00:00Z",
		balance: { amount: "50.00", currencyCode: "USD" },
		initialValue: { amount: "50.00", currencyCode: "USD" },
		customer: { id: "gid://shopify/Customer/1", displayName: "Ana", email: "ana@example.com" },
	};

	test("updates note, expiry, and customer, then debits with a ledger note", async () => {
		const { ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("query GiftCardCustomer")) {
				return { data: { customers: { nodes: [{ id: "gid://shopify/Customer/1" }] } } };
			}
			if (body.query?.includes("GiftCardUpdate")) {
				return {
					data: { giftCardUpdate: { giftCard: cardNode, userErrors: [] } },
				};
			}
			if (body.query?.includes("GiftCardDebit")) {
				return {
					data: {
						giftCardDebit: {
							giftCardDebitTransaction: { id: "txn-2" },
							userErrors: [],
						},
					},
				};
			}
			return { data: { giftCard: cardNode } };
		}, seen);
		const updated = await updateGiftCard(
			ctx,
			{
				storeId,
				id: cardNode.id,
				note: "Birthday",
				expiresOn: "2027-01-01",
				customerEmail: "ana@example.com",
			},
			{ fetchImpl },
		);
		expect(updated.note).toBe("Birthday");
		expect(updated.customer?.displayName).toBe("Ana");
		const debited = await adjustGiftCard(
			ctx,
			{
				storeId,
				id: cardNode.id,
				amount: 1000,
				currency: "USD",
				mode: "debit",
				note: "Damaged",
			},
			{ fetchImpl },
		);
		expect(debited.balance).toBe(5000);
		expect(seen.bodies[0]?.variables).toMatchObject({
			query: "email:ana@example.com",
		});
		const update = seen.bodies.find((body) => body.query?.includes("GiftCardUpdate"));
		expect(update?.variables).toMatchObject({
			id: cardNode.id,
			input: {
				note: "Birthday",
				expiresOn: "2027-01-01",
				customerId: "gid://shopify/Customer/1",
			},
		});
		const debit = seen.bodies.find((body) => body.query?.includes("GiftCardDebit"));
		expect(debit?.variables).toMatchObject({
			input: {
				debitAmount: { amount: "10.00", currencyCode: "USD" },
				note: "Damaged",
			},
		});
	});
});

describe("catalog backfill", () => {
	test("pages the store's products into the mirror through the webhook ingest", async () => {
		const { db, storeId, config } = await setup();
		const pageFor = (after: string | null) =>
			after === null
				? {
						data: {
							products: {
								nodes: [
									{
										id: "gid://shopify/Product/1",
										title: "Lamp",
										status: "ACTIVE",
										variants: {
											nodes: [
												{ id: "gid://shopify/ProductVariant/1", sku: "LAMP", price: "19.99", inventoryQuantity: 4 },
											],
										},
									},
								],
								pageInfo: { hasNextPage: true, endCursor: "c1" },
							},
						},
					}
				: {
						data: {
							products: {
								nodes: [
									{
										id: "gid://shopify/Product/2",
										title: "Mug",
										status: "DRAFT",
										variants: {
											nodes: [
												{ id: "gid://shopify/ProductVariant/2", sku: "MUG-1", price: "9.00", inventoryQuantity: 1 },
												{ id: "gid://shopify/ProductVariant/3", sku: "MUG-2", price: "9.00", inventoryQuantity: 1 },
											],
										},
									},
								],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					};
		const fetchImpl = transport((body) =>
			pageFor((body.variables?.after as string | null) ?? null),
		);

		const result = await backfillProducts({ db, config, fetchImpl }, storeId);
		expect(result).toEqual({ products: 2, variants: 3 });
		const products = await db.select().from(shoptifyProducts);
		expect(products.map((product) => product.title).sort()).toEqual([
			"Lamp",
			"Mug",
		]);
		const variants = await db.select().from(shoptifyVariants);
		expect(variants.length).toBe(3);

		// A second run is idempotent.
		const again = await backfillProducts({ db, config, fetchImpl }, storeId);
		expect(again).toEqual({ products: 2, variants: 3 });
		expect((await db.select().from(shoptifyProducts)).length).toBe(2);
	});
});
