import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "../../../messages/en.json";
import vi from "../../../messages/vi.json";
import {
  CANCEL_REASONS,
  canManageOrders,
  checkoutToDraftInput,
  draftInputWithTerms,
  draftInvoiceInput,
  HOLD_REASONS,
  type OrderDetailLike,
  orderActionInput,
  orderDetailModel,
  orderDisplayLabel,
  orderListVariables,
} from "./order-view-model";

const TARGET = {
  id: "order-1",
  storeId: "store-1",
  orderNumber: "#1001",
};

const FORM = {
  reason: "CUSTOMER",
  restock: true,
  notifyCustomer: true,
  staffNote: "  ",
  holdReason: "HIGH_RISK",
  reasonNotes: "",
  notifyMerchant: false,
};

const detail: OrderDetailLike = {
  id: "order-1",
  storeId: "store-1",
  orderNumber: "#1001",
  orderStatus: "OPEN",
  paymentStatus: "PARTIALLY_PAID",
  fulfillmentStatus: "PARTIALLY_FULFILLED",
  returnStatus: "RETURN_REQUESTED",
  currency: "USD",
  presentmentCurrency: "VND",
  subtotal: 10000,
  discountTotal: 1000,
  shipping: 1500,
  tax: 2050,
  total: 12550,
  refunded: 500,
  outstanding: 500,
  presentmentTotal: 312500000,
  customerName: "Buyer One",
  customerEmail: "buyer@example.com",
  customerPhone: "+84900000000",
  shippingAddress: { city: "Hanoi" },
  billingAddress: { city: "Hanoi" },
  tags: ["vip"],
  note: "Leave at the door",
  lineItems: [
    {
      id: "line-1",
      title: "Desk Lamp",
      sku: "LAMP-1",
      quantity: 2,
      originalUnitPrice: 5000,
      discountedTotal: 9000,
      currency: "USD",
    },
  ],
  fulfillments: [
    {
      id: "ful-1",
      displayStatus: "FULFILLED",
      status: "SUCCESS",
      trackingCompany: "GHN",
      trackingNumber: "TRACK-1",
      createdAt: "2026-12-02T00:00:00Z",
    },
  ],
  refunds: [{ id: "ref-1", amount: 500, currency: "USD", note: "Damaged" }],
  returns: [{ id: "ret-1", name: "#R1", status: "RETURN_REQUESTED" }],
  risk: { recommendation: "INVESTIGATE", level: "HIGH" },
  events: [{ id: "ev-1", action: "CREATE", message: "Order created" }],
  fulfillmentGroups: [
    {
      id: "fo-1",
      status: "OPEN",
      lineItems: [
        {
          id: "fol-1",
          sku: "LAMP-1",
          productTitle: "Desk Lamp",
          remainingQuantity: 1,
          totalQuantity: 2,
        },
      ],
    },
  ],
};

describe("order labels", () => {
  test("the name wins and a raw GID never reaches the screen", () => {
    expect(
      orderDisplayLabel("#1005", "gid://shopify/Order/7263660277944"),
    ).toBe("#1005");
    // A row without a name falls back to the numeric id, not the GID.
    expect(orderDisplayLabel(null, "gid://shopify/Order/7263660277944")).toBe(
      "#7263660277944",
    );
    expect(orderDisplayLabel("  ", null)).toBe("—");
  });
});

describe("order board filters", () => {
  test("each view is the view the board sends", () => {
    for (const view of [
      "OPEN",
      "UNFULFILLED",
      "UNPAID",
      "ARCHIVED",
      "ALL",
    ] as const) {
      const variables = orderListVariables({
        view,
        storeId: "all",
        paymentStatus: "all",
        returnStatus: "all",
        search: "  ",
        offset: 0,
        limit: 20,
      });
      expect(variables.filter.view).toBe(view);
      expect(variables.filter.storeId).toBeUndefined();
      expect(variables.filter.paymentStatus).toBeUndefined();
      expect(variables.filter.search).toBeUndefined();
      expect(variables.offset).toBe(0);
      expect(variables.limit).toBe(20);
    }
  });

  test("a chosen store, payment status, return status, and search are sent", () => {
    const variables = orderListVariables({
      view: "UNPAID",
      storeId: "store-1",
      paymentStatus: "AUTHORIZED",
      returnStatus: "RETURN_REQUESTED",
      search: "desk lamp",
      offset: 40,
      limit: 20,
    });
    expect(variables).toEqual({
      filter: {
        storeId: "store-1",
        view: "UNPAID",
        paymentStatus: "AUTHORIZED",
        returnStatus: "RETURN_REQUESTED",
        search: "desk lamp",
      },
      offset: 40,
      limit: 20,
    });
  });
});

