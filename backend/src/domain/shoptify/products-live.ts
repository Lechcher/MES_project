/**
 * Live product management against the `2026-10` Admin API.
 *
 * Products are read live per store (cursor-paged, like the other management
 * surfaces) and written through `productSet`, which is the only call that can
 * carry options, variants, and files in one atomic write. Every accepted write
 * is mirrored through the same ingestion the product webhook uses, so the
 * cross-store board reflects it immediately.
 */

import { and, eq } from "drizzle-orm";
import { shoptifyProducts, shoptifyStores } from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import {
	adminRead,
	adminWrite,
	rejectUserErrors,
	type ShopifyUserError,
	type WriteDeps,
} from "./admin";
import {
	deleteProductWebhook,
	getProductById,
	ingestProductWebhook,
	numericShopifyId,
} from "./catalog";
import { listLocations } from "./products-surface";
import { toMinorUnits } from "./shapes";

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

export interface ProductSummary {
	id: string;
	title: string;
	handle: string;
	status: string;
	vendor: string | null;
	productType: string | null;
	tags: string[];
	totalInventory: number;
	createdAt: string | null;
	updatedAt: string | null;
}

export interface ProductOptionShape {
	id: string;
	name: string;
	position: number;
	values: string[];
}

export interface ProductVariantShape {
	id: string;
	title: string;
	sku: string | null;
	barcode: string | null;
	price: number;
	compareAtPrice: number | null;
	unitCost: number | null;
	tracked: boolean;
	inventoryPolicy: string;
	inventoryQuantity: number;
	inventoryItemId: string | null;
	optionValues: { name: string; value: string }[];
}

export interface ProductMediaShape {
	id: string;
	alt: string | null;
	mediaContentType: string;
	url: string | null;
}

export interface ProductDetail extends ProductSummary {
	descriptionHtml: string | null;
	options: ProductOptionShape[];
	variants: ProductVariantShape[];
	media: ProductMediaShape[];
	collections: { id: string; title: string }[];
}

export interface ProductViewFilter {
	status?: string | null;
	productType?: string | null;
	vendor?: string | null;
	tag?: string | null;
	lowStock?: boolean | null;
	search?: string | null;
}

/* ------------------------------------------------------------------ */
/* Documents                                                           */
/* ------------------------------------------------------------------ */

const PRODUCT_SUMMARY_FIELDS = /* GraphQL */ `
	id
	title
	handle
	status
	vendor
	productType
	tags
	totalInventory
	createdAt
	updatedAt
`;

const PRODUCT_LIST = /* GraphQL */ `
	query Products(
		$first: Int!
		$after: String
		$query: String
		$sortKey: ProductSortKeys
		$reverse: Boolean
	) {
		products(
			first: $first
			after: $after
			query: $query
			sortKey: $sortKey
			reverse: $reverse
		) {
			nodes { ${PRODUCT_SUMMARY_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const PRODUCT_DETAIL = /* GraphQL */ `
	query Product($id: ID!) {
		product(id: $id) {
			${PRODUCT_SUMMARY_FIELDS}
			descriptionHtml
			options { id name position values }
			variants(first: 100) {
				nodes {
					id
					title
					sku
					barcode
					price
					compareAtPrice
					inventoryQuantity
					inventoryPolicy
					inventoryItem { id tracked unitCost { amount currencyCode } }
					selectedOptions { name value }
				}
			}
			media(first: 30) {
				nodes { id alt mediaContentType preview { image { url } } }
			}
			collections(first: 20) { nodes { id title } }
		}
	}
`;

const PRODUCT_SET = /* GraphQL */ `
	mutation ProductSet(
		$input: ProductSetInput!
		$identifier: ProductSetIdentifiers
	) {
		productSet(input: $input, identifier: $identifier, synchronous: true) {
			product { ${PRODUCT_SUMMARY_FIELDS} }
			userErrors { field message }
		}
	}
`;

const PRODUCT_UPDATE_WITH_MEDIA = /* GraphQL */ `
	mutation ProductUpdate(
		$product: ProductUpdateInput!
		$media: [CreateMediaInput!]
	) {
		productUpdate(product: $product, media: $media) {
			product { ${PRODUCT_SUMMARY_FIELDS} }
			userErrors { field message }
		}
	}
