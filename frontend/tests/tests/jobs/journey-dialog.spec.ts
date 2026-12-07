/**
 * Journey stage dialog tests.
 *
 * Covers the ticket detail's single history surface: the journey rows carry the
 * entry summaries and open a bento dialog with that stage's state transitions,
 * requests, progress log and attachments, associated by stage window; and the
 * history sections no longer render as page sections.
 */

import { expect, test } from "../../fixtures";
import { TicketCompletionPage } from "../../pages/jobs/ticket-completion";
import { TicketDetailPage } from "../../pages/jobs/ticket-detail";

const MANAGER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

test.describe("journey stage dialogs", () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.login(MANAGER.email, MANAGER.password);
  });

  test("a stage dialog carries the window's history", async ({
    page,
    createTicket,
  }) => {
    // A multi-day ticket driven through one milestone: its first journey entry
    // owns the accept transition and the progress log recorded before it.
    const ticket = await createTicket({
      title: "Journey dialog flow",
      taskType: "MULTI_DAY",
    });
    const detailPage = new TicketDetailPage(page);
    await detailPage.goto(ticket.id);
    await detailPage.accept();

    const completionPage = new TicketCompletionPage(page);
    await detailPage.complete();
    await completionPage.selectMilestone();
    await completionPage.fillTitle("Stage 1: Outline");
    await completionPage.fillProgress(25);
    await completionPage.submit();

    await detailPage.goto(ticket.id);

    // The history sections are no longer page sections.
    await expect(
      page.getByRole("heading", { name: /progress log/i }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: /state-transition history/i }),
    ).toHaveCount(0);

    // The single journey entry opens its stage dialog.
    await detailPage.openJourneyStage(0);
    const dialog = page.getByTestId("journey-entry-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Stage 1: Outline").first()).toBeVisible();
    for (const heading of [
      /decision/i,
      /state-transition history/i,
      /requests \(extension/i,
      /progress log/i,
      /attachments/i,
    ]) {
      await expect(
        dialog.getByRole("heading", { name: heading }),
      ).toBeVisible();
    }

    // The window's rows: the accept transition sits in this entry's dialog.
    await expect(
      dialog.getByText(/requested\s*→\s*active|req.*→.*act/i).first(),
    ).toBeVisible();

    // Closing the dialog returns to the page.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
  });

  test("an empty window shows the section empty states", async ({
    page,
    createTicket,
  }) => {
    const ticket = await createTicket({
      title: "Journey empty window",
      taskType: "DAILY",
    });

    // A DAILY ticket completes as a whole job; its single entry's window holds
    // no progress log, so the dialog shows that section's empty state.
    const detailPage = new TicketDetailPage(page);
    await detailPage.goto(ticket.id);
    await detailPage.accept();
    await detailPage.complete();
    const completion = new TicketCompletionPage(page);
    await completion.fillTitle("Daily whole job");
    await completion.submit();
    await page.waitForLoadState("networkidle");

    await detailPage.goto(ticket.id);
    await detailPage.openJourneyStage(0);
    const dialog = page.getByTestId("journey-entry-dialog");
    await expect(dialog.getByText("No progress logged yet.")).toBeVisible();
  });
});
