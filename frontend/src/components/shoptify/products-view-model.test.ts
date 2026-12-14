import { describe, expect, test } from "bun:test";
import en from "../../../messages/en.json";
import vi from "../../../messages/vi.json";
import {
  ADJUST_REASONS,
  adjustedQuantity,
  automatedCollectionInput,
  bulkVariantUpdateInputs,
  canManageCatalog,
  collectionSourceView,
  giftCardStatus,
  groupByMasterSku,
  hasActiveFilters,
  IMPORT_MAX_ROWS,
  importIsRunning,
  inspectImport,
  isTransferScopeError,
  manualCollectionInput,
  nextProductSort,
  parseImportCsv,
  productListVariables,
  reasonMessageKey,
  receiptDraft,
  receiptInput,
  receiptProblem,
  receivableShipments,
  reorderMoves,
  transferCanShip,
  transferIsDraft,
} from "./products-view-model";

const FILTERS = {
  view: "DRAFT" as const,
  search: "  shirt ",
  productType: "",
  vendor: "Acme",
  tag: undefined,
  lowStock: true,
};

describe("product board variables", () => {
  test("a draft view sends the status and the trimmed filters", () => {
    expect(
      productListVariables({
        storeId: "store-1",
        filters: FILTERS,
        first: 25,
        sort: { key: "TITLE", reverse: false },
      }),
    ).toEqual({
      storeId: "store-1",
      filter: {
        status: "DRAFT",
        search: "shirt",
        productType: undefined,
        vendor: "Acme",
        tag: undefined,
        lowStock: true,
      },
      first: 25,
      after: undefined,
      sortKey: "TITLE",
      reverse: false,
    });
  });

  test("the all view sends no status and keeps the cursor", () => {
    const variables = productListVariables({
      storeId: "store-1",
      filters: { view: "ALL" },
      first: 10,
      after: "cursor-2",
    });
    expect(variables.filter.status).toBeUndefined();
    expect(variables.after).toBe("cursor-2");
    expect(variables.sortKey).toBeUndefined();
    expect(hasActiveFilters({ view: "ALL" })).toBe(false);
    expect(hasActiveFilters(FILTERS)).toBe(true);
  });

  test("clicking a column cycles asc, desc, then unsorted", () => {
    const asc = nextProductSort({ key: null, reverse: false }, "UPDATED_AT");
    expect(asc).toEqual({ key: "UPDATED_AT", reverse: false });
    const desc = nextProductSort(asc, "UPDATED_AT");
    expect(desc).toEqual({ key: "UPDATED_AT", reverse: true });
    expect(nextProductSort(desc, "UPDATED_AT")).toEqual({
      key: null,
      reverse: false,
    });
    expect(nextProductSort(desc, "TITLE")).toEqual({
      key: "TITLE",
      reverse: false,
    });
  });

  test("only the catalog permission offers writes", () => {
    expect(canManageCatalog(["shoptify.catalog.view"])).toBe(false);
    expect(
      canManageCatalog(["shoptify.catalog.view", "shoptify.catalog.manage"]),
    ).toBe(true);
  });
});

describe("all-stores mirror", () => {
  const products = [
    {
      id: "p1",
      title: "Tee",
      variants: [
        {
          id: "v1",
          sku: "TEE-M",
          masterSku: "TEE",
          price: 2500,
          availableQuantity: 4,
          minStockLevel: 5,
          isLowStock: true,
        },
        {
          id: "v2",
          sku: "TEE-L",
          masterSku: "TEE",
          price: 2500,
          availableQuantity: 20,
          minStockLevel: 5,
          isLowStock: false,
        },
      ],
    },
    {
      id: "p2",
      title: "Mug",
      variants: [
        {
          id: "v3",
          sku: "MUG",
          masterSku: null,
          price: 900,
          availableQuantity: 9,
          minStockLevel: null,
          isLowStock: false,
        },
      ],
    },
  ];

  test("variants group by master SKU and keep unsynced rows", () => {
    const groups = groupByMasterSku(products);
    expect(groups.map((group) => group.masterSku)).toEqual(["TEE", "MUG"]);
    expect(groups[0]?.variants.map((variant) => variant.id)).toEqual([
      "v1",
      "v2",
    ]);
    expect(groups[0]?.isLowStock).toBe(true);
    expect(groups[1]?.variants).toHaveLength(1);
  });

  test("a bulk update targets every variant in the group", () => {
    const [tee] = groupByMasterSku(products);
    expect(bulkVariantUpdateInputs(tee, { quantity: 12, price: 2900 })).toEqual(
      [
        { variantId: "v1", availableQuantity: 12, price: 2900 },
        { variantId: "v2", availableQuantity: 12, price: 2900 },
      ],
    );
    expect(bulkVariantUpdateInputs(tee, {})).toEqual([
      { variantId: "v1", availableQuantity: undefined, price: undefined },
      { variantId: "v2", availableQuantity: undefined, price: undefined },
    ]);
  });
});