describe("order action contracts", () => {
  test("permission gating follows the order-manage grant", () => {
    expect(canManageOrders(["shoptify.order.view"])).toBe(false);
    expect(
      canManageOrders(["shoptify.order.view", "shoptify.order.manage"]),
    ).toBe(true);
  });

  test("cancel sends the reason, restock, notify, and no refund field", () => {
    const input = orderActionInput("cancel", TARGET, FORM);
    expect(input).toEqual({
      storeId: "store-1",
      orderId: "order-1",
      reason: "CUSTOMER",
      restock: true,
      notifyCustomer: true,
      staffNote: null,
    });
    expect("refundMethod" in input).toBe(false);
    expect("refund" in input).toBe(false);
  });

  test("hold maps the MES reason phrase, not the store enum", () => {
    const input = orderActionInput("hold", TARGET, FORM);
    expect(input).toEqual({
      storeId: "store-1",
      orderId: "order-1",
      reason: "HIGH_RISK",
      reasonNotes: null,
      notifyMerchant: false,
    });
  });

  test("archive, unarchive, mark paid, and release send only the target", () => {
    for (const action of [
      "archive",
      "unarchive",
      "markPaid",
      "release",
    ] as const) {
      expect(orderActionInput(action, TARGET, FORM)).toEqual({
        storeId: "store-1",
        orderId: "order-1",
      });
    }
  });

  test("every offered reason has a phrase in both locales", () => {
    for (const messages of [en.shoptify.labels, vi.shoptify.labels]) {
      for (const code of CANCEL_REASONS) {
        expect(messages.cancelReason[code]).toBeTruthy();
        expect(messages.cancelReason[code]).not.toBe(code);
      }
      for (const code of HOLD_REASONS) {
        expect(messages.holdReason[code]).toBeTruthy();
        expect(messages.holdReason[code]).not.toBe(code);
      }
    }
  });
});

describe("order detail model", () => {
  test("every section carries its fixture content", () => {
    const model = orderDetailModel(detail, true);
    expect(model.title).toBe("#1001");
    expect(model.badges).toEqual({
      orderStatus: "OPEN",
      paymentStatus: "PARTIALLY_PAID",
      fulfillmentStatus: "PARTIALLY_FULFILLED",
      returnStatus: "RETURN_REQUESTED",
      risk: "INVESTIGATE",
    });
    expect(model.money.map((row) => row.key)).toEqual([
      "subtotal",
      "discount",
      "shipping",
      "tax",
      "total",
      "refunded",
      "outstanding",
    ]);
    expect(model.presentment).toEqual({
      amount: 312500000,
      currency: "VND",
    });
    expect(model.lineItems[0]?.sku).toBe("LAMP-1");
    expect(model.fulfilLines[0]?.remainingQuantity).toBe(1);
    expect(model.customer).toMatchObject({
      name: "Buyer One",
      tags: ["vip"],
      note: "Leave at the door",
    });
    expect(model.history.fulfillments[0]?.text).toContain("GHN");
    expect(model.history.refunds[0]?.text).toContain("Damaged");
    expect(model.history.returns[0]?.text).toContain("RETURN_REQUESTED");
    expect(model.history.timeline[0]?.text).toBe("Order created");
  });

  test("actions follow the order state and the viewer's grant", () => {
    const open = orderDetailModel(detail, true);
    expect(open.actions).toEqual({
      archive: true,
      unarchive: false,
      markPaid: true,
      cancel: true,
      hold: true,
      release: true,
    });
    const readOnly = orderDetailModel(detail, false);
    expect(Object.values(readOnly.actions).some(Boolean)).toBe(false);

    const archived = orderDetailModel(
      {
        ...detail,
        orderStatus: "ARCHIVED",
        paymentStatus: "PAID",
        fulfillmentGroups: [],
      },
      true,
    );
    expect(archived.actions.archive).toBe(false);
    expect(archived.actions.unarchive).toBe(true);
    expect(archived.actions.markPaid).toBe(false);
    expect(archived.actions.hold).toBe(false);
  });
});

