/**
 * Live customer management for one store.
 *
 * Reads go straight to the `2026-10` Admin API through the module's short-lived
 * cache; the aggregated mirror is only the "all stores" view. Every write is
 * Shopify-first, audited, and returns the store's refreshed customer so the
 * profile never shows a guess.
 */

import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import {
	type AdminDeps,
	adminRead,
	adminWrite,
	clampShopifyPage,
	rejectUserErrors,
	type ShopifyUserError,
	type WriteDeps,
} from "./admin";
import { parseCsv } from "./products-live";
import { toMinorUnits } from "./shapes";

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

export type StoreCustomerSortKey =
	| "NAME"
	| "LOCATION"
	| "CREATED_AT"
	| "UPDATED_AT"
	| "ORDERS_COUNT"
	| "AMOUNT_SPENT";

export interface StoreCustomerFilter {
	/** Free text over email and name. */
	search?: string | null;
	email?: string | null;
	firstName?: string | null;
	lastName?: string | null;
	tag?: string | null;
	country?: string | null;
	/** ENABLED, DISABLED, INVITED, DECLINED. */
	state?: string | null;
	emailMarketingState?: string | null;
	smsMarketingState?: string | null;
	ordersMin?: number | null;
	ordersMax?: number | null;
	/** Minor units in the store's currency. */
	spentMin?: number | null;
	spentMax?: number | null;
	createdAfter?: string | null;
	createdBefore?: string | null;
	updatedAfter?: string | null;
	updatedBefore?: string | null;
	/** Raw Shopify customer query, appended with AND. */
	query?: string | null;
}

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

