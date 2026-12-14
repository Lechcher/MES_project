/**
 * Discount management at admin parity.
 *
 * Shopify owns the discount lifecycle. Reads are live (briefly cached by
 * `adminRead`) and writes go through `adminWrite`, which audits them. The
 * module normalizes the eight shopper-facing discount variants — code and
 * automatic × amount off products, amount off order, Buy X get Y, free
 * shipping — plus app-owned discounts (read-only) into one record, and maps a
 * single draft back onto the matching create/update mutation.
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
import { toMinorUnits } from "./shapes";

interface PageInfo {
	hasNextPage?: boolean;
	endCursor?: string | null;
}

export interface ShopifyPage<T> {
	nodes: T[];
	hasNextPage: boolean;
	endCursor: string | null;
}

export type DiscountMethod = "CODE" | "AUTOMATIC";
export type DiscountType =
	| "AMOUNT_OFF_PRODUCTS"
	| "AMOUNT_OFF_ORDER"
	| "BUY_X_GET_Y"
	| "FREE_SHIPPING";
export type DiscountClass = "PRODUCT" | "ORDER" | "SHIPPING";
export type DiscountSource = "SHOPIFY" | "APP";
export type DiscountKind =
	| "CODE_BASIC"
	| "AUTOMATIC_BASIC"
	| "CODE_FREE_SHIPPING"
	| "AUTOMATIC_FREE_SHIPPING"
	| "CODE_BXGY"
	| "AUTOMATIC_BXGY";
export type DiscountView = "ALL" | "ACTIVE" | "SCHEDULED" | "EXPIRED";
export type DiscountSortKey =
	| "TITLE"
	| "STARTS_AT"
	| "ENDS_AT"
	| "CREATED_AT"
	| "UPDATED_AT"
	| "USED";
export type DiscountBulkAction = "ACTIVATE" | "DEACTIVATE" | "DELETE";
export type DiscountTagMode = "ADD" | "REMOVE";

export interface DiscountRef {
	id: string;
	title: string;
}

export interface DiscountEligibility {
	all: boolean;
	markets: DiscountRef[];
	customerSegments: DiscountRef[];
	customers: DiscountRef[];
}

export interface DiscountMinimum {
	kind: "NONE" | "AMOUNT" | "QUANTITY";
	amount: number | null;
	currency: string | null;
	quantity: number | null;
}

export interface DiscountCombinations {
	productDiscounts: boolean;
	orderDiscounts: boolean;
	shippingDiscounts: boolean;
}

export interface DiscountItemsSelection {
	all: boolean;
	products: DiscountRef[];
	variants: DiscountRef[];
	collections: DiscountRef[];
}

export interface DiscountCodeInfo {
	id: string;
	code: string;
	usageCount: number;
	createdAt: string | null;
}

export interface DiscountShareableUrl {
	url: string;
	targetType: string;
	title: string | null;
}

export interface DiscountCustomerBuys {
	quantity: number | null;
	amount: number | null;
	oneTimePurchase: boolean;
	subscription: boolean;
	items: DiscountItemsSelection | null;
}

export interface DiscountDestination {
	all: boolean;
	countries: string[];
}

export interface DiscountShape {
	id: string;
	kind: DiscountKind;
	method: DiscountMethod;
	type: DiscountType;
	class: DiscountClass | null;
	source: DiscountSource;
	readOnly: boolean;
	readOnlyReason: string | null;
	title: string;
	status: string;
	startsAt: string | null;
	endsAt: string | null;
	createdAt: string | null;
	summary: string | null;
	code: string | null;
	codeCount: number | null;
	codes: DiscountCodeInfo[];
	getQuantity: number | null;
	percentage: number | null;
	amount: number | null;
	currency: string | null;
	appliesOnEachItem: boolean;
	usageLimit: number | null;
	usageCount: number;
	appliesOncePerCustomer: boolean;
	usesPerOrderLimit: number | null;
	minimum: DiscountMinimum;
	eligibility: DiscountEligibility;
	combinations: DiscountCombinations;
	items: DiscountItemsSelection | null;
	customerBuys: DiscountCustomerBuys | null;
	tags: string[];
	performance: { used: number; totalSales: number; currency: string | null };
	destination: DiscountDestination | null;
	maximumShippingPrice: number | null;
	appliesOnOneTimePurchase: boolean;
	appliesOnSubscription: boolean;
	shareableUrls: DiscountShareableUrl[];
}

/* ------------------------------------------------------------------ */
/* Read fragments                                                      */
/* ------------------------------------------------------------------ */

const CONTEXT = /* GraphQL */ `
	context {
		__typename
		... on DiscountBuyerSelectionAll { all }
		... on DiscountCustomerSegments { segments { id name } }
		... on DiscountCustomers { customers { id displayName } }
		... on DiscountMarkets { markets(first: 50) { nodes { id name } } }
	}
`;

const COMBINES = /* GraphQL */ `
	combinesWith { productDiscounts orderDiscounts shippingDiscounts }
`;

const BASE_FIELDS = /* GraphQL */ `
	title
	status
	startsAt
	endsAt
	createdAt
	tags
	discountClasses
	asyncUsageCount
	${COMBINES}
	${CONTEXT}
`;

const BASIC_ROW = /* GraphQL */ `
	... on DiscountCodeBasic {
		${BASE_FIELDS}
		summary
		usageLimit
		appliesOncePerCustomer
		codesCount { count }
		customerGets {
			value {
				... on DiscountPercentage { percentage }
				... on DiscountAmount { amount { amount currencyCode } appliesOnEachItem }
			}
		}
	}
	... on DiscountAutomaticBasic {
		${BASE_FIELDS}
		summary
		customerGets {
			value {
				... on DiscountPercentage { percentage }
				... on DiscountAmount { amount { amount currencyCode } appliesOnEachItem }
			}
		}
	}
`;

const BXGY_ROW = /* GraphQL */ `
	... on DiscountCodeBxgy {
		${BASE_FIELDS}
		summary
		usageLimit
		usesPerOrderLimit
		appliesOncePerCustomer
		codesCount { count }
	}
	... on DiscountAutomaticBxgy {
		${BASE_FIELDS}
		summary
		usesPerOrderLimit
	}
`;

const FREE_SHIPPING_ROW = /* GraphQL */ `
	... on DiscountCodeFreeShipping {
		${BASE_FIELDS}
		summary
		usageLimit
		appliesOncePerCustomer
		codesCount { count }
		destinationSelection {
			__typename
			... on DiscountCountries { countries }
			... on DiscountCountryAll { allCountries }
		}
		maximumShippingPrice { amount currencyCode }
		appliesOnOneTimePurchase
		appliesOnSubscription
	}
	... on DiscountAutomaticFreeShipping {
		${BASE_FIELDS}
		summary
		destinationSelection {
			__typename
			... on DiscountCountries { countries }
			... on DiscountCountryAll { allCountries }
		}
		maximumShippingPrice { amount currencyCode }
		appliesOnOneTimePurchase
		appliesOnSubscription
	}
`;

const APP_ROW = /* GraphQL */ `
	... on DiscountCodeApp {
		${BASE_FIELDS}
		usageLimit
		appliesOncePerCustomer
		codesCount { count }
		appliesOnOneTimePurchase
		appliesOnSubscription
	}
	... on DiscountAutomaticApp {
		${BASE_FIELDS}
		appliesOnOneTimePurchase
		appliesOnSubscription
	}
`;

const ROW_FRAGMENTS = /* GraphQL */ `
	${BASIC_ROW}
	${BXGY_ROW}
	${FREE_SHIPPING_ROW}
	${APP_ROW}
`;

const ITEMS = /* GraphQL */ `
	items {
		__typename
		... on AllDiscountItems { allItems }
		... on DiscountProducts {
			products(first: 50) { nodes { id title } }
			productVariants(first: 50) { nodes { id title sku } }
		}
		... on DiscountCollections {
			collections(first: 50) { nodes { id title } }
		}
	}
`;

const MINIMUM = /* GraphQL */ `
	minimumRequirement {
		__typename
		... on DiscountMinimumQuantity { greaterThanOrEqualToQuantity }
		... on DiscountMinimumSubtotal {
			greaterThanOrEqualToSubtotal { amount currencyCode }
		}
	}
`;

const GETS_VALUE = /* GraphQL */ `
	value {
		__typename
		... on DiscountPercentage { percentage }
		... on DiscountAmount { amount { amount currencyCode } appliesOnEachItem }
		... on DiscountOnQuantity {
			quantity { quantity }
			effect {
				__typename
				... on DiscountPercentage { percentage }
				... on DiscountAmount { amount { amount currencyCode } }
			}
		}
	}
`;

const CODES = /* GraphQL */ `
	codes(first: 50, reverse: true) {
		nodes { id code asyncUsageCount createdAt }
		pageInfo { hasNextPage endCursor }
	}
	codesCount { count }
`;

