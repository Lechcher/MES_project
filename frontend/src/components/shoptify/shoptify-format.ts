/**
 * Shopify money and SKU display helpers.
 *
 * The API carries money as integer minor units; these helpers render it in
 * the active locale through the shared `useMesFormat` decimal formatter.
 */

import { useTranslations } from "next-intl";
import { humanizeCode } from "@/lib/mes/humanize";
import { useMesFormat } from "@/lib/mes/i18n/format";

/** `1234` → `12.34` in English; `12,34` in Vietnamese. */
export function useMoneyFormatter() {
  const format = useMesFormat();
  return (minor: number | null | undefined, currency?: string): string => {
    if (minor === null || minor === undefined) return "—";
    const value = format.decimal(minor / 100);
    return currency ? `${value} ${currency}` : value;
  };
}

/** A boolean state as a compact badge label key. */
export function booleanLabel(value: boolean): "yes" | "no" {
  return value ? "yes" : "no";
}

/** Known code groups and the codes each group has a translated label for. */
const LABEL_CODES: Record<string, readonly string[]> = {
  status: [
    "ACTIVE",
    "INACTIVE",
    "DRAFT",
    "ARCHIVED",
    "SCHEDULED",
    "PAID",
    "PENDING",
    "AUTHORIZED",
    "PARTIALLY_PAID",
    "REFUNDED",
    "PARTIALLY_REFUNDED",
    "VOIDED",
    "EXPIRED",
    "FULFILLED",
    "UNFULFILLED",
    "PARTIAL",
    "RESTOCKED",
    "IN_TRANSIT",
    "DELIVERED",
    "CANCELLED",
    "CANCELED",
    "READY_TO_SHIP",
    "RECEIVED",
    "TRANSFERRED",
    "CLOSED",
    "ORDERED",
    "FAILED",
    "OPEN",
    "PARTIALLY_FULFILLED",
    "PENDING_FULFILLMENT",
    "IN_PROGRESS",
    "ON_HOLD",
    "REQUEST_DECLINED",
    "FULFILLMENT_NOT_REQUIRED",
    "NO_RETURN",
    "RETURN_REQUESTED",
    "RETURNED",
    "RETURN_FAILED",
    "INSPECTION_COMPLETE",
    "COMPLETED",
    "INVOICE_SENT",
  ],
  risk: ["ACCEPT", "INVESTIGATE", "CANCEL", "NONE"],
  cancelReason: [
    "CUSTOMER",
    "DECLINED",
    "FRAUD",
    "INVENTORY",
    "STAFF",
    "OTHER",
  ],
  holdReason: [
    "PAYMENT_PENDING",
    "HIGH_RISK",
    "ADDRESS_ISSUE",
    "OUT_OF_STOCK",
    "DELIVERY_DATE_UNKNOWN",
    "CUSTOMER_REQUEST",
    "OTHER",
  ],
  exception: ["FRAUD_RISK", "SHOPTIFY_LOW_STOCK"],
  trigger: [
    "ORDER_CREATED",
    "ORDER_UPDATED",
    "ORDER_EXCEPTION",
    "STOCK_LOW",
    "REFUND_CREATED",
    "PAYOUT_FAILED",
  ],
  action: ["flag_exception", "annotate", "notify"],
  condition: [
    "total_price",
    "financial_status",
    "fulfillment_status",
    "customer_email",
    "has_exception",
    "store_id",
  ],
  operator: ["equals", "not_equals", "gt", "gte", "lt", "lte", "contains"],
  template: [
    "SHOPTIFY_ORDER_CREATED",
    "SHOPTIFY_ORDER_PAID",
    "SHOPTIFY_ORDER_FULFILLED",
    "SHOPTIFY_ABANDONED_CHECKOUT",
    "SHOPTIFY_LOW_STOCK",
    "SHOPTIFY_CUSTOMER_CREATED",
    "SHOPTIFY_DISCOUNT_CHANGED",
    "SHOPTIFY_GIFT_CARD_ISSUED",
  ],
};

/**
 * Translate a known domain code for display, or humanize an unknown one.
 *
 * The stored value never changes: this is the display layer the API contract
 * deliberately keeps separate from the codes.
 */
export function useCodeLabel() {
  const t = useTranslations("shoptify.labels");
  return (
    group: keyof typeof LABEL_CODES,
    code: string | null | undefined,
  ): string => {
    if (!code) return "—";
    const normalized = code.toUpperCase();
    const known = LABEL_CODES[group] ?? [];
    const match = known.find((entry) => entry.toUpperCase() === normalized);
    return match ? t(`${group}.${match}` as never) : humanizeCode(code);
  };
}
