/**
 * Pure view-model helpers for the Products workspace.
 *
 * The unit suite runs without a DOM renderer, so the panels build their
 * variables, their grouping, and their validation from these functions: a
 * test can prove the filter a view sends, the source summary a row shows, the
 * import caps, and the receipt rules without rendering React.
 *
 * Money is integer minor units everywhere, exactly like the API.
 */

/* ------------------------------------------------------------------ */
/* Products: views, filters, sorting                                   */
/* ------------------------------------------------------------------ */

export const PRODUCT_VIEWS = [
  "ALL",
  "ACTIVE",
  "DRAFT",
  "ARCHIVED",
  "UNLISTED",
] as const;
export type ProductView = (typeof PRODUCT_VIEWS)[number];

export const PRODUCT_SORT_KEYS = [
  "TITLE",
  "UPDATED_AT",
  "INVENTORY_TOTAL",
] as const;
export type ProductSortKey = (typeof PRODUCT_SORT_KEYS)[number];

export interface ProductFilters {
  view: ProductView;
  search?: string;
  productType?: string;
  vendor?: string;
  tag?: string;
  lowStock?: boolean;
}

export interface ProductSort {
  key: ProductSortKey | null;
  reverse: boolean;
}

/** The variables the live board sends for its filter, sort, and cursor. */
export function productListVariables(input: {
  storeId: string;
  filters: ProductFilters;
  first: number;
  after?: string | null;
  sort?: ProductSort;
}): {
  storeId: string;
  filter: {
    status?: string;
    search?: string;
    productType?: string;
    vendor?: string;
    tag?: string;
    lowStock?: boolean;
  };
  first: number;
  after?: string;
  sortKey?: string;
  reverse?: boolean;
} {
  const clean = (value: string | undefined): string | undefined => {
    const trimmed = value?.trim() ?? "";
    return trimmed === "" ? undefined : trimmed;
  };
  return {
    storeId: input.storeId,
    filter: {
      status: input.filters.view === "ALL" ? undefined : input.filters.view,
      search: clean(input.filters.search),
      productType: clean(input.filters.productType),
      vendor: clean(input.filters.vendor),
      tag: clean(input.filters.tag),
      lowStock: input.filters.lowStock ? true : undefined,
    },
    first: input.first,
    after: input.after ?? undefined,
    sortKey: input.sort?.key ?? undefined,
    reverse: input.sort?.key ? input.sort.reverse : undefined,
  };
}

/** Whether any filter beyond the view is active (the reset control shows). */
export function hasActiveFilters(filters: ProductFilters): boolean {
  return Boolean(
    filters.search?.trim() ||
      filters.productType?.trim() ||
      filters.vendor?.trim() ||
      filters.tag?.trim() ||
      filters.lowStock,
  );
}

/** The next sort state for a clicked column: asc → desc → unsorted. */
export function nextProductSort(
  current: ProductSort,
  key: ProductSortKey,
): ProductSort {
  if (current.key !== key) return { key, reverse: false };
  if (!current.reverse) return { key, reverse: true };
  return { key: null, reverse: false };
}

/** Whether the viewer may offer catalog writes. */
export function canManageCatalog(permissionCodes: readonly string[]): boolean {
  return permissionCodes.includes("shoptify.catalog.manage");
}

/* ------------------------------------------------------------------ */
/* All-stores mirror board                                             */
/* ------------------------------------------------------------------ */

export interface MirrorVariant {
  id: string;
  sku: string | null;
  masterSku: string | null;
  price: number | null;
  availableQuantity: number;
  minStockLevel: number | null;
  isLowStock: boolean;
}

export interface MirrorProduct {
  id: string;
  title: string;
  variants: MirrorVariant[];
}

export interface MasterSkuGroup<T extends MirrorVariant = MirrorVariant> {
  masterSku: string;
  title: string;
  variants: T[];
  isLowStock: boolean;
}

/**
 * Group the mirror's variants by `master_sku` — the cross-store sync key.
 * Variants with no master SKU stay singletons keyed by their own SKU so the
 * board never hides an unsynced row.
 */
