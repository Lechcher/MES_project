/**
 * Job ticket detail page object.
 *
 * Interacts with a ticket's detail page at `/jobs/tasks/:id`. Supports the
 * lifecycle actions (accept, log progress, complete, report late, request
 * extension, cancel) and the journey list, whose entries open the stage
 * dialogs carrying the history sections the page no longer renders.
 */

import { expect, type Locator } from "@playwright/test";
import { BasePage } from "../base";

export class TicketDetailPage extends BasePage {
  // The header's state badge carries its documented code token in `data-state`;
  // the visible label is localized, so the token is the stable contract.
  readonly stateBadge = this.page
    .locator('header [data-slot="badge"][data-state]')
    .first();
  // The action buttons carry their transition, e.g. "Accept (REQ → ACT)".
  readonly acceptButton = this.page.getByRole("button", {
    name: /^accept\b/i,
  });
  readonly logProgressButton = this.page.getByRole("button", {
    name: /log progress/i,
  });
  readonly progressPercentageInput =
    this.page.getByLabel(/progress percentage/i);
  readonly saveProgressButton = this.page.getByRole("button", {
    name: /save progress/i,
  });
  readonly completeButton = this.page.getByRole("button", {
    name: /^complete\b/i,
  });
  readonly reportLateButton = this.page.getByRole("button", {
    name: /report late/i,
  });
  readonly requestExtensionButton = this.page.getByRole("button", {
    name: /request extension/i,
  });
  readonly cancelTicketButton = this.page.getByRole("button", {
    name: /cancel ticket/i,
  });

  async goto(taskId: string) {
    await this.gotoAndWait(`/jobs/tasks/${taskId}`);
  }

  /** Open the stage dialog of the nth journey entry (oldest is 0). */
  async openJourneyStage(index: number) {
    await this.page
      .getByRole("button", { name: /view stage detail/i })
      .nth(index)
      .click();
    await this.page
      .getByTestId("journey-entry-dialog")
      .waitFor({ state: "visible" });
  }

  /** The journey list's rows, oldest first. */
  get journeyRows(): Locator {
    return this.page
      .locator("ol")
      .filter({
        has: this.page.getByRole("button", { name: /view stage detail/i }),
      })
      .locator(":scope > li");
  }

  /** The journey rows' titles, oldest first. */
  async journeyTitles(): Promise<string[]> {
    return this.journeyRows
      .locator("span.font-medium:not([data-slot=badge])")
      .allInnerTexts();
  }

  /** The stage dialog currently open. */
  get journeyDialog(): Locator {
    return this.page.getByTestId("journey-entry-dialog");
  }

  /** Accept a task (REQ → ACT). */
  async accept() {
    await this.acceptButton.click();
    await this.waitForState("ACT");
  }

  /** Log progress for an ACT ticket. */
  async logProgress() {
    await this.logProgressButton.click();
    await this.progressPercentageInput.fill("25");
    await this.saveProgressButton.click();
    await this.waitForNetworkIdle();
  }

  /** Open the completion dialog to submit a completion request. */
  async complete() {
    await this.completeButton.click();
    await this.waitForNetworkIdle();
  }

  /** Report late submission for an OVERDUE ticket. */
  async reportLate() {
    await this.reportLateButton.click();
    await this.waitForNetworkIdle();
  }

  /** Request a deadline extension. */
  async requestExtension() {
    await this.requestExtensionButton.click();
    await this.waitForNetworkIdle();
  }

  /** Cancel the ticket. */
  async cancel() {
    await this.cancelTicketButton.click();
    await this.waitForNetworkIdle();
  }

  /** Get the current ticket state badge's documented code token. */
  async state(): Promise<string> {
    return (await this.stateBadge.getAttribute("data-state")) ?? "";
  }

  /** Get the progress percentage text. */
  async progress(): Promise<string> {
    return (await this.page.getByText(/%/).first().textContent()) ?? "";
  }

  /** Wait for the detail screen's state token to settle after an action. */
  async waitForState(code: string) {
    await expect.poll(() => this.state(), { timeout: 15_000 }).toBe(code);
  }
}
