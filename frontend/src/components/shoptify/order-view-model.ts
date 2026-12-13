/**
 * Pure view-model helpers for the order surfaces.
 *
 * The unit suite runs without a DOM renderer, so the components take their
 * data and their requests from these functions: a test can prove the filter a
 * view sends, the input an action sends, and that every detail section has
 * content from a fixture without rendering React.
 */

export const ORDER_VIEWS = [
  "OPEN",
  "UNFULFILLED",
  "UNPAID",
  "ARCHIVED",
  "ALL",
] as const;
export type OrderView = (typeof ORDER_VIEWS)[number];

export interface OrderListInput {
  view: OrderView;
  storeId?: string | null;
  paymentStatus?: string | null;
  returnStatus?: string | null;
  search?: string | null;
  offset: number;
  limit: number;
}

/** The variables the board sends for the selected view and filters. */
export function orderListVariables(input: OrderListInput): {
  filter: {
    storeId?: string;
    view: OrderView;
    paymentStatus?: string;
    returnStatus?: string;
    search?: string;
  };
  offset: number;
  limit: number;
} {
  const search = input.search?.trim();
  return {
    filter: {
      storeId:
        input.storeId && input.storeId !== "all" ? input.storeId : undefined,
      view: input.view,
      paymentStatus:
        input.paymentStatus && input.paymentStatus !== "all"
          ? input.paymentStatus
          : undefined,
      returnStatus:
        input.returnStatus && input.returnStatus !== "all"
          ? input.returnStatus
          : undefined,
      search: search && search !== "" ? search : undefined,
    },
    offset: input.offset,
    limit: input.limit,
  };
}

/** Whether the viewer may offer order lifecycle actions. */
export function canManageOrders(permissionCodes: readonly string[]): boolean {
  return permissionCodes.includes("shoptify.order.manage");
}

/**
 * The label a row shows for an order.
 *
 * Shopify always sends a name (`#1005`); the id is only a fallback, and it is
 * rendered peeled out of its GID so no raw `gid://` string ever reaches the
 * screen.
 */
export function orderDisplayLabel(
  orderNumber: string | null | undefined,
  shopifyOrderId: string | null | undefined,
): string {
  const name = orderNumber?.trim() ?? "";
  if (name !== "") return name;
  const id = (shopifyOrderId ?? "").trim().split("/").pop() ?? "";
  return id === "" ? "—" : `#${id}`;
}

export const CANCEL_REASONS = [
  "CUSTOMER",
  "DECLINED",
  "FRAUD",
  "INVENTORY",
  "STAFF",
  "OTHER",
] as const;

export const HOLD_REASONS = [
  "PAYMENT_PENDING",
  "HIGH_RISK",
  "ADDRESS_ISSUE",
  "OUT_OF_STOCK",
  "DELIVERY_DATE_UNKNOWN",
  "CUSTOMER_REQUEST",
  "OTHER",
] as const;

export type OrderAction =
  | "archive"
  | "unarchive"
  | "markPaid"
  | "cancel"
  | "hold"
  | "release";

export interface OrderActionTarget {
  id: string;
  storeId: string;
  orderNumber: string | null;
}

export interface OrderActionForm {
  reason: string;
  restock: boolean;
  notifyCustomer: boolean;
  staffNote?: string | null;
  holdReason: string;
  reasonNotes?: string | null;
  notifyMerchant?: boolean;
}

/**
 * The mutation input for a lifecycle action.
 *
 * Cancel deliberately sends no refund field: the store's cancel input takes a
 * refund method only when a refund is wanted, and MES never refunds.
 */
export function orderActionInput(
  action: OrderAction,
  target: OrderActionTarget,
  form: OrderActionForm,
): Record<string, unknown> {
  if (action === "cancel") {
    return {
      storeId: target.storeId,
      orderId: target.id,
      reason: form.reason,
      restock: form.restock,
      notifyCustomer: form.notifyCustomer,
      staffNote: form.staffNote?.trim() || null,
    };
  }
  if (action === "hold") {
    return {
      storeId: target.storeId,
      orderId: target.id,
      reason: form.holdReason,
      reasonNotes: form.reasonNotes?.trim() || null,
      notifyMerchant: form.notifyMerchant ?? false,
    };
  }
  return { storeId: target.storeId, orderId: target.id };
}

export interface DetailMoneyRow {
  key: string;
  amount: number;
}

export interface DetailLine {
  id: string;
  title: string;
  sku: string | null;
  quantity: number;
  originalUnitPrice: number;
  discountedTotal: number;
  currency: string;
}

export interface DetailGroupLine {
  id: string;
  sku: string | null;
  productTitle: string | null;
  remainingQuantity: number;
  totalQuantity: number;
}

export interface OrderDetailLike {
  id: string;
  storeId: string;
  orderNumber: string | null;
  orderStatus: string;
  paymentStatus: string | null;
  fulfillmentStatus: string | null;
  returnStatus: string | null;
  currency: string;
  presentmentCurrency: string | null;
  subtotal: number;
  discountTotal: number;
  shipping: number;
  tax: number;
  total: number;
  refunded: number;
  outstanding: number;
  presentmentTotal: number | null;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  shippingAddress: unknown;
  billingAddress: unknown;
  tags: string[];
  note: string | null;
  lineItems: DetailLine[];
  fulfillments: {
    id: string;
    displayStatus: string | null;
    status: string | null;
    trackingCompany: string | null;
    trackingNumber: string | null;
    createdAt: string | null;
  }[];
  refunds: {
    id: string;
    amount: number;
    currency: string;
    note: string | null;
  }[];
  returns: { id: string; name: string; status: string | null }[];
  risk: { recommendation: string | null; level: string | null } | null;
  events: { id: string; action: string | null; message: string | null }[];
  fulfillmentGroups: {
    id: string;
    status: string;
    lineItems: DetailGroupLine[];
  }[];
}

