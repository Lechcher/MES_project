/**
 * Discount management: code and automatic basic discounts plus code and
 * automatic free-shipping discounts.
 *
 * Shopify owns the discount lifecycle; reads are cached briefly, writes go
 * through `adminWrite` and are audited. Expiry is Shopify state, surfaced as
 * the node status so the interface can render expired discounts read-only.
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

export type DiscountKind =
	| "CODE_BASIC"
	| "AUTOMATIC_BASIC"
	| "CODE_FREE_SHIPPING"
	| "AUTOMATIC_FREE_SHIPPING";

export interface DiscountShape {
	id: string;
	kind: DiscountKind;
	title: string;
	status: string;
	startsAt: string | null;
	endsAt: string | null;
	summary: string | null;
	code: string | null;
	percentage: number | null;
	amount: number | null;
	currency: string | null;
	usageLimit: number | null;
	usageCount: number | null;
}

const DISCOUNT_FRAGMENT = /* GraphQL */ `
	title
	status
	startsAt
	endsAt
	summary
`;

const BASIC_VALUE_FRAGMENT = /* GraphQL */ `
	${DISCOUNT_FRAGMENT}
	asyncUsageCount
	customerGets {
		value {
			... on DiscountPercentage { percentage }
			... on DiscountAmount {
				amount { amount currencyCode }
			}
		}
	}
`;

const CODE_BASIC_FRAGMENT = /* GraphQL */ `
	... on DiscountCodeBasic {
		${BASIC_VALUE_FRAGMENT}
		usageLimit
		codes(first: 1) { nodes { code } }
	}
`;

const AUTOMATIC_BASIC_FRAGMENT = /* GraphQL */ `
	... on DiscountAutomaticBasic {
		${BASIC_VALUE_FRAGMENT}
	}
`;

const CODE_FREE_SHIPPING_FRAGMENT = /* GraphQL */ `
	... on DiscountCodeFreeShipping {
		${DISCOUNT_FRAGMENT}
		usageLimit
		asyncUsageCount
		codes(first: 1) { nodes { code } }
	}
`;

const AUTOMATIC_FREE_SHIPPING_FRAGMENT = /* GraphQL */ `
	... on DiscountAutomaticFreeShipping {
		${DISCOUNT_FRAGMENT}
	}
`;

const DISCOUNT_LIST = /* GraphQL */ `
	query Discounts($first: Int!, $after: String, $query: String) {
		discountNodes(first: $first, after: $after, query: $query) {
			nodes {
				id
				discount {
					${CODE_BASIC_FRAGMENT}
					${AUTOMATIC_BASIC_FRAGMENT}
					${CODE_FREE_SHIPPING_FRAGMENT}
					${AUTOMATIC_FREE_SHIPPING_FRAGMENT}
				}
			}
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const DISCOUNT_ONE = /* GraphQL */ `
	query DiscountNode($id: ID!) {
		discountNode(id: $id) {
			id
			discount {
				${CODE_BASIC_FRAGMENT}
				${AUTOMATIC_BASIC_FRAGMENT}
				${CODE_FREE_SHIPPING_FRAGMENT}
				${AUTOMATIC_FREE_SHIPPING_FRAGMENT}
			}
		}
	}
