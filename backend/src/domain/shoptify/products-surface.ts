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
/* ------------------------------------------------------------------ */
/* Collections                                                         */
/* ------------------------------------------------------------------ */

/**
 * Collections at `2026-10` are built from "sources": one product source holds
 * either manual selections or automated conditions, each with `ANY`/`ALL`
 * matching. The old `collectionAddProducts`/`collectionRemoveProducts`
 * mutations no longer exist, so every membership edit goes through the source.
 */

export interface CollectionCondition {
	/** API condition field: productType, productTag, productVendor, productTitle, productStatus. */
	field: string;
	values: string[];
	relation?: string | null;
}

export interface CollectionConditionShape {
	id: string;
	field: string;
	relation: string;
	values: string[];
}

export interface CollectionSourceShape {
	id: string;
	targetType: string;
	description: string | null;
	matchType: string | null;
	conditionCount: number;
	productIds: string[];
	conditions: CollectionConditionShape[];
}

export interface CollectionShape {
	id: string;
	title: string;
	handle: string;
	descriptionHtml: string | null;
	sortOrder: string | null;
	productCount: number;
	products: { id: string; title: string }[];
	sources: CollectionSourceShape[];
	/** MANUAL when the product source carries no conditions, AUTOMATED otherwise. */
	sourceType: "MANUAL" | "AUTOMATED" | null;
	updatedAt: string | null;
}

const COLLECTION_FIELDS = /* GraphQL */ `
	id
	title
	handle
	descriptionHtml
	sortOrder
	updatedAt
	productsCount { count }
	products(first: 250) { nodes { id title } }
	sources {
		id
		... on CollectionConditionsSource {
			targetType
			description
			inclusion {
				matchType
				conditions {
					__typename
					id
					... on CollectionSourceInclusionConditionProductType {
						relation
						values
					}
					... on CollectionSourceInclusionConditionProductTag {
						relation
						values
					}
					... on CollectionSourceInclusionConditionProductVendor {
						relation
						values
					}
					... on CollectionSourceInclusionConditionProductTitle {
						relation
						values
					}
					... on CollectionSourceInclusionConditionProductStatus {
						relation
						values
					}
				}
				selections(first: 250) { nodes { product { id } } }
			}
		}
	}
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
	mutation CollectionCreate($collection: CollectionCreateInput!) {
		collectionCreate(collection: $collection) {
			collection { ${COLLECTION_FIELDS} }
			userErrors { field message }
		}
	}
`;

const COLLECTION_UPDATE = /* GraphQL */ `
	mutation CollectionUpdate($collection: CollectionUpdateInput!) {
		collectionUpdate(collection: $collection) {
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

const COLLECTION_DUPLICATE = /* GraphQL */ `
	mutation CollectionDuplicate($input: CollectionDuplicateInput!) {
		collectionDuplicate(input: $input) {
			collection { ${COLLECTION_FIELDS} }
			userErrors { field message }
		}
	}
`;

const COLLECTION_REORDER = /* GraphQL */ `
	mutation CollectionReorder($id: ID!, $moves: [MoveInput!]!) {
		collectionReorderProducts(id: $id, moves: $moves) {
			job { id done }
			userErrors { field message }
		}
	}
