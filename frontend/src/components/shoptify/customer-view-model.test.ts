import { describe, expect, test } from "bun:test";
import {
  CUSTOMER_IMPORT_MAX_ROWS,
  customerFilterVariables,
  DEFAULT_CUSTOMER_COLUMNS,
  defaultDirection,
  EMPTY_CUSTOMER_FILTER,
  humanizeTaxExemption,
  inspectCustomerCsv,
  isPageScopedSort,
  readColumnPreference,
  stateLabelKey,
  taxExemptionLabelKey,
  writeColumnPreference,
} from "./customer-view-model";

function fakeStorage(initial: string | null = null) {
  let value = initial;
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next;
    },
    current: () => value,
  };
}

describe("customer columns", () => {
  test("defaults match the admin's six columns", () => {
    expect(DEFAULT_CUSTOMER_COLUMNS).toEqual([
      "displayName",
      "note",
      "emailMarketingState",
      "location",
      "numberOfOrders",
      "amountSpent",
    ]);
  });

  test("reads only known columns and falls back when empty", () => {
    const storage = fakeStorage(JSON.stringify(["email", "bogus", "phone"]));
    expect(readColumnPreference(storage)).toEqual(["email", "phone"]);
    expect(readColumnPreference(fakeStorage("not json"))).toEqual(
      DEFAULT_CUSTOMER_COLUMNS,
    );
    expect(readColumnPreference(fakeStorage(JSON.stringify([])))).toEqual(
      DEFAULT_CUSTOMER_COLUMNS,
    );
  });

  test("writes the selection as JSON", () => {
    const storage = fakeStorage();
    writeColumnPreference(storage, ["displayName"]);
    expect(storage.current()).toBe(JSON.stringify(["displayName"]));
  });
});

describe("customer filters", () => {
  test("drops blank fields and converts money to minor units", () => {
    const variables = customerFilterVariables({
      ...EMPTY_CUSTOMER_FILTER,
      search: "  mai ",
      tag: "VIP",
      ordersMin: "2",
      spentMax: "96.5",
      state: "ENABLED",
    });
    expect(variables).toEqual({
      search: "mai",
      tag: "VIP",
      ordersMin: 2,
      spentMax: 9650,
      state: "ENABLED",
    });
  });

  test("ignores non-numeric bounds", () => {
    const variables = customerFilterVariables({
      ...EMPTY_CUSTOMER_FILTER,
      ordersMin: "two",
      ordersMax: "",
    });
    expect(variables.ordersMin).toBeUndefined();
    expect(variables.ordersMax).toBeUndefined();
  });

  test("aggregate columns are page-scoped and default to descending", () => {
    expect(isPageScopedSort("ORDERS_COUNT")).toBe(true);
    expect(isPageScopedSort("AMOUNT_SPENT")).toBe(true);
    expect(isPageScopedSort("NAME")).toBe(false);
    expect(defaultDirection("AMOUNT_SPENT")).toBe("DESC");
    expect(defaultDirection("NAME")).toBe("ASC");
  });
});

describe("customer labels", () => {
  test("states always map to a phrase key", () => {
    expect(stateLabelKey("SUBSCRIBED")).toBe("states.subscribed");
    expect(stateLabelKey("NOT_SUBSCRIBED")).toBe("states.notSubscribed");
    expect(stateLabelKey(null)).toBe("states.unknown");
    expect(stateLabelKey("SOMETHING_NEW")).toBe("states.unknown");
  });

  test("curated exemptions use their label and the rest humanize", () => {
    expect(taxExemptionLabelKey("US_CA_RESELLER_EXEMPTION")).toBe(
      "exemptions.usCaReseller",
    );
    expect(taxExemptionLabelKey("US_WA_RESELLER_EXEMPTION")).toBeNull();
    expect(humanizeTaxExemption("US_WA_RESELLER_EXEMPTION")).toBe(
      "Us wa reseller",
    );
  });
});

describe("customer import", () => {
  test("accepts a file with a contact on every row", () => {
    const result = inspectCustomerCsv(
      "email,phone,first_name\nmai@example.com,,Mai\n,+84900000000,Nam\n",
    );
    expect(result).toEqual({ ok: true, rows: 2 });
  });

  test("rejects a file with no data rows", () => {
    expect(inspectCustomerCsv("email,phone\n")).toEqual({
      ok: false,
      problem: "noRows",
    });
  });

  test("rejects a row without email or phone", () => {
    expect(inspectCustomerCsv('email,phone\n"",""\n')).toEqual({
      ok: false,
      problem: "missingContact",
    });
  });

  test("rejects more than the row cap", () => {
    const rows = Array.from(
      { length: CUSTOMER_IMPORT_MAX_ROWS + 1 },
      (_, index) => `buyer${index}@example.com,`,
    ).join("\n");
    expect(inspectCustomerCsv(`email,phone\n${rows}\n`)).toEqual({
      ok: false,
      problem: "tooManyRows",
    });
  });
});