describe("collection sources", () => {
  test("a condition-free product source reads as manual", () => {
    expect(
      collectionSourceView({
        productCount: 3,
        sourceType: "MANUAL",
        sources: [
          { targetType: "PRODUCTS", conditionCount: 0, matchType: null },
        ],
      }),
    ).toEqual({
      kind: "MANUAL",
      productCount: 3,
      conditionCount: 0,
      matchType: "ALL",
    });
  });

  test("an automated source keeps its match type and condition count", () => {
    expect(
      collectionSourceView({
        productCount: 8,
        sourceType: "AUTOMATED",
        sources: [
          { targetType: "PRODUCTS", conditionCount: 2, matchType: "ANY" },
        ],
      }),
    ).toEqual({
      kind: "AUTOMATED",
      productCount: 8,
      conditionCount: 2,
      matchType: "ANY",
    });
  });

  test("a manual save sends the whole membership", () => {
    expect(
      manualCollectionInput({
        storeId: "store-1",
        title: " Summer ",
        handle: " ",
        productIds: ["gid://shopify/Product/1"],
      }),
    ).toEqual({
      storeId: "store-1",
      title: "Summer",
      handle: null,
      descriptionHtml: null,
      sortOrder: null,
      productIds: ["gid://shopify/Product/1"],
    });
  });

  test("conditions split values and drop empty ones", () => {
    expect(
      automatedCollectionInput({
        storeId: "store-1",
        title: "Sale",
        matchType: "ALL",
        conditions: [
          { field: "productType", values: "Shoes, Boots" },
          { field: "productVendor", values: "  " },
        ],
      }),
    ).toMatchObject({
      matchType: "ALL",
      conditions: [
        {
          field: "productType",
          values: ["Shoes", "Boots"],
          relation: "EQUALS",
        },
      ],
    });
  });

  test("reordering swaps the moved pair by position", () => {
    expect(reorderMoves(["a", "b", "c"], 0, 1)).toEqual([
      { id: "a", newPosition: 2 },
      { id: "b", newPosition: 1 },
    ]);
    expect(reorderMoves(["a", "b"], 0, 0)).toEqual([]);
  });
});

describe("inventory adjustments", () => {
  test("every reason has a label and an unknown code has none", () => {
    for (const reason of ADJUST_REASONS) {
      expect(reasonMessageKey(reason)).toBe(`reason.${reason}`);
      const messages = en.shoptify.inventory as Record<string, unknown>;
      const group = messages.reason as Record<string, string>;
      const viGroup = (vi.shoptify.inventory as Record<string, unknown>)
        .reason as Record<string, string>;
      expect(typeof group[reason]).toBe("string");
      expect(typeof viGroup[reason]).toBe("string");
    }
    expect(reasonMessageKey("not_a_reason")).toBe("");
    expect(reasonMessageKey(null)).toBe("");
  });

  test("a delta never produces a negative absolute quantity", () => {
    expect(adjustedQuantity(10, 5)).toBe(15);
    expect(adjustedQuantity(2, -5)).toBe(0);
  });
});

describe("CSV import", () => {
  test("a valid file shows its header and preview", () => {
    const csv = "title,variant_sku\nTee,TEE-1\nMug,MUG-1\n";
    const inspection = inspectImport(csv);
    expect(inspection.ok).toBe(true);
    expect(inspection.dataRows).toBe(2);
    expect(inspection.header).toEqual(["title", "variant_sku"]);
    expect(inspection.preview[1]).toEqual(["Tee", "TEE-1"]);
  });

  test("quoted fields and embedded newlines survive parsing", () => {
    const rows = parseImportCsv('title,tags\n"Tee, long",a\n');
    expect(rows).toEqual([
      ["title", "tags"],
      ["Tee, long", "a"],
    ]);
  });

  test("a file without the title column is refused before upload", () => {
    const inspection = inspectImport("sku,price\nTEE,10\n");
    expect(inspection).toMatchObject({ ok: false, problem: "missingTitle" });
  });

  test("an empty file and a row overflow are refused", () => {
    expect(inspectImport("   ").problem).toBe("empty");
    const header = "title\n";
    const rows = Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `P${i}`);
    expect(inspectImport(header + rows.join("\n")).problem).toBe("tooManyRows");
  });

  test("a file over the byte cap is refused", () => {
    const padding = "x".repeat(2_000_001);
    expect(inspectImport(`title\n${padding}`).problem).toBe("tooLarge");
  });

  test("a bulk operation keeps polling until it leaves the running states", () => {
    expect(importIsRunning("CREATED")).toBe(true);
    expect(importIsRunning("RUNNING")).toBe(true);
    expect(importIsRunning("COMPLETED")).toBe(false);
    expect(importIsRunning("FAILED")).toBe(false);
  });
});