export interface StoreCustomerConnection {
	nodes: StoreCustomerRow[];
	hasNextPage: boolean;
	endCursor: string | null;
	/** Only the unfiltered board gets a total; the API's count ignores filters. */
	totalCount: number | null;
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

export interface CustomerStatistics {
	rfmGroup: string | null;
	predictedSpendTier: string | null;
}

export interface CustomerCompany {
	id: string;
	name: string;
	title: string | null;
	isMainContact: boolean;
}

export interface StoreCustomerDetail extends StoreCustomerRow {
	taxExemptions: string[];
	addresses: CustomerAddress[];
	defaultAddressId: string | null;
	emailConsent: CustomerConsent;
	smsConsent: CustomerConsent;
	whatsAppConsent: CustomerConsent;
	storeCreditAccounts: StoreCreditAccount[];
	statistics: CustomerStatistics;
	orders: CustomerOrder[];
	companies: CustomerCompany[];
	verifiedEmail: boolean;
}

/* ------------------------------------------------------------------ */
/* Query compilation                                                   */
/* ------------------------------------------------------------------ */

const MAX_PAGE_SIZE = 50;

function escapeValue(value: string): string {
	return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function quoted(field: string, value: string): string {
	return `${field}:"${escapeValue(value)}"`;
}

function wildcard(field: string, value: string): string {
	const cleaned = value
		.replace(/[*"\\()]/g, "")
		.replace(/\s+/g, " ")
		.trim();
	if (cleaned === "") return "";
	return `${field}:*${cleaned}*`;
}

function comparison(
	field: string,
	min: number | null | undefined,
	max: number | null | undefined,
	transform: (value: number) => string = String,
): string[] {
	const parts: string[] = [];
	if (min !== undefined && min !== null)
		parts.push(`${field}:>=${transform(min)}`);
	if (max !== undefined && max !== null)
		parts.push(`${field}:<=${transform(max)}`);
	return parts;
}

function dateTerm(
	field: string,
	after: string | null | undefined,
	before: string | null | undefined,
): string[] {
	const parts: string[] = [];
	if (after) parts.push(`${field}:>=${after.slice(0, 10)}`);
	if (before) parts.push(`${field}:<=${before.slice(0, 10)}`);
	return parts;
}

/** Compile the structured filter into one Shopify customer query. */
export function compileCustomerQuery(filter: StoreCustomerFilter): string {
	const parts: string[] = [];
	const search = filter.search?.trim() ?? "";
	if (search !== "") {
		const email = wildcard("email", search);
		const clauses = [
			email,
			quoted("first_name", search),
			quoted("last_name", search),
			quoted("phone", search),
		].filter((clause) => clause !== "");
		parts.push(`(${clauses.join(" OR ")})`);
	}
	if (filter.email?.trim()) parts.push(wildcard("email", filter.email.trim()));
	if (filter.firstName?.trim())
		parts.push(quoted("first_name", filter.firstName.trim()));
	if (filter.lastName?.trim())
		parts.push(quoted("last_name", filter.lastName.trim()));
	if (filter.tag?.trim()) parts.push(quoted("tag", filter.tag.trim()));
	if (filter.country?.trim()) parts.push(quoted("country", filter.country.trim()));
	if (filter.state?.trim())
		parts.push(`state:${filter.state.trim().toLowerCase()}`);
	if (filter.emailMarketingState?.trim())
		parts.push(
			`email_marketing_state:${filter.emailMarketingState.trim().toUpperCase()}`,
		);
	if (filter.smsMarketingState?.trim())
		parts.push(
			`sms_marketing_state:${filter.smsMarketingState.trim().toUpperCase()}`,
		);
	parts.push(
		...comparison("orders_count", filter.ordersMin, filter.ordersMax, (value) =>
			String(Math.trunc(value)),
		),
	);
	parts.push(
		...comparison(
			"total_spent",
			filter.spentMin === null || filter.spentMin === undefined
				? filter.spentMin
				: filter.spentMin / 100,
			filter.spentMax === null || filter.spentMax === undefined
				? filter.spentMax
				: filter.spentMax / 100,
			(value) => String(Number(value)),
		),
	);
	parts.push(...dateTerm("customer_date", filter.createdAfter, filter.createdBefore));
	parts.push(...dateTerm("updated_at", filter.updatedAfter, filter.updatedBefore));
	if (filter.query?.trim()) parts.push(`(${filter.query.trim()})`);
	return parts.filter((part) => part !== "").join(" AND ");
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

const ROW_FIELDS = /* GraphQL */ `
	id
	displayName
	firstName
	lastName
	email
	phone
	locale
	state
	note
	tags
	taxExempt
	numberOfOrders
	amountSpent { amount currencyCode }
	defaultEmailAddress {
		emailAddress
		marketingState
		marketingOptInLevel
		marketingUpdatedAt
	}
	defaultPhoneNumber {
		phoneNumber
		smsMarketingConsent { state optInLevel updatedAt }
		whatsAppMarketingConsent { state optInLevel updatedAt }
	}
	defaultAddress { city province country }
	createdAt
	updatedAt
	canDelete
	mergeable { isMergeable }
	lastOrder { createdAt }
`;

const LIST = /* GraphQL */ `
	query StoreCustomers(
		$first: Int!
		$after: String
		$query: String
		$sortKey: CustomerSortKeys!
		$reverse: Boolean
	) {
		customers(
			first: $first
			after: $after
			query: $query
			sortKey: $sortKey
			reverse: $reverse
		) {
			nodes { ${ROW_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const COUNT = /* GraphQL */ `
	query StoreCustomerCount {
		customersCount { count precision }
	}
`;

const DETAIL = /* GraphQL */ `
	query StoreCustomer($id: ID!) {
		customer(id: $id) {
			${ROW_FIELDS}
			taxExemptions
			verifiedEmail
			addressesV2(first: 50) {
				nodes {
					id firstName lastName company address1 address2 city province
					provinceCode country countryCodeV2 zip phone
				}
			}
			storeCreditAccounts(first: 10) {
				nodes {
					id
					balance { amount currencyCode }
					transactions(first: 50, reverse: true) {
						nodes {
							createdAt
							amount { amount currencyCode }
							balanceAfterTransaction { amount currencyCode }
							event
						}
					}
				}
			}
			statistics { rfmGroup predictedSpendTier }
			orders(first: 10, reverse: true) {
				nodes {
					id
					name
					createdAt
					currentTotalPriceSet { shopMoney { amount currencyCode } }
					displayFinancialStatus
					displayFulfillmentStatus
				}
			}
			companyContactProfiles {
				id
				title
				company { id name }
			}
		}
	}
`;

interface RawRow {
	id: string;
	displayName?: string | null;
	firstName?: string | null;
	lastName?: string | null;
	email?: string | null;
	phone?: string | null;
	locale?: string | null;
	state?: string | null;
	note?: string | null;
	tags?: string[];
	taxExempt?: boolean;
	numberOfOrders?: string | number | null;
	amountSpent?: { amount?: string; currencyCode?: string } | null;
	defaultEmailAddress?: {
		emailAddress?: string | null;
		marketingState?: string | null;
		marketingOptInLevel?: string | null;
		marketingUpdatedAt?: string | null;
	} | null;
	defaultPhoneNumber?: {
		phoneNumber?: string | null;
		smsMarketingConsent?: {
			state?: string | null;
			optInLevel?: string | null;
			updatedAt?: string | null;
		} | null;
		whatsAppMarketingConsent?: {
			state?: string | null;
			optInLevel?: string | null;
			updatedAt?: string | null;
		} | null;
	} | null;
	defaultAddress?: {
		city?: string | null;
		province?: string | null;
		country?: string | null;
	} | null;
	createdAt?: string | null;
	updatedAt?: string | null;
	canDelete?: boolean;
	mergeable?: { isMergeable?: boolean } | null;
	lastOrder?: { createdAt?: string | null } | null;
}

function locationLabel(raw: RawRow): string | null {
	const address = raw.defaultAddress;
	if (!address) return null;
	const parts = [address.city, address.country].filter(
		(part): part is string => typeof part === "string" && part.trim() !== "",
	);
	return parts.length > 0 ? parts.join(", ") : null;
}

function toRow(raw: RawRow): StoreCustomerRow {
	const currency = raw.amountSpent?.currencyCode ?? "USD";
	return {
		id: raw.id,
		displayName:
			raw.displayName?.trim() ||
			raw.defaultEmailAddress?.emailAddress?.trim() ||
			raw.phone?.trim() ||
			"",
		firstName: raw.firstName ?? null,
		lastName: raw.lastName ?? null,
		email: raw.email ?? raw.defaultEmailAddress?.emailAddress ?? null,
		phone: raw.phone ?? null,
		locale: raw.locale ?? null,
		state: raw.state ?? null,
		note: raw.note ?? null,
		tags: raw.tags ?? [],
		taxExempt: Boolean(raw.taxExempt),
		numberOfOrders: Number(raw.numberOfOrders ?? 0),
		amountSpent: toMinorUnits(raw.amountSpent?.amount ?? "0"),
		currency,
		location: locationLabel(raw),
		emailMarketingState: raw.defaultEmailAddress?.marketingState ?? null,
		smsMarketingState: raw.defaultPhoneNumber?.smsMarketingConsent?.state ?? null,
		createdAt: raw.createdAt ?? null,
		updatedAt: raw.updatedAt ?? null,
		lastOrderAt: raw.lastOrder?.createdAt ?? null,
		canDelete: Boolean(raw.canDelete),
		isMergeable: Boolean(raw.mergeable?.isMergeable),
	};
}

interface DetailRaw extends RawRow {
	taxExemptions?: string[];
	verifiedEmail?: boolean;
	addressesV2?: {
		nodes?: {
			id: string;
			firstName?: string | null;
			lastName?: string | null;
			company?: string | null;
			address1?: string | null;
			address2?: string | null;
			city?: string | null;
			province?: string | null;
			provinceCode?: string | null;
			country?: string | null;
			countryCodeV2?: string | null;
			zip?: string | null;
			phone?: string | null;
		}[];
	} | null;
	storeCreditAccounts?: {
		nodes?: {
			id: string;
			balance?: { amount?: string; currencyCode?: string } | null;
			transactions?: {
				nodes?: {
					createdAt?: string | null;
					amount?: { amount?: string; currencyCode?: string } | null;
					balanceAfterTransaction?: {
						amount?: string;
						currencyCode?: string;
					} | null;
					event?: string | null;
				}[];
			} | null;
		}[];
	} | null;
	statistics?: {
		rfmGroup?: string | null;
		predictedSpendTier?: string | null;
	} | null;
	orders?: {
		nodes?: {
			id: string;
			name?: string;
			createdAt?: string | null;
			currentTotalPriceSet?: {
				shopMoney?: { amount?: string; currencyCode?: string } | null;
			} | null;
			displayFinancialStatus?: string | null;
			displayFulfillmentStatus?: string | null;
		}[];
	} | null;
	companyContactProfiles?: {
		id: string;
		title?: string | null;
		company?: { id?: string; name?: string } | null;
	}[];
}

function toDetail(raw: DetailRaw): StoreCustomerDetail {
	const row = toRow(raw);
	const consent = (input?: {
		state?: string | null;
		optInLevel?: string | null;
		updatedAt?: string | null;
	} | null): CustomerConsent => ({
		state: input?.state ?? null,
		optInLevel: input?.optInLevel ?? null,
		updatedAt: input?.updatedAt ?? null,
	});
	const addresses = (raw.addressesV2?.nodes ?? []).map((node) => ({
		id: node.id,
		firstName: node.firstName ?? null,
		lastName: node.lastName ?? null,
		company: node.company ?? null,
		address1: node.address1 ?? null,
		address2: node.address2 ?? null,
		city: node.city ?? null,
		province: node.province ?? null,
		provinceCode: node.provinceCode ?? null,
		country: node.country ?? null,
		countryCode: node.countryCodeV2 ?? null,
		zip: node.zip ?? null,
		phone: node.phone ?? null,
		isDefault: false,
	}));
	const defaultAddressId =
		raw.defaultAddress && addresses.length > 0
			? (addresses.find(
					(address) =>
						address.city === raw.defaultAddress?.city &&
						address.country === raw.defaultAddress?.country,
				)?.id ?? null)
			: null;
	for (const address of addresses) address.isDefault = address.id === defaultAddressId;

	return {
		...row,
		taxExemptions: raw.taxExemptions ?? [],
		addresses,
		defaultAddressId,
		emailConsent: {
			state: raw.defaultEmailAddress?.marketingState ?? null,
			optInLevel: raw.defaultEmailAddress?.marketingOptInLevel ?? null,
			updatedAt: raw.defaultEmailAddress?.marketingUpdatedAt ?? null,
		},
		smsConsent: consent(raw.defaultPhoneNumber?.smsMarketingConsent),
		whatsAppConsent: consent(raw.defaultPhoneNumber?.whatsAppMarketingConsent),
		storeCreditAccounts: (raw.storeCreditAccounts?.nodes ?? []).map((account) => ({
			id: account.id,
			balance: toMinorUnits(account.balance?.amount ?? "0"),
			currency: account.balance?.currencyCode ?? "USD",
			transactions: (account.transactions?.nodes ?? []).map((entry) => ({
				createdAt: entry.createdAt ?? null,
				amount: toMinorUnits(entry.amount?.amount ?? "0"),
				currency: entry.amount?.currencyCode ?? "USD",
				balanceAfter: toMinorUnits(
					entry.balanceAfterTransaction?.amount ?? "0",
				),
				event: entry.event ?? null,
			})),
		})),
		statistics: {
			rfmGroup: raw.statistics?.rfmGroup ?? null,
			predictedSpendTier: raw.statistics?.predictedSpendTier ?? null,
		},
		orders: (raw.orders?.nodes ?? []).map((order) => ({
			id: order.id,
			name: order.name ?? "",
			createdAt: order.createdAt ?? null,
			total: toMinorUnits(order.currentTotalPriceSet?.shopMoney?.amount ?? "0"),
			currency:
				order.currentTotalPriceSet?.shopMoney?.currencyCode ?? row.currency,
			financialStatus: order.displayFinancialStatus ?? null,
			fulfillmentStatus: order.displayFulfillmentStatus ?? null,
		})),
		companies: (raw.companyContactProfiles ?? []).map((profile) => ({
			id: profile.company?.id ?? profile.id,
			name: profile.company?.name ?? "",
			title: profile.title ?? null,
			isMainContact: false,
		})),
		verifiedEmail: Boolean(raw.verifiedEmail),
	};
}

async function readCustomersCount(deps: AdminDeps, storeId: string): Promise<number> {
	const data = await adminRead<{
		customersCount?: { count?: number; precision?: string };
	}>(deps, {
		storeId,
		group: "CUSTOMERS",
		area: "customers",
		key: "count",
		document: COUNT,
	});
	return Number(data.customersCount?.count ?? 0);
}

export async function listStoreCustomers(
	deps: AdminDeps,
	input: {
		storeId: string;
		filter?: StoreCustomerFilter | null;
		sortKey?: StoreCustomerSortKey | null;
		direction?: string | null;
		first?: number | null;
		after?: string | null;
	},
): Promise<StoreCustomerConnection> {
	const filter = input.filter ?? {};
	const query = compileCustomerQuery(filter);
	const requested = input.sortKey ?? "UPDATED_AT";
	const aggregateSort =
		requested === "ORDERS_COUNT" || requested === "AMOUNT_SPENT";
	const sortKey = aggregateSort ? "UPDATED_AT" : requested;
	const reverse =
		aggregateSort || requested === "CREATED_AT" || requested === "UPDATED_AT"
			? (input.direction ?? "DESC").toUpperCase() !== "ASC"
			: (input.direction ?? "ASC").toUpperCase() === "DESC";

	const data = await adminRead<{
		customers?: {
			nodes?: RawRow[];
			pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
		};
	}>(deps, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		key: `board:${query}:${requested}:${reverse}:${input.after ?? ""}`,
		document: LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: query === "" ? null : query,
			sortKey,
			reverse,
		},
	});

	const nodes = (data.customers?.nodes ?? []).map(toRow);
	if (aggregateSort) {
		const sign = reverse ? -1 : 1;
		nodes.sort((left, right) =>
			requested === "ORDERS_COUNT"
				? sign * (left.numberOfOrders - right.numberOfOrders)
				: sign * (left.amountSpent - right.amountSpent),
		);
	}
	return {
		nodes,
		hasNextPage: data.customers?.pageInfo?.hasNextPage ?? false,
		endCursor: data.customers?.pageInfo?.endCursor ?? null,
		totalCount: query === "" ? await readCustomersCount(deps, input.storeId) : null,
	};
}

export async function getStoreCustomer(
	deps: AdminDeps,
	storeId: string,
	id: string,
): Promise<StoreCustomerDetail> {
	const data = await adminRead<{ customer?: DetailRaw | null }>(deps, {
		storeId,
		group: "CUSTOMERS",
		area: "customers",
		key: `customer:${id}`,
		document: DETAIL,
		variables: { id },
	});
	if (!data.customer) {
		throw new DomainError("NOT_FOUND", "Customer not found.");
	}
	return toDetail(data.customer);
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

interface CustomerPayload {
	customer?: { id: string } | null;
	userErrors?: ShopifyUserError[];
}

function requireCustomer(payload: CustomerPayload | null | undefined, action: string) {
	rejectUserErrors(payload?.userErrors, action);
	if (!payload?.customer?.id) {
		throw new DomainError("VALIDATION_FAILED", `${action}: no customer returned.`);
	}
	return payload.customer.id;
}

export interface CustomerWriteInput {
	storeId: string;
	email?: string | null;
	firstName?: string | null;
	lastName?: string | null;
	phone?: string | null;
	locale?: string | null;
	note?: string | null;
	tags?: string[] | null;
	taxExempt?: boolean | null;
}

const CUSTOMER_CREATE = /* GraphQL */ `
	mutation CustomerCreate($input: CustomerInput!) {
		customerCreate(input: $input) {
			customer { id }
			userErrors { field message }
		}
	}
`;

const CUSTOMER_UPDATE = /* GraphQL */ `
	mutation CustomerUpdate($input: CustomerInput!) {
		customerUpdate(input: $input) {
			customer { id }
			userErrors { field message }
		}
	}
`;

function customerInput(
	input: CustomerWriteInput,
): Record<string, unknown> {
	const payload: Record<string, unknown> = {};
	if (input.email !== undefined) payload.email = input.email;
	if (input.firstName !== undefined) payload.firstName = input.firstName;
	if (input.lastName !== undefined) payload.lastName = input.lastName;
	if (input.phone !== undefined) payload.phone = input.phone;
	if (input.locale !== undefined) payload.locale = input.locale;
	if (input.note !== undefined) payload.note = input.note;
	if (input.tags !== undefined)
		payload.tags = (input.tags ?? []).join(",");
	if (input.taxExempt !== undefined) payload.taxExempt = input.taxExempt;
	return payload;
}

export async function createStoreCustomer(
	ctx: ViewerContext,
	input: CustomerWriteInput,
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	const data = await adminWrite<{ customerCreate?: CustomerPayload }>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: CUSTOMER_CREATE,
		variables: { input: customerInput(input) },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.create",
			resourceType: "shoptify_customer",
			newData: { email: input.email ?? null },
		},
	});
	const id = requireCustomer(data.customerCreate, "Could not create the customer");
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		id,
	);
}

export async function updateStoreCustomer(
	ctx: ViewerContext,
	input: CustomerWriteInput & { id: string },
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	const data = await adminWrite<{ customerUpdate?: CustomerPayload }>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: CUSTOMER_UPDATE,
		variables: { input: { id: input.id, ...customerInput(input) } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.update",
			resourceType: "shoptify_customer",
			resourceId: input.id,
			newData: { email: input.email ?? null },
		},
	});
	rejectUserErrors(data.customerUpdate?.userErrors, "Could not update the customer");
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.id,
	);
}

export async function deleteStoreCustomer(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		customerDelete?: {
			deletedCustomerId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation CustomerDelete($input: CustomerDeleteInput!) {
				customerDelete(input: $input) {
					deletedCustomerId
					userErrors { field message }
				}
			}
		`,
		variables: { input: { id: input.id } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.delete",
			resourceType: "shoptify_customer",
			resourceId: input.id,
		},
	});
	rejectUserErrors(data.customerDelete?.userErrors, "Could not delete the customer");
	return Boolean(data.customerDelete?.deletedCustomerId);
}

export interface AddressInput {
	storeId: string;
	customerId: string;
	addressId?: string | null;
	firstName?: string | null;
	lastName?: string | null;
	company?: string | null;
	address1?: string | null;
	address2?: string | null;
	city?: string | null;
	provinceCode?: string | null;
	countryCode?: string | null;
	zip?: string | null;
	phone?: string | null;
	setAsDefault?: boolean | null;
}

function addressPayload(input: AddressInput): Record<string, unknown> {
	const payload: Record<string, unknown> = {};
	for (const key of [
		"firstName",
		"lastName",
		"company",
		"address1",
		"address2",
		"city",
		"provinceCode",
		"countryCode",
		"zip",
		"phone",
	] as const) {
		if (input[key] !== undefined) payload[key] = input[key];
	}
	return payload;
}

export async function createStoreCustomerAddress(
	ctx: ViewerContext,
	input: AddressInput,
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	const data = await adminWrite<{
		customerAddressCreate?: {
			address?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation AddressCreate(
				$customerId: ID!
				$address: MailingAddressInput!
				$setAsDefault: Boolean
			) {
				customerAddressCreate(
					customerId: $customerId
					address: $address
					setAsDefault: $setAsDefault
				) {
					address { id }
					userErrors { field message }
				}
			}
		`,
		variables: {
			customerId: input.customerId,
			address: addressPayload(input),
			setAsDefault: input.setAsDefault ?? false,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.address.create",
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
		},
	});
	rejectUserErrors(
		data.customerAddressCreate?.userErrors,
		"Could not add the address",
	);
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerId,
	);
}

export async function updateStoreCustomerAddress(
	ctx: ViewerContext,
	input: AddressInput,
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	if (!input.addressId) {
		throw new DomainError("VALIDATION_FAILED", "An address id is required.");
	}
	const data = await adminWrite<{
		customerAddressUpdate?: {
			address?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation AddressUpdate(
				$customerId: ID!
				$addressId: ID!
				$address: MailingAddressInput!
				$setAsDefault: Boolean
			) {
				customerAddressUpdate(
					customerId: $customerId
					addressId: $addressId
					address: $address
					setAsDefault: $setAsDefault
				) {
					address { id }
					userErrors { field message }
				}
			}
		`,
		variables: {
			customerId: input.customerId,
			addressId: input.addressId,
			address: addressPayload(input),
			setAsDefault: input.setAsDefault ?? false,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.address.update",
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
		},
	});
	rejectUserErrors(
		data.customerAddressUpdate?.userErrors,
		"Could not update the address",
	);
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerId,
	);
}

export async function deleteStoreCustomerAddress(
	ctx: ViewerContext,
	input: { storeId: string; customerId: string; addressId: string },
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	const data = await adminWrite<{
		customerAddressDelete?: {
			deletedAddressId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation AddressDelete($customerId: ID!, $addressId: ID!) {
				customerAddressDelete(customerId: $customerId, addressId: $addressId) {
					deletedAddressId
					userErrors { field message }
				}
			}
		`,
		variables: { customerId: input.customerId, addressId: input.addressId },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.address.delete",
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
		},
	});
	rejectUserErrors(
		data.customerAddressDelete?.userErrors,
		"Could not delete the address",
	);
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerId,
	);
}

export async function setDefaultStoreCustomerAddress(
	ctx: ViewerContext,
	input: { storeId: string; customerId: string; addressId: string },
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	const data = await adminWrite<{
		customerUpdateDefaultAddress?: {
			customer?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation DefaultAddress($customerId: ID!, $addressId: ID!) {
				customerUpdateDefaultAddress(customerId: $customerId, addressId: $addressId) {
					customer { id }
					userErrors { field message }
				}
			}
		`,
		variables: { customerId: input.customerId, addressId: input.addressId },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.address.default",
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
		},
	});
	rejectUserErrors(
		data.customerUpdateDefaultAddress?.userErrors,
		"Could not set the default address",
	);
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerId,
	);
}

