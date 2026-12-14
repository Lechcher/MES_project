/**
 * Resolvers for the commerce management surfaces added on top of the original
 * shoptify board: drafts and abandoned checkouts, collections and inventory,
 * purchase orders and transfers, gift cards, segments and companies, discounts,
 * and the analytics dashboard.
 *
 * The layer is deliberately thin: every field authorizes its own operation,
 * delegates to a domain helper in `../../domain/shoptify/*`, and returns the
 * shape that helper already normalized. Shopify-first writes, cache
 * invalidation, and audit events live in the domain.
 */

import { eq } from "drizzle-orm";
import { shoptifyVariants } from "../../db/schema";
import type { AdminDeps } from "../../domain/shoptify/admin";
import {
	backfillRecentOrders,
	commerceAnalytics,
} from "../../domain/shoptify/analytics";
import {
	createCompany,
	createCompanyContact,
	createCompanyLocation,
	createSegment,
	deleteCompany,
	deleteCompanyContact,
	deleteCompanyLocation,
	deleteSegment,
	duplicateSegment,
	getCompany,
	listCompanies,
	listSegmentMembers,
	listSegments,
	updateCompany,
	updateCompanyContact,
	updateCompanyLocation,
	updateSegment,
} from "../../domain/shoptify/customers-surface";
import {
	bulkStoreCustomers,
	createStoreCustomer,
	createStoreCustomerAddress,
	customerActivationUrl,
	deleteStoreCustomer,
	deleteStoreCustomerAddress,
	getStoreCustomer,
	listStoreCustomers,
	mergeStoreCustomers,
	requestStoreCustomerErasure,
	sendStoreCustomerInvite,
	setDefaultStoreCustomerAddress,
	startStoreCustomerImport,
	storeCustomerImportStatus,
	updateStoreCustomer,
	updateStoreCustomerAddress,
	updateStoreCustomerConsent,
	updateStoreCustomerTax,
	adjustStoreCredit,
	type ConsentChannel,
	type CustomerBulkAction,
	type StoreCustomerSortKey,
} from "../../domain/shoptify/customers-live";
import { exportShoptifyCustomers } from "../../domain/shoptify/exports";
import {
	activateDiscount,
	createDiscount,
	deactivateDiscount,
	deleteDiscount,
	getDiscount,
	listDiscounts,
	updateDiscount,
} from "../../domain/shoptify/discounts-surface";
import {
	calculateDraftOrder,
	completeDraftOrder,
	convertCheckoutToDraft,
	createDraftOrder,
	deleteDraftOrder,
	duplicateDraftOrder,
	getAbandonedCheckout,
	getDraftOrder,
	listAbandonedCheckouts,
	listDraftOrders,
	markDraftPaid,
	sendDraftInvoice,
	updateDraftOrder,
} from "../../domain/shoptify/orders-surface";
import {
	type CancelReason,
	type HoldReason,
	archiveOrder,
	cancelOrder,
	fulfillOrder,
	getOrderDetail,
	holdOrder,
	markOrderPaid,
	releaseOrderHold,
	unarchiveOrder,
} from "../../domain/shoptify/orders-admin";
import {
	createProduct,
	deleteProduct,
	duplicateProduct,
	getLiveProduct,
	listLiveProducts,
	productImportStatus,
	startProductImport,
	updateProduct,
} from "../../domain/shoptify/products-live";
import { backfillProducts } from "../../domain/shoptify/catalog";
import {
	adjustGiftCard,
	adjustInventory,
	cancelTransfer,
	changeCollectionProducts,
	createCollection,
	createTransfer,
	deactivateGiftCard,
	deleteCollection,
	editTransfer,
	getCollection,
	getGiftCard,
	getPurchaseOrder,
	getTransfer,
	issueGiftCard,
	listCollections,
	listGiftCards,
	listLocations,
	listPurchaseOrders,
	listTransfers,
	listInventoryGrid,
	listVariantInventoryLevels,
	markTransferReady,
	duplicateCollection,
	duplicateTransfer,
	deleteTransfer,
	receiveTransfer,
	shipTransfer,
	reorderCollectionProducts,
	setInventoryQuantity,
	setTransferItems,
	transferScopeMessage,
	updateCollection,
	updateGiftCard,
	updateInventoryItem,
} from "../../domain/shoptify/products-surface";
import { authorize } from "../access";
import type { ViewerContext } from "../context";
import { DomainError } from "../errors";

type Resolver = (
	parent: unknown,
	args: any,
	contextValue: any,
	info: unknown,
) => unknown;

/** Reads take the connection settings plus the database handle. */

/** GraphQL DateTime values arrive as Date or ISO text; normalize to ISO. */
function customerIso(value: unknown): string | null {
	if (!value) return null;
	if (value instanceof Date) return value.toISOString();
	return String(value);
}