`;

interface RawCollection {
	id: string;
	title?: string;
	handle?: string;
	descriptionHtml?: string | null;
	sortOrder?: string | null;
	updatedAt?: string;
	productsCount?: { count?: number };
	products?: { nodes?: { id?: string; title?: string }[] };
	sources?: {
		id: string;
		targetType?: string;
		description?: string | null;
		inclusion?: {
			matchType?: string | null;
			conditions?: {
				__typename?: string;
				id: string;
				relation?: string;
				values?: string[];
			}[];
			selections?: { nodes?: { product?: { id?: string } | null }[] } | null;
		} | null;
	}[];
}

/** The condition field a concrete condition type carries. */
const CONDITION_FIELDS: Record<string, string> = {
	CollectionSourceInclusionConditionProductType: "productType",
	CollectionSourceInclusionConditionProductTag: "productTag",
	CollectionSourceInclusionConditionProductVendor: "productVendor",
	CollectionSourceInclusionConditionProductTitle: "productTitle",
	CollectionSourceInclusionConditionProductStatus: "productStatus",
};

function toCollection(raw: RawCollection): CollectionShape {
	const sources = (raw.sources ?? []).map((source) => {
		const conditions = (source.inclusion?.conditions ?? [])
			.map((condition) => {
				const field =
					CONDITION_FIELDS[condition.__typename ?? ""] ?? "unknown";
				return {
					id: condition.id,
					field,
					relation: condition.relation ?? "EQUALS",
					values: condition.values ?? [],
				};
			})
			.filter((condition) => condition.field !== "unknown");
		return {
			id: source.id,
			targetType: source.targetType ?? "PRODUCTS",
			description: source.description ?? null,
			matchType: source.inclusion?.matchType ?? null,
			// The count covers every condition; `conditions` only carries the
			// field types MES can rebuild, so the editor warns about the rest.
			conditionCount: source.inclusion?.conditions?.length ?? 0,
			productIds: (source.inclusion?.selections?.nodes ?? [])
				.map((node) => node.product?.id ?? "")
				.filter(Boolean),
			conditions,
		};
	});
	const productSource = sources.find((source) => source.targetType === "PRODUCTS");
	return {
		id: raw.id,
		title: raw.title ?? "",
		handle: raw.handle ?? "",
		descriptionHtml: raw.descriptionHtml ?? null,
		sortOrder: raw.sortOrder ?? null,
		updatedAt: raw.updatedAt ?? null,
		productCount: raw.productsCount?.count ?? 0,
		products: (raw.products?.nodes ?? []).map((node) => ({
			id: node.id ?? "",
			title: node.title ?? "",
		})),
		sources,
		sourceType: productSource
			? productSource.conditionCount > 0
				? "AUTOMATED"
				: "MANUAL"
			: null,
	};
}

/** The condition keys the API accepts on a source's inclusion. */
export const COLLECTION_CONDITION_FIELDS = [
	"productType",
	"productTag",
	"productVendor",
	"productTitle",
	"productStatus",
] as const;

function conditionPayload(condition: CollectionCondition): Record<string, unknown> {
	const field = (COLLECTION_CONDITION_FIELDS as readonly string[]).includes(
		condition.field,
	)
		? condition.field
		: "productType";
	return {
		[field]: {
			relation: condition.relation ?? "EQUALS",
			values: condition.values,
			// A condition matches "any of these values"; the source's own
			// matchType decides how conditions combine.
			matchType: "ANY",
		},
	};
}

export interface CollectionSourceInput {
	manualProductIds?: readonly string[] | null;
	conditions?: readonly CollectionCondition[] | null;
	matchType?: string | null;
}

function sourcePayload(
	input: CollectionSourceInput & { title?: string | null },
): Record<string, unknown> {
	if (input.conditions && input.conditions.length > 0) {
		return {
			source: {
				title: input.title?.trim() || "Products",
				targetType: "PRODUCTS",
				inclusion: {
					matchType: input.matchType ?? "ALL",
					conditions: input.conditions.map(conditionPayload),
				},
			},
		};
	}
	return {
		source: {
			title: input.title?.trim() || "Products",
			targetType: "PRODUCTS",
			inclusion: {
				matchType: null,
				selections: (input.manualProductIds ?? []).map((productId) => ({
					productId,
				})),
			},
		},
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
	sortOrder?: string | null;
	manualProductIds?: readonly string[] | null;
	conditions?: readonly CollectionCondition[] | null;
	matchType?: string | null;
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
			collection: {
				title: input.title,
				handle: input.handle ?? null,
				descriptionHtml: input.descriptionHtml ?? null,
				sortOrder: input.sortOrder ?? null,
				sources: [sourcePayload({ ...input, title: input.title })],
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.collection.create",
			resourceType: "shoptify_collection",
			newData: {
				title: input.title,
				handle: input.handle ?? null,
				automated: Boolean(input.conditions?.length),
			},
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
	const current = await getCollection(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.id,
	);
	const sourcesToUpdate: Record<string, unknown>[] = [];
	const sourcesToDelete: string[] = [];
	const sourcesToCreate: Record<string, unknown>[] = [];

	const productSource = current?.sources.find(
		(source) => source.targetType === "PRODUCTS",
	);
	const wantsConditions = Boolean(input.conditions?.length);

	if (wantsConditions) {
		// Replace the source: condition deletes need ids the read does not
		// expose, so the old source is removed and the new one created whole.
		if (productSource) sourcesToDelete.push(productSource.id);
		sourcesToCreate.push(sourcePayload({ ...input, title: input.title }));
	} else if (input.manualProductIds) {
		const wanted = new Set(input.manualProductIds);
		const known = new Set(current?.products.map((product) => product.id) ?? []);
		const add = [...wanted].filter((id) => !known.has(id));
		const remove = [...known].filter((id) => !wanted.has(id));
		const inclusion: Record<string, unknown> = {};
		if (add.length > 0)
			inclusion.selectionsToAdd = add.map((productId) => ({ productId }));
		if (remove.length > 0)
			inclusion.selectionsToRemove = remove.map((productId) => ({ productId }));
		if (productSource && (add.length > 0 || remove.length > 0)) {
			sourcesToUpdate.push({
				condition: { id: productSource.id, inclusion },
			});
		} else if (!productSource) {
			sourcesToCreate.push(sourcePayload({ ...input, title: input.title }));
		}
	}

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
			collection: {
				id: input.id,
				title: input.title,
				handle: input.handle ?? null,
				descriptionHtml: input.descriptionHtml ?? null,
				sortOrder: input.sortOrder ?? null,
				sourcesToCreate: sourcesToCreate.length > 0 ? sourcesToCreate : null,
				sourcesToUpdate: sourcesToUpdate.length > 0 ? sourcesToUpdate : null,
				sourcesToDelete: sourcesToDelete.length > 0 ? sourcesToDelete : null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.collection.update",
			resourceType: "shoptify_collection",
			resourceId: input.id,
			newData: {
				title: input.title,
				automated: wantsConditions,
			},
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

export async function duplicateCollection(
	ctx: ViewerContext,
	input: { storeId: string; id: string; newTitle?: string | null },
	deps: WriteDeps = {},
): Promise<CollectionShape> {
	const data = await adminWrite<{
		collectionDuplicate?: {
			collection?: RawCollection | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: COLLECTION_DUPLICATE,
		variables: {
			input: {
				collectionId: input.id,
				newTitle: input.newTitle ?? null,
				copyPublications: false,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.collection.duplicate",
			resourceType: "shoptify_collection",
			resourceId: input.id,
		},
	});
	return collectionPayload(
		data.collectionDuplicate,
		"Could not duplicate the collection",
	);
}

export async function reorderCollectionProducts(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		moves: readonly { id: string; newPosition: number }[];
	},
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		collectionReorderProducts?: {
			job?: { id: string; done: boolean } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: COLLECTION_REORDER,
		variables: { id: input.id, moves: input.moves },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.collection.reorder",
			resourceType: "shoptify_collection",
			resourceId: input.id,
			newData: { moves: input.moves.length },
		},
	});
	rejectUserErrors(
		data.collectionReorderProducts?.userErrors,
		"Could not reorder the collection",
	);
	return true;
}

/** Add or remove products from a collection's manual source. */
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
	const current = await getCollection(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.id,
	);
	const productSource = current?.sources.find(
		(source) => source.targetType === "PRODUCTS" && source.conditionCount === 0,
	);
	const selections = input.productIds.map((productId) => ({ productId }));
	const inclusion =
		input.mode === "add"
			? { selectionsToAdd: selections }
			: { selectionsToRemove: selections };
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
			collection: {
				id: input.id,
				sourcesToUpdate: productSource
					? [{ condition: { id: productSource.id, inclusion } }]
					: null,
				sourcesToCreate: productSource
					? null
					: [
							sourcePayload({
								title: current?.title,
								manualProductIds: input.mode === "add" ? input.productIds : [],
							}),
						],
			},
		},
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
		data.collectionUpdate,
		"Could not change the collection products",
	);
}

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
	transfers: { id: string; name: string; status: string }[];
}

const PO_FIELDS = /* GraphQL */ `
	id
	name
	status
	currency
	orderedAt
	createdAt
	origin { supplierName }
	destination { name }
	lineItems(first: 50) {
		nodes { id title totalQuantity }
	}
	transfers(first: 20) {
		nodes { id name status }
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
	origin?: { supplierName?: string } | null;
	destination?: { name?: string } | null;
	lineItems?: {
		nodes?: { id: string; title?: string; totalQuantity?: number }[];
	};
	transfers?: {
		nodes?: { id: string; name?: string; status?: string }[];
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
		originName: raw.origin?.supplierName ?? null,
		destinationName: raw.destination?.name ?? null,
		lineItems: (raw.lineItems?.nodes ?? []).map((node) => ({
			id: node.id,
			title: node.title ?? "",
			totalQuantity: node.totalQuantity ?? 0,
		})),
		transfers: (raw.transfers?.nodes ?? []).map((node) => ({
			id: node.id,
			name: node.name ?? "",
			status: node.status ?? "",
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
	note: string | null;
	tags: string[];
	referenceName: string | null;
	shipments: {
		id: string;
		status: string;
		dateReceived: string | null;
		totalQuantity: number;
		receivedQuantity: number;
		rejectedQuantity: number;
		lineItems: {
			id: string;
			quantity: number;
			acceptedQuantity: number;
			rejectedQuantity: number;
			unreceivedQuantity: number;
		}[];
	}[];
	lineItems: {
		id: string;
		title: string;
		inventoryItemId: string | null;
		totalQuantity: number;
		shippableQuantity: number;
		shippedQuantity: number;
	}[];
}

const TRANSFER_FIELDS = /* GraphQL */ `
	id
	name
	status
	totalQuantity
	receivedQuantity
	createdAt
	note
	tags
	referenceName
	origin { name }
	destination { name }
	shipments(first: 5) {
		nodes {
			id
			status
			dateReceived
			lineItemTotalQuantity
			totalReceivedQuantity
			totalRejectedQuantity
			lineItems(first: 50) {
				nodes {
					id
					quantity
					acceptedQuantity
					rejectedQuantity
					unreceivedQuantity
				}
			}
		}
	}
	lineItems(first: 50) {
		nodes {
			id
			title
			totalQuantity
			shippableQuantity
			shippedQuantity
			inventoryItem { id sku }
		}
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
	mutation TransferCreate($input: InventoryTransferCreateInput!, $key: String!) {
		inventoryTransferCreate(input: $input) @idempotent(key: $key) {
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
	note?: string | null;
	tags?: string[];
	referenceName?: string | null;
	shipments?: {
		nodes?: {
			id: string;
			status?: string;
			dateReceived?: string | null;
			lineItemTotalQuantity?: number;
			totalReceivedQuantity?: number;
			totalRejectedQuantity?: number;
			lineItems?: {
				nodes?: {
					id: string;
					quantity?: number;
					acceptedQuantity?: number;
					rejectedQuantity?: number;
					unreceivedQuantity?: number;
				}[];
			};
		}[];
	};
	lineItems?: {
		nodes?: {
			id: string;
			title?: string;
			totalQuantity?: number;
			shippableQuantity?: number;
			shippedQuantity?: number;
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
		note: raw.note ?? null,
		tags: raw.tags ?? [],
		referenceName: raw.referenceName ?? null,
		shipments: (raw.shipments?.nodes ?? []).map((shipment) => ({
			id: shipment.id,
			status: shipment.status ?? "",
			dateReceived: shipment.dateReceived ?? null,
			totalQuantity: shipment.lineItemTotalQuantity ?? 0,
			receivedQuantity: shipment.totalReceivedQuantity ?? 0,
			rejectedQuantity: shipment.totalRejectedQuantity ?? 0,
			lineItems: (shipment.lineItems?.nodes ?? []).map((line) => ({
				id: line.id,
				quantity: line.quantity ?? 0,
				acceptedQuantity: line.acceptedQuantity ?? 0,
				rejectedQuantity: line.rejectedQuantity ?? 0,
				unreceivedQuantity: line.unreceivedQuantity ?? 0,
			})),
		})),
		lineItems: (raw.lineItems?.nodes ?? []).map((node) => ({
			id: node.id,
			title: node.title ?? "",
			inventoryItemId: node.inventoryItem?.id ?? null,
			totalQuantity: node.totalQuantity ?? 0,
			shippableQuantity: node.shippableQuantity ?? 0,
			shippedQuantity: node.shippedQuantity ?? 0,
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
			key: input.idempotencyKey ?? crypto.randomUUID(),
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

/**
 * Ship a ready transfer: create its shipment and mark it in transit.
 *
 * A transfer that already has a draft shipment (for example one created in the
 * admin) is reused instead of duplicated. Receipt then follows the normal
 * shipment path.
 */
export async function shipTransfer(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		lineItems?: readonly { inventoryItemId: string; quantity: number }[];
		dateShipped?: string | null;
	},
	deps: WriteDeps = {},
): Promise<TransferShape> {
	const current = await getTransfer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.id,
	);
	if (!current) {
		throw new DomainError("NOT_FOUND", "Transfer not found.");
	}
	const draft = current.shipments.find(
		(shipment) => shipment.status.toUpperCase() === "DRAFT",
	);
	let shipmentId = draft?.id ?? "";
	if (shipmentId === "") {
		const lines =
			input.lineItems && input.lineItems.length > 0
				? [...input.lineItems]
				: current.lineItems
						.filter(
							(line) => line.inventoryItemId && line.shippableQuantity > 0,
						)
						.map((line) => ({
							inventoryItemId: line.inventoryItemId as string,
							quantity: line.shippableQuantity,
						}));
		if (lines.length === 0) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"This transfer has nothing left to ship.",
			);
		}
		const created = await adminWrite<{
			inventoryShipmentCreate?: {
				inventoryShipment?: { id: string; status?: string } | null;
				userErrors?: ShopifyUserError[];
			};
		}>(ctx, {
			storeId: input.storeId,
			group: "CATALOG",
			area: "catalog",
			document: SHIPMENT_CREATE,
			variables: {
				input: { movementId: current.id, lineItems: lines },
				key: crypto.randomUUID(),
			},
			fetchImpl: deps.fetchImpl,
			audit: {
				action: "shoptify.transfer.ship",
				resourceType: "shoptify_inventory_transfer",
				resourceId: current.id,
				newData: { lines: lines.length },
			},
		});
		rejectUserErrors(
			created.inventoryShipmentCreate?.userErrors,
			"Could not create the transfer shipment",
		);
		shipmentId = created.inventoryShipmentCreate?.inventoryShipment?.id ?? "";
		if (shipmentId === "") {
			throw new DomainError(
				"VALIDATION_FAILED",
				"The shipment was not created; check the transfer in Shopify admin.",
			);
		}
	}

	const transit = await adminWrite<{
		inventoryShipmentMarkInTransit?: {
			inventoryShipment?: { id: string; status?: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: SHIPMENT_TRANSIT,
		variables: { id: shipmentId, dateShipped: input.dateShipped ?? null },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.transit",
			resourceType: "shoptify_inventory_transfer",
			resourceId: current.id,
		},
	});
	rejectUserErrors(
		transit.inventoryShipmentMarkInTransit?.userErrors,
		"Could not mark the shipment in transit",
	);
	const transfer = await getTransfer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.id,
	);
	if (!transfer) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The shipment changed but the transfer could not be read back.",
		);
	}
	return transfer;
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
	note: string | null;
	customer: { id: string; displayName: string | null; email: string | null } | null;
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
	note
	createdAt
	balance { amount currencyCode }
	initialValue { amount currencyCode }
	customer { id displayName email }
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

const GIFT_CARD_UPDATE = /* GraphQL */ `
	mutation GiftCardUpdate($id: ID!, $input: GiftCardUpdateInput!) {
		giftCardUpdate(id: $id, input: $input) {
			giftCard { ${GIFT_CARD_FIELDS} }
			userErrors { field message }
		}
	}
`;

const GIFT_CARD_CREDIT = /* GraphQL */ `
	mutation GiftCardCredit($id: ID!, $input: GiftCardCreditInput!) {
		giftCardCredit(id: $id, creditInput: $input) {
			giftCardCreditTransaction { id }
			userErrors { field message }
		}
	}
`;

const GIFT_CARD_DEBIT = /* GraphQL */ `
	mutation GiftCardDebit($id: ID!, $input: GiftCardDebitInput!) {
		giftCardDebit(id: $id, debitInput: $input) {
			giftCardDebitTransaction { id }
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
	note?: string | null;
	createdAt?: string | null;
	customer?: { id?: string; displayName?: string | null; email?: string | null } | null;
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
		note: raw.note ?? null,
		customer: raw.customer?.id
			? {
					id: raw.customer.id,
					displayName: raw.customer.displayName ?? null,
					email: raw.customer.email ?? null,
				}
			: null,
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


/**
 * Resolve the customer a gift card is assigned to. The admin UI offers an
 * email (the only stable, human-readable handle the mirror keeps), and the
 * store needs the customer's id.
 */
async function resolveGiftCardCustomer(
	deps: AdminDeps,
	storeId: string,
	email: string | null | undefined,
): Promise<string | null> {
	const term = email?.trim() ?? "";
	if (term === "") return null;
	const data = await adminRead<{
		customers?: { nodes?: { id: string }[] };
	}>(deps, {
		storeId,
		group: "CATALOG",
		area: "catalog",
		key: `gift-card-customer:${term}`,
		document: /* GraphQL */ `
			query GiftCardCustomer($query: String!) {
				customers(first: 1, query: $query) {
					nodes { id }
				}
			}
		`,
		variables: { query: `email:${term}` },
	});
	const id = data.customers?.nodes?.[0]?.id;
	if (!id) {
		throw new DomainError(
			"NOT_FOUND",
			`No customer in this store uses ${term}.`,
		);
	}
	return id;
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
		customerEmail?: string | null;
	},
	deps: WriteDeps = {},
): Promise<GiftCardShape> {
	const customerId = await resolveGiftCardCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerEmail,
	);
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
				customerId,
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
		note?: string | null;
	},
	deps: WriteDeps = {},
): Promise<GiftCardShape> {
	const data = await adminWrite<{
		giftCardCredit?: {
			giftCardCreditTransaction?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
		giftCardDebit?: {
			giftCardDebitTransaction?: { id: string } | null;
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
				[input.mode === "credit" ? "creditAmount" : "debitAmount"]: {
					amount: (input.amount / 100).toFixed(2),
					currencyCode: input.currency,
				},
				note: input.note ?? null,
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
	rejectUserErrors(
		input.mode === "credit"
			? data.giftCardCredit?.userErrors
			: data.giftCardDebit?.userErrors,
		input.mode === "credit"
			? "Could not credit the gift card"
			: "Could not debit the gift card",
	);
	const card = await getGiftCard(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.id,
	);
	if (!card) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The balance changed but the gift card could not be read back.",
		);
	}
	return card;
}

export async function updateGiftCard(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		note?: string | null;
		expiresOn?: string | null;
		customerEmail?: string | null;
	},
	deps: WriteDeps = {},
): Promise<GiftCardShape> {
	const customerId = await resolveGiftCardCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerEmail,
	);
	const data = await adminWrite<{
		giftCardUpdate?: {
			giftCard?: RawGiftCard | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: GIFT_CARD_UPDATE,
		variables: {
			id: input.id,
			input: {
				note: input.note ?? null,
				expiresOn: input.expiresOn ?? null,
				customerId,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.giftcard.update",
			resourceType: "shoptify_gift_card",
			resourceId: input.id,
		},
	});
	rejectUserErrors(
		data.giftCardUpdate?.userErrors,
		"Could not update the gift card",
	);
	return giftCardPayload(data.giftCardUpdate, "Could not update the gift card");
}

/** Message for a transfer call the store's missing scopes rejected. */
export function transferScopeMessage(error: unknown): string | null {
	const message = (error as Error)?.message ?? "";
	return /denied|access scope|ACCESS_DENIED/i.test(message)
		? "Shopify denied the transfer request. Add read_inventory_transfers and write_inventory_transfers to the app's scopes, then reconnect the store in Shopify Stores."
		: null;
}

const TRANSFER_DUPLICATE = /* GraphQL */ `
	mutation TransferDuplicate($id: ID!) {
		inventoryTransferDuplicate(id: $id) {
			inventoryTransfer { ${TRANSFER_FIELDS} }
			userErrors { field message }
		}
	}
`;

const TRANSFER_DELETE = /* GraphQL */ `
	mutation TransferDelete($id: ID!) {
		inventoryTransferDelete(id: $id) {
			deletedId
			userErrors { field message }
		}
	}
`;

const SHIPMENT_CREATE = /* GraphQL */ `
	mutation ShipmentCreate($input: InventoryShipmentCreateInput!, $key: String!) {
		inventoryShipmentCreate(input: $input) @idempotent(key: $key) {
			inventoryShipment { id status }
			userErrors { field message }
		}
	}
`;

const SHIPMENT_TRANSIT = /* GraphQL */ `
	mutation ShipmentTransit($id: ID!, $dateShipped: DateTime) {
		inventoryShipmentMarkInTransit(id: $id, dateShipped: $dateShipped) {
			inventoryShipment { id status }
			userErrors { field message }
		}
	}
`;

const SHIPMENT_RECEIVE = /* GraphQL */ `
	mutation ShipmentReceive(
		$id: ID!
		$lineItems: [InventoryShipmentReceiveItemInput!]
		$dateReceived: DateTime
		$key: String!
	) {
		inventoryShipmentReceive(id: $id, lineItems: $lineItems, dateReceived: $dateReceived)
			@idempotent(key: $key) {
			inventoryShipment { id status dateReceived }
			userErrors { field message }
		}
	}
`;

export async function duplicateTransfer(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<TransferShape> {
	const data = await adminWrite<{
		inventoryTransferDuplicate?: {
			inventoryTransfer?: RawTransfer | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: TRANSFER_DUPLICATE,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.duplicate",
			resourceType: "shoptify_transfer",
			resourceId: input.id,
		},
	});
	return transferPayload(
		data.inventoryTransferDuplicate,
		"Could not duplicate the transfer",
	);
}

export async function deleteTransfer(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		inventoryTransferDelete?: {
			deletedId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: TRANSFER_DELETE,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.delete",
			resourceType: "shoptify_transfer",
			resourceId: input.id,
		},
	});
	rejectUserErrors(
		data.inventoryTransferDelete?.userErrors,
		"Could not delete the transfer",
	);
	return Boolean(data.inventoryTransferDelete?.deletedId);
}

export async function receiveTransfer(
	ctx: ViewerContext,
	input: {
		storeId: string;
		transferId: string;
		shipmentId: string;
		lines: readonly {
			shipmentLineItemId: string;
			quantity: number;
			reason: "ACCEPTED" | "REJECTED" | "CANCELED";
		}[];
		dateReceived?: string | null;
	},
	deps: WriteDeps = {},
): Promise<TransferShape> {
	const data = await adminWrite<{
		inventoryShipmentReceive?: {
			inventoryShipment?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: SHIPMENT_RECEIVE,
		variables: {
			id: input.shipmentId,
			lineItems: input.lines.map((line) => ({
				shipmentLineItemId: line.shipmentLineItemId,
				quantity: line.quantity,
				reason: line.reason,
			})),
			dateReceived: input.dateReceived ?? null,
			key: crypto.randomUUID(),
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.transfer.receive",
			resourceType: "shoptify_transfer",
			resourceId: input.transferId,
			newData: { shipmentId: input.shipmentId, lines: input.lines },
		},
	});
	rejectUserErrors(
		data.inventoryShipmentReceive?.userErrors,
		"Could not receive the transfer",
	);
	const transfer = await getTransfer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.transferId,
	);
	if (!transfer) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The shipment was received but the transfer could not be read back.",
		);
	}
	return transfer;
}

