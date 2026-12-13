/**
 * Jobs ticket list page object.
 *
 * Interacts with the ticket list at `/jobs`. Supports filtering by state,
 * priority, type, and search, creating new tickets, and navigating to ticket
 * detail pages.
 */

import { BasePage } from "../base";

export class TicketListPage extends BasePage {
  readonly stateSelect = this.page.getByLabel(/state/i);
  readonly prioritySelect = this.page.getByLabel(/priority/i);
  readonly typeSelect = this.page.getByLabel(/type/i);
  readonly searchInput = this.page.getByLabel(/search/i);
  readonly createNewButton = this.page.getByRole("button", {
    name: /create new/i,
  });

  async goto() {
    await this.gotoAndWait("/jobs");
  }

  /** Filter tickets by state (e.g., "ACT", "PEN", "APP"). */
  async filterByState(state: string) {
    await this.stateSelect.selectOption(state);
    await this.waitForNetworkIdle();
  }

  /** Filter tickets by priority (e.g., "LOW", "MEDIUM", "HIGH", "URGENT"). */
  async filterByPriority(priority: string) {
    await this.prioritySelect.selectOption(priority);
    await this.waitForNetworkIdle();
  }

  /** Filter tickets by type (e.g., "HOURLY", "DAILY", "MULTI_DAY"). */
  async filterByType(type: string) {
    await this.typeSelect.selectOption(type);
    await this.waitForNetworkIdle();
  }

  /** Search tickets by title or code. */
  async search(query: string) {
    await this.searchInput.fill(query);
    await this.waitForNetworkIdle();
  }

  /** Open the new ticket creation page. */
  async createNew() {
    await this.createNewButton.click();
    await this.waitForNetworkIdle();
  }

  /** Switch to the classic list layout when the board is showing. */
  async showList() {
    await this.page.getByRole("button", { name: /^list$/i }).click();
    await this.waitForNetworkIdle();
  }

  /**
   * Navigate to a ticket's detail page by clicking its title link. The board
   * is the default layout and its cards are buttons, so switch to the list
   * first when no matching link is on screen.
   */
  async openTicket(title: string) {
    const link = this.page.getByRole("link", { name: title });
    if ((await link.count()) === 0) {
      // A record created through the API can sit outside the screen's default
      // day filter, so widen the day context before searching its exact title.
      await this.page.getByRole("button", { name: /all days/i }).click();
      await this.search(title);
    }
    if ((await link.count()) === 0) {
      await this.showList();
    }
    // Auto-forking can return several rows with one title; the primary copy is the
    // first row the list shows.
    // A sticky table header can overlap the click point in some browsers; the
    // anchor's own click keeps Next's client-side navigation.
    await link.first().evaluate((node) => {
      (node as HTMLElement).click();
    });
    await this.waitForNetworkIdle();
  }

  /** Get the text of all ticket title links in the table. */
  async ticketTitles() {
    return this.page.getByRole("link").allTextContents();
  }
}
