/**
 * Pure helpers for the customers workspace: the admin's column set, the filter
 * draft, the import contract, and the label keys the UI renders. Keeping these
 * out of the components lets the board's behavior be unit tested.
 */

export interface StoreCustomerRow {
  id: string;
  displayName: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  locale: string | null;
  state: string | null;
  note: string | null;
  tags: string[];
  taxExempt: boolean;
  numberOfOrders: number;
  amountSpent: number;
  currency: string;
  location: string | null;
  emailMarketingState: string | null;
  smsMarketingState: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  lastOrderAt: string | null;
  canDelete: boolean;
  isMergeable: boolean;
}

export interface CustomerConsent {
  state: string | null;
  optInLevel: string | null;
  updatedAt: string | null;
}

export interface CustomerAddress {
  id: string;
  firstName: string | null;
  lastName: string | null;
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  province: string | null;
  provinceCode: string | null;
  country: string | null;
  countryCode: string | null;
  zip: string | null;
  phone: string | null;
  isDefault: boolean;
}

export interface StoreCreditTransaction {
  createdAt: string | null;
  amount: number;
  currency: string;
  balanceAfter: number;
  event: string | null;
}

export interface StoreCreditAccount {
  id: string;
  balance: number;
  currency: string;
  transactions: StoreCreditTransaction[];
}

export interface CustomerOrder {
  id: string;
  name: string;
  createdAt: string | null;
  total: number;
  currency: string;
  financialStatus: string | null;
  fulfillmentStatus: string | null;
}

export interface StoreCustomerDetail extends StoreCustomerRow {
  taxExemptions: string[];
  verifiedEmail: boolean;
  addresses: CustomerAddress[];
  defaultAddressId: string | null;
  emailConsent: CustomerConsent;
  smsConsent: CustomerConsent;
  whatsAppConsent: CustomerConsent;
  storeCreditAccounts: StoreCreditAccount[];
  statistics: { rfmGroup: string | null; predictedSpendTier: string | null };
  orders: CustomerOrder[];
  companies: {
    id: string;
    name: string;
    title: string | null;
    isMainContact: boolean;
  }[];
}

export const CUSTOMER_COLUMNS = [
  { key: "displayName", labelKey: "columns.name", default: true },
  { key: "note", labelKey: "columns.note", default: true },
  {
    key: "emailMarketingState",
    labelKey: "columns.emailSubscription",
    default: true,
  },
  { key: "location", labelKey: "columns.location", default: true },
  { key: "numberOfOrders", labelKey: "columns.orders", default: true },
  { key: "amountSpent", labelKey: "columns.amountSpent", default: true },
  { key: "email", labelKey: "columns.email", default: false },
  { key: "phone", labelKey: "columns.phone", default: false },
  { key: "firstName", labelKey: "columns.firstName", default: false },
  { key: "lastName", labelKey: "columns.lastName", default: false },
  { key: "locale", labelKey: "columns.language", default: false },
  { key: "state", labelKey: "columns.state", default: false },
  {
    key: "smsMarketingState",
    labelKey: "columns.smsSubscription",
    default: false,
  },
  { key: "taxExempt", labelKey: "columns.taxExempt", default: false },
  { key: "createdAt", labelKey: "columns.addedDate", default: false },
  { key: "updatedAt", labelKey: "columns.updatedDate", default: false },
] as const;

export type CustomerColumnKey = (typeof CUSTOMER_COLUMNS)[number]["key"];

export const DEFAULT_CUSTOMER_COLUMNS: CustomerColumnKey[] =
  CUSTOMER_COLUMNS.filter((column) => column.default).map(
    (column) => column.key,
  );

const COLUMN_STORAGE_KEY = "mes.shoptify.customers.columns";

