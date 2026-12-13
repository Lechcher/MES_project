/**
 * Product create / update / delete against Shopify, mirrored locally.
 *
 * Shopify is authoritative: the write must succeed first, then the returned
 * product is ingested into the local catalog (the same upsert the webhook
 * uses), so the board shows the row immediately instead of waiting for a
 * webhook delivery. Deletion removes the local mirror after Shopify accepted
 * it; variants cascade with the product.
 */

import { and, eq } from "drizzle-orm";
import { shoptifyProducts, shoptifyStores } from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import {
	adminWrite,
	rejectUserErrors,
	type ShopifyUserError,
	type WriteDeps,
} from "./admin";
import { getProductById, ingestProductWebhook } from "./catalog";

const PRODUCT_FIELDS = /* GraphQL */ `
	id
	title
	handle
	status
	variants(first: 50) {
		nodes { id sku }
	}
`;

const PRODUCT_CREATE = /* GraphQL */ `
	mutation ProductCreate($input: ProductCreateInput!) {
		productCreate(input: $input) {
			product { ${PRODUCT_FIELDS} }
			userErrors { field message }
		}
	}
`;

const PRODUCT_UPDATE = /* GraphQL */ `
	mutation ProductUpdate($input: ProductUpdateInput!) {
		productUpdate(input: $input) {
			product { ${PRODUCT_FIELDS} }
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

interface RawProduct {
	id: string;
	title?: string;
	status?: string;
	handle?: string;
	variants?: { nodes?: { id: string; sku?: string | null }[] };
}

async function shopDomainOf(ctx: ViewerContext, storeId: string) {
	const [store] = await ctx.db
		.select({ shopDomain: shoptifyStores.shopDomain })
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, storeId))
		.limit(1);
	if (!store) throw new DomainError("NOT_FOUND", "Store not found.");
	return store.shopDomain;
}

async function mirrorProduct(
	ctx: ViewerContext,
	storeId: string,
	raw: RawProduct,
	withVariants: boolean,
): Promise<string> {
	const shopDomain = await shopDomainOf(ctx, storeId);
	const result = await ingestProductWebhook(ctx.db, {
		shopDomain,
		payload: {
			id: raw.id,
			title: raw.title,
			status: raw.status,
			// A create must land its default variant so the row renders; an
			// update leaves the existing variant rows (and their prices) alone.
			variants: withVariants
				? (raw.variants?.nodes ?? []).map((variant) => ({
						id: variant.id,
						sku: variant.sku ?? undefined,
					}))
				: undefined,
		},
	});
	return result.productId;
}

export interface CreateProductInput {
	storeId: string;
	title: string;
	handle?: string | null;
	descriptionHtml?: string | null;
	status?: string | null;
}

export async function createProduct(
	ctx: ViewerContext,
	input: CreateProductInput,
	deps: WriteDeps = {},
) {
	const data = await adminWrite<{
		productCreate?: {
			product?: RawProduct | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: PRODUCT_CREATE,
		variables: {
			input: {
				title: input.title,
				handle: input.handle ?? null,
				descriptionHtml: input.descriptionHtml ?? null,
				status: input.status ?? "DRAFT",
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.create",
			resourceType: "shoptify_product",
			newData: { title: input.title, status: input.status ?? "DRAFT" },
		},
	});
	rejectUserErrors(
		data.productCreate?.userErrors,
		"Could not create the product",
	);
	const product = data.productCreate?.product;
	if (!product) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Could not create the product: Shopify returned no product.",
		);
	}
	const localId = await mirrorProduct(ctx, input.storeId, product, true);
	const row = await getProductById(ctx.db, localId);
	if (!row) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The product was written but could not be read back.",
		);
	}
	return row;
}

export interface UpdateProductInput {
	storeId: string;
	id: string;
	title?: string | null;
	handle?: string | null;
	descriptionHtml?: string | null;
	status?: string | null;
}

export async function updateProduct(
	ctx: ViewerContext,
	input: UpdateProductInput,
	deps: WriteDeps = {},
) {
	const data = await adminWrite<{
		productUpdate?: {
			product?: RawProduct | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CATALOG",
		area: "catalog",
		document: PRODUCT_UPDATE,
		variables: {
			input: {
				id: input.id,
				title: input.title ?? null,
				handle: input.handle ?? null,
				descriptionHtml: input.descriptionHtml ?? null,
				status: input.status ?? null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.product.update",
			resourceType: "shoptify_product",
			resourceId: input.id,
			newData: { title: input.title ?? null, status: input.status ?? null },
		},
	});
	rejectUserErrors(
		data.productUpdate?.userErrors,
		"Could not update the product",
	);
	const product = data.productUpdate?.product;
	if (!product) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Could not update the product: Shopify returned no product.",
		);
	}
	const localId = await mirrorProduct(ctx, input.storeId, product, false);
	const row = await getProductById(ctx.db, localId);
	if (!row) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The product was written but could not be read back.",
		);
	}
	return row;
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
	rejectUserErrors(
		data.productDelete?.userErrors,
		"Could not delete the product",
	);
	if (!data.productDelete?.deletedProductId) return false;
	await ctx.db
		.delete(shoptifyProducts)
		.where(
			and(
				eq(shoptifyProducts.storeId, input.storeId),
				eq(shoptifyProducts.shopifyProductId, input.id),
			),
		);
	return true;
}
