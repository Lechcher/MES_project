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
  scopes: ["read_discounts", "write_discounts"],
  managedGroups: ["DISCOUNTS"],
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

function ref(id: string, title: string) {
  return { id, title };
}

function discount(overrides: Record<string, unknown> = {}) {
  return {
    id: "gid://shopify/DiscountNode/1",
    kind: "CODE_BASIC",
    method: "CODE",
    type: "AMOUNT_OFF_PRODUCTS",
    class: "PRODUCT",
    source: "SHOPIFY",
    readOnly: false,
    readOnlyReason: null,
    title: "Winter sale",
    status: "ACTIVE",
    startsAt: "2026-12-01T00:00:00.000Z",
    endsAt: "2026-12-31T23:59:59.000Z",
    createdAt: "2026-11-01T00:00:00.000Z",
    summary: "10% off",
    code: "WINTER",
    codeCount: 1,
    codes: [
      {
        id: "gid://shopify/DiscountRedeemCode/1",
        code: "WINTER",
        usageCount: 1,
        createdAt: "2026-11-01T00:00:00.000Z",
      },
    ],
    getQuantity: null,
    percentage: 10,
    amount: null,
    currency: "USD",
    appliesOnEachItem: false,
    usageLimit: 100,
    usageCount: 2,
    appliesOncePerCustomer: true,
    usesPerOrderLimit: null,
    minimum: { kind: "NONE", amount: null, currency: null, quantity: null },
    eligibility: {
      all: true,
      markets: [],
      customerSegments: [],
      customers: [],
    },
    combinations: {
      productDiscounts: true,
      orderDiscounts: false,
      shippingDiscounts: false,
    },
    items: {
      all: false,
      products: [ref("gid://shopify/Product/1", "Snowboard")],
      variants: [],
      collections: [],
    },
    customerBuys: null,
    tags: ["winter"],
    performance: { used: 2, totalSales: 4000, currency: "USD" },
    destination: null,
    maximumShippingPrice: null,
    appliesOnOneTimePurchase: true,
    appliesOnSubscription: false,
    shareableUrls: [],
    ...overrides,
  };
}

const EXPIRED = discount({
  id: "gid://shopify/DiscountNode/2",
  kind: "AUTOMATIC_BASIC",
  method: "AUTOMATIC",
  type: "AMOUNT_OFF_ORDER",
  class: "ORDER",
  title: "Black Friday",
  status: "EXPIRED",
  code: null,
  codeCount: null,
  codes: [],
  percentage: 80,
  summary: "80% off",
  readOnly: true,
  readOnlyReason: "EXPIRED",
  items: { all: true, products: [], variants: [], collections: [] },
});