`;

const PRODUCT_DUPLICATE = /* GraphQL */ `
	mutation ProductDuplicate($productId: ID!, $newTitle: String!) {
		productDuplicate(productId: $productId, newTitle: $newTitle) {
			newProduct { ${PRODUCT_SUMMARY_FIELDS} }
			userErrors { field message }
		}
	}
`;

const PRODUCT_DELETE = /* GraphQL */ `
	mutation ProductDelete($input: ProductDeleteInput!) {
		productDelete(input: $input) {
			deletedProductId
			userErrors { field message }
		}
	}
`;

const FILE_DELETE = /* GraphQL */ `
	mutation FileDelete($fileIds: [ID!]!) {
		fileDelete(fileIds: $fileIds) {
			deletedFileIds
			userErrors { field message }
		}
	}
`;

const STAGED_UPLOADS_CREATE = /* GraphQL */ `
	mutation StagedUploadsCreate($input: [StagedUploadInput!]!) {
		stagedUploadsCreate(input: $input) {
			stagedTargets { url parameters { name value } }
			userErrors { field message }
		}
	}
`;

const BULK_RUN = /* GraphQL */ `
	mutation BulkRun($mutation: String!, $path: String!) {
		bulkOperationRunMutation(mutation: $mutation, stagedUploadPath: $path) {
			bulkOperation { id status }
			userErrors { field message }
		}
	}
`;

const BULK_STATUS = /* GraphQL */ `
	query BulkStatus($id: ID!) {
		bulkOperation(id: $id) {
			id
			status
			errorCode
			objectCount
			url
		}
	}
`;

const IMPORT_MUTATION = /* GraphQL */ `
	mutation ProductSet($input: ProductSetInput!) {
		productSet(input: $input, synchronous: true) {
			product { id }
			userErrors { field message }
		}
	}
`;

/* ------------------------------------------------------------------ */
/* Mapping                                                             */
/* ------------------------------------------------------------------ */

interface RawProductNode {
	id: string;
	title?: string;
	handle?: string;
	status?: string;
	vendor?: string | null;
	productType?: string | null;
	tags?: string[];
	totalInventory?: number;
	createdAt?: string | null;
	updatedAt?: string | null;
	descriptionHtml?: string | null;
	options?: { id: string; name?: string; position?: number; values?: string[] }[];
	variants?: {
		nodes?: {
			id: string;
			title?: string;
			sku?: string | null;
			barcode?: string | null;
			price?: string;
			compareAtPrice?: string | null;
			inventoryQuantity?: number;
			inventoryPolicy?: string;
			inventoryItem?: {
				id?: string;
				tracked?: boolean;
				unitCost?: { amount?: string } | null;
			} | null;
			selectedOptions?: { name?: string; value?: string }[];
		}[];
	};
	media?: {
		nodes?: {
			id: string;
			alt?: string | null;
			mediaContentType?: string;
			preview?: { image?: { url?: string } | null } | null;
		}[];
	};
	collections?: { nodes?: { id: string; title?: string }[] };
}

function minor(amount: string | null | undefined): number | null {
	if (typeof amount !== "string" || amount === "") return null;
	return toMinorUnits(amount);
}

function toSummary(raw: RawProductNode): ProductSummary {
	return {
		id: raw.id,
		title: raw.title ?? "",
		handle: raw.handle ?? "",
		status: raw.status ?? "DRAFT",
		vendor: raw.vendor ?? null,
		productType: raw.productType ?? null,
		tags: raw.tags ?? [],
		totalInventory: raw.totalInventory ?? 0,
		createdAt: raw.createdAt ?? null,
		updatedAt: raw.updatedAt ?? null,
	};
}

function toDetail(raw: RawProductNode): ProductDetail {
	return {
		...toSummary(raw),
		descriptionHtml: raw.descriptionHtml ?? null,
		options: (raw.options ?? []).map((option) => ({
			id: option.id,
			name: option.name ?? "",
			position: option.position ?? 0,
			values: option.values ?? [],
		})),
		variants: (raw.variants?.nodes ?? []).map((variant) => ({
			id: variant.id,
			title: variant.title ?? "",
			sku: variant.sku ?? null,
			barcode: variant.barcode ?? null,
			price: minor(variant.price) ?? 0,
			compareAtPrice: minor(variant.compareAtPrice),
			unitCost: minor(variant.inventoryItem?.unitCost?.amount),
			tracked: variant.inventoryItem?.tracked ?? false,
			inventoryPolicy: variant.inventoryPolicy ?? "DENY",
			inventoryQuantity: variant.inventoryQuantity ?? 0,
			inventoryItemId: variant.inventoryItem?.id ?? null,
			optionValues: (variant.selectedOptions ?? []).map((option) => ({
				name: option.name ?? "",
				value: option.value ?? "",
			})),
		})),
		media: (raw.media?.nodes ?? []).map((media) => ({
			id: media.id,
			alt: media.alt ?? null,
			mediaContentType: media.mediaContentType ?? "IMAGE",
			url: media.preview?.image?.url ?? null,
		})),
		collections: (raw.collections?.nodes ?? []).map((collection) => ({
			id: collection.id,
			title: collection.title ?? "",
		})),
	};
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** Build the Shopify search expression from the view's filters. */
export function productQuery(filter: ProductViewFilter): string | null {
	const parts: string[] = [];
	const term = filter.search?.trim();
	if (term) parts.push(term);
	if (filter.status) parts.push(`status:${filter.status.toLowerCase()}`);
	if (filter.productType)
		parts.push(`product_type:"${filter.productType.replaceAll('"', "")}"`);
	if (filter.vendor) parts.push(`vendor:"${filter.vendor.replaceAll('"', "")}"`);
	if (filter.tag) parts.push(`tag:"${filter.tag.replaceAll('"', "")}"`);
	// The admin's low-stock lens: ten units or fewer left across locations.
	if (filter.lowStock) parts.push("inventory_total:<=10");
	return parts.length === 0 ? null : parts.join(" AND ");
}

