/**
 * Product management surfaces beyond the local catalog: collections,
 * inventory by location, purchase orders (read-only), inventory transfers, and
 * gift cards.
 *
 * Shopify stays authoritative; reads use the shared admin cache and writes go
 * through `adminWrite` (group assertion, cache invalidation, audit).
 */

import { eq } from "drizzle-orm";
import { shoptifyStores, shoptifyVariants } from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import {
	type AdminDeps,
	adminRead,
	adminWrite,
	clampShopifyPage,
	rejectUserErrors,
	type ShopifyUserError,
	type WriteDeps,
} from "./admin";
import { notifyCommerce } from "./notify";
import { toMinorUnits } from "./shapes";

interface PageInfo {
	hasNextPage?: boolean;
	endCursor?: string | null;
}

export interface ShopifyPage<T> {
	nodes: T[];
	hasNextPage: boolean;
	endCursor: string | null;
}

function pageOf<T>(
	nodes: T[] | undefined,
	pageInfo: PageInfo | undefined,
): ShopifyPage<T> {
	return {
		nodes: nodes ?? [],
		hasNextPage: pageInfo?.hasNextPage ?? false,
		endCursor: pageInfo?.endCursor ?? null,
	};
}

/* ------------------------------------------------------------------ */
/* Collections                                                         */
/* ------------------------------------------------------------------ */

export interface CollectionShape {
	id: string;
	title: string;
	handle: string;
	descriptionHtml: string | null;
	productCount: number;
	products: { id: string; title: string }[];
	updatedAt: string | null;
}

const COLLECTION_FIELDS = /* GraphQL */ `
	id
	title
	handle
	descriptionHtml
	updatedAt
	productsCount { count }
	products(first: 50) { nodes { id title } }
`;

const COLLECTION_LIST = /* GraphQL */ `
	query Collections($first: Int!, $after: String, $query: String) {
		collections(first: $first, after: $after, query: $query) {
			nodes { ${COLLECTION_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const COLLECTION_ONE = /* GraphQL */ `
	query Collection($id: ID!) { collection(id: $id) { ${COLLECTION_FIELDS} } }
`;

const COLLECTION_CREATE = /* GraphQL */ `
	mutation CollectionCreate($input: CollectionInput!) {
		collectionCreate(input: $input) {
			collection { ${COLLECTION_FIELDS} }
			userErrors { field message }
		}
	}
`;

const COLLECTION_UPDATE = /* GraphQL */ `
	mutation CollectionUpdate($id: ID!, $input: CollectionInput!) {
		collectionUpdate(id: $id, input: $input) {
			collection { ${COLLECTION_FIELDS} }
			userErrors { field message }
		}
	}
`;

const COLLECTION_DELETE = /* GraphQL */ `
	mutation CollectionDelete($input: CollectionDeleteInput!) {
		collectionDelete(input: $input) {
			deletedCollectionId
			userErrors { field message }
		}
	}
`;

const COLLECTION_ADD = /* GraphQL */ `
	mutation CollectionAddProducts($id: ID!, $productIds: [ID!]!) {
		collectionAddProducts(id: $id, productIds: $productIds) {
			collection { ${COLLECTION_FIELDS} }
			userErrors { field message }
		}
	}
`;

const COLLECTION_REMOVE = /* GraphQL */ `
	mutation CollectionRemoveProducts($id: ID!, $productIds: [ID!]!) {
		collectionRemoveProducts(id: $id, productIds: $productIds) {
			collection { ${COLLECTION_FIELDS} }
			userErrors { field message }
		}
	}
