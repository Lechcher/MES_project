/**
 * Jobs board page object.
 *
 * Drives the kanban board at `/jobs`: the layout toggle, the five lifecycle
 * lanes, the inspector panel, the done-window control, and pointer-based
 * card drags (the same pointer events the browser sends for a real drag).
 */

import { BasePage } from "../base";

export type LaneId = "REQ" | "ACTIVE" | "REVIEW" | "RETURNED" | "DONE";

export class BoardPage extends BasePage {
  readonly previewDialog = this.page.getByTestId("board-preview-dialog");
  readonly layoutBoard = this.page.getByRole("button", {
    name: /^board$/i,
  });
  readonly layoutList = this.page.getByRole("button", {
    name: /^list$/i,
  });

  async goto() {
    await this.gotoAndWait("/jobs");
  }

  /** Lane heading labels in DOM order. */
  async laneHeadings() {
    return this.page.locator('[data-testid="board-lane"] h2').allTextContents();
  }

  /** The board's lane elements, in order. */
  lane(lane: LaneId) {
    return this.page.locator(`[data-testid="board-lane"][data-lane="${lane}"]`);
  }

  /** The cards inside a lane, identified by title text. */
  laneCardTitles(lane: LaneId) {
    return this.lane(lane)
      .locator('[data-testid="board-card"]')
      .allTextContents();
  }

  /**
   * The card for a ticket id. Cards carry `data-task-id`, and boards from
   * earlier runs may still show stale tickets with the same title, so tests
   * target the card by id rather than by text.
   */
  cardById(taskId: string) {
    return this.page.locator(
      `[data-testid="board-card"][data-task-id="${taskId}"]`,
    );
  }

  card(title: string) {
    return this.page
      .locator('[data-testid="board-card"]')
      .filter({ hasText: title })
      .first();
  }

  /** A card's state, as rendered on its state badge element. */
  async cardState(taskId: string) {
    const card = this.cardById(taskId);
    await card.scrollIntoViewIfNeeded();
    return card.getAttribute("data-task-state");
  }

  /** Switch to the classic list layout. */
  async showList() {
    await this.layoutList.click();
    await this.waitForNetworkIdle();
  }

  /** Switch back to the board layout. */
  async showBoard() {
    await this.layoutBoard.click();
    await this.waitForNetworkIdle();
  }

  /**
   * Widen the day context to all days. The default deadline of a fresh
   * `DAILY` ticket falls after the last slot of the current day late in the
   * day, so tests that create tickets concretely use the unbounded day.
   */
  async showAllDays() {
    await this.page.getByRole("button", { name: /all days/i }).click();
    await this.waitForNetworkIdle();
  }

  /** Open the done-window control of the Done lane. */
  doneWindowSelect() {
    return this.page.getByTestId("done-window");
  }

  /**
   * Narrow the board to a title with the toolbar search. A lane renders at most
   * its capped page of cards in board-position order, and a freshly created
   * ticket sits at the lane's tail, so a lane holding a full page hides it
   * until the search narrows every lane's query to the ticket.
   */
  async search(title: string) {
    await this.page.getByPlaceholder(/task code, title/i).fill(title);
    await this.waitForNetworkIdle();
  }

  /**
   * Drag a card to a lane with pointer events — down on the card, move over
   * the lane, up. The move in steps so the board's pointer-tracking sees the
   * pointer travel, as a real drag does.
   */
  async dragCardToLane(taskId: string, title: string, lane: LaneId) {
    const card = this.cardById(taskId);
    await card.waitFor({ state: "visible" });
    // The lanes scroll inside themselves (and the row horizontally); bring both
    // the card and the target lane into view before measuring, the way a user
    // would.
    await card.scrollIntoViewIfNeeded();
    await this.lane(lane).scrollIntoViewIfNeeded();
    const from = await card.boundingBox();
    const to = await this.lane(lane).boundingBox();
    if (!from || !to) {
      throw new Error(`Drag boxes missing for ${title} → ${lane}`);
    }
    await this.page.mouse.move(from.x + from.width / 2, from.y + 12);
    await this.page.mouse.down();
    await this.page.mouse.move(to.x + to.width / 2, to.y + 24, { steps: 12 });
    await this.page.mouse.up();
  }

  /** Open a card's preview dialog (wide viewports). */
  async openCard(taskId: string) {
    await this.cardById(taskId).click();
    await this.previewDialog.waitFor({ state: "visible" });
  }
}
