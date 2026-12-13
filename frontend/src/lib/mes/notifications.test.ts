/**
 * Inbox helper tests: message parity and the row derivations.
 *
 * The summary an item renders comes from the `notifications.events.<template>`
 * catalogue, so the catalogue and the events that write items must not drift:
 * a template with no message key renders the raw key as the row's text. The
 * two shipped locales carry the same keys, and the route map resolves every
 * related record type the domain writes.
 */

import { describe, expect, test } from "bun:test";
import en from "../../../messages/en.json";
import vi from "../../../messages/vi.json";
import {
  inboxPayload,
  inboxSummaryParams,
  relatedRecordHref,
  relativeTime,
} from "./notifications";
import type { InboxItem } from "./queries/notifications";

/** The event kinds the inbox writes — mirrored from the backend's template list. */
const DOCUMENTED_TEMPLATES = [
  "TASK_ACCEPTED",
  "TASK_SUBMITTED",
  "TASK_APPROVED",
  "TASK_RETURNED",
  "TASK_CANCELLED",
  "TASK_COMPLETION_REQUESTED",
  "TASK_COMPLETION_APPROVED",
  "TASK_COMPLETION_REJECTED",
  "EXTENSION_REQUESTED",
  "LATE_SUBMISSION_EXPLAINED",
  "LEAVE_REGISTERED",
  "LEAVE_APPROVED",
  "LEAVE_REJECTED",
  "PENALTY_LEAVE_ASSIGNED",
  "VIOLATION_TICKET_SUBMITTED",
  "VIOLATION_TICKET_CONFIRMED",
  "VIOLATION_TICKET_REJECTED",
  "SHOPTIFY_ORDER_CREATED",
  "SHOPTIFY_ORDER_PAID",
  "SHOPTIFY_ORDER_FULFILLED",
  "SHOPTIFY_ORDER_CANCELLED",
  "SHOPTIFY_REFUND_CREATED",
  "SHOPTIFY_ABANDONED_CHECKOUT",
  "SHOPTIFY_CUSTOMER_CREATED",
  "SHOPTIFY_DISCOUNT_CHANGED",
  "SHOPTIFY_GIFT_CARD_ISSUED",
] as const;

function item(overrides: Partial<InboxItem> = {}): InboxItem {
  return {
    id: "in-1",
    template: "TASK_APPROVED",
    payload: {},
    relatedType: null,
    relatedId: null,
    readAt: null,
    createdAt: new Date().toISOString(),
    ...overrides,
  };
}

describe("event message catalogue", () => {
  test("every documented event kind has a message in both locales", () => {
    for (const template of DOCUMENTED_TEMPLATES) {
      expect(en.notifications.events).toHaveProperty(template);
      expect(vi.notifications.events).toHaveProperty(template);
    }
  });

  test("the catalogue holds no message for an unknown event kind", () => {
    // A stale key is as much drift as a missing one: it reads as a template
    // the backend no longer fires.
    expect(Object.keys(en.notifications.events).sort()).toEqual(
      [...DOCUMENTED_TEMPLATES].sort(),
    );
    expect(Object.keys(vi.notifications.events).sort()).toEqual(
      [...DOCUMENTED_TEMPLATES].sort(),
    );
  });

  test("both locales phrase each summary with the payload's codes", () => {
    for (const template of DOCUMENTED_TEMPLATES) {
      const en_text = en.notifications.events[
        template as keyof typeof en.notifications.events
      ] as string;
      const vi_text = vi.notifications.events[
        template as keyof typeof vi.notifications.events
      ] as string;
      const placeholders = en_text.match(/\{(\w+)\}/g) ?? [];
      const vi_placeholders = vi_text.match(/\{(\w+)\}/g) ?? [];
      expect(vi_placeholders).toEqual(placeholders);
      for (const placeholder of placeholders) {
        expect([
          "taskCode",
          "leaveCode",
          "workDate",
          "violationTicketCode",
          "shopDomain",
          "orderNumber",
          "orderId",
          "total",
          "currency",
          "amount",
          "checkoutName",
          "customerName",
          "customerEmail",
          "discountTitle",
          "discountAction",
          "action",
          "lastCharacters",
        ]).toContain(placeholder.slice(1, -1));
      }
    }
  });
});

describe("relatedRecordHref", () => {
  test("maps each related record type to its app route", () => {
    expect(
      relatedRecordHref(item({ relatedType: "task", relatedId: "t-1" })),
    ).toBe("/jobs/tasks/t-1");
    expect(
      relatedRecordHref(
        item({ relatedType: "leave_request", relatedId: "l-1" }),
      ),
    ).toBe("/planning");
    expect(
      relatedRecordHref(
        item({ relatedType: "violation_ticket", relatedId: "v-1" }),
      ),
    ).toBe("/performance");
    expect(
      relatedRecordHref(
        item({ relatedType: "shoptify_variant", relatedId: "s-1" }),
      ),
    ).toBe("/shoptify/catalog");
  });

  test("an item without a related record has no link", () => {
    expect(relatedRecordHref(item())).toBeNull();
    expect(relatedRecordHref(item({ relatedId: "t-1" }))).toBeNull();
    expect(
      relatedRecordHref(item({ relatedType: "unknown_type", relatedId: "x" })),
    ).toBeNull();
  });
});

describe("inboxSummaryParams", () => {
  test("reads the codes the payload names", () => {
    const params = inboxSummaryParams(
      item({
        template: "VIOLATION_TICKET_CONFIRMED",
        payload: { violationTicketCode: "V202612-0003", userId: "u-1" },
      }),
    );
    expect(params.violationTicketCode).toBe("V202612-0003");
    expect(params.taskCode).toBe("—");
  });

  test("a non-object payload yields stand-ins, never a placeholder", () => {
    const params = inboxSummaryParams(item({ payload: "not-an-object" }));
    for (const value of Object.values(params)) {
      expect(value).toBe("—");
    }
    expect(inboxPayload(item({ payload: null }))).toEqual({});
  });
});

describe("relativeTime", () => {
  const now = new Date("2026-12-03T12:00:00.000Z");

  test("phrases the item's age in the active locale", () => {
    const fiveMinutesAgo = new Date(now.getTime() - 5 * 60_000).toISOString();
    expect(relativeTime(fiveMinutesAgo, "en", now)).toBe("5 minutes ago");
    expect(relativeTime(fiveMinutesAgo, "vi", now)).toBe("5 phút trước");
  });

  test("an item from today reads in hours, an older one in days", () => {
    const hoursAgo = new Date(now.getTime() - 3 * 3_600_000).toISOString();
    const daysAgo = new Date(now.getTime() - 3 * 86_400_000).toISOString();
    expect(relativeTime(hoursAgo, "en", now)).toBe("3 hours ago");
    expect(relativeTime(daysAgo, "en", now)).toBe("3 days ago");
  });
});
