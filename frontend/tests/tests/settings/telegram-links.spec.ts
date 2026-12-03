/**
 * Shared-table and Telegram-links table tests.
 *
 * The table primitive's responsive behavior — a focusable overflow region and
 * a stacked layout that labels each cell with its column header — is pinned on
 * a screen whose table always has rows (the audit log), so the behavior is
 * covered deterministically. The same behaviors are then checked on the
 * Telegram links table, which only renders when at least one account is
 * linked; a link can only be completed through the bot itself, so the test
 * reads the link list first and skips that half when the environment has none.
 */

import { expect, test } from "../../fixtures";
import { SettingsPage } from "../../pages/settings/settings";

const ADMIN = {
  email: "super.admin@mes.local",
  password: "MES-dev-seed-2026!",
};

const PHONE = { width: 375, height: 780 };

/** The focused element is the table's overflow region. */
async function focusRegionAndConfirm(page: import("@playwright/test").Page) {
  const region = page.locator('[data-slot="table-container"]').first();
  await region.focus();
  return region.evaluate((el) => el === document.activeElement);
}

test("the audit log table stacks labelled cards on a phone", async ({
  page,
  loginPage,
}) => {
  await page.setViewportSize(PHONE);
  await loginPage.goto();
  await loginPage.login(ADMIN.email, ADMIN.password);
  await page.goto("/audit-log");
  await page.waitForLoadState("networkidle");

  // Each cell carries its column header's text as a visible label.
  const cells = await page.evaluate(() => {
    const header = Array.from(document.querySelectorAll("thead th")).map((th) =>
      (th.textContent ?? "").trim(),
    );
    const row = document.querySelector("tbody tr");
    if (!row) return { header, cells: [] };
    return {
      header,
      cells: Array.from(row.querySelectorAll(":scope > td")).map((cell) => ({
        label: getComputedStyle(cell, "::before").content,
      })),
    };
  });
  expect(cells.header.length).toBeGreaterThan(1);
  expect(cells.cells.length).toBeGreaterThan(1);
  for (const [index, cell] of cells.cells.entries()) {
    expect(cell.label).toBe(`"${cells.header[index] ?? ""}"`);
  }

  // The overflow region is reachable by keyboard.
  expect(await focusRegionAndConfirm(page)).toBe(true);
});

test("the telegram links table keeps its caption and focusable region", async ({
  page,
  loginPage,
}) => {
  await loginPage.goto();
  await loginPage.login(ADMIN.email, ADMIN.password);

  // A link can only be completed through the bot, so the table only renders
  // when the environment already has one.
  const linkCount = await page.evaluate(async () => {
    const response = await fetch("/api/mes/graphql", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: `query Links { telegramLinks { id } }` }),
    });
    const payload = (await response.json()) as {
      data?: { telegramLinks?: { id: string }[] };
    };
    return payload.data?.telegramLinks?.length ?? 0;
  });
  test.skip(linkCount === 0, "no linked Telegram account in this environment");

  const settingsPage = new SettingsPage(page);
  await settingsPage.goto();
  await settingsPage.openTelegram();

  const table = page.locator('table[data-slot="table"]');
  await expect(table).toBeVisible();

  // The caption names the region and the table.
  const caption = page.locator('caption[data-slot="table-caption"]');
  await expect(caption).toHaveText(/linked telegram accounts/i);
  const named = await page.evaluate(() => {
    const wrapper = document.querySelector('[data-slot="table-container"]');
    const captionEl = document.querySelector(
      'caption[data-slot="table-caption"]',
    );
    return (
      wrapper?.getAttribute("aria-labelledby") === captionEl?.id &&
      wrapper?.getAttribute("role") === "region"
    );
  });
  expect(named).toBe(true);

  expect(await focusRegionAndConfirm(page)).toBe(true);

  // On a phone the links stack into labelled cards.
  await page.setViewportSize(PHONE);
  const labels = await page.evaluate(() => {
    const row = document.querySelector("tbody tr");
    if (!row) return [];
    return Array.from(row.querySelectorAll(":scope > td")).map((cell) => ({
      label: getComputedStyle(cell, "::before").content,
    }));
  });
  expect(labels.length).toBeGreaterThan(1);
  for (const cell of labels) {
    expect(cell.label).not.toBe("none");
  }
});