`;

interface RawCollection {
	id: string;
	title?: string;
	handle?: string;
	descriptionHtml?: string | null;
	updatedAt?: string;
	productsCount?: { count?: number };
	products?: { nodes?: { id?: string; title?: string }[] };
}

function toCollection(raw: RawCollection): CollectionShape {
	return {
		id: raw.id,
		title: raw.title ?? "",
		handle: raw.handle ?? "",
		descriptionHtml: raw.descriptionHtml ?? null,
		updatedAt: raw.updatedAt ?? null,
		productCount: raw.productsCount?.count ?? 0,
		products: (raw.products?.nodes ?? []).map((node) => ({
			id: node.id ?? "",
			title: node.title ?? "",
		})),
	};
}

export async function listCollections(
	deps: AdminDeps,
	input: {
		storeId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
	},
): Promise<ShopifyPage<CollectionShape>> {
	const data = await adminRead<{
		collections?: { nodes?: RawCollection[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		key: "collections",
		document: COLLECTION_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: input.search ?? null,
		},
	});
	const connection = data.collections;
	return pageOf(
		(connection?.nodes ?? []).map(toCollection),
		connection?.pageInfo,
	);
}

export async function getCollection(
	deps: AdminDeps,
	storeId: string,
	id: string,
): Promise<CollectionShape | null> {
	const data = await adminRead<{ collection?: RawCollection | null }>(deps, {
		storeId,
		group: "CATALOG",
		area: "catalog",
		key: "collection",
		document: COLLECTION_ONE,
		variables: { id },
	});
	return data.collection ? toCollection(data.collection) : null;
}

function collectionPayload(
	payload:
		| {
				collection?: RawCollection | null;
				userErrors?: ShopifyUserError[];
		  }
		| null
		| undefined,
	action: string,
): CollectionShape {
	rejectUserErrors(payload?.userErrors, action);
	if (!payload?.collection) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`${action}: Shopify returned no collection.`,
		);
	}
	return toCollection(payload.collection);
}

export interface CollectionInput {
	storeId: string;
	title: string;
	handle?: string | null;
	descriptionHtml?: string | null;
}

export async function createCollection(
	ctx: ViewerContext,
	input: CollectionInput,
	deps: WriteDeps = {},
): Promise<CollectionShape> {
	const data = await adminWrite<{
		collectionCreate?: {
			collection?: RawCollection | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: COLLECTION_CREATE,
		variables: {
			input: {
				title: input.title,
				handle: input.handle ?? null,
				descriptionHtml: input.descriptionHtml ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.collection.create",
			resourceType: "shoptify_collection",
			newData: { title: input.title, handle: input.handle ?? null },
		},
	});
	return collectionPayload(
		data.collectionCreate,
		"Could not create the collection",
	);
}

export async function updateCollection(
	ctx: ViewerContext,
	input: CollectionInput & { id: string },
	deps: WriteDeps = {},
): Promise<CollectionShape> {
	const data = await adminWrite<{
		collectionUpdate?: {
			collection?: RawCollection | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: COLLECTION_UPDATE,
		variables: {
			id: input.id,
			input: {
				title: input.title,
				handle: input.handle ?? null,
				descriptionHtml: input.descriptionHtml ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.collection.update",
			resourceType: "shoptify_collection",
			resourceId: input.id,
			newData: { title: input.title },
		},
	});
	return collectionPayload(
		data.collectionUpdate,
		"Could not update the collection",
	);
}

export async function deleteCollection(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		collectionDelete?: {
			deletedCollectionId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: COLLECTION_DELETE,
		variables: { input: { id: input.id } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.collection.delete",
			resourceType: "shoptify_collection",
			resourceId: input.id,
		},
	});
	rejectUserErrors(
		data.collectionDelete?.userErrors,
		"Could not delete the collection",
	);
	return Boolean(data.collectionDelete?.deletedCollectionId);
}

export async function changeCollectionProducts(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		productIds: readonly string[];
		mode: "add" | "remove";
	},
	deps: WriteDeps = {},
): Promise<CollectionShape> {
	const data = await adminWrite<{
		collectionAddProducts?: {
			collection?: RawCollection | null;
			userErrors?: ShopifyUserError[];
		};
		collectionRemoveProducts?: {
			collection?: RawCollection | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: input.mode === "add" ? COLLECTION_ADD : COLLECTION_REMOVE,
		variables: { id: input.id, productIds: [...input.productIds] },
		fetchImpl: deps.fetchImpl,
		audit: {
			action:
				input.mode === "add"
					? "shoptify.collection.products.add"
					: "shoptify.collection.products.remove",
			resourceType: "shoptify_collection",
			resourceId: input.id,
			newData: { productIds: [...input.productIds] },
		},
	});
	return collectionPayload(
		input.mode === "add"
			? data.collectionAddProducts
			: data.collectionRemoveProducts,
		"Could not change the collection products",
	);
}

/* ------------------------------------------------------------------ */
/* Inventory                                                           */
/* ------------------------------------------------------------------ */

export interface LocationShape {
	id: string;
	name: string;
	isActive: boolean;
}

const LOCATIONS = /* GraphQL */ `
	query Locations($first: Int!) {
		locations(first: $first) { nodes { id name isActive } }
	}