function customerFilter(input: Record<string, unknown> | null | undefined) {
	if (!input) return null;
	return {
		search: (input.search as string | null) ?? null,
		email: (input.email as string | null) ?? null,
		firstName: (input.firstName as string | null) ?? null,
		lastName: (input.lastName as string | null) ?? null,
		tag: (input.tag as string | null) ?? null,
		country: (input.country as string | null) ?? null,
		state: (input.state as string | null) ?? null,
		emailMarketingState:
			(input.emailMarketingState as string | null) ?? null,
		smsMarketingState: (input.smsMarketingState as string | null) ?? null,
		ordersMin: (input.ordersMin as number | null) ?? null,
		ordersMax: (input.ordersMax as number | null) ?? null,
		spentMin: (input.spentMin as number | null) ?? null,
		spentMax: (input.spentMax as number | null) ?? null,
		createdAfter: customerIso(input.createdAfter),
		createdBefore: customerIso(input.createdBefore),
		updatedAfter: customerIso(input.updatedAfter),
		updatedBefore: customerIso(input.updatedBefore),
		query: (input.query as string | null) ?? null,
	};
}

function readDeps(ctx: ViewerContext): AdminDeps {
	return { db: ctx.db, config: ctx.config };
}

/** Wrap a domain cursor page into the contract's connection shape. */
function cursorConnection<T>(page: {
	nodes: T[];
	hasNextPage: boolean;
	endCursor: string | null;
	totalCount?: number | null;
}): {
	nodes: T[];
	pageInfo: { hasNextPage: boolean; endCursor: string | null };
	totalCount?: number | null;
} {
	const connection: {
		nodes: T[];
		pageInfo: { hasNextPage: boolean; endCursor: string | null };
		totalCount?: number | null;
	} = {
		nodes: page.nodes,
		pageInfo: {
			hasNextPage: page.hasNextPage,
			endCursor: page.endCursor ?? null,
		},
	};
	// Only carry the aggregate when the read provides it, so connections whose
	// contract type has no `totalCount` keep their current shape.
	if ("totalCount" in page) connection.totalCount = page.totalCount ?? null;
	return connection;
}

/** Map the product write input onto the domain's productSet input. */
function productWriteInput(input: any) {
	return {
		storeId: String(input.storeId),
		title: String(input.title),
		handle: input.handle ?? null,
		descriptionHtml: input.descriptionHtml ?? null,
		status: input.status ?? null,
		vendor: input.vendor ?? null,
		productType: input.productType ?? null,
		tags: input.tags ? input.tags.map(String) : null,
		options: input.options
			? input.options.map((option: any) => ({
					name: String(option.name),
					values: (option.values ?? []).map(String),
				}))
			: null,
		variants: input.variants
			? input.variants.map((variant: any) => ({
					id: variant.id ? String(variant.id) : null,
					optionValues: (variant.optionValues ?? []).map((value: any) => ({
						name: String(value.name),
						value: String(value.value),
					})),
					price: Number(variant.price),
					compareAtPrice: variant.compareAtPrice ?? null,
					sku: variant.sku ?? null,
					barcode: variant.barcode ?? null,
					unitCost: variant.unitCost ?? null,
					tracked: variant.tracked ?? null,
					inventoryPolicy: variant.inventoryPolicy ?? null,
					quantity: variant.quantity ?? null,
				}))
			: null,
		media: input.media
			? input.media.map((image: any) => ({
					url: String(image.url),
					alt: image.alt ?? null,
				}))
			: null,
		removeMediaIds: input.removeMediaIds
			? input.removeMediaIds.map(String)
			: null,
		locationId: input.locationId ? String(input.locationId) : null,
	};
}

/** Re-throw a denied transfer call with the scope instructions. */
async function withTransfer<T>(run: () => Promise<T>): Promise<T> {
	try {
		return await run();
	} catch (error) {
		const message = transferScopeMessage(error);
		if (message) throw new DomainError("VALIDATION_FAILED", message);
		throw error;
	}
}

function collectionWriteInput(input: any) {
	return {
		storeId: String(input.storeId),
		title: String(input.title),
		handle: input.handle ?? null,
		descriptionHtml: input.descriptionHtml ?? null,
		sortOrder: input.sortOrder ?? null,
		manualProductIds: input.productIds
			? input.productIds.map(String)
			: null,
		conditions: input.conditions
			? input.conditions.map((condition: any) => ({
					field: String(condition.field),
					values: (condition.values ?? []).map(String),
					relation: condition.relation ?? null,
				}))
			: null,
		matchType: input.matchType ?? null,
	};
}

function iso(value: Date | string): string {
	return value instanceof Date
		? value.toISOString()
		: new Date(value).toISOString();
}

function optionalIso(value: Date | string | null | undefined): string | null {
	if (value === null || value === undefined) return null;
	return iso(value);
}

function draftLines(items: any[]): {
	variantId: string | null;
	title: string | null;
	quantity: number;
	originalUnitPrice: number | null;
}[] {
	return (items ?? []).map((item: any) => ({
		variantId: item.variantId ? String(item.variantId) : null,
		title: item.title ?? null,
		quantity: Number(item.quantity),
		originalUnitPrice:
			item.originalUnitPrice === undefined || item.originalUnitPrice === null
				? null
				: Number(item.originalUnitPrice),
	}));
}

function discountKind(value: unknown) {
	return String(value) as
		| "CODE_BASIC"
		| "AUTOMATIC_BASIC"
		| "CODE_FREE_SHIPPING"
		| "AUTOMATIC_FREE_SHIPPING";
}