export type ConsentChannel = "EMAIL" | "SMS" | "WHATSAPP";

export async function updateStoreCustomerConsent(
	ctx: ViewerContext,
	input: {
		storeId: string;
		customerId: string;
		channel: ConsentChannel;
		state: string;
		optInLevel?: string | null;
	},
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	const state = input.state.toUpperCase();
	const consent: Record<string, unknown> = { marketingState: state };
	if (input.optInLevel) consent.marketingOptInLevel = input.optInLevel.toUpperCase();
	const definitions = {
		EMAIL: {
			document: /* GraphQL */ `
				mutation EmailConsent($input: CustomerEmailMarketingConsentUpdateInput!) {
					customerEmailMarketingConsentUpdate(input: $input) {
						customer { id }
						userErrors { field message }
					}
				}
			`,
			variables: {
				input: {
					customerId: input.customerId,
					emailMarketingConsent: consent,
				},
			},
			action: "shoptify.customer.consent.email",
		},
		SMS: {
			document: /* GraphQL */ `
				mutation SmsConsent($input: CustomerSmsMarketingConsentUpdateInput!) {
					customerSmsMarketingConsentUpdate(input: $input) {
						customer { id }
						userErrors { field message }
					}
				}
			`,
			variables: {
				input: { customerId: input.customerId, smsMarketingConsent: consent },
			},
			action: "shoptify.customer.consent.sms",
		},
		WHATSAPP: {
			document: /* GraphQL */ `
				mutation WhatsAppConsent(
					$input: CustomerWhatsAppMarketingConsentUpdateInput!
				) {
					customerWhatsAppMarketingConsentUpdate(input: $input) {
						customer { id }
						userErrors { field message }
					}
				}
			`,
			variables: {
				input: {
					customerId: input.customerId,
					whatsAppMarketingConsent: {
						state,
						optInLevel: input.optInLevel
							? input.optInLevel.toUpperCase()
							: null,
					},
				},
			},
			action: "shoptify.customer.consent.whatsapp",
		},
	} as const;
	const definition = definitions[input.channel];
	const data = await adminWrite<Record<string, CustomerPayload>>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: definition.document,
		variables: definition.variables,
		fetchImpl: deps.fetchImpl,
		audit: {
			action: definition.action,
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
			newData: { channel: input.channel, state },
		},
	});
	const payload = Object.values(data)[0];
	rejectUserErrors(payload?.userErrors, "Could not update the subscription");
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerId,
	);
}