const DETAIL_EXTRA = /* GraphQL */ `
	... on DiscountCodeBasic {
		${MINIMUM}
		customerGets { appliesOnOneTimePurchase appliesOnSubscription ${ITEMS} ${GETS_VALUE} }
		${CODES}
		totalSales { amount currencyCode }
		shareableUrls { url targetType title }
	}
	... on DiscountAutomaticBasic {
		${MINIMUM}
		customerGets { appliesOnOneTimePurchase appliesOnSubscription ${ITEMS} ${GETS_VALUE} }
	}
	... on DiscountCodeBxgy {
		customerBuys {
			isOneTimePurchase
			isSubscription
			${ITEMS}
			value {
				__typename
				... on DiscountQuantity { quantity }
				... on DiscountPurchaseAmount { amount }
			}
		}
		customerGets { ${ITEMS} ${GETS_VALUE} }
		${CODES}
		totalSales { amount currencyCode }
		shareableUrls { url targetType title }
	}
	... on DiscountAutomaticBxgy {
		customerBuys {
			isOneTimePurchase
			isSubscription
			${ITEMS}
			value {
				__typename
				... on DiscountQuantity { quantity }
				... on DiscountPurchaseAmount { amount }
			}
		}
		customerGets { ${ITEMS} ${GETS_VALUE} }
	}
	... on DiscountCodeFreeShipping {
		${MINIMUM}
		${CODES}
		totalSales { amount currencyCode }
		shareableUrls { url targetType title }
	}
	... on DiscountAutomaticFreeShipping {
		${MINIMUM}
		totalSales { amount currencyCode }
	}
	... on DiscountCodeApp {
		${CODES}
		totalSales { amount currencyCode }
		shareableUrls { url targetType title }
	}
	... on DiscountAutomaticApp {
		context { __typename }
	}
`;

const LIST = /* GraphQL */ `
	query Discounts(
		$first: Int!
		$after: String
		$query: String
		$sortKey: DiscountSortKeys
		$reverse: Boolean
	) {
		discountNodes(
			first: $first
			after: $after
			query: $query
			sortKey: $sortKey
			reverse: $reverse
		) {
			nodes {
				id
				discount {
					__typename
					${ROW_FRAGMENTS}
				}
			}
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const COUNT = /* GraphQL */ `
	query DiscountCount($query: String) {
		discountNodesCount(query: $query) { count precision }
	}
`;

const ONE = /* GraphQL */ `
	query DiscountNode($id: ID!) {
		discountNode(id: $id) {
			id
			discount {
				__typename
				${ROW_FRAGMENTS}
				${DETAIL_EXTRA}
			}
		}
	}