`;

const VARIANT_LEVELS = /* GraphQL */ `
	query VariantInventory($id: ID!) {
		productVariant(id: $id) {
			id
			inventoryItem {
				id
				inventoryLevels(first: 50) {
					nodes {
						id
						location { id name isActive }
						quantities(names: ["available", "incoming", "committed"]) {
							name
							quantity
						}
					}
				}
			}
		}
	}
`;

const ADJUST = /* GraphQL */ `
	mutation AdjustInventory($input: InventoryAdjustQuantitiesInput!) {
		inventoryAdjustQuantities(input: $input) {
			userErrors { field message }
		}
	}
`;

export async function listLocations(
	deps: AdminDeps,
	storeId: string,
): Promise<LocationShape[]> {
	const data = await adminRead<{
		locations?: { nodes?: LocationShape[] };
	}>(deps, {
		storeId,
		group: "CATALOG",
		area: "catalog",
		key: "locations",
		document: LOCATIONS,
		variables: { first: 50 },
	});
	return (data.locations?.nodes ?? []).map((node) => ({
		id: node.id,
		name: node.name,
		isActive: Boolean(node.isActive),
	}));
}

export interface InventoryLevelShape {
	id: string;
	locationId: string;
	locationName: string;
	available: number;
	incoming: number;
	committed: number;
}

interface RawVariantInventory {
	productVariant?: {
		id?: string;
		inventoryItem?: {
			id?: string;
			inventoryLevels?: {
				nodes?: {
					id: string;
					location?: { id?: string; name?: string };
					quantities?: { name?: string; quantity?: number }[];
				}[];
			};
		};
	} | null;
}

function levelsFrom(raw: RawVariantInventory): {
	inventoryItemId: string | null;
	levels: InventoryLevelShape[];
} {
	const item = raw.productVariant?.inventoryItem;
	const levels = (item?.inventoryLevels?.nodes ?? []).map((node) => {
		const quantity = (name: string) =>
			node.quantities?.find((entry) => entry.name === name)?.quantity ?? 0;
		return {
			id: node.id,
			locationId: node.location?.id ?? "",
			locationName: node.location?.name ?? "",
			available: quantity("available"),
			incoming: quantity("incoming"),
			committed: quantity("committed"),
		};
	});
	return { inventoryItemId: item?.id ?? null, levels };
}

export async function listVariantInventoryLevels(
	deps: AdminDeps,
	input: { storeId: string; shopifyVariantId: string },
): Promise<{ inventoryItemId: string | null; levels: InventoryLevelShape[] }> {
	const data = await adminRead<RawVariantInventory>(deps, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		key: "levels",
		document: VARIANT_LEVELS,
		variables: {
			id: input.shopifyVariantId.startsWith("gid://")
				? input.shopifyVariantId
				: `gid://shopify/ProductVariant/${input.shopifyVariantId}`,
		},
	});
	return levelsFrom(data);
}

const ADJUST_REASONS = [
	"correction",
	"cycle_count_available",
	"damaged",
	"movement_created",
	"movement_updated",
	"received",
	"quality_control",
	"shrinkage",
] as const;

export async function adjustInventory(
	ctx: ViewerContext,
	input: {
		storeId: string;
		variantId: string;
		locationId: string;
		delta: number;
		reason?: string | null;
	},
	deps: WriteDeps = {},
): Promise<InventoryLevelShape[]> {
	const [variant] = await ctx.db
		.select()
		.from(shoptifyVariants)
		.where(eq(shoptifyVariants.id, input.variantId))
		.limit(1);
	if (!variant) {
		throw new DomainError("NOT_FOUND", "Variant not found.");
	}
	const current = await listVariantInventoryLevels(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{ storeId: input.storeId, shopifyVariantId: variant.shopifyVariantId },
	);
	if (!current.inventoryItemId) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify does not track inventory for this variant.",
		);
	}
	const reason =
		input.reason && (ADJUST_REASONS as readonly string[]).includes(input.reason)
			? input.reason
			: "correction";

	const data = await adminWrite<{
		inventoryAdjustQuantities?: { userErrors?: ShopifyUserError[] };
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: ADJUST,
		variables: {
			input: {
				name: "available",
				reason,
				changes: [
					{
						delta: input.delta,
						inventoryItemId: current.inventoryItemId,
						locationId: input.locationId,
					},
				],
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.inventory.adjust",
			resourceType: "shoptify_variant",
			resourceId: input.variantId,
			newData: {
				delta: input.delta,
				locationId: input.locationId,
				reason,
			},
		},
	});
	rejectUserErrors(
		data.inventoryAdjustQuantities?.userErrors,
		"Could not adjust inventory",
	);

	// Refresh the local quantity from the authoritative levels.
	const refreshed = await listVariantInventoryLevels(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{ storeId: input.storeId, shopifyVariantId: variant.shopifyVariantId },
	);
	const available = refreshed.levels.reduce(
		(sum, level) => sum + level.available,
		0,
	);
	await ctx.db
		.update(shoptifyVariants)
		.set({ availableQuantity: available, updatedAt: new Date() })
		.where(eq(shoptifyVariants.id, variant.id));
	return refreshed.levels;
}