export interface OrderDetailModel {
  title: string;
  badges: {
    orderStatus: string;
    paymentStatus: string | null;
    fulfillmentStatus: string | null;
    returnStatus: string | null;
    risk: string | null;
  };
  money: DetailMoneyRow[];
  presentment: { amount: number; currency: string } | null;
  lineItems: DetailLine[];
  fulfilLines: DetailGroupLine[];
  customer: {
    name: string | null;
    email: string | null;
    phone: string | null;
    tags: string[];
    note: string | null;
  };
  history: {
    fulfillments: { id: string; text: string }[];
    refunds: { id: string; text: string }[];
    returns: { id: string; text: string }[];
    timeline: { id: string; text: string }[];
  };
  actions: {
    archive: boolean;
    unarchive: boolean;
    markPaid: boolean;
    cancel: boolean;
    hold: boolean;
    release: boolean;
  };
}

/** Everything the detail dialog shows, derived once from the live read. */
export function orderDetailModel(
  detail: OrderDetailLike,
  canWrite: boolean,
): OrderDetailModel {
  const fulfilLines = detail.fulfillmentGroups.flatMap((group) =>
    group.lineItems.filter((line) => line.remainingQuantity > 0),
  );
  return {
    title: detail.orderNumber ?? detail.id,
    badges: {
      orderStatus: detail.orderStatus,
      paymentStatus: detail.paymentStatus,
      fulfillmentStatus: detail.fulfillmentStatus,
      returnStatus: detail.returnStatus,
      risk: detail.risk
        ? (detail.risk.recommendation ?? detail.risk.level)
        : null,
    },
    money: [
      { key: "subtotal", amount: detail.subtotal },
      { key: "discount", amount: detail.discountTotal },
      { key: "shipping", amount: detail.shipping },
      { key: "tax", amount: detail.tax },
      { key: "total", amount: detail.total },
      { key: "refunded", amount: detail.refunded },
      { key: "outstanding", amount: detail.outstanding },
    ],
    presentment:
      detail.presentmentCurrency && detail.presentmentTotal !== null
        ? {
            amount: detail.presentmentTotal,
            currency: detail.presentmentCurrency,
          }
        : null,
    lineItems: detail.lineItems,
    fulfilLines,
    customer: {
      name: detail.customerName,
      email: detail.customerEmail,
      phone: detail.customerPhone,
      tags: detail.tags,
      note: detail.note,
    },
    history: {
      fulfillments: detail.fulfillments.map((entry) => ({
        id: entry.id,
        text: [
          entry.displayStatus ?? entry.status,
          entry.trackingCompany,
          entry.trackingNumber,
        ]
          .filter(Boolean)
          .join(" · "),
      })),
      refunds: detail.refunds.map((refund) => ({
        id: refund.id,
        text: [String(refund.amount), refund.currency, refund.note]
          .filter(Boolean)
          .join(" · "),
      })),
      returns: detail.returns.map((entry) => ({
        id: entry.id,
        text: `${entry.name} · ${entry.status ?? ""}`,
      })),
      timeline: detail.events.slice(0, 20).map((event) => ({
        id: event.id,
        text: event.message ?? event.action ?? "",
      })),
    },
    actions: {
      archive: canWrite && detail.orderStatus !== "ARCHIVED",
      unarchive: canWrite && detail.orderStatus === "ARCHIVED",
      markPaid:
        canWrite &&
        detail.paymentStatus !== "PAID" &&
        detail.paymentStatus !== "REFUNDED",
      cancel: canWrite && detail.orderStatus !== "CANCELED",
      hold: canWrite && fulfilLines.length > 0,
      release: canWrite,
    },
  };
}

export type DraftAction = "invoice" | "markPaid" | "duplicate";

/** The request that copies an abandoned checkout into a draft. */
export function checkoutToDraftInput(
  storeId: string,
  id: string,
): Record<string, unknown> {
  return { storeId, id };
}

/** The request an invoice send makes for a draft. */
export function draftInvoiceInput(
  storeId: string,
  id: string,
  form: {
    email?: string | null;
    subject?: string | null;
    customMessage?: string | null;
  },
): Record<string, unknown> {
  return {
    storeId,
    id,
    email: form.email?.trim() || null,
    subject: form.subject?.trim() || null,
    customMessage: form.customMessage?.trim() || null,
  };
}

/** Draft create/update input, including terms and deposit. */
export function draftInputWithTerms(input: {
  storeId: string;
  customerEmail?: string | null;
  note?: string | null;
  termsType: "NONE" | "RECEIPT" | "NET" | "FIXED";
  dueInDays?: number | null;
  dueDate?: string | null;
  depositPercentage?: number | null;
  lineItems: {
    title?: string;
    quantity: number;
    originalUnitPrice?: number | null;
  }[];
}): Record<string, unknown> {
  return {
    storeId: input.storeId,
    customerEmail: input.customerEmail?.trim() || null,
    note: input.note?.trim() || null,
    paymentTerms:
      input.termsType === "NONE"
        ? null
        : {
            type: input.termsType,
            dueInDays:
              input.termsType === "NET"
                ? Math.trunc(input.dueInDays ?? 0)
                : null,
            dueDate:
              input.termsType === "FIXED" ? (input.dueDate ?? null) : null,
          },
    depositPercentage: input.depositPercentage ?? null,
    lineItems: input.lineItems,
  };
}
