/**
 * In-app notification inbox page object.
 *
 * Drives the receiving surface — the header bell and the inbox page — and
 * reads back the state the specs pin: the unread badge, the recent items the
 * popover lists, the inbox rows, the unread filter and its empty state, and
 * the read actions.
 */

import { expect, type Locator, type Page } from "@playwright/test";
import { BasePage } from "./base";

export class NotificationsPage extends BasePage {
  constructor(page: Page) {
    super(page);
  }

  /** The header's notifications trigger, addressed by its accessible name. */
  bell(locale: "en" | "vi" = "en") {
    // Scoped by role: the inbox screen's own region and row badges carry the
    // same accessible name, and a label-scoped locator would read a row's
    // state badge as the header's count.
    return this.page.getByRole("button", {
      name: locale === "en" ? "Notifications" : "Thông báo",
      exact: true,
    });
  }

  /** The unread count the header badge shows, or 0 when no badge is shown. */
  async badgeCount(locale: "en" | "vi" = "en"): Promise<number> {
    const badge = this.bell(locale).locator('[data-slot="badge"]');
    if ((await badge.count()) === 0) return 0;
    const text = (await badge.first().textContent())?.trim() ?? "";
    return text === "99+" ? 99 : Number.parseInt(text, 10);
  }

  /** Open the bell's popover. */
  async openBell(locale: "en" | "vi" = "en") {
    await this.bell(locale).click();
    await expect(this.popover()).toBeVisible();
  }

  /** The popover panel, as the primitive marks it. */
  popover(): Locator {
    return this.page.locator('[data-slot="popover-content"]');
  }

  /** The recent items the popover lists. */
  popoverItems(): Locator {
    return this.popover().getByRole("link");
  }

  /** Open the inbox screen. */
  async gotoInbox() {
    await this.page.goto("/notifications");
    await this.waitForNetworkIdle();
  }

  /** The inbox's rows. */
  rows(): Locator {
    return this.page.locator("main tbody tr");
  }

  /** The inbox's row texts, in page order. */
  async rowTexts(): Promise<string[]> {
    const texts = await this.rows().allTextContents();
    return texts.map((text) => text.replace(/\s+/g, " ").trim());
  }

  /** Show only unread items. */
  async filterUnread() {
    await this.page
      .getByRole("button", { name: "Unread", exact: true })
      .click();
  }

  /** Show every item. */
  async filterAll() {
    await this.page.getByRole("button", { name: "All", exact: true }).click();
  }

  /** The bulk read control, disabled while nothing is unread. */
  markAllReadButton(): Locator {
    return this.page.getByRole("button", { name: "Mark all read" });
  }

  /** Mark every unread item read. */
  async markAllRead() {
    const button = this.markAllReadButton();
    await expect(button).toBeEnabled();
    await button.click();
  }

  /** The empty state's title for an inbox holding nothing at all. */
  emptyState(): Locator {
    return this.page.getByText("You have no notifications");
  }

  /** The empty state's title for the unread filter with nothing unread. */
  noUnreadState(): Locator {
    return this.page.getByText("No unread notifications");
  }

  /** The pagination summary line, e.g. "Showing 1–20 of 22". */
  paginationSummary(): Locator {
    return this.page.getByText(/Showing \d+–\d+ of \d+/);
  }

  /** The pagination's next-page control, addressed by its accessible name. */
  nextPage(): Locator {
    return this.page.getByRole("button", { name: "Go to next page" });
  }
}