/* ------------------------------------------------------------------ */
/* Purchase orders (read-only in the pinned API version)               */
/* ------------------------------------------------------------------ */

export interface PurchaseOrderShape {
	id: string;
	name: string;
	status: string;
	currency: string;
	orderedAt: string | null;
	createdAt: string | null;
	originName: string | null;
	destinationName: string | null;
	lineItems: { id: string; title: string; totalQuantity: number }[];
}

const PO_FIELDS = /* GraphQL */ `
	id
	name
	status
	currency
	orderedAt
	createdAt
	origin { name }
	destination { name }
	lineItems(first: 50) {
		nodes { id title totalQuantity }
	}
`;

const PO_LIST = /* GraphQL */ `
	query PurchaseOrders($first: Int!, $after: String, $query: String) {
		inventoryPurchaseOrders(first: $first, after: $after, query: $query) {
			nodes { ${PO_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const PO_ONE = /* GraphQL */ `
	query PurchaseOrder($id: ID!) {
		inventoryPurchaseOrder(id: $id) { ${PO_FIELDS} }
	}
`;

interface RawPurchaseOrder {
	id: string;
	name?: string;
	status?: string;
	currency?: string;
	orderedAt?: string | null;
	createdAt?: string | null;
	origin?: { name?: string } | null;
	destination?: { name?: string } | null;
	lineItems?: {
		nodes?: { id: string; title?: string; totalQuantity?: number }[];
	};
}

function toPurchaseOrder(raw: RawPurchaseOrder): PurchaseOrderShape {
	return {
		id: raw.id,
		name: raw.name ?? "",
		status: raw.status ?? "",
		currency: raw.currency ?? "USD",
		orderedAt: raw.orderedAt ?? null,
		createdAt: raw.createdAt ?? null,
		originName: raw.origin?.name ?? null,
		destinationName: raw.destination?.name ?? null,
		lineItems: (raw.lineItems?.nodes ?? []).map((node) => ({
			id: node.id,
			title: node.title ?? "",
			totalQuantity: node.totalQuantity ?? 0,
		})),
	};
}

export async function listPurchaseOrders(
	deps: AdminDeps,
	input: {
		storeId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
	},
): Promise<ShopifyPage<PurchaseOrderShape>> {
	const data = await adminRead<{
		inventoryPurchaseOrders?: {
			nodes?: RawPurchaseOrder[];
			pageInfo?: PageInfo;
		};
	}>(deps, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		key: "purchase-orders",
		document: PO_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: input.search ?? null,
		},
	});
	const connection = data.inventoryPurchaseOrders;
	return pageOf(
		(connection?.nodes ?? []).map(toPurchaseOrder),
		connection?.pageInfo,
	);
}

export async function getPurchaseOrder(
	deps: AdminDeps,
	storeId: string,
	id: string,
): Promise<PurchaseOrderShape | null> {
	const data = await adminRead<{
		inventoryPurchaseOrder?: RawPurchaseOrder | null;
	}>(deps, {
		storeId,
		group: "CATALOG",
		area: "catalog",
		key: "purchase-order",
		document: PO_ONE,
		variables: { id },
	});
	return data.inventoryPurchaseOrder
		? toPurchaseOrder(data.inventoryPurchaseOrder)
		: null;
}

/* ------------------------------------------------------------------ */
/* Inventory transfers                                                 */
/* ------------------------------------------------------------------ */

export interface TransferShape {
	id: string;
	name: string;
	status: string;
	totalQuantity: number;
	receivedQuantity: number;
	createdAt: string | null;
	originName: string | null;
	destinationName: string | null;
	lineItems: {
		id: string;
		title: string;
		inventoryItemId: string | null;
		totalQuantity: number;
	}[];
}

const TRANSFER_FIELDS = /* GraphQL */ `
	id
	name
	status
	totalQuantity
	receivedQuantity
	createdAt
	origin { name }
	destination { name }
	lineItems(first: 50) {
		nodes { id title totalQuantity inventoryItem { id sku } }
	}