export async function updateStoreCustomerTax(
	ctx: ViewerContext,
	input: {
		storeId: string;
		customerId: string;
		taxExempt?: boolean | null;
		addExemptions?: string[];
		removeExemptions?: string[];
	},
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	if (input.taxExempt !== undefined && input.taxExempt !== null) {
		const data = await adminWrite<{ customerUpdate?: CustomerPayload }>(ctx, {
			storeId: input.storeId,
			group: "CUSTOMERS",
			area: "customers",
			document: CUSTOMER_UPDATE,
			variables: {
				input: { id: input.customerId, taxExempt: input.taxExempt },
			},
			fetchImpl: deps.fetchImpl,
			audit: {
				action: "shoptify.customer.tax",
				resourceType: "shoptify_customer",
				resourceId: input.customerId,
				newData: { taxExempt: input.taxExempt },
			},
		});
		rejectUserErrors(data.customerUpdate?.userErrors, "Could not update tax settings");
	}
	if (input.removeExemptions?.length) {
		const data = await adminWrite<{
			customerRemoveTaxExemptions?: CustomerPayload;
		}>(ctx, {
			storeId: input.storeId,
			group: "CUSTOMERS",
			area: "customers",
			document: /* GraphQL */ `
				mutation RemoveExemptions($customerId: ID!, $taxExemptions: [TaxExemption!]!) {
					customerRemoveTaxExemptions(
						customerId: $customerId
						taxExemptions: $taxExemptions
					) {
						customer { id }
						userErrors { field message }
					}
				}
			`,
			variables: {
				customerId: input.customerId,
				taxExemptions: input.removeExemptions,
			},
			fetchImpl: deps.fetchImpl,
			audit: {
				action: "shoptify.customer.tax",
				resourceType: "shoptify_customer",
				resourceId: input.customerId,
				newData: { removed: input.removeExemptions },
			},
		});
		rejectUserErrors(
			data.customerRemoveTaxExemptions?.userErrors,
			"Could not remove tax exemptions",
		);
	}
	if (input.addExemptions?.length) {
		const data = await adminWrite<{ customerAddTaxExemptions?: CustomerPayload }>(
			ctx,
			{
				storeId: input.storeId,
				group: "CUSTOMERS",
				area: "customers",
				document: /* GraphQL */ `
					mutation AddExemptions($customerId: ID!, $taxExemptions: [TaxExemption!]!) {
						customerAddTaxExemptions(
							customerId: $customerId
							taxExemptions: $taxExemptions
						) {
							customer { id }
							userErrors { field message }
						}
					}
				`,
				variables: {
					customerId: input.customerId,
					taxExemptions: input.addExemptions,
				},
				fetchImpl: deps.fetchImpl,
				audit: {
					action: "shoptify.customer.tax",
					resourceType: "shoptify_customer",
					resourceId: input.customerId,
					newData: { added: input.addExemptions },
				},
			},
		);
		rejectUserErrors(
			data.customerAddTaxExemptions?.userErrors,
			"Could not add tax exemptions",
		);
	}
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerId,
	);
}

