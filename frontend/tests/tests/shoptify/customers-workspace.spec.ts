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
  scopes: ["read_customers"],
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

const CUSTOMER = {
  id: "gid://shopify/Customer/1",
  displayName: "Mai Nguyen",
  firstName: "Mai",
  lastName: "Nguyen",
  email: "mai@example.com",
  phone: "+84900000000",
  locale: "vi",
  state: "ENABLED",
  note: "VIP",
  tags: ["VIP"],
  taxExempt: false,
  numberOfOrders: 3,
  amountSpent: 9600,
  currency: "VND",
  location: "Ha Noi, Vietnam",
  emailMarketingState: "SUBSCRIBED",
  smsMarketingState: "NOT_SUBSCRIBED",
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
  lastOrderAt: "2026-12-02T00:00:00.000Z",
  canDelete: true,
  isMergeable: true,
};

function detail(name: string) {
  return {
    ...CUSTOMER,
    displayName: name,
    taxExemptions: ["US_CA_RESELLER_EXEMPTION"],
    verifiedEmail: true,
    addresses: [
      {
        id: "addr-1",
        firstName: "Mai",
        lastName: "Nguyen",
        company: null,
        address1: "1 Street",
        address2: null,
        city: "Ha Noi",
        province: "Ha Noi",
        provinceCode: "HN",
        country: "Vietnam",
        countryCode: "VN",
        zip: "100000",
        phone: null,
        isDefault: true,
      },
    ],
    defaultAddressId: "addr-1",
    emailConsent: {
      state: "SUBSCRIBED",
      optInLevel: "SINGLE_OPT_IN",
      updatedAt: "2026-12-01T00:00:00.000Z",
    },
    smsConsent: { state: "NOT_SUBSCRIBED", optInLevel: null, updatedAt: null },
    whatsAppConsent: { state: "PENDING", optInLevel: null, updatedAt: null },
    storeCreditAccounts: [
      {
        id: "credit-1",
        balance: 2500,
        currency: "VND",
        transactions: [
          {
            createdAt: "2026-12-01T00:00:00.000Z",
            amount: 2500,
            currency: "VND",
            balanceAfter: 2500,
            event: "CREDIT",
          },
        ],
      },
    ],
    statistics: { rfmGroup: "LOYAL", predictedSpendTier: null },
    orders: [
      {
        id: "gid://shopify/Order/9",
        name: "#1009",
        createdAt: "2026-12-02T00:00:00.000Z",
        total: 3200,
        currency: "VND",
        financialStatus: "PAID",
        fulfillmentStatus: "FULFILLED",
      },
    ],
    companies: [],
  };
}

const SEGMENT = {
  id: "gid://shopify/Segment/1",
  name: "VIP buyers",
  query: "tag:VIP",
  createdAt: "2026-11-01T00:00:00.000Z",
  lastEditDate: "2026-12-01T00:00:00.000Z",
};

const COMPANY = {
  id: "gid://shopify/Company/1",
  name: "Acme",
  note: null,
  customerSince: "2026-01-01T00:00:00.000Z",
  contactsCount: 1,
  locationsCount: 2,
  ordersCount: 4,
  totalSpent: 12000,
  currency: "USD",
  contacts: [],
  locations: [],
};

test.describe("customers workspace", () => {
  test("browses the board, edits a customer, and opens segments and companies", async ({
    page,
    loginPage,
  }) => {
    let currentName = "Mai Nguyen";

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
      if (query.includes("query ShoptifyStoreCustomers")) {
        return reply({
          shoptifyStoreCustomers: {
            nodes: [{ ...CUSTOMER, displayName: currentName }],
            totalCount: 1,
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      }
      if (query.includes("query ShoptifyStoreCustomer(")) {
        return reply({ shoptifyStoreCustomer: detail(currentName) });
      }
      if (query.includes("mutation ShoptifyStoreCustomerUpdate")) {
        const input = body.variables?.input as {
          firstName?: string | null;
          lastName?: string | null;
        };
        currentName = [input.firstName, input.lastName]
          .filter(Boolean)
          .join(" ");
        return reply({ shoptifyStoreCustomerUpdate: detail(currentName) });
      }
      if (query.includes("mutation ShoptifyStoreCustomerStoreCredit")) {
        return reply({ shoptifyStoreCustomerStoreCredit: detail(currentName) });
      }
      if (query.includes("query AuditLogs")) {
        return reply({
          systemAuditLogs: { nodes: [], pageInfo: { totalCount: 0 } },
        });
      }
      if (query.includes("query ShoptifySegments")) {
        return reply({
          shoptifySegments: {
            nodes: [SEGMENT],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      }
      if (query.includes("query ShoptifySegmentMembers")) {
        return reply({
          shoptifySegmentMembers: {
            totalCount: 1,
            nodes: [
              {
                id: "member-1",
                displayName: "Mai Nguyen",
                email: "mai@example.com",
                amountSpent: 9600,
                currency: "VND",
                numberOfOrders: 3,
              },
            ],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      }
      if (query.includes("query ShoptifyCompanies")) {
        return reply({
          shoptifyCompanies: {
            nodes: [COMPANY],
            pageInfo: { hasNextPage: false, endCursor: null },
          },
        });
      }
      if (query.includes("query ShoptifyCustomers")) {
        return reply({
          shoptifyCustomers: {
            nodes: [],
            pageInfo: {
              offset: 0,
              limit: 50,
              totalCount: 0,
              hasNextPage: false,
            },
          },
        });
      }
      return reply({});
    });

    await loginPage.goto();
    await loginPage.login(TECH_LEAD.email, TECH_LEAD.password);
    await page.goto("/shoptify/customers");

    // The board lists the live store customer with its admin columns.
    await expect(page.getByRole("tab", { name: "Customers" })).toBeVisible();
    await expect(page.getByText("Mai Nguyen")).toBeVisible();
    await expect(page.getByText("Ha Noi, Vietnam")).toBeVisible();
    await expect(page.getByText("Subscribed")).toBeVisible();

    // Opening the profile shows the metrics, contact, credit, and orders.
    await page.getByRole("button", { name: "Mai Nguyen" }).first().click();
    await expect(
      page.getByRole("heading", { name: "Contact information" }),
    ).toBeVisible();
    await expect(page.getByText("#1009")).toBeVisible();
    await expect(page.getByText("US_CA_RESELLER_EXEMPTION")).toHaveCount(0);

    // Editing contact details saves through the store and refreshes the profile.
    await page
      .getByRole("button", { name: "Edit contact information" })
      .click();
    await page.locator("#customer-first").fill("Mai Anh");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Mai Anh Nguyen")).toBeVisible();

    // Segments and companies are one tab away.
    await page.getByRole("button", { name: "Back to customers" }).click();
    await page.getByRole("tab", { name: "Segments" }).click();
    await expect(page.getByText("VIP buyers")).toBeVisible();
    await page.getByRole("button", { name: "Members" }).first().click();
    await expect(page.getByText("Mai Nguyen")).toBeVisible();
    await page.getByRole("button", { name: "Close" }).click();

    await page.getByRole("tab", { name: "Companies" }).click();
    await expect(page.getByText("Acme")).toBeVisible();
  });
});