/* ------------------------------------------------------------------ */
/* Inventory grid                                                      */
/* ------------------------------------------------------------------ */

export interface InventoryGridRow {
	variantId: string;
	productId: string;
	productTitle: string;
	sku: string | null;
	inventoryItemId: string | null;
	tracked: boolean;
	unitCost: number | null;
	available: number;
	committed: number;
	onHand: number;
	incoming: number;
	unavailable: number;
}

const INVENTORY_GRID = /* GraphQL */ `
	query InventoryGrid(
		$first: Int!
		$after: String
		$query: String
		$locationId: ID!
	) {
		productVariants(first: $first, after: $after, query: $query) {
			nodes {
				id
				sku
				product { id title }
				inventoryItem {
					id
					tracked
					unitCost { amount }
					inventoryLevel(locationId: $locationId) {
						id
						quantities(
							names: [
								"available"
								"committed"
								"on_hand"
								"incoming"
								"reserved"
								"damaged"
								"quality_control"
								"safety_stock"
							]
						) {
							name
							quantity
						}
					}
				}
			}
			pageInfo { hasNextPage endCursor }
		}
	}
`;

export async function listInventoryGrid(
	deps: AdminDeps,
	input: {
		storeId: string;
		locationId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
		lowStock?: boolean | null;
	},
): Promise<ShopifyPage<InventoryGridRow>> {
	const term = input.search?.trim();
	const query = [term, input.lowStock ? "inventory_total:<=10" : ""]
		.filter(Boolean)
		.join(" AND ");
	const data = await adminRead<{
		productVariants?: {
			nodes?: {
				id: string;
				sku?: string | null;
				product?: { id?: string; title?: string } | null;
				inventoryItem?: {
					id?: string;
					tracked?: boolean;
					unitCost?: { amount?: string } | null;
					inventoryLevel?: {
						quantities?: { name?: string; quantity?: number }[];
					} | null;
				} | null;
			}[];
			pageInfo?: PageInfo;
		};
	}>(deps, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		key: `inventory-grid:${input.locationId}:${query}:${input.after ?? ""}`,
		document: INVENTORY_GRID,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: query === "" ? null : query,
			locationId: input.locationId,
		},
	});
	const connection = data.productVariants;
	const rows = (connection?.nodes ?? []).map((node) => {
		const quantity = (name: string) =>
			node.inventoryItem?.inventoryLevel?.quantities?.find(
				(entry) => entry.name === name,
			)?.quantity ?? 0;
		const onHand = quantity("on_hand");
		const available = quantity("available");
		return {
			variantId: node.id,
			productId: node.product?.id ?? "",
			productTitle: node.product?.title ?? "",
			sku: node.sku ?? null,
			inventoryItemId: node.inventoryItem?.id ?? null,
			tracked: node.inventoryItem?.tracked ?? false,
			unitCost: node.inventoryItem?.unitCost?.amount
				? toMinorUnits(node.inventoryItem.unitCost.amount)
				: null,
			available,
			committed: quantity("committed"),
			onHand,
			incoming: quantity("incoming"),
			unavailable: Math.max(onHand - available, 0),
		};
	});
	return pageOf(rows, connection?.pageInfo);
}