`;

const TRANSFER_LIST = /* GraphQL */ `
	query Transfers($first: Int!, $after: String) {
		inventoryTransfers(first: $first, after: $after) {
			nodes { ${TRANSFER_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const TRANSFER_ONE = /* GraphQL */ `
	query Transfer($id: ID!) { inventoryTransfer(id: $id) { ${TRANSFER_FIELDS} } }
`;

const TRANSFER_CREATE = /* GraphQL */ `
	mutation TransferCreate($input: InventoryTransferCreateInput!, $key: String!)
	@idempotent(key: $key) {
		inventoryTransferCreate(input: $input) {
			inventoryTransfer { ${TRANSFER_FIELDS} }
			userErrors { field message }
		}
	}
`;

const TRANSFER_SET_ITEMS = /* GraphQL */ `
	mutation TransferSetItems($input: InventoryTransferSetItemsInput!) {
		inventoryTransferSetItems(input: $input) {
			inventoryTransfer { ${TRANSFER_FIELDS} }
			userErrors { field message }
		}
	}
`;

const TRANSFER_EDIT = /* GraphQL */ `
	mutation TransferEdit($id: ID!, $input: InventoryTransferEditInput!) {
		inventoryTransferEdit(id: $id, input: $input) {
			inventoryTransfer { ${TRANSFER_FIELDS} }
			userErrors { field message }
		}
	}
`;

const TRANSFER_READY = /* GraphQL */ `
	mutation TransferReady($id: ID!) {
		inventoryTransferMarkAsReadyToShip(id: $id) {
			inventoryTransfer { ${TRANSFER_FIELDS} }
			userErrors { field message }
		}
	}
`;

const TRANSFER_CANCEL = /* GraphQL */ `
	mutation TransferCancel($id: ID!) {
		inventoryTransferCancel(id: $id) {
			inventoryTransfer { ${TRANSFER_FIELDS} }
			userErrors { field message }
		}
	}
`;

interface RawTransfer {
	id: string;
	name?: string;
	status?: string;
	totalQuantity?: number;
	receivedQuantity?: number;
	createdAt?: string | null;
	origin?: { name?: string } | null;
	destination?: { name?: string } | null;
	lineItems?: {
		nodes?: {
			id: string;
			title?: string;
			totalQuantity?: number;
			inventoryItem?: { id?: string } | null;
		}[];
	};
}

function toTransfer(raw: RawTransfer): TransferShape {
	return {
		id: raw.id,
		name: raw.name ?? "",
		status: raw.status ?? "",
		totalQuantity: raw.totalQuantity ?? 0,
		receivedQuantity: raw.receivedQuantity ?? 0,
		createdAt: raw.createdAt ?? null,
		originName: raw.origin?.name ?? null,
		destinationName: raw.destination?.name ?? null,
		lineItems: (raw.lineItems?.nodes ?? []).map((node) => ({
			id: node.id,
			title: node.title ?? "",
			inventoryItemId: node.inventoryItem?.id ?? null,
			totalQuantity: node.totalQuantity ?? 0,
		})),
	};
}

function transferPayload(
	payload:
		| {
				inventoryTransfer?: RawTransfer | null;
				userErrors?: ShopifyUserError[];
		  }
		| null
		| undefined,
	action: string,
): TransferShape {
	rejectUserErrors(payload?.userErrors, action);
	if (!payload?.inventoryTransfer) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`${action}: Shopify returned no transfer.`,
		);
	}
	return toTransfer(payload.inventoryTransfer);
}

export async function listTransfers(
	deps: AdminDeps,
	input: { storeId: string; first?: number | null; after?: string | null },
): Promise<ShopifyPage<TransferShape>> {
	const data = await adminRead<{
		inventoryTransfers?: { nodes?: RawTransfer[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		key: "transfers",
		document: TRANSFER_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
		},
	});
	const connection = data.inventoryTransfers;
	return pageOf(
		(connection?.nodes ?? []).map(toTransfer),
		connection?.pageInfo,
	);
}

export async function getTransfer(
	deps: AdminDeps,
	storeId: string,
	id: string,
): Promise<TransferShape | null> {
	const data = await adminRead<{ inventoryTransfer?: RawTransfer | null }>(
		deps,
		{
			storeId,
			group: "CATALOG",
			area: "catalog",
			key: "transfer",
			document: TRANSFER_ONE,
			variables: { id },
		},
	);
	return data.inventoryTransfer ? toTransfer(data.inventoryTransfer) : null;
}

export async function createTransfer(
	ctx: ViewerContext,
	input: {
		storeId: string;
		originLocationId: string;
		destinationLocationId: string;
		lineItems: readonly { inventoryItemId: string; quantity: number }[];
		note?: string | null;
		referenceName?: string | null;
		idempotencyKey?: string;
	},
	deps: WriteDeps = {},
): Promise<TransferShape> {
	const data = await adminWrite<{
		inventoryTransferCreate?: {
			inventoryTransfer?: RawTransfer | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: TRANSFER_CREATE,
		variables: {
			key: input.idempotencyKey ?? crypto.randomUUID(),
			input: {
				originLocationId: input.originLocationId,
				destinationLocationId: input.destinationLocationId,
				lineItems: input.lineItems.map((line) => ({
					inventoryItemId: line.inventoryItemId,
					quantity: line.quantity,
				})),
				note: input.note ?? null,
				referenceName: input.referenceName ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.create",
			resourceType: "shoptify_inventory_transfer",
			newData: {
				originLocationId: input.originLocationId,
				destinationLocationId: input.destinationLocationId,
				lineItemCount: input.lineItems.length,
			},
		},
	});
	return transferPayload(
		data.inventoryTransferCreate,
		"Could not create the transfer",
	);
}

export async function setTransferItems(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		lineItems: readonly { inventoryItemId: string; quantity: number }[];
	},
	deps: WriteDeps = {},
): Promise<TransferShape> {
	const data = await adminWrite<{
		inventoryTransferSetItems?: {
			inventoryTransfer?: RawTransfer | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: TRANSFER_SET_ITEMS,
		variables: {
			input: {
				id: input.id,
				lineItems: input.lineItems.map((line) => ({
					inventoryItemId: line.inventoryItemId,
					quantity: line.quantity,
				})),
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.items",
			resourceType: "shoptify_inventory_transfer",
			resourceId: input.id,
		},
	});
	return transferPayload(
		data.inventoryTransferSetItems,
		"Could not set the transfer line items",
	);
}

export async function editTransfer(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		note?: string | null;
		referenceName?: string | null;
	},
	deps: WriteDeps = {},
): Promise<TransferShape> {
	const data = await adminWrite<{
		inventoryTransferEdit?: {
			inventoryTransfer?: RawTransfer | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: TRANSFER_EDIT,
		variables: {
			id: input.id,
			input: {
				note: input.note ?? null,
				referenceName: input.referenceName ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.update",
			resourceType: "shoptify_inventory_transfer",
			resourceId: input.id,
		},
	});
	return transferPayload(
		data.inventoryTransferEdit,
		"Could not update the transfer",
	);
}

export async function markTransferReady(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<TransferShape> {
	const data = await adminWrite<{
		inventoryTransferMarkAsReadyToShip?: {
			inventoryTransfer?: RawTransfer | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: TRANSFER_READY,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.ready",
			resourceType: "shoptify_inventory_transfer",
			resourceId: input.id,
		},
	});
	return transferPayload(
		data.inventoryTransferMarkAsReadyToShip,
		"Could not mark the transfer ready to ship",
	);
}

export async function cancelTransfer(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<TransferShape> {
	const data = await adminWrite<{
		inventoryTransferCancel?: {
			inventoryTransfer?: RawTransfer | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: TRANSFER_CANCEL,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.cancel",
			resourceType: "shoptify_inventory_transfer",
			resourceId: input.id,
		},
	});
	return transferPayload(
		data.inventoryTransferCancel,
		"Could not cancel the transfer",
	);
}

/* ------------------------------------------------------------------ */
/* Gift cards                                                          */
/* ------------------------------------------------------------------ */

export interface GiftCardShape {
	id: string;
	maskedCode: string;
	lastCharacters: string;
	enabled: boolean;
	isRedeemable: boolean;
	balance: number;
	initialValue: number;
	currency: string;
	expiresOn: string | null;
	createdAt: string | null;
	transactions: GiftCardTransactionShape[];
}

export interface GiftCardTransactionShape {
	id: string;
	amount: number;
	currency: string;
	processedAt: string | null;
	note: string | null;
}

const GIFT_CARD_FIELDS = /* GraphQL */ `
	id
	maskedCode
	lastCharacters
	enabled
	isRedeemable
	expiresOn
	createdAt
	balance { amount currencyCode }
	initialValue { amount currencyCode }
`;

const GIFT_CARD_LIST = /* GraphQL */ `
	query GiftCards($first: Int!, $after: String, $query: String) {
		giftCards(first: $first, after: $after, query: $query) {
			nodes { ${GIFT_CARD_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const GIFT_CARD_ONE = /* GraphQL */ `
	query GiftCard($id: ID!) {
		giftCard(id: $id) {
			${GIFT_CARD_FIELDS}
			transactions(first: 50) {
				nodes {
					id
					amount { amount currencyCode }
					processedAt
					note
				}
			}
		}
	}
`;

const GIFT_CARD_CREATE = /* GraphQL */ `
	mutation GiftCardCreate($input: GiftCardCreateInput!) {
		giftCardCreate(input: $input) {
			giftCard { ${GIFT_CARD_FIELDS} }
			userErrors { field message }
		}
	}
`;

const GIFT_CARD_DEACTIVATE = /* GraphQL */ `
	mutation GiftCardDeactivate($id: ID!) {
		giftCardDeactivate(id: $id) {
			giftCard { ${GIFT_CARD_FIELDS} }
			userErrors { field message }
		}
	}
`;

const GIFT_CARD_CREDIT = /* GraphQL */ `
	mutation GiftCardCredit($id: ID!, $input: GiftCardCreditInput!) {
		giftCardCredit(id: $id, creditInput: $input) {
			giftCard { ${GIFT_CARD_FIELDS} }
			userErrors { field message }
		}
	}
`;

const GIFT_CARD_DEBIT = /* GraphQL */ `
	mutation GiftCardDebit($id: ID!, $input: GiftCardDebitInput!) {
		giftCardDebit(id: $id, debitInput: $input) {
			giftCard { ${GIFT_CARD_FIELDS} }
			userErrors { field message }
		}
	}
`;

interface RawGiftCard {
	id: string;
	maskedCode?: string;
	lastCharacters?: string;
	enabled?: boolean;
	isRedeemable?: boolean;
	expiresOn?: string | null;
	createdAt?: string | null;
	balance?: { amount?: string; currencyCode?: string };
	initialValue?: { amount?: string; currencyCode?: string };
	transactions?: {
		nodes?: {
			id: string;
			amount?: { amount?: string; currencyCode?: string };
			processedAt?: string | null;
			note?: string | null;
		}[];
	};
}

function toGiftCard(raw: RawGiftCard): GiftCardShape {
	return {
		id: raw.id,
		maskedCode: raw.maskedCode ?? "",
		lastCharacters: raw.lastCharacters ?? "",
		enabled: Boolean(raw.enabled),
		isRedeemable: Boolean(raw.isRedeemable),
		balance: toMinorUnits(raw.balance?.amount ?? "0"),
		initialValue: toMinorUnits(raw.initialValue?.amount ?? "0"),
		currency:
			raw.balance?.currencyCode ?? raw.initialValue?.currencyCode ?? "USD",
		expiresOn: raw.expiresOn ?? null,
		createdAt: raw.createdAt ?? null,
		transactions: (raw.transactions?.nodes ?? []).map((node) => ({
			id: node.id,
			amount: toMinorUnits(node.amount?.amount ?? "0"),
			currency: node.amount?.currencyCode ?? "USD",
			processedAt: node.processedAt ?? null,
			note: node.note ?? null,
		})),
	};
}

function giftCardPayload(
	payload:
		| {
				giftCard?: RawGiftCard | null;
				userErrors?: ShopifyUserError[];
		  }
		| null
		| undefined,
	action: string,
): GiftCardShape {
	rejectUserErrors(payload?.userErrors, action);
	if (!payload?.giftCard) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`${action}: Shopify returned no gift card.`,
		);
	}
	return toGiftCard(payload.giftCard);
}

export async function listGiftCards(
	deps: AdminDeps,
	input: {
		storeId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
	},
): Promise<ShopifyPage<GiftCardShape>> {
	const data = await adminRead<{
		giftCards?: { nodes?: RawGiftCard[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		key: "gift-cards",
		document: GIFT_CARD_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: input.search ?? null,
		},
	});
	const connection = data.giftCards;
	return pageOf(
		(connection?.nodes ?? []).map(toGiftCard),
		connection?.pageInfo,
	);
}

export async function getGiftCard(
	deps: AdminDeps,
	storeId: string,
	id: string,
): Promise<GiftCardShape | null> {
	const data = await adminRead<{ giftCard?: RawGiftCard | null }>(deps, {
		storeId,
		group: "CATALOG",
		area: "catalog",
		key: "gift-card",
		document: GIFT_CARD_ONE,
		variables: { id },
	});
	return data.giftCard ? toGiftCard(data.giftCard) : null;
}

export async function issueGiftCard(
	ctx: ViewerContext,
	input: {
		storeId: string;
		amount: number;
		currency: string;
		code?: string | null;
		note?: string | null;
		expiresOn?: string | null;
	},
	deps: WriteDeps = {},
): Promise<GiftCardShape> {
	const data = await adminWrite<{
		giftCardCreate?: {
			giftCard?: RawGiftCard | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: GIFT_CARD_CREATE,
		variables: {
			input: {
				initialAmount: {
					amount: (input.amount / 100).toFixed(2),
					currencyCode: input.currency,
				},
				code: input.code ?? null,
				note: input.note ?? null,
				expiresOn: input.expiresOn ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.giftcard.issue",
			resourceType: "shoptify_gift_card",
			newData: { amount: input.amount, currency: input.currency },
		},
	});
	const card = giftCardPayload(
		data.giftCardCreate,
		"Could not issue the gift card",
	);
	const [store] = await ctx.db
		.select({ shopDomain: shoptifyStores.shopDomain })
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, input.storeId))
		.limit(1);
	await notifyCommerce(
		{ db: ctx.db, config: ctx.config },
		{
			shopDomain: store?.shopDomain,
			template: "SHOPTIFY_GIFT_CARD_ISSUED",
			payload: {
				shopDomain: store?.shopDomain ?? null,
				lastCharacters: card.lastCharacters,
				amount: (input.amount / 100).toFixed(2),
				currency: input.currency,
			},
			permission: "shoptify.catalog.manage",
			relatedType: "shoptify_gift_card",
			relatedId: card.id,
		},
	);
	return card;
}

export async function deactivateGiftCard(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<GiftCardShape> {
	const data = await adminWrite<{
		giftCardDeactivate?: {
			giftCard?: RawGiftCard | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: GIFT_CARD_DEACTIVATE,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.giftcard.deactivate",
			resourceType: "shoptify_gift_card",
			resourceId: input.id,
		},
	});
	return giftCardPayload(
		data.giftCardDeactivate,
		"Could not deactivate the gift card",
	);
}

export async function adjustGiftCard(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		amount: number;
		currency: string;
		mode: "credit" | "debit";
	},
	deps: WriteDeps = {},
): Promise<GiftCardShape> {
	const data = await adminWrite<{
		giftCardCredit?: {
			giftCard?: RawGiftCard | null;
			userErrors?: ShopifyUserError[];
		};
		giftCardDebit?: {
			giftCard?: RawGiftCard | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: input.mode === "credit" ? GIFT_CARD_CREDIT : GIFT_CARD_DEBIT,
		variables: {
			id: input.id,
			input: {
				amount: {
					amount: (input.amount / 100).toFixed(2),
					currencyCode: input.currency,
				},
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action:
				input.mode === "credit"
					? "shoptify.giftcard.credit"
					: "shoptify.giftcard.debit",
			resourceType: "shoptify_gift_card",
			resourceId: input.id,
			newData: { amount: input.amount, currency: input.currency },
		},
	});
	return giftCardPayload(
		input.mode === "credit" ? data.giftCardCredit : data.giftCardDebit,
		input.mode === "credit"
			? "Could not credit the gift card"
			: "Could not debit the gift card",
	);
}
