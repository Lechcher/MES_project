/**
 * Shopify commerce e2e smoke.
 *
 * Walks the app's entry (stores overview), the cross-store order board, and
 * the bulk-fulfillment form as a role with commerce access. Seeded data has
 * no connected stores, so the smoke verifies the shell, the empty states,
 * and the role gating rather than store rows.
 *
 * Sign-in goes through the shared `LoginPage` (label-based, repaired with
 * the e2e harness); each test authenticates its own viewer, matching the
 * one-viewer-per-test convention of the platform's other specs.
 */

import { expect, test } from "../../fixtures";
import { ShoptifyPage } from "../../pages/shoptify/shoptify";

const TECH_LEAD = {
  email: "tech.lead@mes.local",
  password: "MES-dev-seed-2026!",
};

const EMPLOYEE = {
  email: "employee@mes.local",
  password: "MES-dev-seed-2026!",
};

test.describe("shoptify app", () => {
  test("the launcher entry opens the stores overview for commerce roles", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoStores();

    await expect(
      page.getByRole("heading", { level: 1, name: /shopify stores/i }),
    ).toBeVisible();
    await expect(shoptify.addStoreButton).toBeVisible();
  });

  test("the commerce section navigation is visible from the stores overview", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoStores();

    const nav = page.getByRole("navigation", {
      name: /shopify commerce sections/i,
    });
    await expect(nav).toBeVisible();
    await nav.getByRole("link", { name: /^products$/i }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /products/i }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /add product/i }),
    ).toBeVisible();
  });

  test("the order board renders with its filters and bulk-fulfillment form", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoOrders();

    await expect(
      page.getByRole("heading", { level: 1, name: /orders/i }),
    ).toBeVisible();
    await expect(page.getByLabel(/tracking company/i)).toBeVisible();
    await expect(page.getByLabel(/tracking number/i)).toBeVisible();
    await expect(
      page.getByRole("button", { name: /fulfill 0 selected/i }),
    ).toBeVisible();
  });

  test("every commerce section renders its own screen", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    for (const [navigate, heading] of [
      [() => shoptify.gotoC(), /products/i],
      [() => shoptify.gotoCustomers(), /customers/i],
      [() => shoptify.gotoFinance(), /finance/i],
      [() => shoptify.gotoAutomation(), /automation/i],
    ] as const) {
      await navigate();
      await expect(
        page.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
    }
  });

  test("the orders workspace splits into board, drafts, and abandoned checkouts", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoOrders();

    await page.getByRole("tab", { name: /drafts/i }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /draft orders/i }),
    ).toBeVisible();

    await page.getByRole("tab", { name: /abandoned/i }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /abandoned checkouts/i }),
    ).toBeVisible();
  });

  test("the products workspace lists every commerce section", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoProducts();

    for (const [tab, heading] of [
      [/collections/i, /collections/i],
      [/inventory/i, /inventory/i],
      [/purchase orders/i, /purchase orders/i],
      [/transfers/i, /inventory transfers/i],
      [/gift cards/i, /gift cards/i],
    ] as const) {
      await page.getByRole("tab", { name: tab }).click();
      await expect(
        page.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
    }
  });

  test("the customers workspace splits into profiles, segments, and companies", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoCustomers();

    await page.getByRole("tab", { name: /segments/i }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /customer segments/i }),
    ).toBeVisible();

    await page.getByRole("tab", { name: /companies/i }).click();
    await expect(
      page.getByRole("heading", { level: 1, name: /companies/i }),
    ).toBeVisible();
  });

  test("the automation form shows human labels instead of rule codes", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    await page.goto("http://localhost:3000/shoptify/automation");
    await expect(
      page.getByRole("heading", { level: 1, name: /automation/i }),
    ).toBeVisible();
    await expect(page.getByText(/^order created$/i)).toBeVisible();
    await expect(page.getByText(/^flag as an exception$/i)).toBeVisible();
    await expect(page.getByText(/ORDER_CREATED|flag_exception/)).toHaveCount(0);
  });

  test("the stores overview no longer offers per-store feature groups", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoStores();
    await expect(page.getByText(/^groups$/i)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /edit groups/i }),
    ).toHaveCount(0);
  });

  test("the discounts workspace opens its create form", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoDiscounts();

    await expect(
      page.getByRole("heading", { level: 1, name: /discounts/i }),
    ).toBeVisible();
    await page.getByRole("button", { name: /create discount/i }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    // The dialog asks for a type first, then shows the type-specific fields.
    await page.getByRole("button", { name: /amount off order/i }).click();
    await expect(page.getByLabel(/^title$/i)).toBeVisible();
    await expect(page.getByLabel(/^discount code$/i)).toBeVisible();
  });

  test("the analytics workspace renders the dashboard or explains a missing store", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);

    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoAnalytics();

    await expect(
      page.getByRole("heading", { level: 1, name: /commerce analytics/i }),
    ).toBeVisible();
    // A connected store renders the dashboard; an empty install explains that
    // a store must be connected. Neither is an empty chart with no explanation.
    await expect(
      page
        .locator("p")
        .filter({ hasText: /^revenue$/i })
        .or(page.getByText(/no active shopify store/i)),
    ).toBeVisible();

    // Selectors render the store's name, never its raw UUID.
    const storeTrigger = page.locator("#analytics-store");
    await expect(storeTrigger).not.toContainText(
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i,
    );
  });

  test("a role without commerce access sees no shoptify entry", async ({
    page,
    loginPage,
  }) => {
    await loginPage.goto();
    await loginPage.login(EMPLOYEE.email, EMPLOYEE.password);

    // The launcher and top navigation carry no shoptify entry.
    await expect(
      page.getByRole("link", { name: /shopify/i }).first(),
    ).toBeHidden();

    // The direct route serves the no-access gate, not the commerce shell.
    const shoptify = new ShoptifyPage(page);
    await shoptify.gotoStores();
    await expect(
      page.getByRole("heading", { level: 1, name: /shopify stores/i }),
    ).toBeVisible();
    await expect(page.getByText(/no shopify access/i)).toBeVisible();
    await expect(shoptify.addStoreButton).toBeHidden();
  });
});