export async function adjustStoreCredit(
	ctx: ViewerContext,
	input: {
		storeId: string;
		customerId: string;
		accountId: string;
		direction: "CREDIT" | "DEBIT";
		/** Minor units in the account currency. */
		amount: number;
		currency: string;
		note?: string | null;
		expiresAt?: string | null;
		notify?: boolean | null;
	},
	deps: WriteDeps = {},
): Promise<StoreCustomerDetail> {
	if (!Number.isFinite(input.amount) || input.amount <= 0) {
		throw new DomainError("VALIDATION_FAILED", "The amount must be greater than zero.");
	}
	const money = {
		amount: (input.amount / 100).toFixed(2),
		currencyCode: input.currency,
	};
	const isCredit = input.direction === "CREDIT";
	const document = isCredit
		? /* GraphQL */ `
				mutation Credit($id: ID!, $input: StoreCreditAccountCreditInput!) {
					storeCreditAccountCredit(id: $id, creditInput: $input) {
						storeCreditAccountTransaction { id }
						userErrors { field message }
					}
				}
			`
		: /* GraphQL */ `
				mutation Debit($id: ID!, $input: StoreCreditAccountDebitInput!) {
					storeCreditAccountDebit(id: $id, debitInput: $input) {
						storeCreditAccountTransaction { id }
						userErrors { field message }
					}
				}
			`;
	const variables = isCredit
		? {
				id: input.accountId,
				input: {
					creditAmount: money,
					expiresAt: input.expiresAt ?? null,
					notify: input.notify ?? null,
				},
			}
		: { id: input.accountId, input: { debitAmount: money } };

	const data = await adminWrite<
		Record<string, { userErrors?: ShopifyUserError[] } | null | undefined>
	>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document,
		variables,
		fetchImpl: deps.fetchImpl,
		audit: {
			action: `shoptify.customer.store-credit.${isCredit ? "credit" : "debit"}`,
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
			newData: { amount: input.amount, currency: input.currency },
		},
	});
	const payload = Object.values(data)[0];
	rejectUserErrors(payload?.userErrors, "Could not adjust store credit");
	return getStoreCustomer(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		input.storeId,
		input.customerId,
	);
}