`;

/* ------------------------------------------------------------------ */
/* Raw mapping                                                         */
/* ------------------------------------------------------------------ */

interface RawRef {
	id: string;
	title?: string | null;
	name?: string | null;
	displayName?: string | null;
}

interface RawValue {
	__typename?: string;
	percentage?: number | null;
	amount?: { amount?: string | null; currencyCode?: string | null } | null;
	appliesOnEachItem?: boolean | null;
	quantity?: { quantity?: string | number | null } | null;
	effect?: RawValue | null;
}

interface RawItems {
	__typename?: string;
	allItems?: boolean | null;
	products?: { nodes?: { id: string; title?: string | null }[] } | null;
	productVariants?: { nodes?: { id: string; title?: string | null }[] } | null;
	collections?: { nodes?: { id: string; title?: string | null }[] } | null;
}

interface RawContext {
	__typename?: string;
	all?: string | null;
	segments?: RawRef[] | null;
	customers?: RawRef[] | null;
	markets?: { nodes?: RawRef[] } | null;
}

interface RawDiscount {
	__typename?: string;
	title?: string | null;
	status?: string | null;
	startsAt?: string | null;
	endsAt?: string | null;
	createdAt?: string | null;
	summary?: string | null;
	tags?: string[] | null;
	discountClasses?: string[] | null;
	asyncUsageCount?: number | null;
	usageLimit?: number | null;
	usesPerOrderLimit?: number | null;
	appliesOncePerCustomer?: boolean | null;
	appliesOnOneTimePurchase?: boolean | null;
	appliesOnSubscription?: boolean | null;
	combinesWith?: {
		productDiscounts?: boolean;
		orderDiscounts?: boolean;
		shippingDiscounts?: boolean;
	} | null;
	context?: RawContext | null;
	customerGets?: {
		appliesOnOneTimePurchase?: boolean | null;
		appliesOnSubscription?: boolean | null;
		items?: RawItems | null;
		value?: RawValue | null;
	} | null;
	customerBuys?: {
		isOneTimePurchase?: boolean | null;
		isSubscription?: boolean | null;
		items?: RawItems | null;
		value?: {
			__typename?: string;
			quantity?: string | number | null;
			amount?: string | null;
		} | null;
	} | null;
	minimumRequirement?: {
		__typename?: string;
		greaterThanOrEqualToQuantity?: string | number | null;
		greaterThanOrEqualToSubtotal?: {
			amount?: string;
			currencyCode?: string;
		} | null;
	} | null;
	codes?: {
		nodes?: {
			id: string;
			code: string;
			asyncUsageCount?: number | null;
			createdAt?: string | null;
		}[];
	} | null;
	codesCount?: { count?: number | null } | null;
	customerSelection?: unknown;
	destinationSelection?:
		| {
				__typename?: string;
				countries?: string[] | null;
				allCountries?: boolean | null;
		  }
		| null;
	maximumShippingPrice?: { amount?: string; currencyCode?: string } | null;
	totalSales?: { amount?: string; currencyCode?: string } | null;
	shareableUrls?: { url: string; targetType: string; title?: string | null }[];
}

interface RawDiscountNode {
	id: string;
	discount?: RawDiscount | null;
}

const APP_TYPES = new Set(["DiscountCodeApp", "DiscountAutomaticApp"]);

function refOf(
	raw: RawRef,
	nameKeys: ("title" | "name" | "displayName")[] = ["title"],
): DiscountRef {
	const title =
		nameKeys
			.map((key) => raw[key])
			.map((value) => (typeof value === "string" ? value.trim() : ""))
			.find((value) => value.length > 0) ?? raw.id;
	return { id: raw.id, title };
}

function toItems(raw?: RawItems | null): DiscountItemsSelection | null {
	if (!raw) return null;
	if (raw.__typename === "AllDiscountItems" || raw.allItems === true) {
		return { all: true, products: [], variants: [], collections: [] };
	}
	return {
		all: false,
		products: (raw.products?.nodes ?? []).map((node) =>
			refOf(node as RawRef),
		),
		variants: (raw.productVariants?.nodes ?? []).map((node) => ({
			id: node.id,
			title: node.title?.trim() || node.id,
		})),
		collections: (raw.collections?.nodes ?? []).map((node) =>
			refOf(node as RawRef),
		),
	};
}

function toEligibility(raw?: RawContext | null): DiscountEligibility {
	const all = raw?.__typename === "DiscountBuyerSelectionAll";
	return {
		all,
		markets: all
			? []
			: (raw?.markets?.nodes ?? []).map((node) => refOf(node, ["name"])),
		customerSegments: all
			? []
			: (raw?.segments ?? []).map((node) => refOf(node, ["name"])),
		customers: all
			? []
			: (raw?.customers ?? []).map((node) => refOf(node, ["displayName"])),
	};
}

function toMinimum(raw: RawDiscount["minimumRequirement"]): DiscountMinimum {
	if (raw?.__typename === "DiscountMinimumQuantity") {
		return {
			kind: "QUANTITY",
			amount: null,
			currency: null,
			quantity: Number(raw.greaterThanOrEqualToQuantity ?? 0),
		};
	}
	if (raw?.__typename === "DiscountMinimumSubtotal") {
		return {
			kind: "AMOUNT",
			amount: toMinorUnits(raw.greaterThanOrEqualToSubtotal?.amount ?? "0"),
			currency: raw.greaterThanOrEqualToSubtotal?.currencyCode ?? null,
			quantity: null,
		};
	}
	return { kind: "NONE", amount: null, currency: null, quantity: null };
}

function toCombinations(raw: RawDiscount["combinesWith"]): DiscountCombinations {
	return {
		productDiscounts: Boolean(raw?.productDiscounts),
		orderDiscounts: Boolean(raw?.orderDiscounts),
		shippingDiscounts: Boolean(raw?.shippingDiscounts),
	};
}

function toDestination(raw: RawDiscount): DiscountDestination | null {
	if (
		!raw.destinationSelection &&
		raw.maximumShippingPrice === undefined &&
		raw.appliesOnOneTimePurchase === undefined
	) {
		return null;
	}
	const selection = raw.destinationSelection;
	const all = selection?.__typename === "DiscountCountryAll" || Boolean(selection?.allCountries);
	return {
		all: selection ? all : true,
		countries: all ? [] : (selection?.countries ?? []).map(String),
	};
}

function toCodes(raw: RawDiscount): DiscountCodeInfo[] {
	return (raw.codes?.nodes ?? []).map((node) => ({
		id: node.id,
		code: node.code,
		usageCount: Number(node.asyncUsageCount ?? 0),
		createdAt: node.createdAt ?? null,
	}));
}

function methodOf(raw: RawDiscount): DiscountMethod {
	return raw.__typename?.startsWith("DiscountCode") ? "CODE" : "AUTOMATIC";
}

function typeOf(raw: RawDiscount): DiscountType {
	switch (raw.__typename) {
		case "DiscountCodeBxgy":
		case "DiscountAutomaticBxgy":
			return "BUY_X_GET_Y";
		case "DiscountCodeFreeShipping":
		case "DiscountAutomaticFreeShipping":
			return "FREE_SHIPPING";
		case "DiscountCodeApp":
		case "DiscountAutomaticApp": {
			const discountClass = raw.discountClasses?.[0] ?? "PRODUCT";
			return discountClass === "ORDER"
				? "AMOUNT_OFF_ORDER"
				: discountClass === "SHIPPING"
					? "FREE_SHIPPING"
					: "AMOUNT_OFF_PRODUCTS";
		}
		default:
			return raw.discountClasses?.includes("ORDER")
				? "AMOUNT_OFF_ORDER"
				: "AMOUNT_OFF_PRODUCTS";
	}
}

function kindOf(method: DiscountMethod, type: DiscountType): DiscountKind {
	if (method === "CODE") {
		switch (type) {
			case "BUY_X_GET_Y":
				return "CODE_BXGY";
			case "FREE_SHIPPING":
				return "CODE_FREE_SHIPPING";
			default:
				return "CODE_BASIC";
		}
	}
	switch (type) {
		case "BUY_X_GET_Y":
			return "AUTOMATIC_BXGY";
		case "FREE_SHIPPING":
			return "AUTOMATIC_FREE_SHIPPING";
		default:
			return "AUTOMATIC_BASIC";
	}
}

function valueOf(raw: RawDiscount): RawValue | null {
	return raw.customerGets?.value ?? null;
}

function toDiscount(raw: RawDiscount, id: string): DiscountShape {
	const source: DiscountSource = APP_TYPES.has(raw.__typename ?? "")
		? "APP"
		: "SHOPIFY";
	const status = raw.status ?? "";
	const readOnlyReason =
		source === "APP"
			? "APP_OWNED"
			: status.toUpperCase() === "EXPIRED"
				? "EXPIRED"
				: null;
	const method = methodOf(raw);
	const type = typeOf(raw);
	const value = valueOf(raw);
	const percentage =
		value?.percentage === undefined || value?.percentage === null
			? null
			: Math.round(value.percentage * 100);
	const onQuantity = value?.__typename === "DiscountOnQuantity";
	const effect = onQuantity ? value?.effect : value;
	const usesPerOrderLimit = raw.usesPerOrderLimit ?? null;
	const buys = raw.customerBuys;
	const buysValue = buys?.value;
	return {
		id,
		kind: kindOf(method, type),
		method,
		type,
		class:
			(type === "FREE_SHIPPING" && "SHIPPING") ||
			(type === "AMOUNT_OFF_ORDER" && "ORDER") ||
			(type === "BUY_X_GET_Y" && "PRODUCT") ||
			(raw.discountClasses?.[0] as DiscountClass | undefined) ||
			null,
		source,
		readOnly: readOnlyReason !== null,
		readOnlyReason,
		title: raw.title ?? "",
		status,
		startsAt: raw.startsAt ?? null,
		endsAt: raw.endsAt ?? null,
		createdAt: raw.createdAt ?? null,
		summary: raw.summary ?? null,
		code: raw.codes?.nodes?.[0]?.code ?? null,
		codeCount: raw.codesCount?.count ?? null,
		codes: toCodes(raw),
		getQuantity:
			onQuantity && value?.quantity?.quantity !== undefined
				? Number(value.quantity.quantity)
				: null,
		percentage:
			effectivePercentage(effect) ??
			(onQuantity && value?.percentage != null
				? Math.round(value.percentage * 100)
				: null),
		amount: effectiveAmount(effect),
		currency:
			value?.amount?.currencyCode ??
			effect?.amount?.currencyCode ??
			raw.maximumShippingPrice?.currencyCode ??
			raw.totalSales?.currencyCode ??
			null,
		appliesOnEachItem: Boolean(value?.appliesOnEachItem),
		usageLimit: raw.usageLimit ?? null,
		usageCount: Number(raw.asyncUsageCount ?? 0),
		appliesOncePerCustomer: Boolean(raw.appliesOncePerCustomer),
		usesPerOrderLimit,
		minimum: toMinimum(raw.minimumRequirement),
		eligibility: toEligibility(raw.context),
		combinations: toCombinations(raw.combinesWith),
		items: toItems(raw.customerGets?.items),
		customerBuys: buys
			? {
					quantity:
						buysValue?.quantity === undefined || buysValue?.quantity === null
							? null
							: Number(buysValue.quantity),
					amount:
						buysValue?.amount === undefined ||
						buysValue?.amount === null
							? null
							: toMinorUnits(String(buysValue.amount)),
					oneTimePurchase: Boolean(buys.isOneTimePurchase),
					subscription: Boolean(buys.isSubscription),
					items: toItems(buys.items),
				}
			: null,
		tags: raw.tags ?? [],
		performance: {
			used: Number(raw.asyncUsageCount ?? 0),
			totalSales: toMinorUnits(raw.totalSales?.amount ?? "0"),
			currency: raw.totalSales?.currencyCode ?? null,
		},
		destination: toDestination(raw),
		maximumShippingPrice:
			raw.maximumShippingPrice?.amount === undefined
				? null
				: toMinorUnits(raw.maximumShippingPrice.amount),
		appliesOnOneTimePurchase:
			raw.appliesOnOneTimePurchase ??
			raw.customerGets?.appliesOnOneTimePurchase ??
			buys?.isOneTimePurchase ??
			true,
		appliesOnSubscription:
			raw.appliesOnSubscription ??
			raw.customerGets?.appliesOnSubscription ??
			buys?.isSubscription ??
			false,
		shareableUrls: (raw.shareableUrls ?? []).map((entry) => ({
			url: entry.url,
			targetType: entry.targetType,
			title: entry.title ?? null,
		})),
	};
}

function effectivePercentage(value?: RawValue | null): number | null {
	if (value?.percentage === undefined || value?.percentage === null) return null;
	return Math.round(value.percentage * 100);
}

function effectiveAmount(value?: RawValue | null): number | null {
	return value?.amount?.amount === undefined
		? null
		: toMinorUnits(value.amount.amount ?? "0");
}

/* ------------------------------------------------------------------ */
/* List, count, detail                                                 */
/* ------------------------------------------------------------------ */

const VIEW_CLAUSE: Record<DiscountView, string | null> = {
	ALL: null,
	ACTIVE: "status:active",
	SCHEDULED: "status:scheduled",
	EXPIRED: "status:expired",
};

/** Compose the store's view filter with the caller's search (AND). */
export function compileDiscountQuery(
	view: DiscountView | null | undefined,
	search: string | null | undefined,
): string | null {
	const parts = [
		view ? VIEW_CLAUSE[view] : null,
		search && search.trim() !== "" ? search.trim() : null,
	].filter((part): part is string => Boolean(part));
	return parts.length > 0 ? parts.join(" ") : null;
}

const SORT_KEYS = {
	TITLE: "TITLE",
	STARTS_AT: "STARTS_AT",
	ENDS_AT: "ENDS_AT",
	CREATED_AT: "CREATED_AT",
	UPDATED_AT: "UPDATED_AT",
} as const;

export interface DiscountConnection extends ShopifyPage<DiscountShape> {
	totalCount: number | null;
	usedSortInPage: boolean;
}

export async function listDiscounts(
	deps: AdminDeps,
	input: {
		storeId: string;
		view?: DiscountView | null;
		search?: string | null;
		sortKey?: DiscountSortKey | null;
		direction?: string | null;
		first?: number | null;
		after?: string | null;
	},
): Promise<DiscountConnection> {
	const query = compileDiscountQuery(input.view, input.search);
	const usedSort = input.sortKey === "USED";
	const sortKey = usedSort
		? "UPDATED_AT"
		: input.sortKey
			? SORT_KEYS[input.sortKey as keyof typeof SORT_KEYS]
			: undefined;
	const ascending = (input.direction ?? "DESC").toUpperCase() === "ASC";
	const reverse = usedSort ? ascending : !ascending;
	const data = await adminRead<{
		discountNodes?: { nodes?: RawDiscountNode[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		key: `list:${query ?? ""}:${sortKey ?? ""}:${reverse}:${input.after ?? ""}`,
		document: LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query,
			sortKey: sortKey ?? null,
			reverse,
		},
	});
	const connection = data.discountNodes;
	const nodes = (connection?.nodes ?? [])
		.filter((node) => Boolean(node.discount))
		.map((node) => toDiscount(node.discount as RawDiscount, node.id));
	if (usedSort) {
		const sign = ascending ? 1 : -1;
		nodes.sort((left, right) => sign * (left.usageCount - right.usageCount));
	}
	return {
		nodes,
		hasNextPage: connection?.pageInfo?.hasNextPage ?? false,
		endCursor: connection?.pageInfo?.endCursor ?? null,
		totalCount: await readDiscountCount(deps, input.storeId, query),
		usedSortInPage: usedSort,
	};
}

export async function readDiscountCount(
	deps: AdminDeps,
	storeId: string,
	query: string | null,
): Promise<number | null> {
	const data = await adminRead<{
		discountNodesCount?: { count?: number | null } | null;
	}>(deps, {
		storeId,
		group: "DISCOUNTS",
		area: "discounts",
		key: `count:${query ?? ""}`,
		document: COUNT,
		variables: { query },
	});
	return data.discountNodesCount?.count ?? null;
}

export async function getDiscount(
	deps: AdminDeps,
	storeId: string,
	id: string,
): Promise<DiscountShape | null> {
	const data = await adminRead<{ discountNode?: RawDiscountNode | null }>(
		deps,
		{
			storeId,
			group: "DISCOUNTS",
			area: "discounts",
			key: `one:${id}`,
			document: ONE,
			variables: { id },
		},
	);
	const node = data.discountNode;
	if (!node?.discount) return null;
	return toDiscount(node.discount, node.id);
}

/* ------------------------------------------------------------------ */
/* Codes                                                               */
/* ------------------------------------------------------------------ */

export interface DiscountCodeConnection {
	nodes: DiscountCodeInfo[];
	hasNextPage: boolean;
	endCursor: string | null;
	totalCount: number | null;
}

const CODE_FRAGMENT = /* GraphQL */ `
	codes(first: $first, after: $after, query: $query) {
		nodes { id code asyncUsageCount createdAt }
		pageInfo { hasNextPage endCursor }
	}
	codesCount { count }
