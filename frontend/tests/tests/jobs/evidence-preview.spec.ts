/**
 * Ticket evidence preview and download.
 *
 * Guards the whole path from a journey row's image thumbnail (and the Download
 * action behind it) to the stored object: both hop through `/api/mes/files/*`,
 * whose proxy rejected every key and whose backend refused completion-owned
 * files, so every evidence file answered 404. A refused object leaves the
 * thumbnail at `naturalWidth` 0 and the download empty, which is what the
 * assertions below catch.
 */

import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import { TicketCompletionPage } from "../../pages/jobs/ticket-completion";
import { TicketDetailPage } from "../../pages/jobs/ticket-detail";
import { TicketListPage } from "../../pages/jobs/ticket-list";

const MANAGER = {
  email: "hr.manager@mes.local",
  password: "MES-dev-seed-2026!",
};

/** A 1x1 PNG: real bytes, so the upload validator's magic-byte check passes. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

/** Wait until the attachment's thumbnail actually decodes into pixels. */
async function expectPreviewLoaded(page: Page, name: string) {
  const image = page.getByRole("img", { name }).first();
  await expect(image).toBeVisible();
  await expect
    .poll(() =>
      image.evaluate((element) => (element as HTMLImageElement).naturalWidth),
    )
    .toBeGreaterThan(0);
}

/** Open the attachment's preview dialog and follow its Download action. */
async function expectDownload(page: Page, name: string) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  await page
    .getByRole("button", { name: new RegExp(escaped) })
    .first()
    .click();

  const dialog = page.getByRole("dialog");
  const image = dialog.getByRole("img", { name });
  await expect(image).toBeVisible();

  const src = await image.getAttribute("src");
  // Seeded evidence is task-owned; a fresh completion upload starts in the
  // uploader's pending slot and keeps that storage key after adoption (N9).
  expect(src).toMatch(/^\/api\/mes\/files\/(tasks|pending)\//);

  // The Download control is the same object with the forced-download flag.
  await expect(
    dialog.getByRole("button", { name: /download/i }),
  ).toHaveAttribute("href", `${src}?download=1`);

  const response = await page.request.get(`${src}?download=1`);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-disposition"]).toContain("attachment");
  expect((await response.body()).byteLength).toBeGreaterThan(0);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
}

test.describe("ticket evidence", () => {
  test.beforeEach(async ({ loginPage }) => {
    await loginPage.goto();
    await loginPage.login(MANAGER.email, MANAGER.password);
  });

  test("a seeded stage previews and downloads its evidence", async ({
    page,
  }) => {
    const detailPage = new TicketDetailPage(page);
    await detailPage.goto("task-t-0153");

    // The employee's own stage evidence and the reviewer's required-fix file
    // are two different attachment owners on the same ticket; both resolve.
    await expectPreviewLoaded(page, "calibration-baseline.png");
    await expectPreviewLoaded(page, "reference-trace-example.png");
    await expectDownload(page, "calibration-baseline.png");
  });

  test("evidence uploaded with a completion request previews after approval", async ({
    page,
    createTicket,
  }) => {
    const listPage = new TicketListPage(page);
    await listPage.goto();

    const ticket = await createTicket({
      title: "Evidence preview test",
      taskType: "MULTI_DAY",
    });
    await listPage.openTicket(ticket.title);

    const detailPage = new TicketDetailPage(page);
    await detailPage.accept();

    const completionPage = new TicketCompletionPage(page);
    await detailPage.complete();

    const dialog = page.getByRole("dialog");
    await dialog.getByLabel(/attachments/i).setInputFiles({
      name: "evidence.png",
      mimeType: "image/png",
      buffer: PNG,
    });
    await dialog.getByRole("button", { name: /^upload$/i }).click();
    await expect(dialog.getByText("Stored")).toBeVisible();

    await completionPage.selectMilestone();
    await completionPage.fillTitle("Stage 1: Outline");
    await completionPage.fillProgress(25);
    await completionPage.fillStages(4);
    await expect(completionPage.submitButton).toBeEnabled();
    await completionPage.submit();
    await detailPage.waitForState("PEN");

    // The submission re-owns the upload from the pending slot to the
    // completion request, so this preview exercises the completion-owner path.
    await expectPreviewLoaded(page, "evidence.png");
    await expectDownload(page, "evidence.png");
  });
});
