/**
 * Discount form and display helpers.
 *
 * The API carries whole percents and minor units; the form keeps strings for
 * inputs and converts once on submit. Everything here is pure so the dialog and
 * the board share one definition of a draft.
 */

export type DiscountMethod = "CODE" | "AUTOMATIC";
export type DiscountType =
  | "AMOUNT_OFF_PRODUCTS"
  | "AMOUNT_OFF_ORDER"
  | "BUY_X_GET_Y"
  | "FREE_SHIPPING";
export type DiscountView = "ALL" | "ACTIVE" | "SCHEDULED" | "EXPIRED";
export type DiscountSortKey =
  | "TITLE"
  | "STARTS_AT"
  | "ENDS_AT"
  | "CREATED_AT"
  | "UPDATED_AT"
  | "USED";
export type DiscountSource = "SHOPIFY" | "APP";
export type DiscountBulkAction = "ACTIVATE" | "DEACTIVATE" | "DELETE";

export interface DiscountRef {
  id: string;
  title: string;
}

export interface DiscountItems {
  all: boolean;
  products: DiscountRef[];
  variants: DiscountRef[];
  collections: DiscountRef[];
}

export interface Discount {
  id: string;
  kind: string;
  method: DiscountMethod;
  type: DiscountType;
  class: string | null;
  source: DiscountSource;
  readOnly: boolean;
  readOnlyReason: string | null;
  title: string;
  status: string;
  startsAt: string | null;
  endsAt: string | null;
  createdAt: string | null;
  summary: string | null;
  code: string | null;
  codeCount: number | null;
  codes: {
    id: string;
    code: string;
    usageCount: number;
    createdAt: string | null;
  }[];
  getQuantity: number | null;
  percentage: number | null;
  amount: number | null;
  currency: string | null;
  appliesOnEachItem: boolean;
  usageLimit: number | null;
  usageCount: number | null;
  appliesOncePerCustomer: boolean;
  usesPerOrderLimit: number | null;
  minimum: {
    kind: string;
    amount: number | null;
    currency: string | null;
    quantity: number | null;
  };
  eligibility: {
    all: boolean;
    markets: DiscountRef[];
    customerSegments: DiscountRef[];
    customers: DiscountRef[];
  };
  combinations: {
    productDiscounts: boolean;
    orderDiscounts: boolean;
    shippingDiscounts: boolean;
  };
  items: DiscountItems | null;
  customerBuys: {
    quantity: number | null;
    amount: number | null;
    oneTimePurchase: boolean;
    subscription: boolean;
    items: DiscountItems | null;
  } | null;
  tags: string[];
  performance: { used: number; totalSales: number; currency: string | null };
  destination: { all: boolean; countries: string[] } | null;
  maximumShippingPrice: number | null;
  appliesOnOneTimePurchase: boolean;
  appliesOnSubscription: boolean;
  shareableUrls: { url: string; targetType: string; title: string | null }[];
}

export type PurchaseType = "ONE_TIME" | "SUBSCRIPTION" | "BOTH";
export type EligibilityMode = "ALL" | "SEGMENTS" | "CUSTOMERS" | "MARKETS";
export type ItemsMode = "PRODUCTS" | "COLLECTIONS";
export type GetsValueMode = "PERCENTAGE" | "AMOUNT" | "FREE";
export type MinimumKind = "NONE" | "AMOUNT" | "QUANTITY";

export interface DiscountDraft {
  method: DiscountMethod;
  type: DiscountType;
  title: string;
  code: string;
  percentage: string;
  amount: string;
  appliesOnEachItem: boolean;
  purchaseType: PurchaseType;
  eligibilityMode: EligibilityMode;
  eligibilityRefs: DiscountRef[];
  itemsMode: ItemsMode;
  itemsRefs: DiscountRef[];
  buysItemsMode: ItemsMode;
  buysItemsRefs: DiscountRef[];
  getsItemsMode: ItemsMode;
  getsItemsRefs: DiscountRef[];
  minimumKind: MinimumKind;
  minimumAmount: string;
  minimumQuantity: string;
  usageLimit: string;
  appliesOnce: boolean;
  usesPerOrderLimit: string;
  combinations: {
    productDiscounts: boolean;
    orderDiscounts: boolean;
    shippingDiscounts: boolean;
  };
  startsAt: string;
  endsAt: string;
  tags: string;
  destinationAll: boolean;
  countryCodes: string;
  maximumRate: string;
  buysQuantity: string;
  getsQuantity: string;
  getsValue: GetsValueMode;
  getsPercentage: string;
  getsAmount: string;
}