`;

const CODES_QUERY = /* GraphQL */ `
	query DiscountCodes(
		$id: ID!
		$first: Int!
		$after: String
		$query: String
	) {
		discountNode(id: $id) {
			id
			discount {
				__typename
				... on DiscountCodeBasic { ${CODE_FRAGMENT} }
				... on DiscountCodeBxgy { ${CODE_FRAGMENT} }
				... on DiscountCodeFreeShipping { ${CODE_FRAGMENT} }
				... on DiscountCodeApp { ${CODE_FRAGMENT} }
			}
		}
	}
`;

interface RawCodes {
	__typename?: string;
	codes?: {
		nodes?: {
			id: string;
			code: string;
			asyncUsageCount?: number | null;
			createdAt?: string | null;
		}[];
		pageInfo?: PageInfo;
	};
	codesCount?: { count?: number | null } | null;
}

export async function listDiscountCodes(
	deps: AdminDeps,
	input: {
		storeId: string;
		discountId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
	},
): Promise<DiscountCodeConnection> {
	const data = await adminRead<{
		discountNode?: { id: string; discount?: RawCodes | null } | null;
	}>(deps, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		key: `codes:${input.discountId}:${input.search ?? ""}:${input.after ?? ""}`,
		document: CODES_QUERY,
		variables: {
			id: input.discountId,
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: input.search ?? null,
		},
	});
	const discount = data.discountNode?.discount;
	if (!discount) {
		throw new DomainError("NOT_FOUND", "Discount not found.");
	}
	if (!discount.__typename?.startsWith("DiscountCode")) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Only a code discount has codes.",
		);
	}
	return {
		nodes: (discount.codes?.nodes ?? []).map((node) => ({
			id: node.id,
			code: node.code,
			usageCount: Number(node.asyncUsageCount ?? 0),
			createdAt: node.createdAt ?? null,
		})),
		hasNextPage: discount.codes?.pageInfo?.hasNextPage ?? false,
		endCursor: discount.codes?.pageInfo?.endCursor ?? null,
		totalCount: discount.codesCount?.count ?? null,
	};
}

const CODES_ADD = /* GraphQL */ `
	mutation DiscountCodesAdd($discountId: ID!, $codes: [DiscountRedeemCodeInput!]!) {
		discountRedeemCodeBulkAdd(discountId: $discountId, codes: $codes) {
			bulkCreation { id }
			userErrors { field message }
		}
	}
`;

export async function addDiscountCodes(
	ctx: ViewerContext,
	input: { storeId: string; discountId: string; codes: string[] },
	deps: WriteDeps = {},
): Promise<string> {
	const data = await adminWrite<{
		discountRedeemCodeBulkAdd?: {
			bulkCreation?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		} | null;
	}>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: CODES_ADD,
		variables: {
			discountId: input.discountId,
			codes: input.codes.map((code) => ({ code })),
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.discount.codes.add",
			resourceType: "shoptify_discount",
			resourceId: input.discountId,
			newData: { codes: input.codes },
		},
	});
	const payload = data.discountRedeemCodeBulkAdd;
	rejectUserErrors(payload?.userErrors, "Could not add the discount codes");
	const id = payload?.bulkCreation?.id;
	if (!id) {
		throw new DomainError("VALIDATION_FAILED", "Shopify returned no bulk id.");
	}
	return id;
}

const CODES_STATUS = /* GraphQL */ `
	query DiscountCodeBulk($id: ID!) {
		discountRedeemCodeBulkCreation(id: $id) {
			id
			done
			importedCount
			failedCount
			codes(first: 100) {
				nodes {
					code
					errors { field message }
				}
			}
		}
	}
`;

export interface DiscountCodeBulkStatus {
	id: string;
	done: boolean;
	importedCount: number;
	failedCount: number;
	codes: { code: string; errors: string[] }[];
}

export async function discountCodeBulkStatus(
	deps: AdminDeps,
	input: { storeId: string; id: string },
): Promise<DiscountCodeBulkStatus> {
	const data = await adminRead<{
		discountRedeemCodeBulkCreation?: {
			id: string;
			done?: boolean;
			importedCount?: number;
			failedCount?: number;
			codes?: {
				nodes?: {
					code?: string;
					errors?: { field?: string | null; message?: string }[];
				}[];
			};
		} | null;
	}>(deps, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		key: `codes-status:${input.id}`,
		document: CODES_STATUS,
		variables: { id: input.id },
	});
	const creation = data.discountRedeemCodeBulkCreation;
	if (!creation) {
		throw new DomainError("NOT_FOUND", "Code creation not found.");
	}
	return {
		id: creation.id,
		done: Boolean(creation.done),
		importedCount: Number(creation.importedCount ?? 0),
		failedCount: Number(creation.failedCount ?? 0),
		codes: (creation.codes?.nodes ?? []).map((node) => ({
			code: node.code ?? "",
			errors: (node.errors ?? []).map((error) =>
				error.field ? `${error.field}: ${error.message}` : (error.message ?? ""),
			),
		})),
	};
}

const CODES_DELETE = /* GraphQL */ `
	mutation DiscountCodesDelete($discountId: ID!, $ids: [ID!]!) {
		discountCodeRedeemCodeBulkDelete(discountId: $discountId, ids: $ids) {
			job { id }
			userErrors { field message }
		}
	}