export function groupByMasterSku<T extends MirrorVariant>(
  products: { id: string; title: string; variants: T[] }[],
): MasterSkuGroup<T>[] {
  const groups = new Map<string, MasterSkuGroup<T>>();
  for (const product of products) {
    for (const variant of product.variants) {
      const key =
        variant.masterSku?.trim() || variant.sku?.trim() || variant.id;
      const existing = groups.get(key);
      if (existing) {
        existing.variants.push(variant);
        existing.isLowStock = existing.isLowStock || variant.isLowStock;
      } else {
        groups.set(key, {
          masterSku: key,
          title: product.title,
          variants: [variant],
          isLowStock: variant.isLowStock,
        });
      }
    }
  }
  return [...groups.values()];
}

/** One `shoptifyUpdateVariant` input per row of a master-SKU group. */
export function bulkVariantUpdateInputs(
  group: MasterSkuGroup,
  values: { quantity?: number | null; price?: number | null },
): { variantId: string; availableQuantity?: number; price?: number }[] {
  return group.variants.map((variant) => ({
    variantId: variant.id,
    availableQuantity:
      values.quantity === null || values.quantity === undefined
        ? undefined
        : values.quantity,
    price:
      values.price === null || values.price === undefined
        ? undefined
        : values.price,
  }));
}

/* ------------------------------------------------------------------ */
/* Collections                                                         */
/* ------------------------------------------------------------------ */

export const COLLECTION_CONDITION_FIELDS = [
  "productType",
  "productTag",
  "productVendor",
  "productTitle",
  "productStatus",
] as const;

export const COLLECTION_MATCH_TYPES = ["ANY", "ALL"] as const;

export interface CollectionSourceView {
  kind: "MANUAL" | "AUTOMATED" | "NONE";
  productCount: number;
  conditionCount: number;
  matchType: "ANY" | "ALL";
}

/** How a collection's source reads on a list row. */
export function collectionSourceView(collection: {
  productCount: number;
  sourceType?: string | null;
  sources?:
    | {
        targetType?: string | null;
        conditionCount: number;
        matchType?: string | null;
      }[]
    | null;
}): CollectionSourceView {
  const productSource =
    collection.sources?.find(
      (source) => (source.targetType ?? "").toUpperCase() === "PRODUCTS",
    ) ?? collection.sources?.[0];
  const conditionCount = (collection.sources ?? []).reduce(
    (total, source) => total + (source.conditionCount ?? 0),
    0,
  );
  const matchType =
    productSource?.matchType?.toUpperCase() === "ANY" ? "ANY" : "ALL";
  if (collection.sourceType === "AUTOMATED" || conditionCount > 0) {
    return {
      kind: "AUTOMATED",
      productCount: collection.productCount,
      conditionCount,
      matchType,
    };
  }
  return {
    kind: "MANUAL",
    productCount: collection.productCount,
    conditionCount: 0,
    matchType: "ALL",
  };
}

/** The input a manual collection editor sends for its entire membership. */
export function manualCollectionInput(input: {
  storeId: string;
  title: string;
  handle?: string;
  descriptionHtml?: string;
  sortOrder?: string;
  productIds: readonly string[];
}): Record<string, unknown> {
  return {
    storeId: input.storeId,
    title: input.title.trim(),
    handle: input.handle?.trim() || null,
    descriptionHtml: input.descriptionHtml?.trim() || null,
    sortOrder: input.sortOrder?.trim() || null,
    productIds: [...input.productIds],
  };
}

export interface ConditionDraft {
  /** Editor-side identity; the wire input never carries it. */
  key?: string;
  field: string;
  values: string;
}

/** The input an automated collection sends: conditions replace selections. */
export function automatedCollectionInput(input: {
  storeId: string;
  title: string;
  handle?: string;
  descriptionHtml?: string;
  sortOrder?: string;
  matchType: "ANY" | "ALL";
  conditions: readonly ConditionDraft[];
}): Record<string, unknown> {
  return {
    storeId: input.storeId,
    title: input.title.trim(),
    handle: input.handle?.trim() || null,
    descriptionHtml: input.descriptionHtml?.trim() || null,
    sortOrder: input.sortOrder?.trim() || null,
    matchType: input.matchType,
    conditions: input.conditions
      .map((condition) => ({
        field: condition.field,
        values: condition.values
          .split(",")
          .map((value) => value.trim())
          .filter(Boolean),
        relation: "EQUALS",
      }))
      .filter((condition) => condition.values.length > 0),
  };
}