`;

interface RawDiscount {
	__typename?: string;
	id: string;
	title?: string;
	status?: string;
	startsAt?: string | null;
	endsAt?: string | null;
	summary?: string | null;
	code?: string | null;
	usageLimit?: number | null;
	asyncUsageCount?: number | null;
	codes?: { nodes?: { code?: string }[] };
	customerGets?: {
		value?: {
			percentage?: number;
			amount?: { amount?: string; currencyCode?: string };
		};
	};
}

interface RawDiscountNode {
	id: string;
	discount?: RawDiscount | null;
}

/** The DiscountNode carries the mutation id; the union carries the content. */
function fromNode(node: RawDiscountNode): RawDiscount | null {
	if (!node.discount) return null;
	return { ...node.discount, id: node.id };
}

function kindOf(raw: RawDiscount): DiscountKind {
	switch (raw.__typename) {
		case "DiscountAutomaticBasic":
			return "AUTOMATIC_BASIC";
		case "DiscountCodeFreeShipping":
			return "CODE_FREE_SHIPPING";
		case "DiscountAutomaticFreeShipping":
			return "AUTOMATIC_FREE_SHIPPING";
		default:
			return "CODE_BASIC";
	}
}

function toDiscount(raw: RawDiscount): DiscountShape {
	const value = raw.customerGets?.value;
	return {
		id: raw.id,
		kind: kindOf(raw),
		title: raw.title ?? "",
		status: raw.status ?? "",
		startsAt: raw.startsAt ?? null,
		endsAt: raw.endsAt ?? null,
		summary: raw.summary ?? null,
		code: raw.codes?.nodes?.[0]?.code ?? null,
		percentage:
			value?.percentage === undefined || value.percentage === null
				? null
				: Math.round(value.percentage * 100),
		amount: value?.amount ? toMinorUnits(value.amount.amount ?? "0") : null,
		currency: value?.amount?.currencyCode ?? null,
		usageLimit: raw.usageLimit ?? null,
		usageCount: raw.asyncUsageCount ?? null,
	};
}

export async function listDiscounts(
	deps: AdminDeps,
	input: {
		storeId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
	},
): Promise<ShopifyPage<DiscountShape>> {
	const data = await adminRead<{
		discountNodes?: { nodes?: RawDiscountNode[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		key: "list",
		document: DISCOUNT_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: input.search ?? null,
		},
	});
	const connection = data.discountNodes;
	return {
		nodes: (connection?.nodes ?? [])
			.map(fromNode)
			.filter((node): node is RawDiscount => node !== null)
			.map(toDiscount),
		hasNextPage: connection?.pageInfo?.hasNextPage ?? false,
		endCursor: connection?.pageInfo?.endCursor ?? null,
	};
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
			key: "one",
			document: DISCOUNT_ONE,
			variables: { id },
		},
	);
	const node = data.discountNode;
	if (!node) return null;
	const raw = fromNode(node);
	return raw ? toDiscount(raw) : null;
}

const CREATE_DOCUMENTS: Record<DiscountKind, string> = {
	CODE_BASIC: `mutation DiscountCreate($input: DiscountCodeBasicInput!) {
		discountCodeBasicCreate(input: $input) {
			codeDiscountNode { id }
			userErrors { field message }
		}
	}`,
	AUTOMATIC_BASIC: `mutation DiscountCreate($input: DiscountAutomaticBasicInput!) {
		discountAutomaticBasicCreate(input: $input) {
			automaticDiscountNode { id }
			userErrors { field message }
		}
	}`,
	CODE_FREE_SHIPPING: `mutation DiscountCreate($input: DiscountCodeFreeShippingInput!) {
		discountCodeFreeShippingCreate(input: $input) {
			codeDiscountNode { id }
			userErrors { field message }
		}
	}`,
	AUTOMATIC_FREE_SHIPPING: `mutation DiscountCreate($input: DiscountAutomaticFreeShippingInput!) {
		discountAutomaticFreeShippingCreate(input: $input) {
			automaticDiscountNode { id }
			userErrors { field message }
		}
	}`,
};

const UPDATE_DOCUMENTS: Record<DiscountKind, string> = {
	CODE_BASIC: `mutation DiscountUpdate($id: ID!, $input: DiscountCodeBasicInput!) {
		discountCodeBasicUpdate(id: $id, input: $input) {
			codeDiscountNode { id }
			userErrors { field message }
		}
	}`,
	AUTOMATIC_BASIC: `mutation DiscountUpdate($id: ID!, $input: DiscountAutomaticBasicInput!) {
		discountAutomaticBasicUpdate(id: $id, input: $input) {
			automaticDiscountNode { id }
			userErrors { field message }
		}
	}`,
	CODE_FREE_SHIPPING: `mutation DiscountUpdate($id: ID!, $input: DiscountCodeFreeShippingInput!) {
		discountCodeFreeShippingUpdate(id: $id, input: $input) {
			codeDiscountNode { id }
			userErrors { field message }
		}
	}`,
	AUTOMATIC_FREE_SHIPPING: `mutation DiscountUpdate($id: ID!, $input: DiscountAutomaticFreeShippingInput!) {
		discountAutomaticFreeShippingUpdate(id: $id, input: $input) {
			automaticDiscountNode { id }
			userErrors { field message }
		}
	}`,
};

const ACTIVATE_DOCUMENTS: Record<DiscountKind, string> = {
	CODE_BASIC: `mutation DiscountActivate($id: ID!) { discountCodeActivate(id: $id) { userErrors { field message } } }`,
	AUTOMATIC_BASIC: `mutation DiscountActivate($id: ID!) { discountAutomaticActivate(id: $id) { userErrors { field message } } }`,
	CODE_FREE_SHIPPING: `mutation DiscountActivate($id: ID!) { discountCodeActivate(id: $id) { userErrors { field message } } }`,
	AUTOMATIC_FREE_SHIPPING: `mutation DiscountActivate($id: ID!) { discountAutomaticActivate(id: $id) { userErrors { field message } } }`,
};

const DEACTIVATE_DOCUMENTS: Record<DiscountKind, string> = {
	CODE_BASIC: `mutation DiscountDeactivate($id: ID!) { discountCodeDeactivate(id: $id) { userErrors { field message } } }`,
	AUTOMATIC_BASIC: `mutation DiscountDeactivate($id: ID!) { discountAutomaticDeactivate(id: $id) { userErrors { field message } } }`,
	CODE_FREE_SHIPPING: `mutation DiscountDeactivate($id: ID!) { discountCodeDeactivate(id: $id) { userErrors { field message } } }`,
	AUTOMATIC_FREE_SHIPPING: `mutation DiscountDeactivate($id: ID!) { discountAutomaticDeactivate(id: $id) { userErrors { field message } } }`,
};

const DELETE_DOCUMENTS: Record<DiscountKind, string> = {
	CODE_BASIC: `mutation DiscountDelete($id: ID!) { discountCodeDelete(id: $id) { userErrors { field message } } }`,
	AUTOMATIC_BASIC: `mutation DiscountDelete($id: ID!) { discountAutomaticDelete(id: $id) { userErrors { field message } } }`,
	CODE_FREE_SHIPPING: `mutation DiscountDelete($id: ID!) { discountCodeDelete(id: $id) { userErrors { field message } } }`,
	AUTOMATIC_FREE_SHIPPING: `mutation DiscountDelete($id: ID!) { discountAutomaticDelete(id: $id) { userErrors { field message } } }`,
};

export interface DiscountInput {
	storeId: string;
	kind: DiscountKind;
	title: string;
	code?: string | null;
	/** Percentage as a whole number (10 = 10%). */
	percentage?: number | null;
	/** Fixed amount in minor units. */
	amount?: number | null;
	currency?: string | null;
	startsAt: string;
	endsAt?: string | null;
	usageLimit?: number | null;
}

function discountInput(input: DiscountInput) {
	const base = {
		title: input.title,
		startsAt: input.startsAt,
		endsAt: input.endsAt ?? null,
		usageLimit: input.usageLimit ?? null,
		customerSelection: { all: true },
	};
	const withCode = {
		...base,
		code: input.code ?? "",
	};
	if (
		input.kind === "CODE_FREE_SHIPPING" ||
		input.kind === "AUTOMATIC_FREE_SHIPPING"
	) {
		const shipping = {
			...base,
			destination: { all: true },
		};
		return input.kind === "CODE_FREE_SHIPPING"
			? { ...shipping, code: input.code ?? "" }
			: shipping;
	}
	const value =
		input.percentage !== null && input.percentage !== undefined
			? { percentage: input.percentage / 100 }
			: {
					discountAmount: {
						amount: {
							amount: ((input.amount ?? 0) / 100).toFixed(2),
							currencyCode: input.currency ?? "USD",
						},
						appliesOnEachItem: false,
					},
				};
	const paid = {
		...base,
		customerGets: { items: { all: true }, value },
	};
	return input.kind === "CODE_BASIC" ? { ...paid, code: withCode.code } : paid;
}

function idOf(payload: Record<string, unknown> | undefined): string | null {
	const node =
		(payload?.codeDiscountNode as { id?: string } | null) ??
		(payload?.automaticDiscountNode as { id?: string } | null);
	return node?.id ?? null;
}

function writePayload(
	data: Record<string, unknown> | undefined,
	kind: DiscountKind,
	action: string,
): { id: string | null } {
	const payload =
		kind === "CODE_BASIC" || kind === "CODE_FREE_SHIPPING"
			? (data?.discountCodeBasicCreate ??
				data?.discountCodeFreeShippingCreate ??
				data?.discountCodeBasicUpdate ??
				data?.discountCodeFreeShippingUpdate)
			: (data?.discountAutomaticBasicCreate ??
				data?.discountAutomaticFreeShippingCreate ??
				data?.discountAutomaticBasicUpdate ??
				data?.discountAutomaticFreeShippingUpdate);
	if (!payload) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`${action}: Shopify returned no payload.`,
		);
	}
	const typed = payload as { userErrors?: ShopifyUserError[] };
	rejectUserErrors(typed.userErrors, action);
	return { id: idOf(payload as Record<string, unknown>) };
}

export async function createDiscount(
	ctx: ViewerContext,
	input: DiscountInput,
	deps: WriteDeps = {},
): Promise<string | null> {
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: CREATE_DOCUMENTS[input.kind],
		variables: { input: discountInput(input) },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.discount.create",
			resourceType: "shoptify_discount",
			newData: {
				kind: input.kind,
				title: input.title,
				code: input.code ?? null,
			},
		},
	});
	return writePayload(data, input.kind, "Could not create the discount").id;
}

export async function updateDiscount(
	ctx: ViewerContext,
	input: DiscountInput & { id: string },
	deps: WriteDeps = {},
): Promise<string | null> {
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: UPDATE_DOCUMENTS[input.kind],
		variables: { id: input.id, input: discountInput(input) },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.discount.update",
			resourceType: "shoptify_discount",
			resourceId: input.id,
			newData: { title: input.title },
		},
	});
	return writePayload(data, input.kind, "Could not update the discount").id;
}

async function setDiscountState(
	ctx: ViewerContext,
	input: { storeId: string; id: string; kind: DiscountKind; active: boolean },
	deps: WriteDeps,
): Promise<boolean> {
	const documents = input.active ? ACTIVATE_DOCUMENTS : DEACTIVATE_DOCUMENTS;
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: documents[input.kind],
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
	input: { storeId: string; id: string; kind: DiscountKind },
	deps: WriteDeps = {},
): Promise<boolean> {
	return setDiscountState(ctx, { ...input, active: true }, deps);
}

export async function deactivateDiscount(
	ctx: ViewerContext,
	input: { storeId: string; id: string; kind: DiscountKind },
	deps: WriteDeps = {},
): Promise<boolean> {
	return setDiscountState(ctx, { ...input, active: false }, deps);
}

export async function deleteDiscount(
	ctx: ViewerContext,
	input: { storeId: string; id: string; kind: DiscountKind },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<Record<string, unknown>>(ctx, {
		storeId: input.storeId,
		group: "DISCOUNTS",
		area: "discounts",
		document: DELETE_DOCUMENTS[input.kind],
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