export async function listLiveProducts(
	deps: { db: ViewerContext["db"]; config: ViewerContext["config"]; fetchImpl?: typeof fetch },
	storeId: string,
	input: {
		first?: number | null;
		after?: string | null;
		sortKey?: string | null;
		reverse?: boolean | null;
		filter?: ProductViewFilter | null;
	},
): Promise<{ nodes: ProductSummary[]; hasNextPage: boolean; endCursor: string | null }> {
	const filter = input.filter ?? {};
	const data = await adminRead<{
		products?: { nodes?: RawProductNode[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } };
	}>(deps, {
		storeId,
		group: "CATALOG",
		area: "catalog",
		key: `products:${JSON.stringify(filter)}:${input.sortKey ?? ""}:${input.after ?? ""}`,
		document: PRODUCT_LIST,
		variables: {
			first: Math.min(Math.max(input.first ?? 25, 1), 100),
			after: input.after ?? null,
			query: productQuery(filter),
			sortKey: input.sortKey ?? null,
			reverse: input.reverse ?? null,
		},
	});
	const connection = data.products;
	return {
		nodes: (connection?.nodes ?? []).map(toSummary),
		hasNextPage: connection?.pageInfo?.hasNextPage ?? false,
		endCursor: connection?.pageInfo?.endCursor ?? null,
	};
}

