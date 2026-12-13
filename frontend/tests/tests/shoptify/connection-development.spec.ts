import { expect, test } from "../../fixtures";

const TECH_LEAD = {
  email: "tech.lead@mes.local",
  password: "MES-dev-seed-2026!",
};

const ALL_GROUPS = ["ORDERS", "CATALOG", "CUSTOMERS", "FINANCE", "AUTOMATION"];

const STORE = {
  id: "store-dev-1",
  name: "Development Store",
  shopDomain: "dev-store.myshopify.com",
  currency: "USD",
  scopes: ["read_orders"],
  managedGroups: ALL_GROUPS,
  isActive: true,
  lastSyncAt: null,
  createdAt: "2026-12-12T00:00:00.000Z",
  updatedAt: "2026-12-12T00:00:00.000Z",
};

async function login(loginPage: {
  goto: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
}) {
  await loginPage.goto();
  await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);
}

test.describe("Shopify development store connections", () => {
  test("an OAuth setup failure is actionable and leaves the form ready to retry", async ({
    page,
    loginPage,
  }) => {
    let oauthAttempts = 0;
    await page.route("**/api/mes/graphql", async (route) => {
      const body = route.request().postDataJSON() as { query?: string };
      if (body.query?.includes("mutation ShoptifyBeginOAuth")) {
        oauthAttempts += 1;
        await new Promise((resolve) => setTimeout(resolve, 250));
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            errors: [
              {
                message:
                  "Shopify development OAuth requires SHOPIFY_OAUTH_CALLBACK_URL to be a public HTTPS tunnel callback.",
                extensions: { code: "VALIDATION_FAILED" },
              },
            ],
          }),
        });
        return;
      }
      if (body.query?.includes("query ShoptifyStores")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: { shoptifyStores: [] } }),
        });
        return;
      }
      await route.continue();
    });
    await login(loginPage);
    await page.goto("/shoptify", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "Add store" }).click();
    const domain = page.locator("#add-oauth-shop");
    const submit = page.getByRole("button", {
      name: "Connect with OAuth",
    });
    await domain.fill("dev-store.myshopify.com");
    await submit.click();
    await expect(submit).toBeDisabled();
    await expect(page.locator('[data-slot="alert"]')).toContainText(
      "SHOPIFY_OAUTH_CALLBACK_URL",
    );
    await expect(submit).toBeEnabled();
    await expect(domain).toHaveValue("dev-store.myshopify.com");
    expect(oauthAttempts).toBe(1);
    expect(page.url()).not.toContain("accessToken");
  });

  test("manual-token guidance works on localhost and never exposes the token", async ({
    page,
    loginPage,
  }) => {
    let connected = false;
    await page.route("**/api/mes/graphql", async (route) => {
      const body = route.request().postDataJSON() as {
        query?: string;
        variables?: { input?: { accessToken?: string } };
      };
      if (body.query?.includes("mutation ShoptifyConnectStore")) {
        expect(body.variables?.input?.accessToken).toBe("shpat_test_only");
        connected = true;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: { shoptifyConnectStore: STORE } }),
        });
        return;
      }
      if (body.query?.includes("query ShoptifyStores")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: { shoptifyStores: connected ? [STORE] : [] },
          }),
        });
        return;
      }
      await route.continue();
    });
    await login(loginPage);
    await page.goto("/shoptify", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "Add store" }).click();
    await expect(page.locator("#oauth-development-help")).toContainText(
      "HTTPS tunnel",
    );
    await page.getByRole("tab", { name: "Manual token" }).click();
    await expect(page.locator("#token-development-help")).toContainText(
      "localhost",
    );
    await expect(page.locator("#token-development-help")).toContainText(
      "Webhook-driven sync is disabled",
    );
    await page.locator("#add-token-shop").fill("dev-store.myshopify.com");
    await page.locator("#add-token-value").fill("shpat_test_only");
    await page.getByRole("button", { name: "Connect with token" }).click();
    await expect(page.getByText("Development Store")).toBeVisible();
    expect(page.url()).not.toContain("shpat_test_only");
    await expect(page.locator("body")).not.toContainText("shpat_test_only");
  });

  test("groups can be narrowed from the store row", async ({
    page,
    loginPage,
  }) => {
    let requestedGroups: string[] | null = null;
    await page.route("**/api/mes/graphql", async (route) => {
      const body = route.request().postDataJSON() as {
        query?: string;
        variables?: { input?: { groups?: string[] } };
      };
      if (body.query?.includes("mutation ShoptifySetStoreGroups")) {
        requestedGroups = body.variables?.input?.groups ?? null;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              shoptifySetStoreGroups: {
                ...STORE,
                managedGroups: requestedGroups,
              },
            },
          }),
        });
        return;
      }
      if (body.query?.includes("query ShoptifyStores")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              shoptifyStores: [
                { ...STORE, managedGroups: requestedGroups ?? ALL_GROUPS },
              ],
            },
          }),
        });
        return;
      }
      await route.continue();
    });
    await login(loginPage);
    await page.goto("/shoptify", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "Edit groups" }).click();
    await expect(
      page
        .getByRole("dialog")
        .getByText("Management groups for Development Store"),
    ).toBeVisible();
    await page.getByRole("checkbox", { name: "Catalog" }).click();
    await page.getByRole("button", { name: "Save groups" }).click();

    await expect.poll(() => requestedGroups).not.toBeNull();
    expect(requestedGroups).not.toContain("CATALOG");
    expect(requestedGroups).toContain("ORDERS");
  });

  test("a store can be archived and restored", async ({ page, loginPage }) => {
    let active = true;
    await page.route("**/api/mes/graphql", async (route) => {
      const body = route.request().postDataJSON() as { query?: string };
      if (body.query?.includes("mutation ShoptifyDeactivateStore")) {
        active = false;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: { shoptifyDeactivateStore: { ...STORE, isActive: false } },
          }),
        });
        return;
      }
      if (body.query?.includes("mutation ShoptifyRestoreStore")) {
        active = true;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: { shoptifyRestoreStore: { ...STORE, isActive: true } },
          }),
        });
        return;
      }
      if (body.query?.includes("query ShoptifyStores")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: { shoptifyStores: [{ ...STORE, isActive: active }] },
          }),
        });
        return;
      }
      await route.continue();
    });
    await login(loginPage);
    await page.goto("/shoptify", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "Archive" }).click();
    await expect(page.getByText("Archived stores")).toBeVisible();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.getByRole("button", { name: "Archive" })).toBeVisible();
  });

  test("permanent deletion needs the exact shop domain", async ({
    page,
    loginPage,
  }) => {
    let deletedWith: string | null = null;
    await page.route("**/api/mes/graphql", async (route) => {
      const body = route.request().postDataJSON() as {
        query?: string;
        variables?: { input?: { confirmShopDomain?: string } };
      };
      if (body.query?.includes("mutation ShoptifyDeleteStore")) {
        deletedWith = body.variables?.input?.confirmShopDomain ?? null;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              shoptifyDeleteStore: {
                storeId: STORE.id,
                shopDomain: STORE.shopDomain,
                webhookCleanupFailed: false,
                removed: {},
              },
            },
          }),
        });
        return;
      }
      if (body.query?.includes("query ShoptifyStores")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              shoptifyStores: deletedWith === null ? [STORE] : [],
            },
          }),
        });
        return;
      }
      await route.continue();
    });
    await login(loginPage);
    await page.goto("/shoptify", { waitUntil: "domcontentloaded" });

    await page.getByRole("button", { name: "Delete" }).click();
    const confirm = page.getByRole("button", { name: "Delete permanently" });
    await expect(confirm).toBeDisabled();
    await page.locator("#delete-confirmation").fill("wrong.myshopify.com");
    await expect(confirm).toBeDisabled();
    await page.locator("#delete-confirmation").fill(STORE.shopDomain);
    await confirm.click();

    await expect.poll(() => deletedWith).toBe(STORE.shopDomain);
  });

  test("OAuth success announces the shop, refetches, and clears only outcome params", async ({
    page,
    loginPage,
  }) => {
    let storeQueries = 0;
    await page.route("**/api/mes/graphql", async (route) => {
      const body = route.request().postDataJSON() as { query?: string };
      if (body.query?.includes("query ShoptifyStores")) {
        storeQueries += 1;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: { shoptifyStores: [STORE] } }),
        });
        return;
      }
      await route.continue();
    });
    await login(loginPage);
    await page.goto("/shoptify?tab=stores&connected=dev-store.myshopify.com", {
      waitUntil: "domcontentloaded",
    });

    await expect(page.locator('[data-slot="alert"]')).toContainText(
      "dev-store.myshopify.com is connected",
    );
    await expect(page.getByText("Development Store")).toBeVisible();
    await expect(page).toHaveURL(/\/shoptify\?tab=stores$/);
    expect(storeQueries).toBeGreaterThanOrEqual(2);
  });

  test("OAuth failure is localized, safe, and cleared after announcement", async ({
    page,
    loginPage,
  }) => {
    await page.route("**/api/mes/graphql", async (route) => {
      const body = route.request().postDataJSON() as { query?: string };
      if (body.query?.includes("query ShoptifyStores")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data: { shoptifyStores: [] } }),
        });
        return;
      }
      await route.continue();
    });
    await login(loginPage);
    await page.goto("/shoptify?tab=stores&error=OAUTH_STATE_EXPIRED", {
      waitUntil: "domcontentloaded",
    });

    await expect(page.locator('[data-slot="alert"]')).toContainText(
      "The OAuth attempt expired. Restart the connection from this screen.",
    );
    await expect(page).toHaveURL(/\/shoptify\?tab=stores$/);
    await expect(page.locator("body")).not.toContainText("OAUTH_STATE_EXPIRED");
  });
});