/** Read the viewer's saved columns, falling back to the admin defaults. */
export function readColumnPreference(
  storage: Pick<Storage, "getItem"> | null | undefined,
): CustomerColumnKey[] {
  if (!storage) return DEFAULT_CUSTOMER_COLUMNS;
  try {
    const raw = storage.getItem(COLUMN_STORAGE_KEY);
    if (!raw) return DEFAULT_CUSTOMER_COLUMNS;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_CUSTOMER_COLUMNS;
    const known = new Set<string>(CUSTOMER_COLUMNS.map((column) => column.key));
    const selected = parsed.filter(
      (key): key is CustomerColumnKey =>
        typeof key === "string" && known.has(key),
    );
    return selected.length > 0 ? selected : DEFAULT_CUSTOMER_COLUMNS;
  } catch {
    return DEFAULT_CUSTOMER_COLUMNS;
  }
}

export function writeColumnPreference(
  storage: Pick<Storage, "setItem"> | null | undefined,
  columns: CustomerColumnKey[],
): void {
  if (!storage) return;
  try {
    storage.setItem(COLUMN_STORAGE_KEY, JSON.stringify(columns));
  } catch {
    // A full or blocked storage must not break the board.
  }
}

export interface CustomerFilterDraft {
  search: string;
  email: string;
  firstName: string;
  lastName: string;
  tag: string;
  country: string;
  state: string;
  emailMarketingState: string;
  smsMarketingState: string;
  ordersMin: string;
  ordersMax: string;
  spentMin: string;
  spentMax: string;
  createdAfter: string;
  createdBefore: string;
  updatedAfter: string;
  updatedBefore: string;
  query: string;
}

export const EMPTY_CUSTOMER_FILTER: CustomerFilterDraft = {
  search: "",
  email: "",
  firstName: "",
  lastName: "",
  tag: "",
  country: "",
  state: "",
  emailMarketingState: "",
  smsMarketingState: "",
  ordersMin: "",
  ordersMax: "",
  spentMin: "",
  spentMax: "",
  createdAfter: "",
  createdBefore: "",
  updatedAfter: "",
  updatedBefore: "",
  query: "",
};