export async function getLiveProduct(
	deps: { db: ViewerContext["db"]; config: ViewerContext["config"]; fetchImpl?: typeof fetch },
	storeId: string,
	id: string,
): Promise<ProductDetail | null> {
	const data = await adminRead<{ product?: RawProductNode | null }>(deps, {
		storeId,
		group: "CATALOG",
		area: "catalog",
		key: `product:${id}`,
		document: PRODUCT_DETAIL,
		variables: { id },
	});
	return data.product ? toDetail(data.product) : null;
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

export interface ProductOptionInput {
	name: string;
	values: string[];
}

export interface ProductVariantInput {
	id?: string | null;
	optionValues: { name: string; value: string }[];
	price: number;
	compareAtPrice?: number | null;
	sku?: string | null;
	barcode?: string | null;
	unitCost?: number | null;
	tracked?: boolean | null;
	inventoryPolicy?: string | null;
	/** Absolute available quantity at `locationId`; create only. */
	quantity?: number | null;
}

export interface ProductWriteInput {
	storeId: string;
	title: string;
	handle?: string | null;
	descriptionHtml?: string | null;
	status?: string | null;
	vendor?: string | null;
	productType?: string | null;
	tags?: string[] | null;
	options?: ProductOptionInput[] | null;
	variants?: ProductVariantInput[] | null;
	/** Images added in this write, by public URL. */
	media?: { url: string; alt?: string | null }[] | null;
	/** Media ids removed in this write. */
	removeMediaIds?: string[] | null;
	locationId?: string | null;
}

function money(amount: number | null | undefined): string | null {
	if (amount === null || amount === undefined) return null;
	return (amount / 100).toFixed(2);
}

function productSetInput(input: ProductWriteInput): Record<string, unknown> {
	// A product with no explicit option still needs its default option, or
	// the API rejects the variant with "product options input is required".
	const hasOptions = Boolean(input.options && input.options.length > 0);
	const options = hasOptions
		? (input.options ?? []).map((option) => ({
				name: option.name,
				values: option.values.map((value) => ({ name: value })),
			}))
		: [{ name: "Title", values: [{ name: "Default Title" }] }];
	return {
		title: input.title,
		handle: input.handle ?? null,
		descriptionHtml: input.descriptionHtml ?? null,
		// An omitted status keeps the product's own; null is rejected.
		status: input.status ?? undefined,
		vendor: input.vendor ?? null,
		productType: input.productType ?? null,
		tags: input.tags ?? null,
		// Options only travel with variants; sending them alone is rejected.
		productOptions: input.variants ? options : undefined,
		variants:
			input.variants?.map((variant) => ({
				id: variant.id ?? undefined,
				optionValues:
					variant.optionValues.length > 0
						? variant.optionValues.map((value) => ({
								optionName: value.name,
								name: value.value,
							}))
						: [{ optionName: "Title", name: "Default Title" }],
				price: money(variant.price),
				compareAtPrice: money(variant.compareAtPrice),
				sku: variant.sku ?? null,
				barcodes: variant.barcode ? [{ value: variant.barcode }] : undefined,
				// An omitted policy or cost is left to the store; sending an
				// explicit null is rejected as "not included in the list".
				inventoryItem:
					variant.unitCost !== null &&
					variant.unitCost !== undefined ||
					variant.tracked !== null && variant.tracked !== undefined
						? {
								cost: money(variant.unitCost) ?? undefined,
								tracked: variant.tracked ?? undefined,
							}
						: undefined,
				inventoryPolicy: variant.inventoryPolicy ?? undefined,
				inventoryQuantities:
					input.locationId && variant.quantity !== null && variant.quantity !== undefined
						? [
								{
									locationId: input.locationId,
									name: "available",
									quantity: variant.quantity,
								},
							]
						: undefined,
			})) ?? null,
	};
}

/** Refresh the mirror from a product write's result. */
async function mirrorAfterWrite(
	ctx: ViewerContext,
	storeId: string,
	raw: RawProductNode,
): Promise<string> {
	const [store] = await ctx.db
		.select({ shopDomain: shoptifyStores.shopDomain })
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, storeId))
		.limit(1);
	if (!store) throw new DomainError("NOT_FOUND", "Store not found.");
	const result = await ingestProductWebhook(ctx.db, {
		shopDomain: store.shopDomain,
		payload: {
			id: numericShopifyId(raw.id),
			title: raw.title,
			status: raw.status,
			variants: (raw.variants?.nodes ?? []).map((variant) => ({
				id: numericShopifyId(variant.id),
				sku: variant.sku ?? undefined,
			})),
		},
	});
	return result.productId;
}


/** Attach images to an existing product; the API takes media on this call. */
async function attachMedia(
	ctx: ViewerContext,
	storeId: string,
	id: string,
	media: { url: string; alt?: string | null }[],
	deps: WriteDeps,
): Promise<void> {
	if (media.length === 0) return;
	for (const image of media) {
		if (!/^https:\/\//i.test(image.url.trim())) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"Product media must be an HTTPS image URL.",
			);
		}
	}
	const data = await adminWrite<{
		productUpdate?: {
			product?: RawProductNode | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId,
		group: "CATALOG",
		area: "catalog",
		document: PRODUCT_UPDATE_WITH_MEDIA,
		variables: {
			product: { id },
			media: media.map((image) => ({
				originalSource: image.url,
				alt: image.alt ?? null,
				mediaContentType: "IMAGE",
			})),
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.media.add",
			resourceType: "shoptify_product",
			resourceId: id,
			newData: { added: media.length },
		},
	});
	rejectUserErrors(data.productUpdate?.userErrors, "Could not add the product media");
}