export const DISCOUNT_TYPES: DiscountType[] = [
  "AMOUNT_OFF_PRODUCTS",
  "AMOUNT_OFF_ORDER",
  "BUY_X_GET_Y",
  "FREE_SHIPPING",
];

export const DISCOUNT_VIEWS: DiscountView[] = [
  "ALL",
  "ACTIVE",
  "SCHEDULED",
  "EXPIRED",
];

export const DISCOUNT_SORTS: DiscountSortKey[] = [
  "TITLE",
  "USED",
  "STARTS_AT",
  "ENDS_AT",
  "CREATED_AT",
  "UPDATED_AT",
];

function dateOnly(value: string | null): string {
  return value ? value.slice(0, 10) : "";
}

function purchaseTypeOf(oneTime: boolean, subscription: boolean): PurchaseType {
  if (oneTime && subscription) return "BOTH";
  if (subscription) return "SUBSCRIPTION";
  return "ONE_TIME";
}

function itemsModeOf(items: DiscountItems | null): ItemsMode {
  return items && items.collections.length > 0 && items.products.length === 0
    ? "COLLECTIONS"
    : "PRODUCTS";
}

function itemsRefsOf(items: DiscountItems | null): DiscountRef[] {
  if (!items) return [];
  return itemsModeOf(items) === "COLLECTIONS"
    ? items.collections
    : items.products;
}

export function emptyDraft(
  type: DiscountType,
  method: DiscountMethod,
): DiscountDraft {
  return {
    method,
    type,
    title: "",
    code: "",
    percentage: "",
    amount: "",
    appliesOnEachItem: false,
    purchaseType: "ONE_TIME",
    eligibilityMode: "ALL",
    eligibilityRefs: [],
    itemsMode: "PRODUCTS",
    itemsRefs: [],
    buysItemsMode: "PRODUCTS",
    buysItemsRefs: [],
    getsItemsMode: "PRODUCTS",
    getsItemsRefs: [],
    minimumKind: "NONE",
    minimumAmount: "",
    minimumQuantity: "",
    usageLimit: "",
    appliesOnce: false,
    usesPerOrderLimit: "",
    combinations: {
      productDiscounts: false,
      orderDiscounts: false,
      shippingDiscounts: false,
    },
    startsAt: new Date().toISOString().slice(0, 10),
    endsAt: "",
    tags: "",
    destinationAll: true,
    countryCodes: "",
    maximumRate: "",
    buysQuantity: "1",
    getsQuantity: "1",
    getsValue: "PERCENTAGE",
    getsPercentage: "",
    getsAmount: "",
  };
}