function discountInputOf(input: any) {
	return {
		storeId: String(input.storeId),
		kind: discountKind(input.kind),
		title: String(input.title),
		code: input.code ?? null,
		percentage:
			input.percentage === undefined || input.percentage === null
				? null
				: Number(input.percentage),
		amount:
			input.amount === undefined || input.amount === null
				? null
				: Number(input.amount),
		currency: input.currency ?? null,
		startsAt: iso(input.startsAt),
		endsAt: optionalIso(input.endsAt),
		usageLimit:
			input.usageLimit === undefined || input.usageLimit === null
				? null
				: Number(input.usageLimit),
	};
}

/** Map the contract's payment-terms input onto the domain shape. */
function draftTerms(value: any): {
	type: "RECEIPT" | "NET" | "FIXED";
	dueInDays?: number | null;
	dueDate?: string | null;
} | null {
	if (!value?.type) return null;
	const type = String(value.type).toUpperCase();
	if (type !== "RECEIPT" && type !== "NET" && type !== "FIXED") {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Payment terms must be RECEIPT, NET, or FIXED.",
			{ fields: [{ field: "paymentTerms.type", message: "Unknown terms type." }] },
		);
	}
	return {
		type,
		dueInDays: value.dueInDays ?? null,
		dueDate: value.dueDate ?? null,
	};
}

export const shoptifySurfaceQuery: Record<string, Resolver> = {
	shoptifyOrderDetail: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyOrderDetail");
		return getOrderDetail(ctx, String(args.orderId));
	},

	shoptifyDraftOrders: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftOrders");
		return cursorConnection(
			await listDraftOrders(readDeps(ctx), {
				storeId: String(args.storeId),
				first: args.first,
				after: args.after,
				search: args.search,
			}),
		);
	},

	shoptifyDraftOrder: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftOrder");
		return getDraftOrder(readDeps(ctx), String(args.storeId), String(args.id));
	},

	shoptifyAbandonedCheckouts: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyAbandonedCheckouts");
		return cursorConnection(
			await listAbandonedCheckouts(readDeps(ctx), {
				storeId: String(args.storeId),
				first: args.first,
				after: args.after,
				search: args.search,
			}),
		);
	},

	shoptifyAbandonedCheckout: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyAbandonedCheckout");
		return getAbandonedCheckout(
			readDeps(ctx),
			String(args.storeId),
			String(args.id),
		);
	},

	shoptifyCollections: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCollections");
		return cursorConnection(
			await listCollections(readDeps(ctx), {
				storeId: String(args.storeId),
				first: args.first,
				after: args.after,
				search: args.search,
			}),
		);
	},

	shoptifyCollection: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCollection");
		return getCollection(readDeps(ctx), String(args.storeId), String(args.id));
	},

	shoptifyStoreProducts: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreProducts");
		return cursorConnection(
			await listLiveProducts(readDeps(ctx), String(args.storeId), {
				first: args.first,
				after: args.after,
				sortKey: args.sortKey ?? null,
				reverse: args.reverse ?? null,
				filter: args.filter ?? null,
			}),
		);
	},

	shoptifyProduct: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyProduct");
		return getLiveProduct(
			readDeps(ctx),
			String(args.storeId),
			String(args.id),
		);
	},

	shoptifyInventoryGrid: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyInventoryGrid");
		return cursorConnection(
			await listInventoryGrid(readDeps(ctx), {
				storeId: String(args.storeId),
				locationId: String(args.locationId),
				search: args.search ?? null,
				lowStock: args.lowStock ?? null,
				first: args.first,
				after: args.after,
			}),
		);
	},

	shoptifyProductImportStatus: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyProductImportStatus");
		return productImportStatus(ctx, {
			storeId: String(args.storeId),
			operationId: String(args.operationId),
		});
	},

	shoptifyLocations: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyLocations");
		return listLocations(readDeps(ctx), String(args.storeId));
	},

	shoptifyVariantInventory: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyVariantInventory");
		const [variant] = await ctx.db
			.select({ shopifyVariantId: shoptifyVariants.shopifyVariantId })
			.from(shoptifyVariants)
			.where(eq(shoptifyVariants.id, String(args.variantId)))
			.limit(1);
		if (!variant) {
			throw new DomainError("NOT_FOUND", "Variant not found.");
		}
		return listVariantInventoryLevels(readDeps(ctx), {
			storeId: String(args.storeId),
			shopifyVariantId: variant.shopifyVariantId,
		});
	},

	shoptifyPurchaseOrders: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyPurchaseOrders");
		return cursorConnection(
			await listPurchaseOrders(readDeps(ctx), {
				storeId: String(args.storeId),
				first: args.first,
				after: args.after,
				search: args.search,
			}),
		);
	},

	shoptifyPurchaseOrder: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyPurchaseOrder");
		return getPurchaseOrder(
			readDeps(ctx),
			String(args.storeId),
			String(args.id),
		);
	},

	shoptifyTransfers: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransfers");
		return withTransfer(async () =>
			cursorConnection(
				await listTransfers(readDeps(ctx), {
					storeId: String(args.storeId),
					first: args.first,
					after: args.after,
				}),
			),
		);
	},

	shoptifyTransfer: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransfer");
		return withTransfer(() =>
			getTransfer(readDeps(ctx), String(args.storeId), String(args.id)),
		);
	},

	shoptifyGiftCards: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyGiftCards");
		return cursorConnection(
			await listGiftCards(readDeps(ctx), {
				storeId: String(args.storeId),
				first: args.first,
				after: args.after,
				search: args.search,
			}),
		);
	},

	shoptifyGiftCard: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyGiftCard");
		return getGiftCard(readDeps(ctx), String(args.storeId), String(args.id));
	},

	shoptifyStoreCustomers: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomers");
		return cursorConnection(
			await listStoreCustomers(readDeps(ctx), {
				storeId: String(args.storeId),
				filter: customerFilter(args.filter),
				sortKey: (args.sortKey as StoreCustomerSortKey | null) ?? null,
				direction: args.direction ?? null,
				first: args.first,
				after: args.after,
			}),
		);
	},

	shoptifyStoreCustomer: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomer");
		return getStoreCustomer(readDeps(ctx), String(args.storeId), String(args.id));
	},

	shoptifyStoreCustomerImportStatus: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerImportStatus");
		return storeCustomerImportStatus(ctx, {
			storeId: String(args.storeId),
			operationId: String(args.operationId),
		});
	},

	shoptifyCompany: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompany");
		return getCompany(readDeps(ctx), {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifySegments: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifySegments");
		return cursorConnection(
			await listSegments(readDeps(ctx), {
				storeId: String(args.storeId),
				first: args.first,
				after: args.after,
			}),
		);
	},

	shoptifySegmentMembers: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifySegmentMembers");
		return cursorConnection(
			await listSegmentMembers(readDeps(ctx), {
				storeId: String(args.storeId),
				segmentId: String(args.segmentId),
				first: args.first,
				after: args.after,
			}),
		);
	},

	shoptifyCompanies: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanies");
		return cursorConnection(
			await listCompanies(readDeps(ctx), {
				storeId: String(args.storeId),
				first: args.first,
				after: args.after,
				search: args.search,
			}),
		);
	},

	shoptifyDiscounts: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDiscounts");
		return cursorConnection(
			await listDiscounts(readDeps(ctx), {
				storeId: String(args.storeId),
				first: args.first,
				after: args.after,
				search: args.search,
			}),
		);
	},

	shoptifyDiscount: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDiscount");
		return getDiscount(readDeps(ctx), String(args.storeId), String(args.id));
	},

	shoptifyCommerceAnalytics: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCommerceAnalytics");
		return commerceAnalytics(ctx.db, {
			storeId: args.filter?.storeId ? String(args.filter.storeId) : null,
			from: optionalIso(args.filter?.from),
			to: optionalIso(args.filter?.to),
		});
	},
};