export async function mergeStoreCustomers(
	ctx: ViewerContext,
	input: {
		storeId: string;
		mergeId: string;
		keepId: string;
		keepFirstNameFrom?: string | null;
		keepLastNameFrom?: string | null;
		keepEmailFrom?: string | null;
		keepPhoneFrom?: string | null;
		keepAddressFrom?: string | null;
		note?: string | null;
		tags?: string[] | null;
	},
	deps: WriteDeps = {},
): Promise<string> {
	const data = await adminWrite<{
		customerMerge?: {
			resultingCustomerId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation Merge(
				$customerOneId: ID!
				$customerTwoId: ID!
				$overrideFields: CustomerMergeOverrideFields
			) {
				customerMerge(
					customerOneId: $customerOneId
					customerTwoId: $customerTwoId
					overrideFields: $overrideFields
				) {
					resultingCustomerId
					userErrors { field message }
				}
			}
		`,
		variables: {
			customerOneId: input.keepId,
			customerTwoId: input.mergeId,
			overrideFields: {
				customerIdOfFirstNameToKeep: input.keepFirstNameFrom ?? null,
				customerIdOfLastNameToKeep: input.keepLastNameFrom ?? null,
				customerIdOfEmailToKeep: input.keepEmailFrom ?? null,
				customerIdOfPhoneNumberToKeep: input.keepPhoneFrom ?? null,
				customerIdOfDefaultAddressToKeep: input.keepAddressFrom ?? null,
				note: input.note ?? null,
				tags: input.tags ? input.tags.join(",") : null,
			},
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.merge",
			resourceType: "shoptify_customer",
			resourceId: input.keepId,
			newData: { merged: input.mergeId },
		},
	});
	rejectUserErrors(data.customerMerge?.userErrors, "Could not merge the customers");
	const resulting = data.customerMerge?.resultingCustomerId;
	if (!resulting) {
		throw new DomainError("VALIDATION_FAILED", "Could not merge the customers.");
	}
	return resulting;
}

export async function sendStoreCustomerInvite(
	ctx: ViewerContext,
	input: { storeId: string; customerId: string; email?: string | null },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		customerSendAccountInviteEmail?: {
			customer?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation Invite($customerId: ID!, $email: String) {
				customerSendAccountInviteEmail(customerId: $customerId, email: $email) {
					customer { id }
					userErrors { field message }
				}
			}
		`,
		variables: {
			customerId: input.customerId,
			email: input.email ?? null,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.invite",
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
		},
	});
	rejectUserErrors(
		data.customerSendAccountInviteEmail?.userErrors,
		"Could not send the invite",
	);
	return true;
}

export async function customerActivationUrl(
	pushTx: ViewerContext,
	input: { storeId: string; customerId: string },
	deps: WriteDeps = {},
): Promise<string> {
	const data = await adminWrite<{
		customerGenerateAccountActivationUrl?: {
			accountActivationUrl?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(pushTx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: /* GraphQL */ `
			mutation Activation($customerId: ID!) {
				customerGenerateAccountActivationUrl(customerId: $customerId) {
					accountActivationUrl
					userErrors { field message }
				}
			}
		`,
		variables: { customerId: input.customerId },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.activation-url",
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
		},
	});
	rejectUserErrors(
		data.customerGenerateAccountActivationUrl?.userErrors,
		"Could not create the activation link",
	);
	const url = data.customerGenerateAccountActivationUrl?.accountActivationUrl;
	if (!url) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Could not create the activation link.",
		);
	}
	return url;
}