/** Reorder moves from a drag-free pair of arrows (down/up by one). */
export function reorderMoves(
  productIds: readonly string[],
  from: number,
  to: number,
): { id: string; newPosition: number }[] {
  if (from === to || from < 0 || to < 0) return [];
  const moved = productIds[from];
  const displaced = productIds[to];
  if (!moved || !displaced) return [];
  return [
    { id: moved, newPosition: to + 1 },
    { id: displaced, newPosition: from + 1 },
  ];
}

/* ------------------------------------------------------------------ */
/* Inventory                                                           */
/* ------------------------------------------------------------------ */

export const ADJUST_REASONS = [
  "correction",
  "cycle_count_available",
  "damaged",
  "movement_created",
  "movement_updated",
  "received",
  "quality_control",
  "shrinkage",
] as const;

export type AdjustReason = (typeof ADJUST_REASONS)[number];

/** A stored adjustment reason as its message key, or the raw code. */
export function reasonMessageKey(reason: string | null | undefined): string {
  const normalized = (reason ?? "").trim().toLowerCase();
  return (ADJUST_REASONS as readonly string[]).includes(normalized)
    ? `reason.${normalized}`
    : "";
}

/** The absolute quantity a delta adjustment produces (never below zero). */
export function adjustedQuantity(current: number, delta: number): number {
  return Math.max(current + delta, 0);
}

/* ------------------------------------------------------------------ */
/* CSV import                                                          */
/* ------------------------------------------------------------------ */

export const IMPORT_MAX_ROWS = 500;
export const IMPORT_MAX_BYTES = 2_000_000;
export const IMPORT_REQUIRED_COLUMN = "title";

export interface ImportInspection {
  ok: boolean;
  /** Localized message key when `ok` is false. */
  problem: "empty" | "missingTitle" | "tooManyRows" | "tooLarge" | null;
  bytes: number;
  dataRows: number;
  header: string[];
  preview: string[][];
}

/** A minimal RFC 4180 parser: quotes, escaped quotes, CRLF, newlines. */
export function parseImportCsv(text: string): string[][] {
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
  return rows.filter((entry) => entry.some((cell) => cell.trim() !== ""));
}

/**
 * Check a picked CSV against the caps and required column before any upload,
 * and return the header and first rows for the preview table.
 */