export async function createProduct(
	ctx: ViewerContext,
	input: ProductWriteInput,
	deps: WriteDeps = {},
): Promise<ProductDetail> {
	const data = await adminWrite<{
		productSet?: {
			product?: RawProductNode | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: PRODUCT_SET,
		variables: {
			input: productSetInput(input),
			identifier: null,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.create",
			resourceType: "shoptify_product",
			newData: { title: input.title, status: input.status ?? "DRAFT" },
		},
	});
	rejectUserErrors(data.productSet?.userErrors, "Could not create the product");
	if (!data.productSet?.product) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Could not create the product: Shopify returned no product.",
		);
	}
	await mirrorAfterWrite(ctx, input.storeId, data.productSet.product);
	const id = data.productSet.product.id;
	await attachMedia(ctx, input.storeId, id, input.media ?? [], deps);
	const detail = await getLiveProduct(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		id,
	);
	if (!detail) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The product was written but could not be read back.",
		);
	}
	return detail;
}

export async function updateProduct(
	ctx: ViewerContext,
	input: ProductWriteInput & { id: string },
	deps: WriteDeps = {},
): Promise<ProductDetail> {
	if (input.removeMediaIds?.length) {
		const removal = await adminWrite<{
			fileDelete?: { deletedFileIds?: string[]; userErrors?: ShopifyUserError[] };
		}>(ctx, {
			storeId: input.storeId,
			group: "CATALOG",
			area: "catalog",
			document: FILE_DELETE,
			variables: { fileIds: input.removeMediaIds },
			fetchImpl: deps.fetchImpl,
			audit: {
				action: "shoptify.product.media.remove",
				resourceType: "shoptify_product",
				resourceId: input.id,
				newData: { removed: input.removeMediaIds.length },
			},
		});
		rejectUserErrors(removal.fileDelete?.userErrors, "Could not remove the media");
	}

	const data = await adminWrite<{
		productSet?: {
			product?: RawProductNode | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: PRODUCT_SET,
		variables: {
			input: productSetInput(input),
			identifier: { id: input.id },
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.update",
			resourceType: "shoptify_product",
			resourceId: input.id,
			newData: { title: input.title, status: input.status ?? null },
		},
	});
	rejectUserErrors(data.productSet?.userErrors, "Could not update the product");
	if (!data.productSet?.product) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Could not update the product: Shopify returned no product.",
		);
	}
	await mirrorAfterWrite(ctx, input.storeId, data.productSet.product);
	await attachMedia(ctx, input.storeId, input.id, input.media ?? [], deps);
	const detail = await getLiveProduct(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.id,
	);
	if (!detail) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The product was written but could not be read back.",
		);
	}
	return detail;
}

export async function duplicateProduct(
	ctx: ViewerContext,
	input: { storeId: string; id: string; newTitle?: string | null },
	deps: WriteDeps = {},
): Promise<ProductSummary> {
	const data = await adminWrite<{
		productDuplicate?: {
			newProduct?: RawProductNode | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: PRODUCT_DUPLICATE,
		variables: {
			productId: input.id,
			newTitle: input.newTitle ?? null,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.duplicate",
			resourceType: "shoptify_product",
			resourceId: input.id,
		},
	});
	rejectUserErrors(data.productDuplicate?.userErrors, "Could not duplicate the product");
	if (!data.productDuplicate?.newProduct) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Could not duplicate the product: Shopify returned no product.",
		);
	}
	await mirrorAfterWrite(ctx, input.storeId, data.productDuplicate.newProduct);
	return toSummary(data.productDuplicate.newProduct);
}

export async function deleteProduct(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		productDelete?: {
			deletedProductId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: PRODUCT_DELETE,
		variables: { input: { id: input.id } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.delete",
			resourceType: "shoptify_product",
			resourceId: input.id,
		},
	});
	rejectUserErrors(data.productDelete?.userErrors, "Could not delete the product");
	if (!data.productDelete?.deletedProductId) return false;
	const [store] = await ctx.db
		.select({ shopDomain: shoptifyStores.shopDomain })
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, input.storeId))
		.limit(1);
	if (store) {
		await deleteProductWebhook(ctx.db, {
			shopDomain: store.shopDomain,
			payload: { id: numericShopifyId(input.id) },
		});
	}
	return true;
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_BYTES = 2_000_000;

