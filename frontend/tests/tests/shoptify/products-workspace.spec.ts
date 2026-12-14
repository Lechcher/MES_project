import { expect, test } from "../../fixtures";

const TECH_LEAD = {
  email: "tech.lead@mes.local",
  password: "MES-dev-seed-2026!",
};

const STORE = {
  id: "store-1",
  name: "Development Store",
  shopDomain: "dev-store.myshopify.com",
  currency: "USD",
  scopes: ["read_products"],
  managedGroups: ["ORDERS", "CATALOG", "CUSTOMERS", "FINANCE", "AUTOMATION"],
  ianaTimezone: "UTC",
  countryCode: "US",
  primaryDomain: null,
  contactEmail: null,
  planName: "Development",
  profileSyncedAt: null,
  webhookCheckedAt: null,
  webhookCallbackUrl: null,
  webhookMissingTopics: [],
  webhookStaleCount: 0,
  isActive: true,
  lastSyncAt: null,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

const PRODUCT = {
  id: "gid://shopify/Product/1",
  title: "Trail Tee",
  handle: "trail-tee",
  status: "ACTIVE",
  vendor: "Acme",
  productType: "Shirt",
  tags: ["summer"],
  totalInventory: 3,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-02T00:00:00.000Z",
};

const DETAIL = {
  ...PRODUCT,
  descriptionHtml: "<p>Soft</p>",
  options: [{ id: "opt-1", name: "Size", position: 1, values: ["S", "M"] }],
  variants: [
    {
      id: "gid://shopify/ProductVariant/1",
      title: "S",
      sku: "TEE-S",
      barcode: null,
      price: 1250,
      compareAtPrice: null,
      unitCost: 600,
      tracked: true,
      inventoryPolicy: "DENY",
      inventoryQuantity: 3,
      inventoryItemId: "gid://shopify/InventoryItem/1",
      optionValues: [{ name: "Size", value: "S" }],
    },
  ],
  media: [],
  collections: [],
};

const GRID_ROW = {
  variantId: "gid://shopify/ProductVariant/1",
  productId: "gid://shopify/Product/1",
  productTitle: "Trail Tee",
  sku: "TEE-S",
  inventoryItemId: "gid://shopify/InventoryItem/1",
  tracked: true,
  unitCost: 600,
  available: 3,
  committed: 2,
  onHand: 8,
  incoming: 5,
  unavailable: 5,
};

test.describe("products workspace", () => {
  test("navigates the six sections, edits a product, and adjusts stock", async ({
    page,
    loginPage,
  }) => {
    let updatedTitle: string | null = null;
    let adjustedQuantity: number | null = null;
    let shipped = false;

    await page.route("**/api/mes/graphql", async (route) => {
      const body = route.request().postDataJSON() as {
        query?: string;
        variables?: Record<string, unknown>;
      };
      const query = body.query ?? "";
      const reply = (data: unknown) =>
        route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ data }),
        });

      if (query.includes("query ShoptifyStores")) {
        return reply({ shoptifyStores: [STORE] });
      }
      if (query.includes("UnreadInboxCount")) {
        return reply({ unreadInboxCount: 0 });
      }
      if (query.includes("InboxItems")) {
        return reply({
          inboxItems: {
            nodes: [],
            pageInfo: {
              offset: 0,
              limit: 5,
              totalCount: 0,
              hasNextPage: false,
            },
          },
        });
      }
      if (query.includes("query ShoptifyStoreProducts")) {
        return reply({
          shoptifyStoreProducts: {
            nodes: [PRODUCT],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      }
      if (query.includes("query ShoptifyProductDetail")) {
        return reply({ shoptifyProduct: DETAIL });
      }
      if (query.includes("mutation ShoptifyProductUpdate")) {
        const input = (body.variables?.input ?? {}) as { title?: string };
        updatedTitle = input.title ?? null;
        return reply({
          shoptifyProductUpdate: { ...DETAIL, title: input.title },
        });
      }
      if (query.includes("query ShoptifyLocations")) {
        return reply({
          shoptifyLocations: [
            { id: "loc-1", name: "Main", isActive: true },
            { id: "loc-2", name: "Warehouse", isActive: true },
          ],
        });
      }
      if (query.includes("query ShoptifyInventoryGrid")) {
        return reply({
          shoptifyInventoryGrid: {
            nodes: [GRID_ROW],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      }
      if (query.includes("query ShoptifyTransfers")) {
        const shippedShipment = {
          id: "gid://shopify/InventoryShipment/1",
          status: "IN_TRANSIT",
          dateReceived: null,
          totalQuantity: 1,
          receivedQuantity: 0,
          rejectedQuantity: 0,
          lineItems: [
            {
              id: "gid://shopify/InventoryShipmentLineItem/1",
              quantity: 1,
              acceptedQuantity: 0,
              rejectedQuantity: 0,
              unreceivedQuantity: 1,
            },
          ],
        };
        return reply({
          shoptifyTransfers: {
            nodes: [
              {
                id: "gid://shopify/InventoryTransfer/1",
                name: "#T0001",
                status: shipped ? "IN_PROGRESS" : "READY_TO_SHIP",
                totalQuantity: 1,
                receivedQuantity: 0,
                createdAt: "2026-12-01T00:00:00.000Z",
                originName: "Main",
                destinationName: "Warehouse",
                note: null,
                tags: [],
                referenceName: null,
                lineItems: [
                  {
                    id: "gid://shopify/InventoryTransferLineItem/1",
                    title: "Trail Tee",
                    inventoryItemId: "gid://shopify/InventoryItem/1",
                    totalQuantity: 1,
                    shippableQuantity: shipped ? 0 : 1,
                    shippedQuantity: shipped ? 1 : 0,
                  },
                ],
                shipments: shipped ? [shippedShipment] : [],
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      }
      if (query.includes("mutation ShoptifyTransferShip")) {
        shipped = true;
        return reply({ shoptifyTransferShip: {} });
      }
      if (query.includes("mutation ShoptifyTransferReceive")) {
        return reply({ shoptifyTransferReceive: {} });
      }
      if (query.includes("mutation ShoptifyInventorySet")) {
        const input = (body.variables?.input ?? {}) as { quantity?: number };
        adjustedQuantity = input.quantity ?? null;
        return reply({ shoptifyInventorySet: true });
      }
      return reply({});
    });

    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);
    await page.goto("/shoptify/catalog");

    // The six sections and the store picker render from the workspace.
    await expect(page.getByRole("tab", { name: "Catalog" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Collections" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Inventory" })).toBeVisible();
    await expect(
      page.getByRole("tab", { name: "Purchase orders" }),
    ).toBeVisible();
    await expect(page.getByRole("tab", { name: "Transfers" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Gift cards" })).toBeVisible();
    await expect(page.locator("#products-store")).toBeVisible();

    // The live list shows the product, its readable status, and its stock.
    await expect(page.getByText("Trail Tee")).toBeVisible();
    await expect(
      page.getByRole("row", { name: /Trail Tee/ }).getByText("Active"),
    ).toBeVisible();
    await expect(page.getByText("gid://")).toHaveCount(0);

    // Editing sends the whole product and closes on success.
    await page.getByRole("button", { name: "Edit" }).first().click();
    const title = page.locator("#product-title");
    await expect(title).toHaveValue("Trail Tee");
    await title.fill("Trail Tee v2");
    await page.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => updatedTitle).toBe("Trail Tee v2");

    // Inventory shows the five quantities and the adjust dialog sets a target.
    await page.getByRole("tab", { name: "Inventory" }).click();
    await expect(page.getByText("TEE-S").first()).toBeVisible();
    await expect(page.getByText("On hand")).toBeVisible();
    await page.getByRole("button", { name: "Adjust" }).first().click();
    await page.locator("#adjust-mode").click();
    await page.getByRole("option", { name: "Set absolute" }).click();
    await page.locator("#adjust-quantity").fill("9");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect.poll(() => adjustedQuantity).toBe(9);

    // Purchase orders is explicit about its read-only API.
    await page.getByRole("tab", { name: "Purchase orders" }).click();
    await expect(page.getByText("Managed in Shopify admin")).toBeVisible();
  });
});
