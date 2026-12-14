/**
 * Shopify commerce exports.
 *
 * Produces the same artifact shape as the platform's report engine
 * (`backend/src/reports/exports.ts`): a real file under `config.exportDir`, a
 * matching `export_artifacts` row, and the existing download route serves it.
 * Only the listing-shaped reports this module ships (orders, products) exist;
 * the heavy layouts stay with the platform engine.
 */

import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import ExcelJS from "exceljs";
import type { AppConfig } from "../../config";
import { exportArtifacts } from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import { listProducts, type ProductFilter } from "./catalog";
import {
	type StoreCustomerFilter,
	listStoreCustomers,
} from "./customers-live";
import {
	type DiscountSortKey,
	type DiscountView,
	listDiscounts,
} from "./discounts-surface";
import { listOrders, type OrderFilter } from "./orders";
import { toMinorUnits } from "./shapes";

export type ShoptifyExportFormat = "XLSX" | "CSV";

/** Normalize the format argument; the API contract defaults to XLSX. */
export function normalizeShoptifyExportFormat(
	format: string | null | undefined,
): ShoptifyExportFormat {
	if (format === undefined || format === null || format === "") return "XLSX";
	const upper = format.toUpperCase();
	if (upper !== "XLSX" && upper !== "CSV") {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Unsupported export format: ${format}.`,
		);
	}
	return upper;
}

const ORDER_COLUMNS: { header: string; key: string }[] = [
	{ header: "Order", key: "orderNumber" },
	{ header: "Store", key: "shopDomain" },
	{ header: "Customer", key: "customerEmail" },
	{ header: "Financial", key: "financialStatus" },
	{ header: "Fulfillment", key: "fulfillmentStatus" },
	{ header: "Total", key: "totalPrice" },
	{ header: "Currency", key: "currency" },
	{ header: "Exception", key: "exception" },
	{ header: "Created", key: "createdAt" },
];

const PRODUCT_COLUMNS: { header: string; key: string }[] = [
	{ header: "Product", key: "title" },
	{ header: "Store", key: "storeName" },
	{ header: "SKU", key: "sku" },
	{ header: "Master SKU", key: "masterSku" },
	{ header: "Price", key: "price" },
	{ header: "Available", key: "availableQuantity" },
	{ header: "Low stock", key: "lowStock" },
];

/** Export the order listing (filtered exactly like the read it mirrors). */
export async function exportShoptifyOrders(
	ctx: ViewerContext,
	args: { filter: OrderFilter; format?: string | null },
): Promise<{
	id: string;
	fileName: string;
	mimeType: string;
	format: string;
	url: string;
}> {
	const format = normalizeShoptifyExportFormat(args.format);
	const { rows } = await listOrders(ctx.db, args.filter, {
		offset: 0,
		limit: 1000,
	});

	const records = rows.map((row) => ({
		orderNumber: row.orderNumber ?? row.shopifyOrderId,
		shopDomain: row.storeName ?? row.storeId,
		customerEmail: row.customerEmail ?? "",
		financialStatus: row.financialStatus ?? "",
		fulfillmentStatus: row.fulfillmentStatus ?? "",
		totalPrice: (row.totalPrice / 100).toFixed(2),
		currency: row.currency,
		exception: row.hasException ? (row.exceptionReason ?? "YES") : "",
		createdAt: row.createdAt.toISOString(),
	}));

	return persistListing(ctx, {
		baseName: "shoptify-orders",
		format,
		columns: ORDER_COLUMNS,
		records,
	});
}

/** Export the catalog listing (products with their variants). */
export async function exportShoptifyProducts(
	ctx: ViewerContext,
	args: { filter: ProductFilter; format?: string | null },
): Promise<{
	id: string;
	fileName: string;
	mimeType: string;
	format: string;
	url: string;
}> {
	const format = normalizeShoptifyExportFormat(args.format);
	const { rows } = await listProducts(ctx.db, args.filter, {
		offset: 0,
		limit: 1000,
	});

	const records = rows.flatMap((product) =>
		product.variants.map((variant) => ({
			title: product.title,
			storeName: variant.storeName ?? variant.storeId,
			sku: variant.sku ?? "",
			masterSku: variant.masterSku ?? "",
			price: variant.price === null ? "" : (variant.price / 100).toFixed(2),
			availableQuantity: variant.availableQuantity,
			lowStock: variant.isLowStock ? "YES" : "",
		})),
	);

	return persistListing(ctx, {
		baseName: "shoptify-products",
		format,
		columns: PRODUCT_COLUMNS,
		records,
	});
}


const CUSTOMER_COLUMNS: { header: string; key: string }[] = [
	{ header: "Customer", key: "displayName" },
	{ header: "Email", key: "email" },
	{ header: "Phone", key: "phone" },
	{ header: "Location", key: "location" },
	{ header: "Orders", key: "orders" },
	{ header: "Amount spent", key: "amountSpent" },
	{ header: "Currency", key: "currency" },
	{ header: "Email subscription", key: "emailMarketingState" },
	{ header: "SMS subscription", key: "smsMarketingState" },
	{ header: "Tax exempt", key: "taxExempt" },
	{ header: "Tags", key: "tags" },
	{ header: "Customer since", key: "createdAt" },
	{ header: "Updated", key: "updatedAt" },
];

const CUSTOMER_EXPORT_MAX_ROWS = 10_000;

/** Export the live customer board, paging the store until the cap. */
export async function exportShoptifyCustomers(
	ctx: ViewerContext,
	args: {
		storeId: string;
		filter?: StoreCustomerFilter | null;
		columns?: string[] | null;
		format?: string | null;
	},
	deps: { fetchImpl?: typeof fetch } = {},
): Promise<{
	id: string;
	fileName: string;
	mimeType: string;
	format: string;
	url: string;
}> {
	const format = normalizeShoptifyExportFormat(args.format);
	const columns =
		args.columns && args.columns.length > 0
			? CUSTOMER_COLUMNS.filter((column) => args.columns?.includes(column.key))
			: CUSTOMER_COLUMNS;
	const rows: Record<string, string | number>[] = [];
	let after: string | null = null;
	let hasNextPage = true;
	while (hasNextPage && rows.length < CUSTOMER_EXPORT_MAX_ROWS) {
		const page = await listStoreCustomers(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			{
				storeId: args.storeId,
				filter: args.filter ?? null,
				first: 50,
				after,
			},
		);
		rows.push(
			...page.nodes.map((row) => ({
				displayName: row.displayName,
				email: row.email ?? "",
				phone: row.phone ?? "",
				location: row.location ?? "",
				orders: row.numberOfOrders,
				amountSpent: (row.amountSpent / 100).toFixed(2),
				currency: row.currency,
				emailMarketingState: row.emailMarketingState ?? "",
				smsMarketingState: row.smsMarketingState ?? "",
				taxExempt: row.taxExempt ? "YES" : "",
				tags: row.tags.join("; "),
				createdAt: row.createdAt ?? "",
				updatedAt: row.updatedAt ?? "",
			})),
		);
		hasNextPage = page.hasNextPage;
		after = page.endCursor;
	}
	if (hasNextPage) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`The export is capped at ${CUSTOMER_EXPORT_MAX_ROWS} customers. Narrow the filters and retry.`,
		);
	}
	return persistListing(ctx, {
		baseName: "shoptify-customers",
		format,
		columns,
		records: rows,
	});
}

const DISCOUNT_COLUMNS: { header: string; key: string }[] = [
	{ header: "Title", key: "title" },
	{ header: "Method", key: "method" },
	{ header: "Type", key: "type" },
	{ header: "Class", key: "class" },
	{ header: "Status", key: "status" },
	{ header: "Code", key: "code" },
	{ header: "Value", key: "value" },
	{ header: "Currency", key: "currency" },
	{ header: "Minimum", key: "minimum" },
	{ header: "Eligibility", key: "eligibility" },
	{ header: "Combinations", key: "combinations" },
	{ header: "Used", key: "used" },
	{ header: "Starts", key: "startsAt" },
	{ header: "Ends", key: "endsAt" },
	{ header: "Tags", key: "tags" },
];

const DISCOUNT_EXPORT_MAX_ROWS = 10_000;

function discountMinimumLabel(minimum: {
	kind: string;
	amount: number | null;
	quantity: number | null;
}): string {
	if (minimum.kind === "AMOUNT") return `Amount ${(minimum.amount ?? 0) / 100}`;
	if (minimum.kind === "QUANTITY") return `Quantity ${minimum.quantity ?? 0}`;
	return "";
}

function discountEligibilityLabel(eligibility: {
	all: boolean;
	markets: unknown[];
	customerSegments: unknown[];
	customers: unknown[];
}): string {
	if (eligibility.all) return "All customers";
	return [
		eligibility.markets.length > 0 ? `${eligibility.markets.length} market(s)` : "",
		eligibility.customerSegments.length > 0
			? `${eligibility.customerSegments.length} segment(s)`
			: "",
		eligibility.customers.length > 0
			? `${eligibility.customers.length} customer(s)`
			: "",
	]
		.filter(Boolean)
		.join("; ");
}

/** Export the live discount board, paging the store until the cap. */
export async function exportShoptifyDiscounts(
	ctx: ViewerContext,
	args: {
		storeId: string;
		view?: DiscountView | null;
		search?: string | null;
		sortKey?: DiscountSortKey | null;
		direction?: string | null;
		columns?: string[] | null;
		format?: string | null;
	},
	deps: { fetchImpl?: typeof fetch } = {},
): Promise<{
	id: string;
	fileName: string;
	mimeType: string;
	format: string;
	url: string;
}> {
	const format = normalizeShoptifyExportFormat(args.format);
	const columns =
		args.columns && args.columns.length > 0
			? DISCOUNT_COLUMNS.filter((column) => args.columns?.includes(column.key))
			: DISCOUNT_COLUMNS;
	const records: Record<string, string | number>[] = [];
	let after: string | null = null;
	let hasNextPage = true;
	while (hasNextPage && records.length < DISCOUNT_EXPORT_MAX_ROWS) {
		const page = await listDiscounts(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			{
				storeId: args.storeId,
				view: args.view ?? null,
				search: args.search ?? null,
				sortKey: args.sortKey ?? null,
				direction: args.direction ?? null,
				first: 50,
				after,
			},
		);
		records.push(
			...page.nodes.map((row) => ({
				title: row.title,
				method: row.method,
				type: row.type,
				class: row.class ?? "",
				status: row.status,
				code: row.code ?? "",
				value:
					row.percentage !== null
						? `${row.percentage}%`
						: row.amount !== null
							? (row.amount / 100).toFixed(2)
							: "",
				currency: row.currency ?? "",
				minimum: discountMinimumLabel(row.minimum),
				eligibility: discountEligibilityLabel(row.eligibility),
				combinations: [
					row.combinations.productDiscounts ? "Product" : "",
					row.combinations.orderDiscounts ? "Order" : "",
					row.combinations.shippingDiscounts ? "Shipping" : "",
				]
					.filter(Boolean)
					.join("; "),
				used: row.usageCount,
				startsAt: row.startsAt ?? "",
				endsAt: row.endsAt ?? "",
				tags: row.tags.join("; "),
			})),
		);
		hasNextPage = page.hasNextPage;
		after = page.endCursor;
	}
	if (hasNextPage) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`The export is capped at ${DISCOUNT_EXPORT_MAX_ROWS} discounts. Narrow the view and retry.`,
		);
	}
	return persistListing(ctx, {
		baseName: "shoptify-discounts",
		format,
		columns,
		records,
	});
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

interface PersistArgs {
	baseName: string;
	format: ShoptifyExportFormat;
	columns: { header: string; key: string }[];
	records: Record<string, string | number>[];
}

async function persistListing(
	ctx: ViewerContext,
	args: PersistArgs,
): Promise<{
	id: string;
	fileName: string;
	mimeType: string;
	format: string;
	url: string;
}> {
	const config: AppConfig = ctx.config;
	const directory = config.exportDir;
	await mkdir(directory, { recursive: true });

	const format = args.format;
	const fileName = `${args.baseName}-${Date.now()}.${format === "CSV" ? "csv" : "xlsx"}`;
	const storagePath = join(directory, fileName);

	if (format === "CSV") {
		await writeFile(
			storagePath,
			toCsv(
				args.columns.map((column) => column.header),
				args.records.map((record) =>
					args.columns.map((column) => record[column.key] ?? ""),
				),
			),
			"utf8",
		);
	} else {
		const workbook = new ExcelJS.Workbook();
		const sheet = workbook.addWorksheet(args.baseName);
		sheet.addRow(args.columns.map((column) => column.header));
		for (const record of args.records) {
			sheet.addRow(args.columns.map((column) => record[column.key] ?? ""));
		}
		await workbook.xlsx.writeFile(storagePath);
	}

	const id = crypto.randomUUID();
	const mimeType =
		format === "CSV"
			? "text/csv"
			: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
	const byteSize = (await stat(storagePath)).size;
	await ctx.db.insert(exportArtifacts).values({
		id,
		userId: ctx.viewer?.id ?? null,
		fileName,
		mimeType,
		format,
		storagePath,
		byteSize,
	});

	return {
		id,
		fileName,
		mimeType,
		format,
		url: `/api/v1/exports/${id}`,
	};
}

/** Minimal RFC-4180 CSV writer (quotes, embedded quotes and newlines). */
function toCsv(headers: string[], rows: (string | number)[][]): string {
	const escapeCell = (value: string | number): string => {
		const text = String(value);
		return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
	};
	return [
		headers.map(escapeCell).join(","),
		...rows.map((row) => row.map(escapeCell).join(",")),
	].join("\r\n");
}

/** Exported for the money-formatting convention the listings share. */
export { toMinorUnits };