/** Columns the import understands; the header row names them. */
export const IMPORT_COLUMNS = [
	"title",
	"handle",
	"status",
	"vendor",
	"product_type",
	"tags",
	"description_html",
	"option_name",
	"option_values",
	"variant_sku",
	"variant_price",
	"variant_compare_at_price",
	"variant_cost",
	"variant_barcode",
	"variant_quantity",
] as const;

/** A minimal RFC 4180 parser: quotes, escaped quotes, CRLF, embedded newlines. */
export function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];
	let field = "";
	let quoted = false;
	for (let index = 0; index < text.length; index += 1) {
		const char = text[index];
		if (quoted) {
			if (char === '"') {
				if (text[index + 1] === '"') {
					field += '"';
					index += 1;
				} else {
					quoted = false;
				}
			} else {
				field += char;
			}
			continue;
		}
		if (char === '"') {
			quoted = true;
		} else if (char === ",") {
			row.push(field);
			field = "";
		} else if (char === "\n") {
			row.push(field);
			rows.push(row);
			row = [];
			field = "";
		} else if (char !== "\r") {
			field += char;
		}
	}
	if (field !== "" || row.length > 0) {
		row.push(field);
		rows.push(row);
	}
	return rows;
}


export type ImportProblem =
	| "empty"
	| "missingTitle"
	| "tooManyRows"
	| "tooLarge"
	| null;

export interface ImportInspection {
	ok: boolean;
	problem: ImportProblem;
	bytes: number;
	dataRows: number;
	header: string[];
	preview: string[][];
}

/**
 * Check a CSV against the import contract before any store call: the byte and
 * row caps, the required title column, and a preview of the header and rows.
 */
export function inspectProductCsv(csv: string): ImportInspection {
	const bytes = new TextEncoder().encode(csv).length;
	const rows = parseCsv(csv).filter((row) =>
		row.some((cell) => cell.trim() !== ""),
	);
	const header = (rows[0] ?? []).map((cell) => cell.trim().toLowerCase());
	const dataRows = Math.max(rows.length - 1, 0);
	const base = {
		bytes,
		dataRows,
		header,
		preview: rows.slice(0, 6),
	};
	if (rows.length === 0) {
		return { ...base, ok: false, problem: "empty" };
	}
	if (!header.includes("title")) {
		return { ...base, ok: false, problem: "missingTitle" };
	}
	if (bytes > IMPORT_MAX_BYTES) {
		return { ...base, ok: false, problem: "tooLarge" };
	}
	if (dataRows > IMPORT_MAX_ROWS) {
		return { ...base, ok: false, problem: "tooManyRows" };
	}
	if (dataRows === 0) {
		return { ...base, ok: false, problem: "empty" };
	}
	return { ...base, ok: true, problem: null };
}

export interface ImportRow {
	line: number;
	input: Record<string, unknown>;
}

/**
 * Turn the documented CSV into one `ProductSetInput` per row.
 *
 * Grouping is one product per row: the option columns describe the product's
 * first option and variant columns its first variant, which is the shape the
 * admin's own CSV export uses for single-variant products.
 */