test.describe("discounts workspace", () => {
  test("browses the board, opens a discount, creates one, and runs a bulk action", async ({
    page,
    loginPage,
  }) => {
    let createdInput: Record<string, unknown> | null = null;
    let bulkInput: Record<string, unknown> | null = null;
    let exported = false;
    const createdRows: ReturnType<typeof discount>[] = [];
    const extraCodes: {
      id: string;
      code: string;
      usageCount: number;
      createdAt: string;
    }[] = [];
    let codesDeleted = false;
    let duplicated = false;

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
      if (query.includes("query ShoptifyDiscounts")) {
        const view = body.variables?.view;
        const rows =
          view === "ACTIVE"
            ? [...createdRows, discount()]
            : view === "EXPIRED"
              ? [EXPIRED]
              : [...createdRows, discount(), EXPIRED];
        return reply({
          shoptifyDiscounts: {
            nodes: rows,
            pageInfo: { hasNextPage: false, endCursor: null },
            totalCount: rows.length,
            usedSortInPage: body.variables?.sortKey === "USED",
          },
        });
      }
      if (query.includes("query ShoptifyDiscount(")) {
        const id = body.variables?.id;
        return reply({
          shoptifyDiscount:
            id === "copy"
              ? discount({ id: "copy", title: "Winter sale copy" })
              : discount(),
        });
      }
      if (query.includes("query ShoptifyDiscountCodes")) {
        return reply({
          shoptifyDiscountCodes: {
            nodes: [...discount().codes, ...extraCodes],
            pageInfo: { hasNextPage: false, endCursor: null },
            totalCount: 1 + extraCodes.length,
          },
        });
      }
      if (query.includes("mutation ShoptifyDiscountCodeAdd")) {
        const input = body.variables?.input as { codes?: string[] };
        for (const code of input.codes ?? []) {
          extraCodes.push({
            id: `gid://shopify/DiscountRedeemCode/${code}`,
            code,
            usageCount: 0,
            createdAt: "2026-12-01T00:00:00.000Z",
          });
        }
        return reply({ shoptifyDiscountCodeAdd: { id: "bulk-1" } });
      }
      if (query.includes("ShoptifyDiscountCodeBulkStatus")) {
        return reply({
          shoptifyDiscountCodeBulkStatus: {
            id: "bulk-1",
            done: true,
            importedCount: 1,
            failedCount: 0,
            codes: [],
          },
        });
      }
      if (query.includes("mutation ShoptifyDiscountCodeDelete")) {
        codesDeleted = true;
        return reply({ shoptifyDiscountCodeDelete: true });
      }
      if (query.includes("mutation ShoptifyDiscountDuplicate")) {
        duplicated = true;
        return reply({
          shoptifyDiscountDuplicate: discount({
            id: "copy",
            title: "Winter sale copy",
          }),
        });
      }
      if (query.includes("SystemAuditLogs") || query.includes("AuditLogs")) {
        return reply({
          systemAuditLogs: {
            nodes: [
              {
                id: "audit-1",
                action: "shoptify.discount.create",
                createdAt: "2026-11-01T00:00:00.000Z",
                user: { fullName: "Admin", email: "admin@example.com" },
              },
            ],
            pageInfo: { totalCount: 1 },
          },
        });
      }
      if (query.includes("mutation ShoptifyDiscountCreate")) {
        createdInput = body.variables?.input as Record<string, unknown>;
        const row = discount({
          id: "gid://shopify/DiscountNode/9",
          title: String(createdInput?.title ?? "Created"),
          method: String(createdInput?.method ?? "CODE"),
          type: String(createdInput?.type ?? "AMOUNT_OFF_ORDER"),
          percentage: Number(createdInput?.percentage ?? 0),
          code: String(createdInput?.code ?? ""),
        });
        createdRows.unshift(row);
        return reply({ shoptifyDiscountCreate: row });
      }
      if (query.includes("mutation ShoptifyDiscountBulk")) {
        bulkInput = body.variables?.input as Record<string, unknown>;
        return reply({
          shoptifyDiscountBulk: {
            results: [
              { id: discount().id, ok: true, message: null },
            ],
            jobId: "gid://shopify/Job/1",
          },
        });
      }
      if (query.includes("mutation ShoptifyExportDiscounts")) {
        exported = true;
        return reply({
          shoptifyExportDiscounts: {
            id: "export-1",
            fileName: "discounts.xlsx",
            mimeType: "application/vnd.ms-excel",
            format: "XLSX",
            url: "/api/v1/exports/export-1",
          },
        });
      }
      return reply({});
    });

    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);
    await page.goto("/shoptify/discounts");

    // The board shows the admin columns and both discounts.
    await expect(page.getByRole("heading", { name: "Discounts" })).toBeVisible();
    await expect(page.getByText("Winter sale")).toBeVisible();
    await expect(page.getByText("Black Friday")).toBeVisible();
    await expect(
      page.getByRole("cell", { name: "10%", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("2 discounts")).toBeVisible();

    // One row opens the detail with performance, codes, and MES activity.
    await page.getByRole("button", { name: "Open" }).first().click();
    await expect(page.getByRole("heading", { name: "Winter sale" })).toBeVisible();
    await expect(page.getByText("Total sales")).toBeVisible();
    await expect(
      page.getByRole("dialog").getByText("WINTER", { exact: true }),
    ).toBeVisible();
    await expect(page.getByText("shoptify.discount.create")).toBeVisible();

    // Codes can be added and removed from the detail.
    await page
      .getByPlaceholder("Add codes, comma-separated")
      .fill("NEWCODE");
    await page.getByRole("button", { name: "Add codes" }).click();
    await expect(
      page.getByRole("dialog").getByText("NEWCODE", { exact: true }),
    ).toBeVisible();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "×" })
      .first()
      .click();
    expect(codesDeleted).toBe(true);

    // Duplicate creates a copy and opens it.
    await page.getByRole("button", { name: "Duplicate" }).click();
    expect(duplicated).toBe(true);
    await expect(
      page.getByRole("heading", { name: "Winter sale copy" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();

    // Creating an order discount sends the normalized input.
    await page.getByRole("button", { name: "Create discount" }).click();
    await page.getByRole("button", { name: /Amount off order/ }).click();
    await page.locator("#discount-title").fill("Spring order");
    await page.locator("#discount-code").fill("SPRING");
    await page.locator("#discount-percentage").fill("15");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Create discount" })
      .click();
    await expect(page.getByText("Spring order")).toBeVisible();
    expect(createdInput).toMatchObject({
      method: "CODE",
      type: "AMOUNT_OFF_ORDER",
      title: "Spring order",
      code: "SPRING",
      percentage: 15,
    });

    // Selecting a row exposes the bulk bar and the bulk mutation.
    await page.getByRole("checkbox", { name: "Winter sale" }).check();
    await page.getByRole("button", { name: "Deactivate" }).first().click();
    expect(bulkInput).toMatchObject({
      action: "DEACTIVATE",
      ids: [discount().id],
    });

    // Export uses the current view and format.
    await page.getByRole("button", { name: "Export" }).click();
    expect(exported).toBe(true);
  });
});