`;

export async function deleteDiscountCodes(
	ctx: ViewerContext,
	input: { storeId: string; discountId: string; codeIds: string[] },
	deps: WriteDeps = {},
): Promise<string | null> {
	const data = await adminWrite<{
		discountCodeRedeemCodeBulkDelete?: {
			job?: { id: string } | null;
			userErrors?: ShopifyUserError[];
		} | null;
	}>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: CODES_DELETE,
		variables: { discountId: input.discountId, ids: input.codeIds },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.discount.codes.delete",
			resourceType: "shoptify_discount",
			resourceId: input.discountId,
			oldData: { codeIds: input.codeIds },
		},
	});
	const payload = data.discountCodeRedeemCodeBulkDelete;
	rejectUserErrors(payload?.userErrors, "Could not delete the discount codes");
	return payload?.job?.id ?? null;
}

/* ------------------------------------------------------------------ */
/* Draft and write mapping                                             */
/* ------------------------------------------------------------------ */

export interface DiscountItemsInput {
	all?: boolean | null;
	productIds?: string[] | null;
	variantIds?: string[] | null;
	collectionIds?: string[] | null;
}

export interface DiscountDraft {
	storeId: string;
	kind?: DiscountKind | null;
	method?: DiscountMethod | null;
	type?: DiscountType | null;
	title: string;
	code?: string | null;
	startsAt: string;
	endsAt?: string | null;
	percentage?: number | null;
	amount?: number | null;
	currency?: string | null;
	appliesOnEachItem?: boolean | null;
	minimum?: {
		kind: "NONE" | "AMOUNT" | "QUANTITY";
		amount?: number | null;
		quantity?: number | null;
	} | null;
	eligibility?: {
		all?: boolean | null;
		segmentIds?: string[] | null;
		customerIds?: string[] | null;
		marketIds?: string[] | null;
	} | null;
	items?: DiscountItemsInput | null;
	usageLimit?: number | null;
	appliesOncePerCustomer?: boolean | null;
	usesPerOrderLimit?: number | null;
	combinations?: {
		productDiscounts?: boolean | null;
		orderDiscounts?: boolean | null;
		shippingDiscounts?: boolean | null;
	} | null;
	customerBuys?: {
		quantity?: number | null;
		amount?: number | null;
		items?: DiscountItemsInput | null;
		oneTimePurchase?: boolean | null;
		subscription?: boolean | null;
	} | null;
	customerGets?: {
		quantity?: number | null;
		percentage?: number | null;
		amount?: number | null;
		free?: boolean | null;
		items?: DiscountItemsInput | null;
	} | null;
	destination?: {
		all?: boolean | null;
		countryCodes?: string[] | null;
		maximumRate?: number | null;
		oneTimePurchase?: boolean | null;
		subscription?: boolean | null;
	} | null;
	tags?: string[] | null;
}

function normalizeDraft(draft: DiscountDraft): {
	method: DiscountMethod;
	type: DiscountType;
} {
	if (draft.method && draft.type) {
		return { method: draft.method, type: draft.type };
	}
	switch (draft.kind) {
		case "AUTOMATIC_BASIC":
			return { method: "AUTOMATIC", type: "AMOUNT_OFF_PRODUCTS" };
		case "CODE_FREE_SHIPPING":
			return { method: "CODE", type: "FREE_SHIPPING" };
		case "AUTOMATIC_FREE_SHIPPING":
			return { method: "AUTOMATIC", type: "FREE_SHIPPING" };
		case "CODE_BXGY":
			return { method: "CODE", type: "BUY_X_GET_Y" };
		case "AUTOMATIC_BXGY":
			return { method: "AUTOMATIC", type: "BUY_X_GET_Y" };
		default:
			return { method: "CODE", type: "AMOUNT_OFF_PRODUCTS" };
	}
}

function decimalOf(minor: number): string {
	return (minor / 100).toFixed(2);
}

function selectionDiff<T extends { id: string }>(
	desired: string[] | null | undefined,
	current: T[] | null | undefined,
): { add: string[]; remove: string[] } {
	if (desired === null || desired === undefined) return { add: [], remove: [] };
	const desiredIds = new Set(desired);
	const currentIds = new Set((current ?? []).map((entry) => entry.id));
	return {
		add: [...desiredIds].filter((id) => !currentIds.has(id)),
		remove: [...currentIds].filter((id) => !desiredIds.has(id)),
	};
}

function itemsInput(
	selection: DiscountItemsInput | null | undefined,
	current: DiscountItemsSelection | null | undefined,
	updating: boolean,
): Record<string, unknown> | null {
	if (!selection) return updating ? null : { all: true };
	if (selection.all === true) return { all: true };
	const productDiff = selectionDiff(
		selection.productIds,
		current?.products ?? [],
	);
	const variantDiff = selectionDiff(
		selection.variantIds,
		current?.variants ?? [],
	);
	const collectionDiff = selectionDiff(
		selection.collectionIds,
		current?.collections ?? [],
	);
	const products: Record<string, unknown> = {};
	if (productDiff.add.length > 0) products.productsToAdd = productDiff.add;
	if (productDiff.remove.length > 0) products.productsToRemove = productDiff.remove;
	if (variantDiff.add.length > 0)
		products.productVariantsToAdd = variantDiff.add;
	if (variantDiff.remove.length > 0)
		products.productVariantsToRemove = variantDiff.remove;
	const input: Record<string, unknown> = {};
	if (Object.keys(products).length > 0) input.products = products;
	if (collectionDiff.add.length > 0 || collectionDiff.remove.length > 0) {
		input.collections = {
			...(collectionDiff.add.length > 0 ? { add: collectionDiff.add } : {}),
			...(collectionDiff.remove.length > 0
				? { remove: collectionDiff.remove }
				: {}),
		};
	}
	// Preserve a specific-items selection on update even when every diff is
	// empty: the input omits `all`, which keeps the current restriction.
	if (!updating && Object.keys(input).length === 0) {
		return { all: true };
	}
	return input;
}

function contextInput(
	eligibility: DiscountDraft["eligibility"],
	current: DiscountEligibility | null | undefined,
): Record<string, unknown> | null {
	if (!eligibility) return null;
	if (eligibility.all === true) return { all: "ALL" };
	// `DiscountContextInput` is a oneOf: exactly one selection category.
	const category = (
		key: "markets" | "customerSegments" | "customers",
		desired: string[] | null | undefined,
		existing: { id: string }[] | undefined,
	) => {
		if (desired === null || desired === undefined) return null;
		const diff = selectionDiff(desired, existing ?? []);
		if (diff.add.length === 0 && diff.remove.length === 0) return null;
		return {
			[key]: {
				...(diff.add.length > 0 ? { add: diff.add } : {}),
				...(diff.remove.length > 0 ? { remove: diff.remove } : {}),
			},
		};
	};
	const markets = category(
		"markets",
		eligibility.marketIds,
		current?.markets,
	);
	if (markets) return markets;
	const segments = category(
		"customerSegments",
		eligibility.segmentIds,
		current?.customerSegments,
	);
	if (segments) return segments;
	const customers = category(
		"customers",
		eligibility.customerIds,
		current?.customers,
	);
	if (customers) return customers;
	return null;
}

function minimumInput(
	minimum: DiscountDraft["minimum"],
): Record<string, unknown> | null {
	if (!minimum || minimum.kind === "NONE") return null;
	if (minimum.kind === "AMOUNT") {
		return {
			subtotal: {
				greaterThanOrEqualToSubtotal: decimalOf(minimum.amount ?? 0),
			},
		};
	}
	return {
		quantity: {
			greaterThanOrEqualToQuantity: String(minimum.quantity ?? 1),
		},
	};
}

function combinesInput(
	combinations: DiscountDraft["combinations"],
): Record<string, unknown> | null {
	if (!combinations) return null;
	return {
		productDiscounts: Boolean(combinations.productDiscounts),
		orderDiscounts: Boolean(combinations.orderDiscounts),
		shippingDiscounts: Boolean(combinations.shippingDiscounts),
	};
}

function basicValue(
	draft: DiscountDraft,
	currency: string,
): Record<string, unknown> {
	if (draft.percentage !== null && draft.percentage !== undefined) {
		return { percentage: draft.percentage / 100 };
	}
	return {
		discountAmount: {
			amount: decimalOf(draft.amount ?? 0),
			currencyCode: draft.currency ?? currency,
			appliesOnEachItem: Boolean(draft.appliesOnEachItem),
		},
	};
}

function bxgyValue(draft: DiscountDraft, currency: string): Record<string, unknown> {
	const gets = draft.customerGets ?? {};
	const quantity = String(gets.quantity ?? 1);
	const effect = gets.free
		? { percentage: 1 }
		: gets.percentage !== null && gets.percentage !== undefined
			? { percentage: gets.percentage / 100 }
			: {
					amount: {
						amount: decimalOf(gets.amount ?? 0),
						currencyCode: draft.currency ?? currency,
					},
				};
	return { discountOnQuantity: { quantity, effect } };
}

function writeInput(
	draft: DiscountDraft,
	current: DiscountShape | null,
	currency: string,
): { method: DiscountMethod; type: DiscountType; input: Record<string, unknown> } {
	const { method, type } = normalizeDraft(draft);
	const updating = Boolean(current);
	const input: Record<string, unknown> = {
		title: draft.title,
		startsAt: draft.startsAt,
		endsAt: draft.endsAt ?? null,
	};
	if (draft.tags !== undefined && draft.tags !== null) input.tags = draft.tags;
	const combines = combinesInput(draft.combinations);
	if (combines) input.combinesWith = combines;
	const context = contextInput(
		draft.eligibility ?? (updating ? null : { all: true }),
		current?.eligibility,
	);
	if (context) input.context = context;
	if (method === "CODE") input.code = draft.code ?? "";
	if (method === "CODE" && draft.usageLimit !== undefined) {
		input.usageLimit = draft.usageLimit;
	}
	if (draft.appliesOncePerCustomer !== undefined && method === "CODE") {
		input.appliesOncePerCustomer = draft.appliesOncePerCustomer;
	}
	if (type === "FREE_SHIPPING") {
		const destination = draft.destination;
		if (destination) {
			const countries = selectionDiff(
				destination.countryCodes,
				(current?.destination?.countries ?? []).map((code) => ({
					id: code,
				})),
			);
			input.destination = destination.all
				? { all: true }
				: {
						countries: {
							...(countries.add.length > 0 ? { add: countries.add } : {}),
							...(countries.remove.length > 0
								? { remove: countries.remove }
								: {}),
						},
					};
			if (
				!destination.all &&
				countries.add.length === 0 &&
				countries.remove.length === 0
			) {
				input.destination = { all: false };
			}
		}
		if (destination?.maximumRate !== undefined) {
			input.maximumShippingPrice =
				destination.maximumRate === null
					? null
					: decimalOf(destination.maximumRate);
		}
		if (destination?.oneTimePurchase !== undefined) {
			input.appliesOnOneTimePurchase = Boolean(destination.oneTimePurchase);
		}
		if (destination?.subscription !== undefined) {
			input.appliesOnSubscription = Boolean(destination.subscription);
		}
		const minimum = minimumInput(draft.minimum);
		if (minimum) input.minimumRequirement = minimum;
		return { method, type, input };
	}
	if (type === "BUY_X_GET_Y") {
		const buys = draft.customerBuys ?? {};
		const buysItems = itemsInput(
			buys.items,
			current?.customerBuys?.items,
			updating,
		);
		const getsItems = itemsInput(
			draft.customerGets?.items,
			current?.items,
			updating,
		);
		if (
			!buysItems ||
			(buysItems as { all?: boolean }).all === true ||
			!getsItems ||
			(getsItems as { all?: boolean }).all === true
		) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"Buy X get Y requires specific products or collections on both sides.",
			);
		}
		input.customerBuys = {
			value:
				buys.amount !== null && buys.amount !== undefined
					? { amount: decimalOf(buys.amount) }
					: { quantity: String(buys.quantity ?? 1) },
			...(buysItems ? { items: buysItems } : {}),
			isOneTimePurchase:
				buys.oneTimePurchase === undefined
					? (current?.customerBuys?.oneTimePurchase ?? true)
					: Boolean(buys.oneTimePurchase),
			isSubscription:
				buys.subscription === undefined
					? (current?.customerBuys?.subscription ?? false)
					: Boolean(buys.subscription),
		};
		input.customerGets = {
			items: getsItems,
			value: bxgyValue(draft, currency),
		};
		if (draft.usesPerOrderLimit !== undefined) {
			input.usesPerOrderLimit = draft.usesPerOrderLimit;
		}
		return { method, type, input };
	}
	const getsItems =
		type === "AMOUNT_OFF_ORDER"
			? { all: true }
			: itemsInput(draft.items, current?.items, updating);
	if (
		type === "AMOUNT_OFF_PRODUCTS" &&
		(getsItems as { all?: boolean } | null)?.all === true
	) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Select at least one product or collection for an amount-off-products discount.",
		);
	}
	input.customerGets = {
		...(getsItems ? { items: getsItems } : {}),
		value: basicValue(draft, currency),
		appliesOnOneTimePurchase:
			draft.destination?.oneTimePurchase === undefined
				? (current?.appliesOnOneTimePurchase ?? true)
				: Boolean(draft.destination?.oneTimePurchase),
		appliesOnSubscription:
			draft.destination?.subscription === undefined
				? (current?.appliesOnSubscription ?? false)
				: Boolean(draft.destination?.subscription),
	};
	const minimum = minimumInput(draft.minimum);
	if (minimum) input.minimumRequirement = minimum;
	return { method, type, input };
}

/* ------------------------------------------------------------------ */
/* Create, update, duplicate                                           */
/* ------------------------------------------------------------------ */

const CREATE_DOCUMENTS: Record<DiscountMethod, Record<DiscountType, string>> = {
	CODE: {
		AMOUNT_OFF_PRODUCTS: `mutation DiscountCreate($input: DiscountCodeBasicInput!) {
			discountCodeBasicCreate(basicCodeDiscount: $input) {
				codeDiscountNode { id }
				userErrors { field message }
			}
		}`,
		AMOUNT_OFF_ORDER: `mutation DiscountCreate($input: DiscountCodeBasicInput!) {
			discountCodeBasicCreate(basicCodeDiscount: $input) {
				codeDiscountNode { id }
				userErrors { field message }
			}
		}`,
		BUY_X_GET_Y: `mutation DiscountCreate($input: DiscountCodeBxgyInput!) {
			discountCodeBxgyCreate(bxgyCodeDiscount: $input) {
				codeDiscountNode { id }
				userErrors { field message }
			}
		}`,
		FREE_SHIPPING: `mutation DiscountCreate($input: DiscountCodeFreeShippingInput!) {
			discountCodeFreeShippingCreate(freeShippingCodeDiscount: $input) {
				codeDiscountNode { id }
				userErrors { field message }
			}
		}`,
	},
	AUTOMATIC: {
		AMOUNT_OFF_PRODUCTS: `mutation DiscountCreate($input: DiscountAutomaticBasicInput!) {
			discountAutomaticBasicCreate(automaticBasicDiscount: $input) {
				automaticDiscountNode { id }
				userErrors { field message }
			}
		}`,
		AMOUNT_OFF_ORDER: `mutation DiscountCreate($input: DiscountAutomaticBasicInput!) {
			discountAutomaticBasicCreate(automaticBasicDiscount: $input) {
				automaticDiscountNode { id }
				userErrors { field message }
			}
		}`,
		BUY_X_GET_Y: `mutation DiscountCreate($input: DiscountAutomaticBxgyInput!) {
			discountAutomaticBxgyCreate(automaticBxgyDiscount: $input) {
				automaticDiscountNode { id }
				userErrors { field message }
			}
		}`,
		FREE_SHIPPING: `mutation DiscountCreate($input: DiscountAutomaticFreeShippingInput!) {
			discountAutomaticFreeShippingCreate(freeShippingAutomaticDiscount: $input) {
				automaticDiscountNode { id }
				userErrors { field message }
			}
		}`,
	},
};

const UPDATE_DOCUMENTS: Record<DiscountMethod, Record<DiscountType, string>> = {
	CODE: {
		AMOUNT_OFF_PRODUCTS: `mutation DiscountUpdate($id: ID!, $input: DiscountCodeBasicInput!) {
			discountCodeBasicUpdate(id: $id, basicCodeDiscount: $input) {
				codeDiscountNode { id }
				userErrors { field message }
			}
		}`,
		AMOUNT_OFF_ORDER: `mutation DiscountUpdate($id: ID!, $input: DiscountCodeBasicInput!) {
			discountCodeBasicUpdate(id: $id, basicCodeDiscount: $input) {
				codeDiscountNode { id }
				userErrors { field message }
			}
		}`,
		BUY_X_GET_Y: `mutation DiscountUpdate($id: ID!, $input: DiscountCodeBxgyInput!) {
			discountCodeBxgyUpdate(id: $id, bxgyCodeDiscount: $input) {
				codeDiscountNode { id }
				userErrors { field message }
			}
		}`,
		FREE_SHIPPING: `mutation DiscountUpdate($id: ID!, $input: DiscountCodeFreeShippingInput!) {
			discountCodeFreeShippingUpdate(id: $id, freeShippingCodeDiscount: $input) {
				codeDiscountNode { id }
				userErrors { field message }
			}
		}`,
	},
	AUTOMATIC: {
		AMOUNT_OFF_PRODUCTS: `mutation DiscountUpdate($id: ID!, $input: DiscountAutomaticBasicInput!) {
			discountAutomaticBasicUpdate(id: $id, automaticBasicDiscount: $input) {
				automaticDiscountNode { id }
				userErrors { field message }
			}
		}`,
		AMOUNT_OFF_ORDER: `mutation DiscountUpdate($id: ID!, $input: DiscountAutomaticBasicInput!) {
			discountAutomaticBasicUpdate(id: $id, automaticBasicDiscount: $input) {
				automaticDiscountNode { id }
				userErrors { field message }
			}
		}`,
		BUY_X_GET_Y: `mutation DiscountUpdate($id: ID!, $input: DiscountAutomaticBxgyInput!) {
			discountAutomaticBxgyUpdate(id: $id, automaticBxgyDiscount: $input) {
				automaticDiscountNode { id }
				userErrors { field message }
			}
		}`,
		FREE_SHIPPING: `mutation DiscountUpdate($id: ID!, $input: DiscountAutomaticFreeShippingInput!) {
			discountAutomaticFreeShippingUpdate(id: $id, freeShippingAutomaticDiscount: $input) {
				automaticDiscountNode { id }
				userErrors { field message }
			}
		}`,
	},
};

function idOf(payload: Record<string, unknown> | undefined): string | null {
	const node =
		(payload?.codeDiscountNode as { id?: string } | null) ??
		(payload?.automaticDiscountNode as { id?: string } | null);
	return node?.id ?? null;
}

function writePayload(
	data: Record<string, unknown> | undefined,
	action: string,
): string | null {
	const payload = (data?.discountCodeBasicCreate ??
		data?.discountCodeBxgyCreate ??
		data?.discountCodeFreeShippingCreate ??
		data?.discountAutomaticBasicCreate ??
		data?.discountAutomaticBxgyCreate ??
		data?.discountAutomaticFreeShippingCreate ??
		data?.discountCodeBasicUpdate ??
		data?.discountCodeBxgyUpdate ??
		data?.discountCodeFreeShippingUpdate ??
		data?.discountAutomaticBasicUpdate ??
		data?.discountAutomaticBxgyUpdate ??
		data?.discountAutomaticFreeShippingUpdate) as
		| { userErrors?: ShopifyUserError[] }
		| undefined;
	if (!payload) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`${action}: Shopify returned no payload.`,
		);
	}
	rejectUserErrors(payload.userErrors, action);
	return idOf(payload as Record<string, unknown>);
}

function assertWritable(discount: DiscountShape | null): DiscountShape {
	if (!discount) {
		throw new DomainError("NOT_FOUND", "Discount not found.");
	}
	if (discount.source === "APP") {
		throw new DomainError(
			"FORBIDDEN",
			"App-owned discounts can only be changed in the app that created them.",
		);
	}
	if (discount.status.toUpperCase() === "EXPIRED") {
		throw new DomainError(
			"CONFLICT",
			"An expired discount is read-only. Change its end date in a new discount instead.",
		);
	}
	return discount;
}

export async function createDiscount(
	ctx: ViewerContext,
	draft: DiscountDraft,
	deps: WriteDeps = {},
): Promise<string | null> {
	const { method, type, input } = writeInput(draft, null, draft.currency ?? "USD");
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: draft.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: CREATE_DOCUMENTS[method][type],
		variables: { input },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.discount.create",
			resourceType: "shoptify_discount",
			newData: {
				method,
				type,
				title: draft.title,
				code: draft.code ?? null,
			},
		},
	});
	return writePayload(data, "Could not create the discount");
}

export async function updateDiscount(
	ctx: ViewerContext,
	draft: DiscountDraft & { id: string },
	deps: WriteDeps = {},
): Promise<string | null> {
	const current = assertWritable(
		await getDiscount(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			draft.storeId,
			draft.id,
		),
	);
	const normalized = normalizeDraft(draft);
	if (
		normalized.method !== current.method ||
		normalized.type !== current.type
	) {
		throw new DomainError(
			"CONFLICT",
			"A discount's method and type cannot be changed after creation.",
		);
	}
	const { method, type, input } = writeInput(
		draft,
		current,
		draft.currency ?? current.currency ?? "USD",
	);
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: draft.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: UPDATE_DOCUMENTS[method][type],
		variables: { id: draft.id, input },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.discount.update",
			resourceType: "shoptify_discount",
			resourceId: draft.id,
			newData: { title: draft.title },
		},
	});
	return writePayload(data, "Could not update the discount");
}

function uniqueCodeBase(discount: DiscountShape): string {
	const base = (discount.code ?? discount.title ?? "DISCOUNT")
		.trim()
		.replace(/\s+/g, "-")
		.toUpperCase();
	return base.length > 0 ? base.slice(0, 200) : "DISCOUNT";
}

async function nextCode(
	deps: AdminDeps,
	storeId: string,
	base: string,
): Promise<string> {
	for (let attempt = 1; attempt <= 20; attempt += 1) {
		const candidate = attempt === 1 ? `${base}-COPY` : `${base}-COPY-${attempt}`;
		const taken = await adminRead<{ codeDiscountNodeByCode?: unknown }>(deps, {
			storeId,
			group: "DISCOUNTS",
			area: "discounts",
			key: `code-check:${candidate}`,
			document: `query CheckCode($code: String!) { codeDiscountNodeByCode(code: $code) { id } }`,
			variables: { code: candidate },
		});
		if (!taken.codeDiscountNodeByCode) return candidate;
	}
	throw new DomainError(
		"VALIDATION_FAILED",
		"Could not generate a unique code for the copy.",
	);
}

function draftFromDiscount(discount: DiscountShape): DiscountDraft {
	const draft: DiscountDraft = {
		storeId: "",
		method: discount.method,
		type: discount.type,
		title: discount.title,
		startsAt: discount.startsAt ?? new Date().toISOString(),
		endsAt: discount.endsAt,
		code: discount.code,
		percentage: discount.percentage,
		amount: discount.amount,
		currency: discount.currency,
		appliesOnEachItem: discount.appliesOnEachItem,
		minimum: {
			kind: discount.minimum.kind,
			amount: discount.minimum.amount,
			quantity: discount.minimum.quantity,
		},
		eligibility: discount.eligibility.all
			? { all: true }
			: {
					all: false,
					segmentIds: discount.eligibility.customerSegments.map((ref) => ref.id),
					customerIds: discount.eligibility.customers.map((ref) => ref.id),
					marketIds: discount.eligibility.markets.map((ref) => ref.id),
				},
		items: discount.items
			? {
					all: discount.items.all,
					productIds: discount.items.products.map((ref) => ref.id),
					variantIds: discount.items.variants.map((ref) => ref.id),
					collectionIds: discount.items.collections.map((ref) => ref.id),
				}
			: undefined,
		usageLimit: discount.usageLimit,
		appliesOncePerCustomer: discount.appliesOncePerCustomer,
		usesPerOrderLimit: discount.usesPerOrderLimit,
		combinations: discount.combinations,
		customerBuys: discount.customerBuys
			? {
					quantity: discount.customerBuys.quantity,
					amount: discount.customerBuys.amount,
					oneTimePurchase: discount.customerBuys.oneTimePurchase,
					subscription: discount.customerBuys.subscription,
					items: discount.customerBuys.items
						? {
								all: discount.customerBuys.items.all,
								productIds: discount.customerBuys.items.products.map(
									(ref) => ref.id,
								),
								variantIds: discount.customerBuys.items.variants.map(
									(ref) => ref.id,
								),
								collectionIds: discount.customerBuys.items.collections.map(
									(ref) => ref.id,
								),
							}
						: undefined,
				}
			: undefined,
		customerGets: discount.customerBuys
			? {
					quantity: discount.getQuantity,
					percentage: discount.percentage,
					amount: discount.amount,
					free: discount.percentage === 100,
				}
			: undefined,
		destination: discount.destination
			? {
					all: discount.destination.all,
					countryCodes: discount.destination.countries,
					maximumRate: discount.maximumShippingPrice,
					oneTimePurchase: discount.appliesOnOneTimePurchase,
					subscription: discount.appliesOnSubscription,
				}
			: undefined,
		tags: discount.tags,
	};
	return draft;
}

export async function duplicateDiscount(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<string | null> {
	const original = assertWritable(
		await getDiscount(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			input.storeId,
			input.id,
		),
	);
	const draft = draftFromDiscount(original);
	draft.storeId = input.storeId;
	if (original.method === "CODE") {
		draft.code = await nextCode(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			input.storeId,
			uniqueCodeBase(original),
		);
	}
	return createDiscount(ctx, draft, deps);
}

/* ------------------------------------------------------------------ */
/* State changes, delete, bulk                                         */
/* ------------------------------------------------------------------ */

export interface DiscountStateResult {
	ok: boolean;
}

const ACTIVATE_DOCUMENTS: Record<DiscountMethod, string> = {
	CODE: `mutation DiscountActivate($id: ID!) { discountCodeActivate(id: $id) { userErrors { field message } } }`,
	AUTOMATIC: `mutation DiscountActivate($id: ID!) { discountAutomaticActivate(id: $id) { userErrors { field message } } }`,
};

const DEACTIVATE_DOCUMENTS: Record<DiscountMethod, string> = {
	CODE: `mutation DiscountDeactivate($id: ID!) { discountCodeDeactivate(id: $id) { userErrors { field message } } }`,
	AUTOMATIC: `mutation DiscountDeactivate($id: ID!) { discountAutomaticDeactivate(id: $id) { userErrors { field message } } }`,
};

const DELETE_DOCUMENTS: Record<DiscountMethod, string> = {
	CODE: `mutation DiscountDelete($id: ID!) { discountCodeDelete(id: $id) { userErrors { field message } } }`,
	AUTOMATIC: `mutation DiscountDelete($id: ID!) { discountAutomaticDelete(id: $id) { userErrors { field message } } }`,
};

function methodOfKind(kind?: DiscountKind | null): DiscountMethod {
	return kind?.startsWith("AUTOMATIC") ? "AUTOMATIC" : "CODE";
}

async function setDiscountState(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		active: boolean;
		method?: DiscountMethod | null;
		kind?: DiscountKind | null;
	},
	deps: WriteDeps,
): Promise<boolean> {
	const current = assertWritable(
		await getDiscount(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			input.storeId,
			input.id,
		),
	);
	const method = input.method ?? (input.kind ? methodOfKind(input.kind) : current.method);
	const documents = input.active ? ACTIVATE_DOCUMENTS : DEACTIVATE_DOCUMENTS;
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: documents[method],
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: input.active
				? "shoptify.discount.activate"
				: "shoptify.discount.deactivate",
			resourceType: "shoptify_discount",
			resourceId: input.id,
		},
	});
	const payload = (data.discountCodeActivate ??
		data.discountAutomaticActivate ??
		data.discountCodeDeactivate ??
		data.discountAutomaticDeactivate) as
		| { userErrors?: ShopifyUserError[] }
		| undefined;
	rejectUserErrors(
		payload?.userErrors,
		input.active
			? "Could not activate the discount"
			: "Could not deactivate the discount",
	);
	return true;
}

export async function activateDiscount(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		method?: DiscountMethod | null;
		kind?: DiscountKind | null;
	},
	deps: WriteDeps = {},
): Promise<boolean> {
	return setDiscountState(ctx, { ...input, active: true }, deps);
}

export async function deactivateDiscount(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		method?: DiscountMethod | null;
		kind?: DiscountKind | null;
	},
	deps: WriteDeps = {},
): Promise<boolean> {
	return setDiscountState(ctx, { ...input, active: false }, deps);
}

export async function deleteDiscount(
	ctx: ViewerContext,
	input: {
		storeId: string;
		id: string;
		method?: DiscountMethod | null;
		kind?: DiscountKind | null;
	},
	deps: WriteDeps = {},
): Promise<boolean> {
	const current = assertWritable(
		await getDiscount(
			{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
			input.storeId,
			input.id,
		),
	);
	const method = input.method ?? (input.kind ? methodOfKind(input.kind) : current.method);
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: DELETE_DOCUMENTS[method],
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.discount.delete",
			resourceType: "shoptify_discount",
			resourceId: input.id,
		},
	});
	const payload = (data.discountCodeDelete ?? data.discountAutomaticDelete) as
		| { userErrors?: ShopifyUserError[] }
		| undefined;
	rejectUserErrors(payload?.userErrors, "Could not delete the discount");
	return true;
}

export interface DiscountBulkResult {
	id: string;
	ok: boolean;
	message: string | null;
}

export interface DiscountBulkOutcome {
	results: DiscountBulkResult[];
	jobId: string | null;
}

const CODE_BULK_DOCUMENTS: Record<DiscountBulkAction, string> = {
	ACTIVATE: `mutation DiscountBulkActivate($ids: [ID!]!) {
		discountCodeBulkActivate(ids: $ids) { job { id } userErrors { field message } }
	}`,
	DEACTIVATE: `mutation DiscountBulkDeactivate($ids: [ID!]!) {
		discountCodeBulkDeactivate(ids: $ids) { job { id } userErrors { field message } }
	}`,
	DELETE: `mutation DiscountBulkDelete($ids: [ID!]!) {
		discountCodeBulkDelete(ids: $ids) { job { id } userErrors { field message } }
	}`,
};

const AUTOMATIC_BULK_DELETE = `mutation DiscountAutomaticBulkDelete($ids: [ID!]!) {
	discountAutomaticBulkDelete(ids: $ids) { job { id } userErrors { field message } }
}`;

export async function bulkDiscounts(
	ctx: ViewerContext,
	input: { storeId: string; ids: string[]; action: DiscountBulkAction },
	deps: WriteDeps = {},
): Promise<DiscountBulkOutcome> {
	const depsForRead = {
		db: ctx.db,
		config: ctx.config,
		fetchImpl: deps.fetchImpl,
	};
	const results: DiscountBulkResult[] = [];
	const codes: string[] = [];
	const automatics: string[] = [];
	for (const id of input.ids) {
		const discount = await getDiscount(depsForRead, input.storeId, id);
		if (!discount) {
			results.push({ id, ok: false, message: "Discount not found." });
			continue;
		}
		if (discount.source === "APP") {
			results.push({
				id,
				ok: false,
				message: "App-owned discounts cannot be changed here.",
			});
			continue;
		}
		if (discount.method === "CODE") codes.push(id);
		else automatics.push(id);
	}
	let jobId: string | null = null;
	if (codes.length > 0) {
		const data = await adminWrite<Record<string, unknown>>(ctx, {
			storeId: input.storeId,
			group: "DISCOUNTS",
			area: "discounts",
			document: CODE_BULK_DOCUMENTS[input.action],
			variables: { ids: codes },
			fetchImpl: deps.fetchImpl,
			audit: {
				action: `shoptify.discount.bulk.${input.action.toLowerCase()}`,
				resourceType: "shoptify_discount",
				newData: { ids: codes },
			},
		});
		const payload = (data.discountCodeBulkActivate ??
			data.discountCodeBulkDeactivate ??
			data.discountCodeBulkDelete) as
			| { job?: { id: string } | null; userErrors?: ShopifyUserError[] }
			| undefined;
		rejectUserErrors(payload?.userErrors, "Could not apply the bulk action");
		jobId = payload?.job?.id ?? null;
		for (const id of codes) {
			results.push({ id, ok: true, message: null });
		}
	}
	if (automatics.length > 0 && input.action === "DELETE") {
		const data = await adminWrite<Record<string, unknown>>(ctx, {
			storeId: input.storeId,
			group: "DISCOUNTS",
			area: "discounts",
			document: AUTOMATIC_BULK_DELETE,
			variables: { ids: automatics },
			fetchImpl: deps.fetchImpl,
			audit: {
				action: "shoptify.discount.bulk.delete",
				resourceType: "shoptify_discount",
				newData: { ids: automatics },
			},
		});
		const payload = data.discountAutomaticBulkDelete as
			| { job?: { id: string } | null; userErrors?: ShopifyUserError[] }
			| undefined;
		rejectUserErrors(payload?.userErrors, "Could not delete the discounts");
		jobId = jobId ?? payload?.job?.id ?? null;
		for (const id of automatics) {
			results.push({ id, ok: true, message: null });
		}
	} else if (automatics.length > 0) {
		for (const id of automatics) {
			try {
				await setDiscountState(
					ctx,
					{
						storeId: input.storeId,
						id,
						active: input.action === "ACTIVATE",
						method: "AUTOMATIC",
					},
					deps,
				);
				results.push({ id, ok: true, message: null });
			} catch (error) {
				results.push({
					id,
					ok: false,
					message: error instanceof Error ? error.message : "Action failed.",
				});
			}
		}
	}
	return { results, jobId };
}

const TAGS_BULK = /* GraphQL */ `
	mutation DiscountBulkTags($ids: [ID!]!, $tags: [String!]!, $add: Boolean!) {
		discountBulkTagsAdd(ids: $ids, tags: $tags) @include(if: $add) {
			job { id }
			userErrors { field message }
		}
		discountBulkTagsRemove(ids: $ids, tags: $tags) @skip(if: $add) {
			job { id }
			userErrors { field message }
		}
	}