function text(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/** Turn the form draft into the GraphQL filter, dropping blank fields. */
export function customerFilterVariables(draft: CustomerFilterDraft) {
  const numeric = (value: string) => {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : undefined;
  };
  const filter = {
    search: text(draft.search),
    email: text(draft.email),
    firstName: text(draft.firstName),
    lastName: text(draft.lastName),
    tag: text(draft.tag),
    country: text(draft.country),
    state: text(draft.state),
    emailMarketingState: text(draft.emailMarketingState),
    smsMarketingState: text(draft.smsMarketingState),
    ordersMin: numeric(draft.ordersMin),
    ordersMax: numeric(draft.ordersMax),
    spentMin:
      numeric(draft.spentMin) === undefined
        ? undefined
        : Math.round((numeric(draft.spentMin) as number) * 100),
    spentMax:
      numeric(draft.spentMax) === undefined
        ? undefined
        : Math.round((numeric(draft.spentMax) as number) * 100),
    createdAfter: text(draft.createdAfter),
    createdBefore: text(draft.createdBefore),
    updatedAfter: text(draft.updatedAfter),
    updatedBefore: text(draft.updatedBefore),
    query: text(draft.query),
  };
  return Object.fromEntries(
    Object.entries(filter).filter(([, value]) => value !== undefined),
  );
}

export type CustomerSortKey =
  | "NAME"
  | "LOCATION"
  | "CREATED_AT"
  | "UPDATED_AT"
  | "ORDERS_COUNT"
  | "AMOUNT_SPENT";

/** Aggregate columns are sorted by MES within the fetched page. */
export function isPageScopedSort(sortKey: CustomerSortKey): boolean {
  return sortKey === "ORDERS_COUNT" || sortKey === "AMOUNT_SPENT";
}

export function defaultDirection(sortKey: CustomerSortKey): "ASC" | "DESC" {
  return sortKey === "NAME" || sortKey === "LOCATION" ? "ASC" : "DESC";
}

/** The consent/state labels all read as phrases, never as enum tokens. */
const STATE_LABELS: Record<string, string> = {
  ENABLED: "states.enabled",
  DISABLED: "states.disabled",
  INVITED: "states.invited",
  DECLINED: "states.declined",
  SUBSCRIBED: "states.subscribed",
  NOT_SUBSCRIBED: "states.notSubscribed",
  PENDING: "states.pending",
  UNSUBSCRIBED: "states.unsubscribed",
  REDACTED: "states.redacted",
  SINGLE_OPT_IN: "states.singleOptIn",
  CONFIRMED_OPT_IN: "states.confirmedOptIn",
  UNKNOWN: "states.unknown",
};

export function stateLabelKey(value: string | null | undefined): string {
  if (!value) return "states.unknown";
  return STATE_LABELS[value.toUpperCase()] ?? "states.unknown";
}

/** Humanize a tax exemption token without hand-labelling the whole enum. */
const EXEMPTION_LABELS: Record<string, string> = {
  US_CA_RESELLER_EXEMPTION: "exemptions.usCaReseller",
  US_NY_RESELLER_EXEMPTION: "exemptions.usNyReseller",
  US_TX_RESELLER_EXEMPTION: "exemptions.usTxReseller",
  CA_BC_RESELLER_EXEMPTION: "exemptions.caBcReseller",
  CA_ON_PURCHASE_EXEMPTION: "exemptions.caOnPurchase",
  EU_REVERSE_CHARGE_EXEMPTION_RULE: "exemptions.euReverseCharge",
  CA_DIPLOMAT_EXEMPTION: "exemptions.caDiplomat",
  CA_STATUS_CARD_EXEMPTION: "exemptions.caStatusCard",
};

export const COMMON_TAX_EXEMPTIONS = Object.keys(EXEMPTION_LABELS);

export function taxExemptionLabelKey(token: string): string | null {
  return EXEMPTION_LABELS[token] ?? null;
}

/** Deterministic phrase for an exemption MES has no curated label for. */
export function humanizeTaxExemption(token: string): string {
  const words = token
    .toLowerCase()
    .split("_")
    .filter((word) => word !== "exemption" && word !== "rule");
  if (words.length === 0) return token;
  const [first, ...rest] = words;
  return [first.charAt(0).toUpperCase() + first.slice(1), ...rest].join(" ");
}

export const CUSTOMER_IMPORT_COLUMNS = [
  "email",
  "phone",
  "first_name",
  "last_name",
  "locale",
  "note",
  "tags",
  "tax_exempt",
  "email_marketing_state",
  "sms_marketing_state",
] as const;

export const CUSTOMER_IMPORT_MAX_ROWS = 2000;
export const CUSTOMER_IMPORT_MAX_BYTES = 2_000_000;

export type CustomerImportInspection =
  | { ok: true; rows: number }
  | {
      ok: false;
      problem: "tooLarge" | "tooManyRows" | "noRows" | "missingContact";
    };

/** Preview the import contract before the server runs it. */
export function inspectCustomerCsv(csv: string): CustomerImportInspection {
  if (new TextEncoder().encode(csv).length > CUSTOMER_IMPORT_MAX_BYTES) {
    return { ok: false, problem: "tooLarge" };
  }
  const lines = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  if (lines.length < 2) return { ok: false, problem: "noRows" };
  const header = lines[0]
    .toLowerCase()
    .split(",")
    .map((cell) => cell.trim().replace(/^"|"$/g, ""));
  const emailAt = header.indexOf("email");
  const phoneAt = header.indexOf("phone");
  const rows = lines.slice(1);
  if (rows.length > CUSTOMER_IMPORT_MAX_ROWS) {
    return { ok: false, problem: "tooManyRows" };
  }
  for (const row of rows) {
    const cells = row
      .split(",")
      .map((cell) => cell.trim().replace(/^"|"$/g, ""));
    const email = emailAt >= 0 ? cells[emailAt] : "";
    const phone = phoneAt >= 0 ? cells[phoneAt] : "";
    if (!email && !phone) return { ok: false, problem: "missingContact" };
  }
  return { ok: true, rows: rows.length };
}

/** Cents paid by a store-credit entry read as a signed phrase. */
export function storeCreditDirection(amount: number): "credit" | "debit" {
  return amount < 0 ? "debit" : "credit";
}