const SET_QUANTITIES = /* GraphQL */ `
	mutation SetQuantities($input: InventorySetQuantitiesInput!, $key: String!) {
		inventorySetQuantities(input: $input) @idempotent(key: $key) {
			userErrors { field message }
		}
	}
`;

const ITEM_UPDATE = /* GraphQL */ `
	mutation ItemUpdate($id: ID!, $input: InventoryItemInput!) {
		inventoryItemUpdate(id: $id, input: $input) {
			inventoryItem { id tracked unitCost { amount } }
			userErrors { field message }
		}
	}
`;

export async function setInventoryQuantity(
	ctx: ViewerContext,
	input: {
		storeId: string;
		inventoryItemId: string;
		locationId: string;
		quantity: number;
		/** The quantity the caller saw, for a conflict check. */
		changeFromQuantity?: number | null;
		reason?: string | null;
	},
	deps: WriteDeps = {},
): Promise<void> {
	const reason =
		input.reason && (ADJUST_REASONS as readonly string[]).includes(input.reason)
			? input.reason
			: "correction";
	const data = await adminWrite<{
		inventorySetQuantities?: { userErrors?: ShopifyUserError[] };
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: SET_QUANTITIES,
		variables: {
			input: {
				name: "available",
				reason,
				quantities: [
					{
						inventoryItemId: input.inventoryItemId,
						locationId: input.locationId,
						quantity: input.quantity,
						changeFromQuantity: input.changeFromQuantity ?? null,
					},
				],
			},
			key: crypto.randomUUID(),
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.inventory.set",
			resourceType: "shoptify_variant",
			resourceId: input.inventoryItemId,
			newData: {
				quantity: input.quantity,
				locationId: input.locationId,
				reason,
			},
		},
	});
	rejectUserErrors(
		data.inventorySetQuantities?.userErrors,
		"Could not set the inventory quantity",
	);
}

export async function updateInventoryItem(
	ctx: ViewerContext,
	input: {
		storeId: string;
		inventoryItemId: string;
		unitCost?: number | null;
		tracked?: boolean | null;
	},
	deps: WriteDeps = {},
): Promise<void> {
	const data = await adminWrite<{
		inventoryItemUpdate?: {
			inventoryItem?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: ITEM_UPDATE,
		variables: {
			id: input.inventoryItemId,
			input: {
				cost:
					input.unitCost === null || input.unitCost === undefined
						? null
						: (input.unitCost / 100).toFixed(2),
				tracked: input.tracked ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.inventory.item.update",
			resourceType: "shoptify_variant",
			resourceId: input.inventoryItemId,
			newData: { unitCost: input.unitCost, tracked: input.tracked },
		},
	});
	rejectUserErrors(
		data.inventoryItemUpdate?.userErrors,
		"Could not update the inventory item",
	);
}
