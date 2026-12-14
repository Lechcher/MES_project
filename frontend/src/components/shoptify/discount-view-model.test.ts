import { describe, expect, test } from "bun:test";
import {
  combinationsLabel,
  type Discount,
  discountValueLabel,
  draftFromDiscount,
  draftToInput,
  eligibilityLabel,
} from "./discount-view-model";

const base: Discount = {
  id: "d1",
  kind: "CODE_BASIC",
  method: "CODE",
  type: "AMOUNT_OFF_PRODUCTS",
  class: "PRODUCT",
  source: "SHOPIFY",
  readOnly: false,
  readOnlyReason: null,
  title: "Save 10",
  status: "ACTIVE",
  startsAt: "2026-12-01T00:00:00Z",
  endsAt: "2026-12-31T00:00:00Z",
  createdAt: "2026-11-01T00:00:00Z",
  summary: null,
  code: "SAVE10",
  codeCount: 1,
  codes: [],
  getQuantity: null,
  percentage: 10,
  amount: null,
  currency: "USD",
  appliesOnEachItem: false,
  usageLimit: 100,
  usageCount: 4,
  appliesOncePerCustomer: true,
  usesPerOrderLimit: null,
  minimum: { kind: "QUANTITY", amount: null, currency: null, quantity: 2 },
  eligibility: {
    all: false,
    markets: [],
    customerSegments: [{ id: "seg1", title: "VIP" }],
    customers: [],
  },
  combinations: {
    productDiscounts: true,
    orderDiscounts: false,
    shippingDiscounts: false,
  },
  items: {
    all: false,
    products: [{ id: "p1", title: "Snowboard" }],
    variants: [],
    collections: [],
  },
  customerBuys: null,
  tags: ["winter"],
  performance: { used: 4, totalSales: 4000, currency: "USD" },
  destination: null,
  maximumShippingPrice: null,
  appliesOnOneTimePurchase: true,
  appliesOnSubscription: false,
  shareableUrls: [],
};

interface DraftInput {
  storeId?: string;
  percentage?: number;
  minimum?: Record<string, unknown>;
  items?: { all?: boolean; productIds?: string[]; collectionIds?: string[] };
  eligibility?: { all?: boolean; segmentIds?: string[] };
  tags?: string[];
  usageLimit?: number;
  appliesOncePerCustomer?: boolean;
  customerBuys?: { quantity?: number; items?: { productIds?: string[] } };
  customerGets?: {
    quantity?: number;
    percentage?: number;
    items?: { productIds?: string[] };
  };
  usesPerOrderLimit?: number;
  destination?: Record<string, unknown>;
}

const money = (minor: number | null | undefined, currency?: string) =>
  minor === null || minor === undefined
    ? "—"
    : `${(minor / 100).toFixed(2)}${currency ? ` ${currency}` : ""}`;

describe("discount view model", () => {
  test("restores a draft from a product discount", () => {
    const draft = draftFromDiscount(base);
    expect(draft.eligibilityMode).toBe("SEGMENTS");
    expect(draft.eligibilityRefs).toEqual([{ id: "seg1", title: "VIP" }]);
    expect(draft.itemsRefs).toEqual([{ id: "p1", title: "Snowboard" }]);
    expect(draft.minimumKind).toBe("QUANTITY");
    expect(draft.minimumQuantity).toBe("2");
    expect(draft.purchaseType).toBe("ONE_TIME");
  });

  test("converts a product draft into the write input", () => {
    const draft = draftFromDiscount({
      ...base,
      type: "AMOUNT_OFF_PRODUCTS",
      percentage: 15,
      minimum: {
        kind: "AMOUNT",
        amount: 5000,
        currency: "USD",
        quantity: null,
      },
    });
    draft.amount = "";
    draft.percentage = "15";
    draft.minimumKind = "AMOUNT";
    draft.minimumAmount = "50";
    draft.startsAt = "2026-12-01";
    draft.endsAt = "2026-12-31";
    draft.tags = "winter, sale";
    const input = draftToInput("store1", draft) as DraftInput;
    expect(input.storeId).toBe("store1");
    expect(input.percentage).toBe(15);
    expect(input.minimum).toEqual({ kind: "AMOUNT", amount: 5000 });
    expect(input.items).toEqual({
      all: false,
      productIds: ["p1"],
      collectionIds: [],
    });
    expect(input.eligibility).toEqual({
      all: false,
      segmentIds: ["seg1"],
    });
    expect(input.tags).toEqual(["winter", "sale"]);
    expect(input.usageLimit).toBe(100);
    expect(input.appliesOncePerCustomer).toBe(true);
  });

  test("converts a Buy X get Y draft", () => {
    const draft = draftFromDiscount({
      ...base,
      type: "BUY_X_GET_Y",
      percentage: 50,
      getQuantity: 1,
      customerBuys: {
        quantity: 2,
        amount: null,
        oneTimePurchase: true,
        subscription: false,
        items: {
          all: false,
          products: [{ id: "p2", title: "Beanie" }],
          variants: [],
          collections: [],
        },
      },
      items: {
        all: false,
        products: [{ id: "p1", title: "Snowboard" }],
        variants: [],
        collections: [],
      },
      usesPerOrderLimit: 3,
    });
    const input = draftToInput("store1", draft) as DraftInput;
    expect(input.customerBuys.quantity).toBe(2);
    expect(input.customerBuys.items.productIds).toEqual(["p2"]);
    expect(input.customerGets.quantity).toBe(1);
    expect(input.customerGets.percentage).toBe(50);
    expect(input.customerGets.items.productIds).toEqual(["p1"]);
    expect(input.usesPerOrderLimit).toBe(3);
  });

  test("converts a free-shipping destination and rate", () => {
    const draft = draftFromDiscount({
      ...base,
      type: "FREE_SHIPPING",
      percentage: null,
      code: "SHIP",
      destination: { all: false, countries: ["US", "VN"] },
      maximumShippingPrice: 10000,
    });
    const input = draftToInput("store1", draft) as DraftInput;
    expect(input.destination).toEqual({
      all: false,
      countryCodes: ["US", "VN"],
      maximumRate: 10000,
      oneTimePurchase: true,
      subscription: false,
    });
  });

  test("renders value, eligibility, combinations, and minimum", () => {
    expect(discountValueLabel(base, money)).toBe("10%");
    expect(
      eligibilityLabel(base, {
        all: "All customers",
        segments: "Segments",
        customers: "Customers",
        markets: "Markets",
      }),
    ).toBe("Segments: 1");
    expect(
      combinationsLabel(base, {
        product: "Product",
        order: "Order",
        shipping: "Shipping",
      }),
    ).toBe("Product");
  });
});