export async function requestStoreCustomerErasure(
	pushTx: ViewerContext,
	input: { storeId: string; customerId: string; cancel?: boolean | null },
	deps: WriteDeps = {},
): Promise<boolean> {
	const cancel = input.cancel ?? false;
	const document = cancel
		? /* GraphQL */ `
				mutation CancelErasure($customerId: ID!) {
					customerCancelDataErasure(customerId: $customerId) {
						customer { id }
						userErrors { field message }
					}
				}
			`
		: /* GraphQL */ `
				mutation RequestErasure($customerId: ID!) {
					customerRequestDataErasure(customerId: $customerId) {
						customer { id }
						userErrors { field message }
					}
				}
			`;
	const data = await adminWrite<
		Record<string, { userErrors?: ShopifyUserError[] } | null | undefined>
	>(pushTx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document,
		variables: { customerId: input.customerId },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: cancel
				? "shoptify.customer.erasure.cancel"
				: "shoptify.customer.erasure.request",
			resourceType: "shoptify_customer",
			resourceId: input.customerId,
		},
	});
	const payload = Object.values(data)[0];
	rejectUserErrors(payload?.userErrors, "Could not update the erasure request");
	return true;
}

/* ------------------------------------------------------------------ */
/* Bulk actions                                                        */
/* ------------------------------------------------------------------ */

export type CustomerBulkAction =
	| "ADD_TAGS"
	| "REMOVE_TAGS"
	| "SUBSCRIBE_EMAIL"
	| "UNSUBSCRIBE_EMAIL"
	| "DELETE";

export interface BulkResult {
	customerId: string;
	ok: boolean;
	message: string | null;
}