describe("human labels", () => {
  test("every status the order surfaces can show has a phrase in both locales", () => {
    const codes = [
      "OPEN",
      "ARCHIVED",
      "CANCELED",
      "PENDING",
      "AUTHORIZED",
      "PARTIALLY_PAID",
      "PAID",
      "REFUNDED",
      "PARTIALLY_REFUNDED",
      "VOIDED",
      "EXPIRED",
      "UNFULFILLED",
      "PARTIALLY_FULFILLED",
      "FULFILLED",
      "PENDING_FULFILLMENT",
      "IN_PROGRESS",
      "ON_HOLD",
      "REQUEST_DECLINED",
      "FULFILLMENT_NOT_REQUIRED",
      "RESTOCKED",
      "RETURN_REQUESTED",
      "RETURNED",
      "RETURN_FAILED",
      "INSPECTION_COMPLETE",
      "NO_RETURN",
    ];
    for (const messages of [en.shoptify.labels, vi.shoptify.labels]) {
      for (const code of codes) {
        expect(messages.status[code]).toBeTruthy();
        expect(messages.status[code]).not.toBe(code);
      }
      for (const code of ["ACCEPT", "INVESTIGATE", "CANCEL", "NONE"]) {
        expect(messages.risk[code]).toBeTruthy();
        expect(messages.risk[code]).not.toBe(code);
      }
    }
  });

  test("the order surfaces subscribe to the commerce live channel", () => {
    for (const file of ["orders-panel.tsx", "order-detail-dialog.tsx"]) {
      const source = readFileSync(join(import.meta.dir, file), "utf8");
      expect(source).toContain('liveArea: "shoptify"');
    }
  });
});

describe("draft and checkout requests", () => {
  test("the invoice request carries the trimmed recipient and message", () => {
    expect(
      draftInvoiceInput("store-1", "draft-1", {
        email: " buyer@example.com ",
        subject: " ",
        customMessage: "Here is your quote",
      }),
    ).toEqual({
      storeId: "store-1",
      id: "draft-1",
      email: "buyer@example.com",
      subject: null,
      customMessage: "Here is your quote",
    });
  });

  test("payment terms and deposit are sent for each terms type", () => {
    const base = {
      storeId: "store-1",
      customerEmail: " buyer@example.com ",
      note: " ",
      lineItems: [{ title: "Desk Lamp", quantity: 1 }],
    };
    expect(
      draftInputWithTerms({
        ...base,
        termsType: "NONE",
        depositPercentage: 20,
      }),
    ).toMatchObject({
      customerEmail: "buyer@example.com",
      note: null,
      paymentTerms: null,
      depositPercentage: 20,
    });
    expect(
      draftInputWithTerms({ ...base, termsType: "RECEIPT" }).paymentTerms,
    ).toEqual({ type: "RECEIPT", dueInDays: null, dueDate: null });
    expect(
      draftInputWithTerms({ ...base, termsType: "NET", dueInDays: 30 })
        .paymentTerms,
    ).toEqual({ type: "NET", dueInDays: 30, dueDate: null });
    expect(
      draftInputWithTerms({
        ...base,
        termsType: "FIXED",
        dueDate: "2027-02-01",
      }).paymentTerms,
    ).toEqual({ type: "FIXED", dueInDays: null, dueDate: "2027-02-01" });
  });

  test("converting a checkout names the store and the checkout only", () => {
    expect(checkoutToDraftInput("store-1", "checkout-1")).toEqual({
      storeId: "store-1",
      id: "checkout-1",
    });
  });

  test("draft and checkout phrases exist in both locales", () => {
    for (const messages of [en.shoptify.drafts, vi.shoptify.drafts]) {
      expect(messages.invoice).toBeTruthy();
      expect(messages.markPaid).toBeTruthy();
      expect(messages.duplicate).toBeTruthy();
      expect(messages.paymentTerms).toBeTruthy();
      expect(messages.terms.receipt).toBeTruthy();
      expect(messages.terms.net).toContain("{days}");
      expect(messages.terms.fixed).toContain("{due}");
      expect(messages.calculate).toBeTruthy();
    }
    for (const messages of [en.shoptify.checkouts, vi.shoptify.checkouts]) {
      expect(messages.convert).toBeTruthy();
      expect(messages.copyLink).toBeTruthy();
      expect(messages.copied).toBeTruthy();
    }
  });
});