export function importRowsFromCsv(csv: string): ImportRow[] {
	const rows = parseCsv(csv).filter((row) => row.some((cell) => cell.trim() !== ""));
	if (rows.length === 0) {
		throw new DomainError("VALIDATION_FAILED", "The file is empty.");
	}
	const header = rows[0].map((cell) => cell.trim().toLowerCase());
	const missing = ["title"].filter((column) => !header.includes(column));
	if (missing.length > 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`The file is missing the required column: ${missing.join(", ")}.`,
		);
	}
	const cell = (row: string[], column: string) => {
		const index = header.indexOf(column);
		return index === -1 ? "" : (row[index] ?? "").trim();
	};
	return rows.slice(1).map((row, offset) => {
		const optionName = cell(row, "option_name");
		const optionValues = cell(row, "option_values")
			.split("|")
			.map((value) => value.trim())
			.filter(Boolean);
		const price = cell(row, "variant_price");
		const input: Record<string, unknown> = {
			title: cell(row, "title"),
			handle: cell(row, "handle") || null,
			status: cell(row, "status").toUpperCase() || "DRAFT",
			vendor: cell(row, "vendor") || null,
			productType: cell(row, "product_type") || null,
			tags: cell(row, "tags")
				.split(",")
				.map((tag) => tag.trim())
				.filter(Boolean),
			descriptionHtml: cell(row, "description_html") || null,
			productOptions:
				optionName && optionValues.length > 0
					? [{ name: optionName, values: optionValues.map((value) => ({ name: value })) }]
					: null,
			variants: [
				{
					optionValues:
						optionName && optionValues.length > 0
							? [{ optionName, name: optionValues[0] }]
							: [],
					price: price ? price : null,
					compareAtPrice: cell(row, "variant_compare_at_price") || null,
					sku: cell(row, "variant_sku") || null,
					barcodes: cell(row, "variant_barcode")
						? [{ value: cell(row, "variant_barcode") }]
						: undefined,
					inventoryItem: {
						cost: cell(row, "variant_cost") || null,
						tracked: true,
					},
					inventoryQuantities: cell(row, "variant_quantity")
						? [
								{
									locationId: null,
									name: "available",
									quantity: Number(cell(row, "variant_quantity")),
								},
							]
						: undefined,
				},
			],
		};
		return { line: offset + 2, input };
	});
}

/**
 * Point each imported quantity at a real location. `ProductSetInput` requires
 * an id, and a CSV does not carry one, so the import uses the store's first
 * active location.
 */
export function withImportLocation(
	rows: ImportRow[],
	locationId: string,
): ImportRow[] {
	return rows.map((row) => {
		const variants = row.input.variants as
			| { inventoryQuantities?: { locationId?: string | null }[] }[]
			| null
			| undefined;
		if (!variants) return row;
		return {
			...row,
			input: {
				...row.input,
				variants: variants.map((variant) => {
					const quantities = variant.inventoryQuantities;
					if (!quantities?.length) return variant;
					return {
						...variant,
						inventoryQuantities: quantities.map((quantity) => ({
							...quantity,
							locationId,
						})),
					};
				}),
			},
		};
	});
}