export function draftFromDiscount(discount: Discount): DiscountDraft {
  const eligibilityMode: EligibilityMode = discount.eligibility.all
    ? "ALL"
    : discount.eligibility.customerSegments.length > 0
      ? "SEGMENTS"
      : discount.eligibility.customers.length > 0
        ? "CUSTOMERS"
        : "MARKETS";
  const eligibilityRefs =
    eligibilityMode === "SEGMENTS"
      ? discount.eligibility.customerSegments
      : eligibilityMode === "CUSTOMERS"
        ? discount.eligibility.customers
        : eligibilityMode === "MARKETS"
          ? discount.eligibility.markets
          : [];
  const getsValue: GetsValueMode =
    discount.percentage === 100 && discount.customerBuys
      ? "FREE"
      : discount.percentage !== null
        ? "PERCENTAGE"
        : "AMOUNT";
  return {
    method: discount.method,
    type: discount.type,
    title: discount.title,
    code: discount.code ?? "",
    percentage: discount.percentage === null ? "" : String(discount.percentage),
    amount: discount.amount === null ? "" : (discount.amount / 100).toFixed(2),
    appliesOnEachItem: discount.appliesOnEachItem,
    purchaseType: purchaseTypeOf(
      discount.appliesOnOneTimePurchase,
      discount.appliesOnSubscription,
    ),
    eligibilityMode,
    eligibilityRefs: [...eligibilityRefs],
    itemsMode: itemsModeOf(discount.items),
    itemsRefs: [...itemsRefsOf(discount.items)],
    buysItemsMode: itemsModeOf(discount.customerBuys?.items ?? null),
    buysItemsRefs: [...itemsRefsOf(discount.customerBuys?.items ?? null)],
    getsItemsMode: itemsModeOf(discount.items),
    getsItemsRefs: [...itemsRefsOf(discount.items)],
    minimumKind:
      discount.minimum.kind === "AMOUNT" || discount.minimum.kind === "QUANTITY"
        ? discount.minimum.kind
        : "NONE",
    minimumAmount:
      discount.minimum.amount === null
        ? ""
        : (discount.minimum.amount / 100).toFixed(2),
    minimumQuantity:
      discount.minimum.quantity === null
        ? ""
        : String(discount.minimum.quantity),
    usageLimit: discount.usageLimit === null ? "" : String(discount.usageLimit),
    appliesOnce: discount.appliesOncePerCustomer,
    usesPerOrderLimit:
      discount.usesPerOrderLimit === null
        ? ""
        : String(discount.usesPerOrderLimit),
    combinations: { ...discount.combinations },
    startsAt: dateOnly(discount.startsAt),
    endsAt: dateOnly(discount.endsAt),
    tags: discount.tags.join(", "),
    destinationAll: discount.destination?.all ?? true,
    countryCodes: (discount.destination?.countries ?? []).join(", "),
    maximumRate:
      discount.maximumShippingPrice === null
        ? ""
        : (discount.maximumShippingPrice / 100).toFixed(2),
    buysQuantity:
      discount.customerBuys?.quantity === null ||
      discount.customerBuys?.quantity === undefined
        ? "1"
        : String(discount.customerBuys.quantity),
    getsQuantity:
      discount.getQuantity === null ? "1" : String(discount.getQuantity),
    getsValue,
    getsPercentage:
      discount.percentage === null ? "" : String(discount.percentage),
    getsAmount:
      discount.amount === null ? "" : (discount.amount / 100).toFixed(2),
  };
}

function itemsInput(
  mode: ItemsMode,
  refs: DiscountRef[],
  all = false,
): Record<string, unknown> {
  if (all) return { all: true };
  return mode === "COLLECTIONS"
    ? { all: false, productIds: [], collectionIds: refs.map((ref) => ref.id) }
    : { all: false, productIds: refs.map((ref) => ref.id), collectionIds: [] };
}

function purchaseFlags(purchaseType: PurchaseType): {
  oneTimePurchase: boolean;
  subscription: boolean;
} {
  return {
    oneTimePurchase: purchaseType !== "SUBSCRIPTION",
    subscription: purchaseType !== "ONE_TIME",
  };
}

