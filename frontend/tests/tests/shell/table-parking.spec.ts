/**
 * Shared table parking tests.
 *
 * The parked column header is one cross-browser contract: CSS
 * `position: sticky` on a `<thead>` parks in Chromium and WebKit but shifts
 * the header onto the first data row in Firefox, so the primitive parks it
 * with a scroll-driven transform. These pin the visible result — no overlap
 * at load, a park just below the navigation on scroll, no layout shift, an
 * opaque background — in every browser project.
 */

import type { Browser, Locator, Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import { LoginPage } from "../../pages/login";

const PASSWORD = "MES-dev-seed-2026!";
const HEAD = "dept.head@mes.local";
const EMPLOYEE = "employee@mes.local";

/** A signed-in page for `email`, in its own context. */
async function signIn(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.login(email, PASSWORD);
  return page;
}

/** A leave registration as the signed-in account of `page`, through the app's own GraphQL proxy. */
async function registerLeave(page: Page, dayOffset: number) {
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  const day = date.toISOString().slice(0, 10);
  const response = await page.request.post("/api/mes/graphql", {
    headers: { "Content-Type": "application/json" },
    data: JSON.stringify({
      query: `mutation RegisterLeave($input: RegisterLeaveInput!) {
        registerLeave(input: $input) { id leaveCode startDate endDate status }
      }`,
      variables: {
        input: {
          leaveCode: "AL",
          startDate: day,
          endDate: day,
          reason: `E2E table parking ${day}`,
        },
      },
    }),
  });
  const body = (await response.json()) as {
    data: { registerLeave: { id: string } } | null;
    errors?: { message: string }[];
  };
  if (!response.ok() || body.errors?.length) {
    throw new Error(
      `Leave registration failed: ${body.errors?.map((e) => e.message).join("; ")}`,
    );
  }
}

/** The notification inbox's header row and first data row. */
async function headerAndRow(page: Page) {
  const header = page.locator('thead[data-slot="table-header"]');
  const row = page.locator("tbody tr").first();
  await expect(header).toBeVisible();
  await expect(row).toBeVisible();
  return { header, row };
}

/** A visible element's box, read from its own layout rect. */
async function box(locator: Locator) {
  return locator.evaluate((el) => {
    const rect = el.getBoundingClientRect();
    return { y: rect.y, height: rect.height };
  });
}

test.describe("shared table parking", () => {
  test("the column header never covers the first row at load", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(HEAD, PASSWORD);
    await page.goto("/notifications");
    await page.waitForLoadState("networkidle");

    const { header, row } = await headerAndRow(page);
    const headerBox = await box(header);
    const rowBox = await box(row);

    // The shipped Firefox bug landed the header on the first row at load; the
    // header row sits entirely above the first data row instead.
    expect(headerBox.y + headerBox.height).toBeLessThanOrEqual(rowBox.y + 1);
    // No shift is written while the table simply sits in view.
    expect(await header.evaluate((el) => el.style.transform)).toBe("");
  });

  test("on scroll the header parks below the navigation and shifts nothing", async ({
    page,
    browser,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(HEAD, PASSWORD);

    // Enough events for the inbox to outgrow the viewport, so the header has
    // a long table to park above; each registration notifies the head.
    const employee = await signIn(browser, EMPLOYEE);
    for (let day = 60; day < 80; day += 1) {
      await registerLeave(employee, day);
    }
    await employee.context().close();

    await page.goto("/notifications");
    await page.waitForLoadState("networkidle");

    const { header, row } = await headerAndRow(page);
    const rowAtLoad = await box(row);
    const navBox = await box(
      page.getByRole("navigation", { name: "Navigation" }),
    );

    // The header's cells paint the active theme's opaque background, so the
    // rows scrolling beneath the parked header cannot show through.
    const headerBackground = await header
      .locator("th")
      .first()
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(headerBackground).not.toBe("rgba(0, 0, 0, 0)");
    expect(headerBackground).not.toBe("transparent");

    // Scrolling parks the header just below the navigation's bottom edge.
    await page.evaluate(() => window.scrollTo(0, 400));
    await expect
      .poll(
        async () => (await header.evaluate((el) => el.style.transform)) !== "",
        { timeout: 5000 },
      )
      .toBe(true);
    await page.waitForTimeout(200);

    const parkedBox = await box(header);
    expect(parkedBox.y).toBeLessThanOrEqual(navBox.y + navBox.height);
    expect(parkedBox.y).toBeGreaterThan(navBox.y + navBox.height - 10);

    // The park is a transform, not a layout change: scrolling back returns
    // the first row to exactly where it sat at load.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect
      .poll(
        async () => (await header.evaluate((el) => el.style.transform)) === "",
        { timeout: 5000 },
      )
      .toBe(true);
    const rowBox = await box(row);
    expect(Math.abs(rowBox.y - rowAtLoad.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(rowBox.height - rowAtLoad.height)).toBeLessThanOrEqual(1);
  });

  test("the stacked layout hides the header and parks nothing", async ({
    page,
    loginPage,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await loginPage.goto();
    await loginPage.login(HEAD, PASSWORD);
    await page.goto("/notifications");
    await page.waitForLoadState("networkidle");

    // A narrow container stacks the rows into labelled cards; the column
    // header is hidden with the column layout, and no parked header overlays
    // the stacked cards.
    const header = page.locator('thead[data-slot="table-header"]');
    await expect(header).toBeHidden();
    expect(await header.evaluate((el) => el.style.transform)).toBe("");
    await expect(page.locator("tbody tr").first()).toBeVisible();
  });
});