export const shoptifySurfaceMutation: Record<string, Resolver> = {
	shoptifyDraftCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftCreate");
		return createDraftOrder(ctx, {
			storeId: String(args.input.storeId),
			customerEmail: args.input.customerEmail ?? null,
			note: args.input.note ?? null,
			tags: args.input.tags ?? null,
			paymentTerms: draftTerms(args.input.paymentTerms),
			depositPercentage: args.input.depositPercentage ?? null,
			reserveInventoryUntil: args.input.reserveInventoryUntil ?? null,
			lineItems: draftLines(args.input.lineItems),
		});
	},

	shoptifyDraftUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftUpdate");
		return updateDraftOrder(ctx, {
			id: String(args.input.id),
			storeId: String(args.input.storeId),
			customerEmail: args.input.customerEmail ?? null,
			note: args.input.note ?? null,
			tags: args.input.tags ?? null,
			paymentTerms: draftTerms(args.input.paymentTerms),
			depositPercentage: args.input.depositPercentage ?? null,
			reserveInventoryUntil: args.input.reserveInventoryUntil ?? null,
			lineItems: draftLines(args.input.lineItems),
		});
	},

	shoptifyDraftComplete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftComplete");
		return completeDraftOrder(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
		});
	},

	shoptifyDraftDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftDelete");
		return deleteDraftOrder(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
		});
	},

	shoptifyDraftCalculate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftCalculate");
		return calculateDraftOrder(readDeps(ctx), {
			storeId: String(args.input.storeId),
			customerEmail: args.input.customerEmail ?? null,
			note: args.input.note ?? null,
			tags: args.input.tags ?? null,
			paymentTerms: draftTerms(args.input.paymentTerms),
			depositPercentage: args.input.depositPercentage ?? null,
			reserveInventoryUntil: args.input.reserveInventoryUntil ?? null,
			lineItems: draftLines(args.input.lineItems),
		});
	},

	shoptifyDraftInvoiceSend: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftInvoiceSend");
		return sendDraftInvoice(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			email: args.input.email ?? null,
			subject: args.input.subject ?? null,
			customMessage: args.input.customMessage ?? null,
		});
	},

	shoptifyDraftMarkPaid: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftMarkPaid");
		return markDraftPaid(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
		});
	},

	shoptifyDraftDuplicate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDraftDuplicate");
		return duplicateDraftOrder(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
		});
	},

	shoptifyCheckoutToDraft: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCheckoutToDraft");
		return convertCheckoutToDraft(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
		});
	},

	shoptifyOrderArchive: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyOrderArchive");
		return archiveOrder(ctx, {
			storeId: String(args.input.storeId),
			orderId: String(args.input.orderId),
		});
	},

	shoptifyOrderUnarchive: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyOrderUnarchive");
		return unarchiveOrder(ctx, {
			storeId: String(args.input.storeId),
			orderId: String(args.input.orderId),
		});
	},

	shoptifyOrderMarkPaid: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyOrderMarkPaid");
		return markOrderPaid(ctx, {
			storeId: String(args.input.storeId),
			orderId: String(args.input.orderId),
		});
	},

	shoptifyOrderCancel: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyOrderCancel");
		return cancelOrder(ctx, {
			storeId: String(args.input.storeId),
			orderId: String(args.input.orderId),
			reason: String(args.input.reason) as CancelReason,
			restock: Boolean(args.input.restock),
			notifyCustomer: args.input.notifyCustomer ?? null,
			staffNote: args.input.staffNote ?? null,
		});
	},

	shoptifyOrderHold: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyOrderHold");
		const result = await holdOrder(ctx, {
			storeId: String(args.input.storeId),
			orderId: String(args.input.orderId),
			reason: String(args.input.reason) as HoldReason,
			reasonNotes: args.input.reasonNotes ?? null,
			notifyMerchant: args.input.notifyMerchant ?? null,
		});
		return {
			held: result.held,
			released: [],
			order: result.detail,
		};
	},

	shoptifyOrderRelease: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyOrderRelease");
		const result = await releaseOrderHold(ctx, {
			storeId: String(args.input.storeId),
			orderId: String(args.input.orderId),
		});
		return {
			held: [],
			released: result.released,
			order: result.detail,
		};
	},

	shoptifyOrderFulfill: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyOrderFulfill");
		const result = await fulfillOrder(ctx, {
			storeId: String(args.input.storeId),
			orderId: String(args.input.orderId),
			items: (args.input.items ?? []).map((item: any) => ({
				lineItemId: String(item.lineItemId),
				quantity: Number(item.quantity),
			})),
			trackingCompany: String(args.input.trackingCompany),
			trackingNumber: String(args.input.trackingNumber),
			trackingUrl: args.input.trackingUrl ?? null,
			notifyCustomer: args.input.notifyCustomer ?? null,
		});
		return {
			fulfillmentId: result.result.fulfillmentId,
			status: result.result.status,
			quantities: result.result.quantities,
			order: result.detail,
		};
	},

	shoptifyProductCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyProductCreate");
		return createProduct(ctx, productWriteInput(args.input));
	},

	shoptifyProductUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyProductUpdate");
		return updateProduct(ctx, {
			...productWriteInput(args.input),
			id: String(args.input.id),
		});
	},

	shoptifyProductDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyProductDelete");
		return deleteProduct(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
		});
	},

	shoptifyProductDuplicate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyProductDuplicate");
		return duplicateProduct(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			newTitle: args.input.newTitle ?? null,
		});
	},

	shoptifyProductImport: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyProductImport");
		return startProductImport(ctx, {
			storeId: String(args.input.storeId),
			csv: String(args.input.csv),
		});
	},

	shoptifyCatalogSync: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCatalogSync");
		return backfillProducts(readDeps(ctx), String(args.storeId));
	},

	shoptifyCollectionCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCollectionCreate");
		return createCollection(ctx, collectionWriteInput(args.input));
	},

	shoptifyCollectionUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCollectionUpdate");
		return updateCollection(ctx, {
			...collectionWriteInput(args.input),
			id: String(args.input.id),
		});
	},

	shoptifyCollectionDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCollectionDelete");
		return deleteCollection(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifyCollectionSetProducts: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCollectionSetProducts");
		return changeCollectionProducts(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			productIds: (args.input.productIds ?? []).map(String),
			mode:
				String(args.input.mode).toLowerCase() === "remove" ? "remove" : "add",
		});
	},

	shoptifyCollectionDuplicate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCollectionDuplicate");
		return duplicateCollection(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
			newTitle: args.newTitle ?? null,
		});
	},

	shoptifyCollectionReorder: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCollectionReorder");
		return reorderCollectionProducts(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			moves: (args.input.moves ?? []).map((move: any) => ({
				id: String(move.id),
				newPosition: Number(move.newPosition),
			})),
		});
	},

	shoptifyInventorySet: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyInventorySet");
		await setInventoryQuantity(ctx, {
			storeId: String(args.input.storeId),
			inventoryItemId: String(args.input.inventoryItemId),
			locationId: String(args.input.locationId),
			quantity: Number(args.input.quantity),
			changeFromQuantity: args.input.changeFromQuantity ?? null,
			reason: args.input.reason ?? null,
		});
		return true;
	},

	shoptifyInventoryItemUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyInventoryItemUpdate");
		await updateInventoryItem(ctx, {
			storeId: String(args.input.storeId),
			inventoryItemId: String(args.input.inventoryItemId),
			unitCost: args.input.unitCost ?? null,
			tracked: args.input.tracked ?? null,
		});
		return true;
	},

	shoptifyAdjustInventory: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyAdjustInventory");
		const levels = await adjustInventory(ctx, {
			storeId: String(args.input.storeId),
			variantId: String(args.input.variantId),
			locationId: String(args.input.locationId),
			delta: Number(args.input.delta),
			reason: args.input.reason ?? null,
		});
		return { inventoryItemId: null, levels };
	},

	shoptifyTransferCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferCreate");
		return createTransfer(ctx, {
			storeId: String(args.input.storeId),
			originLocationId: String(args.input.originLocationId),
			destinationLocationId: String(args.input.destinationLocationId),
			lineItems: transferLines(args.input.lineItems),
			note: args.input.note ?? null,
			referenceName: args.input.referenceName ?? null,
			idempotencyKey: args.input.idempotencyKey
				? String(args.input.idempotencyKey)
				: undefined,
		});
	},

	shoptifyTransferSetItems: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferSetItems");
		return setTransferItems(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			lineItems: transferLines(args.input.lineItems),
		});
	},

	shoptifyTransferEdit: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferEdit");
		return editTransfer(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			note: args.input.note ?? null,
			referenceName: args.input.referenceName ?? null,
		});
	},

	shoptifyTransferReady: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferReady");
		return markTransferReady(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifyTransferCancel: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferCancel");
		return cancelTransfer(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifyTransferDuplicate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferDuplicate");
		return withTransfer(() =>
			duplicateTransfer(ctx, {
				storeId: String(args.storeId),
				id: String(args.id),
			}),
		);
	},

	shoptifyTransferDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferDelete");
		return withTransfer(() =>
			deleteTransfer(ctx, {
				storeId: String(args.storeId),
				id: String(args.id),
			}),
		);
	},

	shoptifyTransferShip: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferShip");
		return withTransfer(() =>
			shipTransfer(ctx, {
				storeId: String(args.storeId),
				id: String(args.id),
			}),
		);
	},

	shoptifyTransferReceive: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyTransferReceive");
		return withTransfer(() =>
			receiveTransfer(ctx, {
				storeId: String(args.input.storeId),
				transferId: String(args.input.transferId),
				shipmentId: String(args.input.shipmentId),
				lines: (args.input.lines ?? []).map((line: any) => ({
					shipmentLineItemId: String(line.shipmentLineItemId),
					quantity: Number(line.quantity),
					reason:
						String(line.reason).toUpperCase() === "REJECTED"
							? "REJECTED"
							: String(line.reason).toUpperCase() === "CANCELED"
								? "CANCELED"
								: "ACCEPTED",
				})),
				dateReceived: args.input.dateReceived ?? null,
			}),
		);
	},

	shoptifyGiftCardIssue: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyGiftCardIssue");
		return issueGiftCard(ctx, {
			storeId: String(args.input.storeId),
			amount: Number(args.input.amount),
			currency: String(args.input.currency),
			code: args.input.code ?? null,
			note: args.input.note ?? null,
			expiresOn: args.input.expiresOn ?? null,
			customerEmail: args.input.customerEmail ?? null,
		});
	},

	shoptifyGiftCardDeactivate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyGiftCardDeactivate");
		return deactivateGiftCard(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifyGiftCardAdjust: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyGiftCardAdjust");
		return adjustGiftCard(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			amount: Number(args.input.amount),
			currency: String(args.input.currency),
			mode:
				String(args.input.mode).toLowerCase() === "debit" ? "debit" : "credit",
			note: args.input.note ?? null,
		});
	},

	shoptifyGiftCardUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyGiftCardUpdate");
		return updateGiftCard(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			note: args.input.note ?? null,
			expiresOn: args.input.expiresOn ?? null,
			customerEmail: args.input.customerEmail ?? null,
		});
	},

	shoptifyStoreCustomerCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerCreate");
		return createStoreCustomer(ctx, {
			storeId: String(args.input.storeId),
			email: args.input.email ?? null,
			firstName: args.input.firstName ?? null,
			lastName: args.input.lastName ?? null,
			phone: args.input.phone ?? null,
			locale: args.input.locale ?? null,
			note: args.input.note ?? null,
			tags: args.input.tags ?? null,
			taxExempt: args.input.taxExempt ?? null,
		});
	},

	shoptifyStoreCustomerUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerUpdate");
		return updateStoreCustomer(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			email: args.input.email ?? undefined,
			firstName: args.input.firstName ?? undefined,
			lastName: args.input.lastName ?? undefined,
			phone: args.input.phone ?? undefined,
			locale: args.input.locale ?? undefined,
			note: args.input.note ?? undefined,
			tags: args.input.tags ?? undefined,
			taxExempt: args.input.taxExempt ?? undefined,
		});
	},

	shoptifyStoreCustomerDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerDelete");
		return deleteStoreCustomer(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifyStoreCustomerAddressCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerAddressCreate");
		return createStoreCustomerAddress(ctx, {
			storeId: String(args.input.storeId),
			customerId: String(args.input.customerId),
			firstName: args.input.firstName ?? null,
			lastName: args.input.lastName ?? null,
			company: args.input.company ?? null,
			address1: args.input.address1 ?? null,
			address2: args.input.address2 ?? null,
			city: args.input.city ?? null,
			provinceCode: args.input.provinceCode ?? null,
			countryCode: args.input.countryCode ?? null,
			zip: args.input.zip ?? null,
			phone: args.input.phone ?? null,
			setAsDefault: args.input.setAsDefault ?? null,
		});
	},

	shoptifyStoreCustomerAddressUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerAddressUpdate");
		return updateStoreCustomerAddress(ctx, {
			storeId: String(args.input.storeId),
			customerId: String(args.input.customerId),
			addressId: args.input.addressId ?? null,
			firstName: args.input.firstName ?? null,
			lastName: args.input.lastName ?? null,
			company: args.input.company ?? null,
			address1: args.input.address1 ?? null,
			address2: args.input.address2 ?? null,
			city: args.input.city ?? null,
			provinceCode: args.input.provinceCode ?? null,
			countryCode: args.input.countryCode ?? null,
			zip: args.input.zip ?? null,
			phone: args.input.phone ?? null,
			setAsDefault: args.input.setAsDefault ?? null,
		});
	},

	shoptifyStoreCustomerAddressDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerAddressDelete");
		return deleteStoreCustomerAddress(ctx, {
			storeId: String(args.storeId),
			customerId: String(args.customerId),
			addressId: String(args.addressId),
		});
	},

	shoptifyStoreCustomerAddressDefault: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerAddressDefault");
		return setDefaultStoreCustomerAddress(ctx, {
			storeId: String(args.storeId),
			customerId: String(args.customerId),
			addressId: String(args.addressId),
		});
	},

	shoptifyStoreCustomerConsent: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerConsent");
		return updateStoreCustomerConsent(ctx, {
			storeId: String(args.input.storeId),
			customerId: String(args.input.customerId),
			channel: args.input.channel as ConsentChannel,
			state: String(args.input.state),
			optInLevel: args.input.optInLevel ?? null,
		});
	},

	shoptifyStoreCustomerTax: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerTax");
		return updateStoreCustomerTax(ctx, {
			storeId: String(args.input.storeId),
			customerId: String(args.input.customerId),
			taxExempt: args.input.taxExempt ?? null,
			addExemptions: args.input.addExemptions ?? [],
			removeExemptions: args.input.removeExemptions ?? [],
		});
	},

	shoptifyStoreCustomerStoreCredit: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerStoreCredit");
		return adjustStoreCredit(ctx, {
			storeId: String(args.input.storeId),
			customerId: String(args.input.customerId),
			accountId: String(args.input.accountId),
			direction: args.input.direction as "CREDIT" | "DEBIT",
			amount: Number(args.input.amount),
			currency: String(args.input.currency),
			note: args.input.note ?? null,
			expiresAt: customerIso(args.input.expiresAt),
			notify: args.input.notify ?? null,
		});
	},

	shoptifyStoreCustomerMerge: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerMerge");
		return mergeStoreCustomers(ctx, {
			storeId: String(args.input.storeId),
			mergeId: String(args.input.mergeId),
			keepId: String(args.input.keepId),
			keepFirstNameFrom: args.input.keepFirstNameFrom ?? null,
			keepLastNameFrom: args.input.keepLastNameFrom ?? null,
			keepEmailFrom: args.input.keepEmailFrom ?? null,
			keepPhoneFrom: args.input.keepPhoneFrom ?? null,
			keepAddressFrom: args.input.keepAddressFrom ?? null,
			note: args.input.note ?? null,
			tags: args.input.tags ?? null,
		});
	},

	shoptifyStoreCustomerInvite: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerInvite");
		return sendStoreCustomerInvite(ctx, {
			storeId: String(args.storeId),
			customerId: String(args.customerId),
			email: args.email ?? null,
		});
	},

	shoptifyStoreCustomerActivationUrl: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerActivationUrl");
		return customerActivationUrl(ctx, {
			storeId: String(args.storeId),
			customerId: String(args.customerId),
		});
	},

	shoptifyStoreCustomerErasure: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerErasure");
		return requestStoreCustomerErasure(ctx, {
			storeId: String(args.storeId),
			customerId: String(args.customerId),
			cancel: args.cancel ?? null,
		});
	},

	shoptifyStoreCustomerBulk: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerBulk");
		return bulkStoreCustomers(ctx, {
			storeId: String(args.input.storeId),
			customerIds: (args.input.customerIds as string[]).map(String),
			action: args.input.action as CustomerBulkAction,
			tags: args.input.tags ?? null,
			marketingState: args.input.marketingState ?? null,
		});
	},

	shoptifyStoreCustomerImport: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyStoreCustomerImport");
		return startStoreCustomerImport(ctx, {
			storeId: String(args.input.storeId),
			csv: String(args.input.csv),
		});
	},

	shoptifyExportCustomers: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyExportCustomers");
		return exportShoptifyCustomers(ctx, {
			storeId: String(args.input.storeId),
			filter: customerFilter(args.input.filter),
			columns: args.input.columns ?? null,
			format: args.input.format ?? null,
		});
	},

	shoptifySegmentDuplicate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifySegmentDuplicate");
		return duplicateSegment(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifyCompanyDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyDelete");
		return deleteCompany(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifyCompanyLocationCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyLocationCreate");
		return createCompanyLocation(ctx, {
			storeId: String(args.input.storeId),
			companyId: String(args.input.companyId),
			name: args.input.name ?? null,
			phone: args.input.phone ?? null,
			address1: args.input.address1 ?? null,
			city: args.input.city ?? null,
			provinceCode: args.input.provinceCode ?? null,
			countryCode: args.input.countryCode ?? null,
			zip: args.input.zip ?? null,
			taxExempt: args.input.taxExempt ?? null,
		});
	},

	shoptifyCompanyLocationUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyLocationUpdate");
		return updateCompanyLocation(ctx, {
			storeId: String(args.input.storeId),
			companyId: String(args.input.companyId),
			locationId: args.input.locationId ?? null,
			name: args.input.name ?? null,
			phone: args.input.phone ?? null,
		});
	},

	shoptifyCompanyLocationDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyLocationDelete");
		return deleteCompanyLocation(ctx, {
			storeId: String(args.storeId),
			companyId: String(args.companyId),
			locationId: String(args.locationId),
		});
	},

	shoptifyCompanyContactCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyContactCreate");
		return createCompanyContact(ctx, {
			storeId: String(args.input.storeId),
			companyId: String(args.input.companyId),
			firstName: args.input.firstName ?? null,
			lastName: args.input.lastName ?? null,
			email: args.input.email ?? null,
			title: args.input.title ?? null,
			phone: args.input.phone ?? null,
		});
	},

	shoptifyCompanyContactUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyContactUpdate");
		return updateCompanyContact(ctx, {
			storeId: String(args.input.storeId),
			companyId: String(args.input.companyId),
			contactId: args.input.contactId ?? null,
			firstName: args.input.firstName ?? null,
			lastName: args.input.lastName ?? null,
			email: args.input.email ?? null,
			title: args.input.title ?? null,
			phone: args.input.phone ?? null,
		});
	},

	shoptifyCompanyContactDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyContactDelete");
		return deleteCompanyContact(ctx, {
			storeId: String(args.storeId),
			companyId: String(args.companyId),
			contactId: String(args.contactId),
		});
	},

	shoptifySegmentCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifySegmentCreate");
		return createSegment(ctx, {
			storeId: String(args.input.storeId),
			name: String(args.input.name),
			query: String(args.input.query),
		});
	},

	shoptifySegmentUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifySegmentUpdate");
		return updateSegment(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			name: args.input.name ?? null,
			query: args.input.query ?? null,
		});
	},

	shoptifySegmentDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifySegmentDelete");
		return deleteSegment(ctx, {
			storeId: String(args.storeId),
			id: String(args.id),
		});
	},

	shoptifyCompanyCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyCreate");
		return createCompany(ctx, {
			storeId: String(args.input.storeId),
			name: String(args.input.name),
			note: args.input.note ?? null,
			locationName: args.input.locationName ?? null,
		});
	},

	shoptifyCompanyUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyCompanyUpdate");
		return updateCompany(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			name: args.input.name ?? null,
			note: args.input.note ?? null,
		});
	},

	shoptifyDiscountCreate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDiscountCreate");
		const input = discountInputOf(args.input);
		const id = await createDiscount(ctx, input);
		return requireDiscount(ctx, input.storeId, id);
	},

	shoptifyDiscountUpdate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDiscountUpdate");
		const input = discountInputOf(args.input);
		const id = await updateDiscount(ctx, {
			...input,
			id: String(args.input.id),
		});
		return requireDiscount(ctx, input.storeId, id);
	},

	shoptifyDiscountActivate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDiscountActivate");
		const input = {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			kind: discountKind(args.input.kind),
		};
		await activateDiscount(ctx, input);
		return requireDiscount(ctx, input.storeId, input.id);
	},

	shoptifyDiscountDeactivate: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDiscountDeactivate");
		const input = {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			kind: discountKind(args.input.kind),
		};
		await deactivateDiscount(ctx, input);
		return requireDiscount(ctx, input.storeId, input.id);
	},

	shoptifyDiscountDelete: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyDiscountDelete");
		return deleteDiscount(ctx, {
			storeId: String(args.input.storeId),
			id: String(args.input.id),
			kind: discountKind(args.input.kind),
		});
	},

	shoptifyBackfillRecentOrders: async (_parent, args, contextValue) => {
		const ctx: ViewerContext = contextValue.ctx;
		authorize(ctx, "shoptifyBackfillRecentOrders");
		return backfillRecentOrders(ctx, {
			storeId: String(args.input.storeId),
			days: args.input.days ?? undefined,
			maxPages: args.input.maxPages ?? undefined,
		});
	},
};

function transferLines(
	items: any[],
): { inventoryItemId: string; quantity: number }[] {
	return (items ?? []).map((item: any) => ({
		inventoryItemId: String(item.inventoryItemId),
		quantity: Number(item.quantity),
	}));
}

/**
 * Re-read a discount after a write so the mutation returns the same shape as
 * the list. A write that Shopify accepted but cannot be read back is a real
 * contract failure, not an empty result.
 */
async function requireDiscount(
	ctx: ViewerContext,
	storeId: string,
	id: string | null,
) {
	if (!id) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify returned no discount id.",
		);
	}
	const discount = await getDiscount(readDeps(ctx), storeId, id);
	if (!discount) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The discount was written but could not be read back.",
		);
	}
	return discount;
}