describe("transfer receipt", () => {
  const shipment = {
    lineItems: [
      {
        id: "line-1",
        quantity: 5,
        acceptedQuantity: 1,
        rejectedQuantity: 0,
        unreceivedQuantity: 4,
      },
      {
        id: "line-2",
        quantity: 2,
        acceptedQuantity: 2,
        rejectedQuantity: 0,
        unreceivedQuantity: 0,
      },
    ],
  };

  test("a draft starts at the outstanding quantity and skips received lines", () => {
    expect(receiptDraft(shipment)).toEqual([
      { shipmentLineItemId: "line-1", quantity: 5, accepted: 4, rejected: 0 },
    ]);
  });

  test("accepting and rejecting the same line stays within its quantity", () => {
    const ok = [
      { shipmentLineItemId: "line-1", quantity: 5, accepted: 3, rejected: 1 },
    ];
    expect(receiptProblem(ok)).toBeNull();
    expect(
      receiptInput({
        storeId: "store-1",
        transferId: "t1",
        shipmentId: "s1",
        lines: ok,
      }),
    ).toEqual({
      storeId: "store-1",
      transferId: "t1",
      shipmentId: "s1",
      dateReceived: undefined,
      lines: [
        { shipmentLineItemId: "line-1", quantity: 3, reason: "ACCEPTED" },
        { shipmentLineItemId: "line-1", quantity: 1, reason: "REJECTED" },
      ],
    });
  });

  test("an over-quantity draft is refused on the offending line", () => {
    const over = [
      { shipmentLineItemId: "line-1", quantity: 5, accepted: 4, rejected: 2 },
    ];
    expect(receiptProblem(over)).toMatchObject({
      problem: "overQuantity",
      line: over[0],
    });
    expect(
      receiptProblem([
        { shipmentLineItemId: "line-1", quantity: 5, accepted: 0, rejected: 0 },
      ]),
    ).toEqual({ problem: "nothingReceived", line: null });
  });

  test("a ready transfer with shippable units can ship; an in-transit one cannot", () => {
    expect(
      transferCanShip({
        status: "READY_TO_SHIP",
        lineItems: [{ shippableQuantity: 1 }],
        shipments: [],
      }),
    ).toBe(true);
    expect(
      transferCanShip({
        status: "READY_TO_SHIP",
        lineItems: [{ shippableQuantity: 0 }],
        shipments: [{ status: "DRAFT" }],
      }),
    ).toBe(true);
    expect(
      transferCanShip({
        status: "READY_TO_SHIP",
        lineItems: [{ shippableQuantity: 0 }],
        shipments: [{ status: "IN_TRANSIT" }],
      }),
    ).toBe(false);
    expect(
      transferCanShip({
        status: "DRAFT",
        lineItems: [{ shippableQuantity: 1 }],
        shipments: [],
      }),
    ).toBe(false);
  });

  test("only an unreceived shipment is offered, and only a draft is editable", () => {
    expect(
      receivableShipments({
        shipments: [
          {
            status: "IN_TRANSIT",
            lineItems: [
              {
                id: "l1",
                quantity: 1,
                acceptedQuantity: 0,
                rejectedQuantity: 0,
                unreceivedQuantity: 1,
              },
            ],
          },
          { status: "RECEIVED", lineItems: [] },
        ],
      }),
    ).toHaveLength(1);
    expect(transferIsDraft("DRAFT")).toBe(true);
    expect(transferIsDraft("READY_TO_SHIP")).toBe(false);
  });

  test("a scope rejection is recognized for the reconnect message", () => {
    expect(
      isTransferScopeError(
        "Access denied for inventoryTransfers field. Required access: `read_inventory_transfers`",
      ),
    ).toBe(true);
    expect(isTransferScopeError("Something else failed")).toBe(false);
  });
});

describe("gift cards", () => {
  test("status separates disabled from enabled and redeemable", () => {
    expect(giftCardStatus({ enabled: false, isRedeemable: false })).toBe(
      "disabled",
    );
    expect(giftCardStatus({ enabled: true, isRedeemable: true })).toBe(
      "redeemable",
    );
    expect(giftCardStatus({ enabled: true, isRedeemable: false })).toBe(
      "enabled",
    );
  });
});

describe("workspace messages", () => {
  test("every product status, view, and section is translated in both locales", () => {
    for (const locale of [en, vi]) {
      const products = locale.shoptify.products as Record<
        string,
        Record<string, string>
      >;
      const views = products.views;
      const status = products.status;
      for (const view of ["ALL", "ACTIVE", "DRAFT", "ARCHIVED", "UNLISTED"]) {
        expect(typeof views[view]).toBe("string");
      }
      for (const code of ["ACTIVE", "DRAFT", "ARCHIVED", "UNLISTED"]) {
        expect(typeof status[code]).toBe("string");
      }
      for (const section of [
        "catalog",
        "collections",
        "inventory",
        "purchaseOrders",
        "transfers",
        "giftCards",
      ]) {
        expect(typeof products.sections[section]).toBe("string");
      }
    }
  });
});