export async function startProductImport(
	ctx: ViewerContext,
	input: { storeId: string; csv: string },
	deps: WriteDeps = {},
): Promise<{ operationId: string; rows: number }> {
	// The same contract the dialog previews, enforced again on the server.
	const inspection = inspectProductCsv(input.csv);
	if (!inspection.ok) {
		throw new DomainError(
			"VALIDATION_FAILED",
			inspection.problem === "tooLarge"
				? `The file is larger than the ${Math.round(IMPORT_MAX_BYTES / 1000)} kB limit.`
				: inspection.problem === "tooManyRows"
					? `The file has more than ${IMPORT_MAX_ROWS} rows. Split it and retry.`
					: inspection.problem === "missingTitle"
						? "The file is missing the required column: title."
						: "The file has no product rows.",
		);
	}
	const parsedRows = importRowsFromCsv(input.csv);
	const wantsQuantities = parsedRows.some((row) => {
		const variants = row.input.variants as
			| { inventoryQuantities?: unknown[] }[]
			| null
			| undefined;
		return (variants ?? []).some((variant) => variant.inventoryQuantities?.length);
	});
	let rows = parsedRows;
	if (wantsQuantities) {
		const locations = await listLocations(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			input.storeId,
		);
		const locationId = locations.find((location) => location.isActive)?.id;
		if (!locationId) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"The import sets quantities, but this store has no active location.",
			);
		}
		rows = withImportLocation(parsedRows, locationId);
	}

	const staged = await adminWrite<{
		stagedUploadsCreate?: {
			stagedTargets?: {
				url: string;
				parameters: { name: string; value: string }[];
			}[];
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: STAGED_UPLOADS_CREATE,
		variables: {
			input: [
				{
					resource: "BULK_MUTATION_VARIABLES",
					filename: "products.jsonl",
					mimeType: "text/jsonl",
					httpMethod: "POST",
				},
			],
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.import.upload",
			resourceType: "shoptify_store",
			resourceId: input.storeId,
		},
	});
	rejectUserErrors(staged.stagedUploadsCreate?.userErrors, "Could not prepare the import");
	const target = staged.stagedUploadsCreate?.stagedTargets?.[0];
	if (!target) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify did not return an upload target for the import.",
		);
	}

	const body = new FormData();
	for (const parameter of target.parameters) {
		body.append(parameter.name, parameter.value);
	}
	const jsonl = rows.map((row) => JSON.stringify({ input: row.input })).join("\n");
	body.append("file", new Blob([jsonl], { type: "text/jsonl" }), "products.jsonl");
	const transport = deps.fetchImpl ?? fetch;
	const upload = await transport(target.url, { method: "POST", body });
	if (!upload.ok) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Shopify refused the import upload (HTTP ${upload.status}).`,
		);
	}

	let run: {
		bulkOperationRunMutation?: {
			bulkOperation?: { id: string; status: string } | null;
			userErrors?: ShopifyUserError[];
		};
	};
	try {
		run = await adminWrite<{
			bulkOperationRunMutation?: {
				bulkOperation?: { id: string; status: string } | null;
				userErrors?: ShopifyUserError[];
			};
		}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: BULK_RUN,
		variables: {
			mutation: IMPORT_MUTATION,
			// The staged target's object key is the path the bulk mutation reads.
			path:
				target.parameters.find((parameter) => parameter.name === "key")
					?.value ?? target.url,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.import",
			resourceType: "shoptify_store",
			resourceId: input.storeId,
			newData: { rows: rows.length },
		},
	});
	} catch (cause) {
		if (/bulkOperationRunMutation|bulk mutations?/i.test((cause as Error).message)) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"Shopify denied the bulk import. Enable Bulk mutations for the app in the Dev Dashboard (Apps → Settings → Access requests), then retry.",
			);
		}
		throw cause;
	}
	rejectUserErrors(
		run.bulkOperationRunMutation?.userErrors,
		"Could not start the import",
	);
	const operation = run.bulkOperationRunMutation?.bulkOperation;
	if (!operation) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify did not start the import operation.",
		);
	}
	return { operationId: operation.id, rows: rows.length };
}

export interface ImportStatus {
	id: string;
	status: string;
	errorCode: string | null;
	objectCount: number;
	succeeded: number | null;
	failed: { line: number; message: string }[];
}

export async function productImportStatus(
	ctx: ViewerContext,
	input: { storeId: string; operationId: string },
	deps: WriteDeps = {},
): Promise<ImportStatus> {
	const data = await adminRead<{
		bulkOperation?: {
			id: string;
			status: string;
			errorCode?: string | null;
			objectCount?: number;
			url?: string | null;
		} | null;
	}>({ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl }, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		key: `bulk:${input.operationId}`,
		document: BULK_STATUS,
		variables: { id: input.operationId },
	});
	const operation = data.bulkOperation;
	if (!operation) {
		throw new DomainError("NOT_FOUND", "Import operation not found.");
	}
	const status: ImportStatus = {
		id: operation.id,
		status: operation.status,
		errorCode: operation.errorCode ?? null,
		objectCount: operation.objectCount ?? 0,
		succeeded: null,
		failed: [],
	};
	if (operation.url && operation.status === "COMPLETED") {
		const transport = deps.fetchImpl ?? fetch;
		const result = await transport(operation.url);
		if (result.ok) {
			const text = await result.text();
			let succeeded = 0;
			for (const line of text.split("\n")) {
				if (line.trim() === "") continue;
				try {
					const row = JSON.parse(line) as {
						data?: { productSet?: { userErrors?: ShopifyUserError[] } };
						errors?: { message?: string }[];
					};
					const errors = row.data?.productSet?.userErrors ?? [];
					if (row.errors?.length) {
						status.failed.push({
							line: status.failed.length + 2,
							message: row.errors[0]?.message ?? "Shopify rejected the row.",
						});
					} else if (errors.length > 0) {
						status.failed.push({
							line: status.failed.length + 2,
							message: errors.map((error) => error.message).join("; "),
						});
					} else {
						succeeded += 1;
					}
				} catch {
					status.failed.push({
						line: status.failed.length + 2,
						message: "The result line could not be parsed.",
					});
				}
			}
			status.succeeded = succeeded;
		}
	}
	return status;
}
