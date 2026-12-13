/**
 * Jobs board tests.
 *
 * Covers the kanban surface: the five lifecycle lanes, a new ticket in the
 * request lane, the persisted layout toggle, drag-to-accept through the same
 * guarded action as the Accept button, a refused drop, and the preview dialog.
 *
 * The dev database is not reset between runs, so the request lane routinely
 * holds more tickets than the board renders per lane: a fresh ticket lands at
 * the lane's tail and is only reachable once the toolbar search narrows every
 * lane's query to it. The card assertions therefore carry an explicit timeout —
 * the search-narrowed lane query runs against a database that has accumulated
 * every earlier run's tickets, which the default five seconds does not cover.
 */

import { expect, test } from "../../fixtures";
import { BoardPage } from "../../pages/jobs/board";

const MANAGER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

test.describe("jobs board", () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.login(MANAGER.email, MANAGER.password);
  });

  test("the board shows the five lifecycle lanes", async ({ page }) => {
    const board = new BoardPage(page);
    await board.goto();

    await expect(page.getByTestId("board-lane")).toHaveCount(5);
    await expect(page.locator('[data-testid="board-lane"] h2')).toHaveText([
      "To accept",
      "Active",
      "In review",
      "Returned",
      "Done",
    ]);
    await expect(page.getByTestId("board-cancel-zone")).toBeVisible();
    await expect(page.getByTestId("done-window")).toBeVisible();
  });

  test("a created ticket lands in the request lane", async ({
    page,
    createTicket,
  }) => {
    const board = new BoardPage(page);
    await board.goto();
    await board.showAllDays();

    const ticket = await createTicket({ title: "Board lane placement" });
    await board.search(ticket.title);
    await expect(board.cardById(ticket.id)).toBeVisible({ timeout: 15_000 });
    await expect(board.cardById(ticket.id)).toHaveAttribute(
      "data-task-state",
      "REQ",
    );
    expect(
      (await board.laneCardTitles("REQ")).some((text) =>
        text.includes(ticket.title),
      ),
    ).toBe(true);
  });

  test("the layout toggle persists across a reload", async ({ page }) => {
    const board = new BoardPage(page);
    await board.goto();

    await board.showList();
    await expect(board.layoutList).toHaveAttribute("aria-pressed", "true");

    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(board.layoutList).toHaveAttribute("aria-pressed", "true");

    await board.showBoard();
    await expect(board.layoutBoard).toHaveAttribute("aria-pressed", "true");
  });

  test("dragging a card to Active accepts the ticket", async ({
    page,
    createTicket,
  }) => {
    const board = new BoardPage(page);
    await board.goto();
    await board.showAllDays();

    const ticket = await createTicket({ title: "Drag to accept" });
    await board.search(ticket.title);
    await expect(board.cardById(ticket.id)).toBeVisible({ timeout: 15_000 });

    await board.dragCardToLane(ticket.id, ticket.title, "ACTIVE");
    await page.waitForLoadState("networkidle");

    await expect(board.cardById(ticket.id)).toBeVisible({ timeout: 15_000 });
    await expect(board.cardById(ticket.id)).toHaveAttribute(
      "data-task-state",
      "ACT",
    );
  });

  test("an invalid drop is refused with an explanation", async ({
    page,
    createTicket,
  }) => {
    const board = new BoardPage(page);
    await board.goto();
    await board.showAllDays();

    const ticket = await createTicket({ title: "Refused drop" });
    await board.search(ticket.title);
    await expect(board.cardById(ticket.id)).toBeVisible({ timeout: 15_000 });

    await board.dragCardToLane(ticket.id, ticket.title, "REVIEW");
    await expect(
      page.getByText(/only active or returned tickets can enter review/i),
    ).toBeVisible();

    // The card stays where it was.
    await expect(board.cardById(ticket.id)).toHaveAttribute(
      "data-task-state",
      "REQ",
    );
  });

  test("a card opens the minimum-information preview dialog", async ({
    page,
    createTicket,
  }) => {
    const board = new BoardPage(page);
    await board.goto();
    await board.showAllDays();

    const ticket = await createTicket({ title: "Preview dialog smoke" });
    await board.search(ticket.title);
    await expect(board.cardById(ticket.id)).toBeVisible({ timeout: 15_000 });

    await board.openCard(ticket.id);

    // The minimum set, and nothing more: no lifecycle actions, no history.
    const dialog = board.previewDialog;
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(ticket.title)).toBeVisible();
    await expect(dialog.getByText("Assignee")).toBeVisible();
    await expect(dialog.getByText("Deadline")).toBeVisible();
    await expect(dialog.getByText(/~\d+%/)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]task=${ticket.id}`));
    for (const action of [
      /accept/i,
      /complete/i,
      /approve/i,
      /log progress/i,
      /request extension/i,
      /cancel ticket/i,
    ]) {
      await expect(dialog.getByRole("button", { name: action })).toHaveCount(0);
    }
    for (const heading of [
      /progress log/i,
      /state-transition history/i,
      /requests \(extension/i,
      /attachments/i,
    ]) {
      await expect(dialog.getByText(heading)).toHaveCount(0);
    }

    // The full-page control opens the detail route. Base UI's DialogClose
    // renders it with role="button" (it also closes the dialog).
    await dialog.getByRole("button", { name: /open full detail/i }).click();
    await page.waitForLoadState("networkidle");
    await expect(page).toHaveURL(new RegExp(`/jobs/tasks/${ticket.id}`));
  });
});