`;

export async function tagDiscounts(
	ctx: ViewerContext,
	input: {
		storeId: string;
		ids: string[];
		tags: string[];
		mode: DiscountTagMode;
	},
	deps: WriteDeps = {},
): Promise<string | null> {
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: TAGS_BULK,
		variables: {
			ids: input.ids,
			tags: input.tags,
			add: input.mode === "ADD",
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.discount.tags",
			resourceType: "shoptify_discount",
			newData: { ids: input.ids, tags: input.tags, mode: input.mode },
		},
	});
	const payload = (data.discountBulkTagsAdd ?? data.discountBulkTagsRemove) as
		| { job?: { id: string } | null; userErrors?: ShopifyUserError[] }
		| undefined;
	rejectUserErrors(payload?.userErrors, "Could not update the discount tags");
	return payload?.job?.id ?? null;
}

const JOB_STATUS = /* GraphQL */ `
	query DiscountJob($id: ID!) {
		job(id: $id) { id done }
	}
`;

export async function discountJobStatus(
	deps: AdminDeps,
	input: { storeId: string; id: string },
): Promise<{ id: string; done: boolean }> {
	const data = await adminRead<{
		job?: { id: string; done?: boolean } | null;
	}>(deps, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		key: `job:${input.id}`,
		document: JOB_STATUS,
		variables: { id: input.id },
	});
	if (!data.job) {
		throw new DomainError("NOT_FOUND", "Job not found.");
	}
	return { id: data.job.id, done: Boolean(data.job.done) };
}