export async function bulkStoreCustomers(
	ctx: ViewerContext,
	input: {
		storeId: string;
		customerIds: string[];
		action: CustomerBulkAction;
		tags?: string[] | null;
		marketingState?: string | null;
	},
	deps: WriteDeps = {},
): Promise<BulkResult[]> {
	const results: BulkResult[] = [];
	for (const customerId of input.customerIds) {
		try {
			switch (input.action) {
				case "DELETE": {
					await deleteStoreCustomer(
						ctx,
						{ storeId: input.storeId, id: customerId },
						deps,
					);
					break;
				}
				case "SUBSCRIBE_EMAIL":
				case "UNSUBSCRIBE_EMAIL": {
					await updateStoreCustomerConsent(
						ctx,
						{
							storeId: input.storeId,
							customerId,
							channel: "EMAIL",
							state:
								input.action === "SUBSCRIBE_EMAIL"
									? (input.marketingState ?? "SUBSCRIBED")
									: "UNSUBSCRIBED",
						},
						deps,
					);
					break;
				}
				default: {
					const customer = await getStoreCustomer(
						{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
						input.storeId,
						customerId,
					);
					const tags = new Set(customer.tags);
					for (const tag of input.tags ?? []) {
						if (input.action === "ADD_TAGS") tags.add(tag);
						else tags.delete(tag);
					}
					await updateStoreCustomer(
						ctx,
						{
							storeId: input.storeId,
							id: customerId,
							tags: [...tags],
						},
						deps,
					);
				}
			}
			results.push({ customerId, ok: true, message: null });
		} catch (cause) {
			results.push({
				customerId,
				ok: false,
				message: (cause as Error).message,
			});
		}
	}
	return results;
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

export const CUSTOMER_IMPORT_MAX_ROWS = 2000;

export interface CustomerImportRow {
	line: number;
	input: Record<string, unknown>;
}

function headerIndex(header: string[]): Map<string, number> {
	const map = new Map<string, number>();
	header.forEach((cell, index) => {
		map.set(cell.trim().toLowerCase(), index);
	});
	return map;
}

/** Parse the customer CSV into bulk-mutation inputs. */
export function parseCustomerImport(csv: string): {
	rows: CustomerImportRow[];
	problems: { line: number; message: string }[];
} {
	const table = parseCsv(csv).filter((row) =>
		row.some((cell) => cell.trim() !== ""),
	);
	if (table.length === 0) return { rows: [], problems: [] };
	const header = headerIndex(table[0]);
	const rows: CustomerImportRow[] = [];
	const problems: { line: number; message: string }[] = [];
	for (let index = 1; index < table.length; index += 1) {
		const line = index + 1;
		if (rows.length >= CUSTOMER_IMPORT_MAX_ROWS) {
			problems.push({
				line,
				message: `The file has more than ${CUSTOMER_IMPORT_MAX_ROWS} rows. Split it and retry.`,
			});
			break;
		}
		const cell = (name: string) => {
			const position = header.get(name);
			return position === undefined ? "" : (table[index][position] ?? "").trim();
		};
		const email = cell("email");
		const phone = cell("phone");
		if (!email && !phone) {
			problems.push({
				line,
				message: "A row needs an email or a phone number.",
			});
			continue;
		}
		const input: Record<string, unknown> = {};
		if (email) input.email = email;
		if (phone) input.phone = phone;
		const firstName = cell("first_name");
		if (firstName) input.firstName = firstName;
		const lastName = cell("last_name");
		if (lastName) input.lastName = lastName;
		const locale = cell("locale");
		if (locale) input.locale = locale;
		const note = cell("note");
		if (note) input.note = note;
		const tags = cell("tags");
		if (tags)
			input.tags = tags
				.split("|")
				.map((tag) => tag.trim())
				.filter(Boolean)
				.join(",");
		const taxExempt = cell("tax_exempt").toLowerCase();
		if (taxExempt === "true" || taxExempt === "false")
			input.taxExempt = taxExempt === "true";
		const emailState = cell("email_marketing_state").toUpperCase();
		if (emailState)
			input.emailMarketingConsent = { marketingState: emailState };
		const smsState = cell("sms_marketing_state").toUpperCase();
		if (smsState)
			input.smsMarketingConsent = { marketingState: smsState };
		rows.push({ line, input });
	}
	return { rows, problems };
}

const STAGED_UPLOADS_CREATE = /* GraphQL */ `
	mutation StagedUploadsCreate($input: [StagedUploadInput!]!) {
		stagedUploadsCreate(input: $input) {
			stagedTargets { url parameters { name value } }
			userErrors { field message }
		}
	}
`;

const BULK_RUN = /* GraphQL */ `
	mutation BulkRun($mutation: String!, $path: String!) {
		bulkOperationRunMutation(mutation: $mutation, stagedUploadPath: $path) {
			bulkOperation { id status }
			userErrors { field message }
		}
	}
`;

const BULK_STATUS = /* GraphQL */ `
	query BulkStatus($id: ID!) {
		bulkOperation(id: $id) {
			id
			status
			errorCode
			objectCount
			url
		}
	}
`;

const IMPORT_MUTATION = /* GraphQL */ `
	mutation CustomerCreate($input: CustomerInput!) {
		customerCreate(input: $input) {
			customer { id }
			userErrors { field message }
		}
	}
`;

export async function startStoreCustomerImport(
	ctx: ViewerContext,
	input: { storeId: string; csv: string },
	deps: WriteDeps = {},
): Promise<{ operationId: string; rows: number; problems: { line: number; message: string }[] }> {
	const parsed = parseCustomerImport(input.csv);
	if (parsed.rows.length === 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			parsed.problems[0]?.message ?? "The file has no customer rows.",
		);
	}

	const staged = await adminWrite<{
		stagedUploadsCreate?: {
			stagedTargets?: {
				url: string;
				parameters: { name: string; value: string }[];
			}[];
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "CUSTOMERS",
		area: "customers",
		document: STAGED_UPLOADS_CREATE,
		variables: {
			input: [
				{
					resource: "BULK_MUTATION_VARIABLES",
					filename: "customers.jsonl",
					mimeType: "text/jsonl",
					httpMethod: "POST",
				},
			],
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.customer.import.upload",
			resourceType: "shoptify_store",
			resourceId: input.storeId,
		},
	});
	rejectUserErrors(
		staged.stagedUploadsCreate?.userErrors,
		"Could not prepare the import",
	);
	const target = staged.stagedUploadsCreate?.stagedTargets?.[0];
	if (!target) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify did not return an upload target for the import.",
		);
	}

	const body = new FormData();
	for (const parameter of target.parameters) {
		body.append(parameter.name, parameter.value);
	}
	const jsonl = parsed.rows
		.map((row) => JSON.stringify({ input: row.input }))
		.join("\n");
	body.append("file", new Blob([jsonl], { type: "text/jsonl" }), "customers.jsonl");
	const transport = deps.fetchImpl ?? fetch;
	const upload = await transport(target.url, { method: "POST", body });
	if (!upload.ok) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Shopify refused the import upload (HTTP ${upload.status}).`,
		);
	}

	let run: {
		bulkOperationRunMutation?: {
			bulkOperation?: { id: string; status: string } | null;
			userErrors?: ShopifyUserError[];
		};
	};
	try {
		run = await adminWrite<typeof run>(ctx, {
			storeId: input.storeId,
			group: "CUSTOMERS",
			area: "customers",
			document: BULK_RUN,
			variables: {
				mutation: IMPORT_MUTATION,
				path:
					target.parameters.find((parameter) => parameter.name === "key")
						?.value ?? target.url,
			},
			fetchImpl: deps.fetchImpl,
			audit: {
				action: "shoptify.customer.import",
				resourceType: "shoptify_store",
				resourceId: input.storeId,
				newData: { rows: parsed.rows.length },
			},
		});
	} catch (cause) {
		if (/bulkOperationRunMutation|bulk mutations?/i.test((cause as Error).message)) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"Shopify denied the bulk import. Enable Bulk mutations for the app in the Dev Dashboard (Apps → Settings → Access requests), then retry.",
			);
		}
		throw cause;
	}
	rejectUserErrors(
		run.bulkOperationRunMutation?.userErrors,
		"Could not start the import",
	);
	const operation = run.bulkOperationRunMutation?.bulkOperation;
	if (!operation) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify did not start the import operation.",
		);
	}
	return {
		operationId: operation.id,
		rows: parsed.rows.length,
		problems: parsed.problems,
	};
}

export interface CustomerImportStatus {
	id: string;
	status: string;
	errorCode: string | null;
	objectCount: number;
	succeeded: number | null;
	failed: { line: number; message: string }[];
}

export async function storeCustomerImportStatus(
	ctx: ViewerContext,
	input: { storeId: string; operationId: string },
	deps: WriteDeps = {},
): Promise<CustomerImportStatus> {
	const data = await adminRead<{
		bulkOperation?: {
			id: string;
			status: string;
			errorCode?: string | null;
			objectCount?: number;
			url?: string | null;
		} | null;
	}>(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{
			storeId: input.storeId,
			group: "CUSTOMERS",
			area: "customers",
			key: `customer-bulk:${input.operationId}`,
			document: BULK_STATUS,
			variables: { id: input.operationId },
		},
	);
	const operation = data.bulkOperation;
	if (!operation) {
		throw new DomainError("NOT_FOUND", "Import operation not found.");
	}
	const status: CustomerImportStatus = {
		id: operation.id,
		status: operation.status,
		errorCode: operation.errorCode ?? null,
		objectCount: operation.objectCount ?? 0,
		succeeded: null,
		failed: [],
	};
	if (operation.url && operation.status === "COMPLETED") {
		const transport = deps.fetchImpl ?? fetch;
		const result = await transport(operation.url);
		if (result.ok) {
			const text = await result.text();
			let succeeded = 0;
			for (const line of text.split("\n")) {
				if (line.trim() === "") continue;
				try {
					const row = JSON.parse(line) as {
						data?: { customerCreate?: { userErrors?: ShopifyUserError[] } };
						errors?: { message?: string }[];
					};
					const errors = row.data?.customerCreate?.userErrors ?? [];
					if (row.errors?.length) {
						status.failed.push({
							line: status.failed.length + 2,
							message: row.errors[0]?.message ?? "Shopify rejected the row.",
						});
					} else if (errors.length > 0) {
						status.failed.push({
							line: status.failed.length + 2,
							message: errors.map((error) => error.message).join("; "),
						});
					} else {
						succeeded += 1;
					}
				} catch {
					status.failed.push({
						line: status.failed.length + 2,
						message: "The result line could not be parsed.",
					});
				}
			}
			status.succeeded = succeeded;
		}
	}
	return status;
}

export { MAX_PAGE_SIZE as CUSTOMER_MAX_PAGE_SIZE };
