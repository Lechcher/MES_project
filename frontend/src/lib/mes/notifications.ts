/**
 * In-app notification inbox helpers.
 *
 * Shared by the header bell and the inbox page: where an item's related record
 * lives, the message parameters its summary composes from, and the relative
 * time its row shows. The summary text itself stays in the `notifications`
 * message catalogue — the row stores the event, not one language's prose.
 */

import type { InboxItem } from "./queries/notifications";

/** The event kinds an inbox item can carry — the backend's template list. */
export type DocumentedTemplate =
  | "TASK_ACCEPTED"
  | "TASK_SUBMITTED"
  | "TASK_APPROVED"
  | "TASK_RETURNED"
  | "TASK_CANCELLED"
  | "TASK_COMPLETION_REQUESTED"
  | "TASK_COMPLETION_APPROVED"
  | "TASK_COMPLETION_REJECTED"
  | "EXTENSION_REQUESTED"
  | "LATE_SUBMISSION_EXPLAINED"
  | "LEAVE_REGISTERED"
  | "LEAVE_APPROVED"
  | "LEAVE_REJECTED"
  | "PENALTY_LEAVE_ASSIGNED"
  | "VIOLATION_TICKET_SUBMITTED"
  | "VIOLATION_TICKET_CONFIRMED"
  | "VIOLATION_TICKET_REJECTED"
  | "SHOPTIFY_ORDER_CREATED"
  | "SHOPTIFY_ORDER_PAID"
  | "SHOPTIFY_ORDER_FULFILLED"
  | "SHOPTIFY_ORDER_CANCELLED"
  | "SHOPTIFY_REFUND_CREATED"
  | "SHOPTIFY_ABANDONED_CHECKOUT"
  | "SHOPTIFY_CUSTOMER_CREATED"
  | "SHOPTIFY_DISCOUNT_CHANGED"
  | "SHOPTIFY_GIFT_CARD_ISSUED";

/**
 * The route an item's related record opens, or `null` when the record has no
 * in-app destination (the item then shows without a link). Permission is the
 * server's business: a record beyond the viewer's scope opens its app's
 * access-denied state, never its data.
 */
export function relatedRecordHref(item: InboxItem): string | null {
  const id = item.relatedId;
  if (!id || !item.relatedType) return null;
  switch (item.relatedType) {
    case "task":
    case "Task":
      return `/jobs/tasks/${id}`;
    case "leave_request":
    case "attendance_record":
      return "/planning";
    case "violation_ticket":
      return "/performance";
    case "shoptify_variant":
      return "/shoptify/catalog";
    case "shoptify_order":
      return `/shoptify/orders/${id}`;
    case "shoptify_customer":
      return "/shoptify/customers";
    case "shoptify_gift_card":
      return "/shoptify/gift-cards";
    default:
      return null;
  }
}

/** The structured payload an item carries, or an empty object. */
export function inboxPayload(item: InboxItem): Record<string, unknown> {
  return item.payload && typeof item.payload === "object"
    ? (item.payload as Record<string, unknown>)
    : {};
}

/**
 * The parameters the item's summary message composes from: the codes the
 * payload names, with a dash standing in for a missing one so the sentence
 * never renders a raw placeholder.
 */
export function inboxSummaryParams(item: InboxItem): Record<string, string> {
  const payload = inboxPayload(item);
  const text = (key: string): string => {
    const value = payload[key];
    return typeof value === "string" && value !== "" ? value : "—";
  };
  return {
    taskCode: text("taskCode"),
    leaveCode: text("leaveCode"),
    workDate: text("workDate"),
    violationTicketCode: text("violationTicketCode"),
    shopDomain: text("shopDomain"),
    orderNumber: text("orderNumber"),
    orderId: text("orderId"),
    total: text("total"),
    currency: text("currency"),
    amount: text("amount"),
    checkoutName: text("checkoutName"),
    customerName: text("customerName"),
    customerEmail: text("customerEmail"),
    discountTitle: text("discountTitle"),
    discountAction: text("action"),
    lastCharacters: text("lastCharacters"),
  };
}

/** The item's age as a localized relative-time phrase. */
export function relativeTime(
  iso: string,
  locale: string,
  now = new Date(),
): string {
  const then = new Date(iso);
  const seconds = Math.round((then.getTime() - now.getTime()) / 1000);
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["second", 60],
    ["minute", 60],
    ["hour", 24],
    ["day", 7],
    ["week", 4.35],
    ["month", 12],
    ["year", Number.POSITIVE_INFINITY],
  ];
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  let value = seconds;
  for (const [unit, span] of units) {
    if (Math.abs(value) < span) return formatter.format(value, unit);
    value = Math.round(value / span);
  }
  return formatter.format(value, "year");
}