export function inspectImport(text: string): ImportInspection {
  const bytes = new TextEncoder().encode(text).length;
  const rows = parseImportCsv(text);
  const header = (rows[0] ?? []).map((cell) => cell.trim().toLowerCase());
  const dataRows = Math.max(rows.length - 1, 0);
  const base = {
    bytes,
    dataRows,
    header,
    preview: rows.slice(0, 6),
  };
  if (text.trim() === "" || rows.length === 0) {
    return { ...base, ok: false, problem: "empty" };
  }
  if (!header.includes(IMPORT_REQUIRED_COLUMN)) {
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

/** The bulk operation states that mean "keep polling". */
export function importIsRunning(status: string | null | undefined): boolean {
  const normalized = (status ?? "").toUpperCase();
  return (
    normalized === "CREATED" || normalized === "RUNNING" || normalized === ""
  );
}

/* ------------------------------------------------------------------ */
/* Transfers                                                           */
/* ------------------------------------------------------------------ */

export const RECEIPT_REASONS = ["ACCEPTED", "REJECTED", "CANCELED"] as const;
export type ReceiptReason = (typeof RECEIPT_REASONS)[number];

export interface ShipmentLine {
  id: string;
  quantity: number;
  acceptedQuantity: number;
  rejectedQuantity: number;
  unreceivedQuantity: number;
}

export interface ReceiptLineDraft {
  shipmentLineItemId: string;
  quantity: number;
  accepted: number;
  rejected: number;
}

/** Start every shipment line at "accept everything still outstanding". */
export function receiptDraft(shipment: {
  lineItems: ShipmentLine[];
}): ReceiptLineDraft[] {
  return shipment.lineItems
    .filter((line) => line.unreceivedQuantity > 0)
    .map((line) => ({
      shipmentLineItemId: line.id,
      quantity: line.quantity,
      accepted: line.unreceivedQuantity,
      rejected: 0,
    }));
}

export type ReceiptProblem = "overQuantity" | "nothingReceived";

/** The first rule a receipt draft breaks, or `null` when it may be sent. */
export function receiptProblem(lines: readonly ReceiptLineDraft[]): {
  problem: ReceiptProblem;
  line: ReceiptLineDraft | null;
} | null {
  let any = false;
  for (const line of lines) {
    if (line.accepted < 0 || line.rejected < 0) {
      return { problem: "overQuantity", line };
    }
    if (line.accepted + line.rejected > line.quantity) {
      return { problem: "overQuantity", line };
    }
    if (line.accepted + line.rejected > 0) any = true;
  }
  return any ? null : { problem: "nothingReceived", line: null };
}

/** The mutation input for a validated draft, one call per reason. */
export function receiptInput(input: {
  storeId: string;
  transferId: string;
  shipmentId: string;
  lines: readonly ReceiptLineDraft[];
  dateReceived?: string;
}): {
  storeId: string;
  transferId: string;
  shipmentId: string;
  dateReceived?: string;
  lines: {
    shipmentLineItemId: string;
    quantity: number;
    reason: ReceiptReason;
  }[];
} {
  const lines: {
    shipmentLineItemId: string;
    quantity: number;
    reason: ReceiptReason;
  }[] = [];
  for (const line of input.lines) {
    if (line.accepted > 0) {
      lines.push({
        shipmentLineItemId: line.shipmentLineItemId,
        quantity: line.accepted,
        reason: "ACCEPTED",
      });
    }
    if (line.rejected > 0) {
      lines.push({
        shipmentLineItemId: line.shipmentLineItemId,
        quantity: line.rejected,
        reason: "REJECTED",
      });
    }
  }
  return {
    storeId: input.storeId,
    transferId: input.transferId,
    shipmentId: input.shipmentId,
    dateReceived: input.dateReceived?.trim() || undefined,
    lines,
  };
}

/** Whether an error is the store's missing-scope rejection. */
export function isTransferScopeError(
  message: string | null | undefined,
): boolean {
  return /denied|access scope|ACCESS_DENIED/i.test(message ?? "");
}

/** The statuses whose details and items may still be edited. */
export function transferIsDraft(status: string | null | undefined): boolean {
  return (status ?? "").toUpperCase() === "DRAFT";
}

/** Whether the transfer can be shipped from this workspace. */
export function transferCanShip(transfer: {
  status: string;
  lineItems: { shippableQuantity: number }[];
  shipments?: { status: string }[] | null;
}): boolean {
  const status = transfer.status.toUpperCase();
  if (status !== "READY_TO_SHIP" && status !== "IN_PROGRESS") return false;
  const shipments = transfer.shipments ?? [];
  if (
    shipments.some((shipment) => shipment.status.toUpperCase() === "IN_TRANSIT")
  ) {
    return false;
  }
  if (shipments.some((shipment) => shipment.status.toUpperCase() === "DRAFT")) {
    return true;
  }
  return transfer.lineItems.some((line) => line.shippableQuantity > 0);
}

/** Shipments that still have something to receive. */
export function receivableShipments(transfer: {
  shipments?: { status: string; lineItems: ShipmentLine[] }[] | null;
}): { status: string; lineItems: ShipmentLine[] }[] {
  return (transfer.shipments ?? []).filter((shipment) => {
    if (shipment.status.toUpperCase() === "RECEIVED") return false;
    return shipment.lineItems.some((line) => line.unreceivedQuantity > 0);
  });
}

/** The customer name a gift card row shows, or an empty string. */
export function giftCardCustomerLabel(
  customer: { displayName: string | null; email: string | null } | null,
): string {
  if (!customer) return "";
  return customer.displayName?.trim() || customer.email?.trim() || "";
}

/** Status a gift card row shows, as a message key suffix. */
export function giftCardStatus(card: {
  enabled: boolean;
  isRedeemable: boolean;
}): "disabled" | "redeemable" | "enabled" {
  if (!card.enabled) return "disabled";
  return card.isRedeemable ? "redeemable" : "enabled";
}