/** Convert the form state to the GraphQL write input (whole percents, minor units). */
export function draftToInput(
  storeId: string,
  draft: DiscountDraft,
): Record<string, unknown> {
  const startsAt = new Date(`${draft.startsAt}T00:00:00.000Z`).toISOString();
  const endsAt = draft.endsAt
    ? new Date(`${draft.endsAt}T23:59:59.000Z`).toISOString()
    : null;
  const input: Record<string, unknown> = {
    storeId,
    method: draft.method,
    type: draft.type,
    title: draft.title.trim(),
    code: draft.method === "CODE" ? draft.code.trim() : null,
    startsAt,
    endsAt,
    tags: draft.tags
      .split(",")
      .map((tag) => tag.trim())
      .filter(Boolean),
    combinations: { ...draft.combinations },
    eligibility:
      draft.eligibilityMode === "ALL"
        ? { all: true }
        : {
            all: false,
            ...(draft.eligibilityMode === "SEGMENTS"
              ? { segmentIds: draft.eligibilityRefs.map((ref) => ref.id) }
              : {}),
            ...(draft.eligibilityMode === "CUSTOMERS"
              ? { customerIds: draft.eligibilityRefs.map((ref) => ref.id) }
              : {}),
            ...(draft.eligibilityMode === "MARKETS"
              ? { marketIds: draft.eligibilityRefs.map((ref) => ref.id) }
              : {}),
          },
    minimum:
      draft.minimumKind === "NONE"
        ? { kind: "NONE" }
        : draft.minimumKind === "AMOUNT"
          ? {
              kind: "AMOUNT",
              amount: Math.round(Number(draft.minimumAmount || 0) * 100),
            }
          : { kind: "QUANTITY", quantity: Number(draft.minimumQuantity || 0) },
  };
  if (draft.type === "AMOUNT_OFF_PRODUCTS") {
    input.items = itemsInput(draft.itemsMode, draft.itemsRefs);
  }
  if (draft.type === "BUY_X_GET_Y") {
    const buys = purchaseFlags(draft.purchaseType);
    input.customerBuys = {
      quantity: Number(draft.buysQuantity || 1),
      items: itemsInput(draft.buysItemsMode, draft.buysItemsRefs),
      ...buys,
    };
    input.customerGets = {
      quantity: Number(draft.getsQuantity || 1),
      items: itemsInput(draft.getsItemsMode, draft.getsItemsRefs),
      ...(draft.getsValue === "FREE"
        ? { free: true }
        : draft.getsValue === "AMOUNT"
          ? { amount: Math.round(Number(draft.getsAmount || 0) * 100) }
          : { percentage: Number(draft.getsPercentage || 0) }),
    };
    if (draft.usesPerOrderLimit.trim() !== "") {
      input.usesPerOrderLimit = Number(draft.usesPerOrderLimit);
    }
  } else if (draft.type !== "FREE_SHIPPING") {
    input.percentage =
      draft.percentage.trim() === "" ? null : Number(draft.percentage);
    input.amount =
      draft.amount.trim() === ""
        ? null
        : Math.round(Number(draft.amount) * 100);
    input.appliesOnEachItem = draft.appliesOnEachItem;
    const purchase = purchaseFlags(draft.purchaseType);
    input.destination = {
      ...purchase,
      maximumRate: null,
    };
  }
  if (draft.type === "FREE_SHIPPING") {
    const purchase = purchaseFlags(draft.purchaseType);
    input.destination = {
      all: draft.destinationAll,
      countryCodes: draft.destinationAll
        ? []
        : draft.countryCodes
            .split(",")
            .map((code) => code.trim().toUpperCase())
            .filter(Boolean),
      maximumRate:
        draft.maximumRate.trim() === ""
          ? null
          : Math.round(Number(draft.maximumRate) * 100),
      ...purchase,
    };
  }
  if (draft.method === "CODE") {
    input.usageLimit =
      draft.usageLimit.trim() === "" ? null : Number(draft.usageLimit);
    input.appliesOncePerCustomer = draft.appliesOnce;
  }
  return input;
}

export function discountValueLabel(
  discount: Pick<
    Discount,
    | "type"
    | "percentage"
    | "amount"
    | "currency"
    | "customerBuys"
    | "getQuantity"
  >,
  money: (minor: number | null | undefined, currency?: string) => string,
): string {
  if (discount.type === "FREE_SHIPPING") return "—";
  if (discount.type === "BUY_X_GET_Y") {
    const gets = discount.getQuantity ?? 1;
    if (discount.percentage === 100) return `Free × ${gets}`;
    if (discount.percentage !== null)
      return `${discount.percentage}% × ${gets}`;
    if (discount.amount !== null)
      return `${money(discount.amount, discount.currency ?? undefined)} × ${gets}`;
    return "—";
  }
  if (discount.percentage !== null) return `${discount.percentage}%`;
  if (discount.amount !== null)
    return money(discount.amount, discount.currency ?? undefined);
  return "—";
}

export function eligibilityLabel(
  discount: Pick<Discount, "eligibility">,
  labels: { all: string; segments: string; customers: string; markets: string },
): string {
  const { eligibility } = discount;
  if (eligibility.all) return labels.all;
  if (eligibility.customerSegments.length > 0) {
    return `${labels.segments}: ${eligibility.customerSegments.length}`;
  }
  if (eligibility.customers.length > 0) {
    return `${labels.customers}: ${eligibility.customers.length}`;
  }
  if (eligibility.markets.length > 0) {
    return `${labels.markets}: ${eligibility.markets.length}`;
  }
  return "—";
}

export function combinationsLabel(
  discount: Pick<Discount, "combinations">,
  labels: { product: string; order: string; shipping: string },
): string {
  const parts = [
    discount.combinations.productDiscounts ? labels.product : "",
    discount.combinations.orderDiscounts ? labels.order : "",
    discount.combinations.shippingDiscounts ? labels.shipping : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "—";
}

export function minimumLabel(
  discount: Pick<Discount, "minimum">,
  money: (minor: number | null | undefined, currency?: string) => string,
): string {
  if (discount.minimum.kind === "AMOUNT") {
    return money(
      discount.minimum.amount,
      discount.minimum.currency ?? undefined,
    );
  }
  if (discount.minimum.kind === "QUANTITY") {
    return String(discount.minimum.quantity ?? 0);
  }
  return "—";
}
