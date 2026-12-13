/**
 * Draft orders and abandoned checkouts.
 *
 * Both are read-through surfaces: Shopify stays the source of truth, and the
 * shared admin cache keeps a screen from re-fetching the same page within its
 * TTL. Draft writes go straight to Shopify and are audited by `adminWrite`.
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

interface MoneySet {
	shopMoney?: { amount?: string; currencyCode?: string };
}

interface PageInfo {
	hasNextPage?: boolean;
	endCursor?: string | null;
}

export interface DraftLineItem {
	title: string;
	quantity: number;
}

export interface DraftOrderShape {
	id: string;
	name: string;
	email: string | null;
	status: string;
	total: number;
	currency: string;
	customerName: string | null;
	lineItems: DraftLineItem[];
	orderId: string | null;
	orderName: string | null;
	/** Invoice delivery state, as the store reports it. */
	invoiceUrl: string | null;
	invoiceSentAt: string | null;
	paymentTermsType: string | null;
	dueInDays: number | null;
	/** Whether any payment schedule is due now (Shopify's `paymentTerms.due`). */
	dueNow: boolean;
	/** First scheduled payment's due date, ISO 8601. */
	dueAt: string | null;
	depositPercentage: number | null;
	createdAt: string | null;
	updatedAt: string | null;
}

export interface ShopifyPage<T> {
	nodes: T[];
	hasNextPage: boolean;
	endCursor: string | null;
}

const DRAFT_FIELDS = /* GraphQL */ `
	id
	name
	email
	status
	totalPriceSet { shopMoney { amount currencyCode } }
	customer { displayName email }
	createdAt
	updatedAt
	order { id name }
	invoiceUrl
	invoiceSentAt
	paymentTerms {
		paymentTermsType
		dueInDays
		due
		paymentSchedules(first: 5) { nodes { issuedAt dueAt } }
	}
	deposit { __typename ... on DepositPercentage { percentage } }
	lineItems(first: 50) {
		nodes { title quantity }
	}
`;

const DRAFT_LIST = /* GraphQL */ `
	query DraftOrders($first: Int!, $after: String, $query: String) {
		draftOrders(first: $first, after: $after, query: $query) {
			nodes { ${DRAFT_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const DRAFT_ONE = /* GraphQL */ `
	query DraftOrder($id: ID!) {
		draftOrder(id: $id) { ${DRAFT_FIELDS} }
	}
`;

const DRAFT_CREATE = /* GraphQL */ `
	mutation DraftOrderCreate($input: DraftOrderInput!) {
		draftOrderCreate(input: $input) {
			draftOrder { ${DRAFT_FIELDS} }
			userErrors { field message }
		}
	}
`;

const DRAFT_UPDATE = /* GraphQL */ `
	mutation DraftOrderUpdate($id: ID!, $input: DraftOrderInput!) {
		draftOrderUpdate(id: $id, input: $input) {
			draftOrder { ${DRAFT_FIELDS} }
			userErrors { field message }
		}
	}
`;

const DRAFT_COMPLETE = /* GraphQL */ `
	mutation DraftOrderComplete($id: ID!) {
		draftOrderComplete(id: $id) {
			draftOrder { ${DRAFT_FIELDS} }
			userErrors { field message }
		}
	}
`;

const DRAFT_DELETE = /* GraphQL */ `
	mutation DraftOrderDelete($input: DraftOrderDeleteInput!) {
		draftOrderDelete(input: $input) {
			deletedId
			userErrors { field message }
		}
	}
`;

interface RawDraft {
	id: string;
	name?: string;
	email?: string | null;
	status?: string;
	totalPriceSet?: MoneySet;
	customer?: { displayName?: string; email?: string } | null;
	createdAt?: string;
	updatedAt?: string;
	order?: { id?: string; name?: string } | null;
	invoiceUrl?: string | null;
	invoiceSentAt?: string | null;
	paymentTerms?: {
		paymentTermsType?: string | null;
		dueInDays?: number | null;
		due?: boolean | null;
		paymentSchedules?: {
			nodes?: { issuedAt?: string | null; dueAt?: string | null }[];
		} | null;
	} | null;
	deposit?: { percentage?: number | null } | null;
	lineItems?: { nodes?: { title?: string; quantity?: number }[] };
}

/**
 * The earliest scheduled payment date, or null when a draft has no schedule.
 *
 * Shopify returns ISO timestamps, so the lexicographic order is chronological;
 * a schedule without `dueAt` is skipped rather than rendered as a date.
 */
function firstScheduledDue(
	schedules: { issuedAt?: string | null; dueAt?: string | null }[] | undefined,
): string | null {
	const dates = (schedules ?? [])
		.map((schedule) => schedule.dueAt)
		.filter((date): date is string => typeof date === "string" && date !== "");
	return dates.length === 0 ? null : dates.sort()[0];
}

function toDraftOrder(raw: RawDraft): DraftOrderShape {
	const money = raw.totalPriceSet?.shopMoney;
	return {
		id: raw.id,
		name: raw.name ?? "",
		email: raw.email ?? raw.customer?.email ?? null,
		status: raw.status ?? "OPEN",
		total: toMinorUnits(money?.amount ?? "0"),
		currency: money?.currencyCode ?? "USD",
		customerName: raw.customer?.displayName ?? null,
		lineItems: (raw.lineItems?.nodes ?? []).map((node) => ({
			title: node.title ?? "",
			quantity: node.quantity ?? 0,
		})),
		orderId: raw.order?.id ?? null,
		orderName: raw.order?.name ?? null,
		invoiceUrl: raw.invoiceUrl ?? null,
		invoiceSentAt: raw.invoiceSentAt ?? null,
		paymentTermsType: raw.paymentTerms?.paymentTermsType ?? null,
		dueInDays: raw.paymentTerms?.dueInDays ?? null,
		dueNow: raw.paymentTerms?.due ?? false,
		dueAt: firstScheduledDue(raw.paymentTerms?.paymentSchedules?.nodes),
		depositPercentage: raw.deposit?.percentage ?? null,
		createdAt: raw.createdAt ?? null,
		updatedAt: raw.updatedAt ?? null,
	};
}

export async function listDraftOrders(
	deps: AdminDeps,
	input: {
		storeId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
	},
): Promise<ShopifyPage<DraftOrderShape>> {
	const data = await adminRead<{
		draftOrders?: { nodes?: RawDraft[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		key: "drafts",
		document: DRAFT_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: input.search ?? null,
		},
	});
	return {
		nodes: (data.draftOrders?.nodes ?? []).map(toDraftOrder),
		hasNextPage: data.draftOrders?.pageInfo?.hasNextPage ?? false,
		endCursor: data.draftOrders?.pageInfo?.endCursor ?? null,
	};
}

export async function getDraftOrder(
	deps: AdminDeps,
	storeId: string,
	id: string,
): Promise<DraftOrderShape | null> {
	const data = await adminRead<{ draftOrder?: RawDraft | null }>(deps, {
		storeId,
		group: "ORDERS",
		area: "orders",
		key: "draft",
		document: DRAFT_ONE,
		variables: { id },
	});
	return data.draftOrder ? toDraftOrder(data.draftOrder) : null;
}

export interface DraftLineInput {
	variantId?: string | null;
	title?: string | null;
	quantity: number;
	originalUnitPrice?: number | null;
}

/** Payment terms a draft can carry, mirroring the admin's choices. */
export type DraftPaymentTermsType = "RECEIPT" | "NET" | "FIXED";

export interface DraftPaymentTermsInput {
	type: DraftPaymentTermsType;
	/** Required for NET. */
	dueInDays?: number | null;
	/** Required for FIXED (YYYY-MM-DD). */
	dueDate?: string | null;
}

export interface DraftInput {
	storeId: string;
	customerEmail?: string | null;
	note?: string | null;
	tags?: readonly string[] | null;
	lineItems: readonly DraftLineInput[];
	paymentTerms?: DraftPaymentTermsInput | null;
	/** Percentage of the total due up front, 0-100. */
	depositPercentage?: number | null;
	reserveInventoryUntil?: string | null;
}

const PAYMENT_TERMS_TEMPLATES = /* GraphQL */ `
	query PaymentTermsTemplates($type: PaymentTermsType!) {
		paymentTermsTemplates(paymentTermsType: $type) {
			id
			name
			dueInDays
			paymentTermsType
		}
	}
`;

/** Map the MES terms choice onto the store's terms type. */
function termsTypeOf(type: DraftPaymentTermsType): string {
	return type;
}

/**
 * Resolve the store's payment-terms template for the chosen terms.
 *
 * The draft API requires a template id (a bare schedule is rejected with
 * "Payment terms template id can not be empty"), so the MES choice is matched
 * against the templates the shop configured. A missing template is reported
 * with the exact terms the operator asked for instead of silently saving the
 * draft without terms.
 */
export async function resolveDraftPaymentTerms(
	deps: AdminDeps,
	storeId: string,
	terms: DraftPaymentTermsInput | null | undefined,
): Promise<{
	paymentTermsTemplateId: string;
	paymentSchedules: { issuedAt: string; dueAt: string }[];
} | null> {
	if (!terms) return null;
	const type = termsTypeOf(terms.type);
	const data = await adminRead<{
		paymentTermsTemplates?: {
			id?: string;
			name?: string;
			dueInDays?: number | null;
			paymentTermsType?: string;
		}[];
	}>(deps, {
		storeId,
		group: "ORDERS",
		area: "orders",
		key: `payment-terms-templates:${type}`,
		document: PAYMENT_TERMS_TEMPLATES,
		variables: { type },
	});
	const templates = (data.paymentTermsTemplates ?? []).filter(
		(template): template is { id: string; dueInDays?: number | null; name?: string } =>
			Boolean(template.id),
	);
	const wantedDays =
		terms.type === "NET" ? Math.trunc(Number(terms.dueInDays ?? 0)) : null;
	const match =
		wantedDays === null
			? templates[0]
			: templates.find((template) => template.dueInDays === wantedDays);
	if (!match) {
		throw new DomainError(
			"VALIDATION_FAILED",
			terms.type === "NET"
				? `This store has no payment-terms template for net ${wantedDays} days. Add it under the store's payment terms in Shopify admin, or pick another term.`
				: "This store has no payment-terms template for that term. Add it under the store's payment terms in Shopify admin.",
			{
				fields: [
					{ field: "paymentTerms.type", message: "No matching template." },
				],
			},
		);
	}
	// The store requires an issue date with net terms, and a schedule also pins
	// a fixed due date, so every resolved term carries one schedule.
	const issuedAt = new Date();
	const dueAt =
		terms.type === "NET"
			? new Date(issuedAt.getTime() + (wantedDays ?? 0) * 24 * 60 * 60 * 1000)
			: terms.type === "FIXED" && terms.dueDate
				? new Date(`${terms.dueDate}T00:00:00.000Z`)
				: issuedAt;
	if (Number.isNaN(dueAt.getTime())) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Choose a due date for fixed payment terms.",
			{
				fields: [
					{ field: "paymentTerms.dueDate", message: "A due date is required." },
				],
			},
		);
	}
	return {
		paymentTermsTemplateId: match.id,
		paymentSchedules: [
			{ issuedAt: issuedAt.toISOString(), dueAt: dueAt.toISOString() },
		],
	};
}

function draftInput(
	input: DraftInput,
	paymentTerms: {
		paymentTermsTemplateId: string;
		paymentSchedules: { issuedAt: string; dueAt: string }[];
	} | null = null,
) {
	return {
		email: input.customerEmail ?? null,
		note: input.note ?? null,
		tags: input.tags && input.tags.length > 0 ? [...input.tags] : null,
		paymentTerms,
		deposit:
			input.depositPercentage === undefined ||
			input.depositPercentage === null
				? null
				: { percentage: input.depositPercentage },
		reserveInventoryUntil: input.reserveInventoryUntil ?? null,
		lineItems: input.lineItems.map((line) =>
			line.variantId
				? { variantId: line.variantId, quantity: line.quantity }
				: {
						title: line.title ?? "Custom item",
						quantity: line.quantity,
						originalUnitPrice:
							line.originalUnitPrice === undefined ||
							line.originalUnitPrice === null
								? null
								: (line.originalUnitPrice / 100).toFixed(2),
					},
		),
	};
}

function draftFromCreate(
	payload:
		| {
				draftOrder?: RawDraft | null;
				userErrors?: ShopifyUserError[];
		  }
		| null
		| undefined,
	action: string,
): DraftOrderShape {
	rejectUserErrors(payload?.userErrors, action);
	if (!payload?.draftOrder) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`${action}: Shopify returned no draft order.`,
		);
	}
	return toDraftOrder(payload.draftOrder);
}

export async function createDraftOrder(
	ctx: ViewerContext,
	input: DraftInput,
	deps: WriteDeps = {},
): Promise<DraftOrderShape> {
	const data = await adminWrite<{
		draftOrderCreate?: {
			draftOrder?: RawDraft | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: DRAFT_CREATE,
		variables: {
			input: draftInput(
				input,
				await resolveDraftPaymentTerms(
					{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
					input.storeId,
					input.paymentTerms,
				),
			),
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.draft.create",
			resourceType: "shoptify_draft_order",
			newData: {
				lineItemCount: input.lineItems.length,
				customerEmail: input.customerEmail ?? null,
			},
		},
	});
	return draftFromCreate(
		data.draftOrderCreate,
		"Could not create the draft order",
	);
}

export async function updateDraftOrder(
	ctx: ViewerContext,
	input: DraftInput & { id: string },
	deps: WriteDeps = {},
): Promise<DraftOrderShape> {
	const data = await adminWrite<{
		draftOrderUpdate?: {
			draftOrder?: RawDraft | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: DRAFT_UPDATE,
		variables: {
			id: input.id,
			input: draftInput(
				input,
				await resolveDraftPaymentTerms(
					{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
					input.storeId,
					input.paymentTerms,
				),
			),
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.draft.update",
			resourceType: "shoptify_draft_order",
			resourceId: input.id,
		},
	});
	return draftFromCreate(
		data.draftOrderUpdate,
		"Could not update the draft order",
	);
}

export async function completeDraftOrder(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<DraftOrderShape> {
	const data = await adminWrite<{
		draftOrderComplete?: {
			draftOrder?: RawDraft | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: DRAFT_COMPLETE,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.draft.complete",
			resourceType: "shoptify_draft_order",
			resourceId: input.id,
		},
	});
	return draftFromCreate(
		data.draftOrderComplete,
		"Could not complete the draft order",
	);
}

export async function deleteDraftOrder(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<boolean> {
	const data = await adminWrite<{
		draftOrderDelete?: {
			deletedId?: string | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: DRAFT_DELETE,
		variables: { input: { id: input.id } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.draft.delete",
			resourceType: "shoptify_draft_order",
			resourceId: input.id,
		},
	});
	rejectUserErrors(
		data.draftOrderDelete?.userErrors,
		"Could not delete the draft order",
	);
	return Boolean(data.draftOrderDelete?.deletedId);
}

/* ------------------------------------------------------------------ */
/* Draft totals, invoices, payment, duplicate, and checkout conversion */
/* ------------------------------------------------------------------ */

const DRAFT_CALCULATE = /* GraphQL */ `
	mutation DraftOrderCalculate($input: DraftOrderInput!) {
		draftOrderCalculate(input: $input) {
			calculatedDraftOrder {
				currencyCode
				subtotalPriceSet { shopMoney { amount currencyCode } }
				totalDiscountsSet { shopMoney { amount currencyCode } }
				totalPriceSet { shopMoney { amount currencyCode } }
				amountDueNowSet { shopMoney { amount currencyCode } }
				amountDueLaterSet { shopMoney { amount currencyCode } }
				shippingLine { originalPriceSet { shopMoney { amount currencyCode } } }
				taxLines { priceSet { shopMoney { amount currencyCode } } }
			}
			userErrors { field message }
		}
	}
`;

const DRAFT_INVOICE_SEND = /* GraphQL */ `
	mutation DraftOrderInvoiceSend($id: ID!, $email: EmailInput) {
		draftOrderInvoiceSend(id: $id, email: $email) {
			draftOrder { ${DRAFT_FIELDS} }
			userErrors { field message }
		}
	}
`;

const DRAFT_DUPLICATE = /* GraphQL */ `
	mutation DraftOrderDuplicate($id: ID) {
		draftOrderDuplicate(id: $id) {
			draftOrder { ${DRAFT_FIELDS} }
			userErrors { field message }
		}
	}
`;

const ORDER_FINANCIAL_STATUS = /* GraphQL */ `
	query CompletedOrderStatus($id: ID!) {
		order(id: $id) {
			id
			displayFinancialStatus
		}
	}
`;

const ORDER_MARK_PAID = /* GraphQL */ `
	mutation MarkDraftOrderPaid($input: OrderMarkAsPaidInput!) {
		orderMarkAsPaid(input: $input) {
			order { id displayFinancialStatus }
			userErrors { field message }
		}
	}
`;

const CHECKOUT_DETAIL = /* GraphQL */ `
	query CheckoutForDraft($id: ID!) {
		abandonedCheckout(id: $id) {
			id
			name
			abandonedCheckoutUrl
			customer { displayName email }
			lineItems(first: 50) {
				nodes {
					title
					quantity
					variant { id }
					originalUnitPriceSet { shopMoney { amount currencyCode } }
				}
			}
		}
	}
`;

export interface DraftTotals {
	currency: string;
	/** All amounts are minor units in `currency`. */
	subtotal: number;
	discountTotal: number;
	shipping: number;
	tax: number;
	total: number;
	amountDueNow: number;
	amountDueLater: number;
}

interface RawCalculatedDraft {
	currencyCode?: string;
	subtotalPriceSet?: MoneySet;
	totalDiscountsSet?: MoneySet;
	totalPriceSet?: MoneySet;
	amountDueNowSet?: MoneySet;
	amountDueLaterSet?: MoneySet;
	shippingLine?: { originalPriceSet?: MoneySet } | null;
	taxLines?: { priceSet?: MoneySet }[];
}

function toDraftTotals(raw: RawCalculatedDraft): DraftTotals {
	const currency = raw.currencyCode ?? "USD";
	const amount = (set?: MoneySet) => toMinorUnits(set?.shopMoney?.amount ?? "0");
	return {
		currency,
		subtotal: amount(raw.subtotalPriceSet),
		discountTotal: amount(raw.totalDiscountsSet),
		shipping: amount(raw.shippingLine?.originalPriceSet),
		tax: (raw.taxLines ?? []).reduce(
			(sum, line) => sum + amount(line.priceSet),
			0,
		),
		total: amount(raw.totalPriceSet),
		amountDueNow: amount(raw.amountDueNowSet),
		amountDueLater: amount(raw.amountDueLaterSet),
	};
}

/** Preview a draft's totals without saving it. */
export async function calculateDraftOrder(
	deps: AdminDeps,
	input: DraftInput,
): Promise<DraftTotals> {
	const data = await adminRead<{
		draftOrderCalculate?: {
			calculatedDraftOrder?: RawCalculatedDraft | null;
			userErrors?: ShopifyUserError[];
		};
	}>(deps, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		key: "draft-calculate",
		document: DRAFT_CALCULATE,
		variables: {
			input: draftInput(
				input,
				await resolveDraftPaymentTerms(deps, input.storeId, input.paymentTerms),
			),
		},
	});
	// The calculation returns userErrors for an invalid input even though it
	// reads nothing; surface them like a write so the form can point at a field.
	const payload = data.draftOrderCalculate;
	const errors = payload?.userErrors ?? [];
	if (errors.length > 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Could not calculate the draft order: ${errors.map((error) => error.message).join("; ")}`,
			{
				fields: errors.map((error) => ({
					field: error.field?.join(".") ?? null,
					message: error.message,
				})),
			},
		);
	}
	if (!payload?.calculatedDraftOrder) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify did not return calculated totals for this draft.",
		);
	}
	return toDraftTotals(payload.calculatedDraftOrder);
}

export interface DraftInvoiceInput {
	storeId: string;
	id: string;
	email?: string | null;
	subject?: string | null;
	customMessage?: string | null;
}

/** Send the draft invoice; a delivery failure leaves the draft untouched. */
export async function sendDraftInvoice(
	ctx: ViewerContext,
	input: DraftInvoiceInput,
	deps: WriteDeps = {},
): Promise<DraftOrderShape> {
	const email: Record<string, string | null> = {};
	if (input.email?.trim()) email.to = input.email.trim();
	if (input.subject?.trim()) email.subject = input.subject.trim();
	if (input.customMessage?.trim()) email.customMessage = input.customMessage.trim();
	const data = await adminWrite<{
		draftOrderInvoiceSend?: {
			draftOrder?: RawDraft | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: DRAFT_INVOICE_SEND,
		variables: {
			id: input.id,
			email: Object.keys(email).length > 0 ? email : null,
		},
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.draft.invoice",
			resourceType: "shoptify_draft_order",
			resourceId: input.id,
			newData: { to: email.to ?? null, hasSubject: Boolean(email.subject) },
		},
	});
	return draftFromCreate(
		data.draftOrderInvoiceSend,
		"Could not send the draft invoice",
	);
}

/** Duplicate a draft; the original is untouched. */
export async function duplicateDraftOrder(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<DraftOrderShape> {
	const data = await adminWrite<{
		draftOrderDuplicate?: {
			draftOrder?: RawDraft | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: DRAFT_DUPLICATE,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.draft.duplicate",
			resourceType: "shoptify_draft_order",
			resourceId: input.id,
		},
	});
	return draftFromCreate(
		data.draftOrderDuplicate,
		"Could not duplicate the draft order",
	);
}

/**
 * Complete a draft and mark the resulting order paid.
 *
 * The draft API no longer has a mark-paid mutation, so the admin's "Mark as
 * paid" is two calls: complete the draft into an order, then mark that order.
 * A failure in the second call reports "the order exists but is unpaid"
 * rather than pretending the whole action failed.
 */
export async function markDraftPaid(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<DraftOrderShape> {
	const completed = await adminWrite<{
		draftOrderComplete?: {
			draftOrder?: RawDraft | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: DRAFT_COMPLETE,
		variables: { id: input.id },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.draft.complete",
			resourceType: "shoptify_draft_order",
			resourceId: input.id,
			newData: { forPayment: true },
		},
	});
	const draft = draftFromCreate(
		completed.draftOrderComplete,
		"Could not complete the draft order",
	);
	const orderId = draft.orderId;
	if (!orderId) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify completed the draft but returned no order to mark paid.",
		);
	}
	// Completing a draft can already mark the order paid (the dev store does,
	// and so do stores with a manual payment gateway). Read the state first:
	// asking the store to pay an already-paid order is rejected.
	const current = await adminRead<{
		order?: { displayFinancialStatus?: string | null } | null;
	}>(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{
			storeId: input.storeId,
			group: "ORDERS",
			area: "orders",
			key: `completed-order:${orderId}`,
			document: ORDER_FINANCIAL_STATUS,
			variables: { id: orderId },
		},
	);
	if (current.order?.displayFinancialStatus === "PAID") {
		return draft;
	}

	const paid = await adminWrite<{
		orderMarkAsPaid?: {
			order?: { id?: string } | null;
			userErrors?: ShopifyUserError[];
		};
	}>(ctx, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		document: ORDER_MARK_PAID,
		variables: { input: { id: orderId } },
		fetchImpl: deps.fetchImpl,
		audit: {
			action: "shoptify.order.mark_paid",
			resourceType: "shoptify_order",
			resourceId: orderId,
			newData: { fromDraft: input.id },
		},
	});
	rejectUserErrors(
		paid.orderMarkAsPaid?.userErrors,
		"The order was created but could not be marked paid",
	);
	return draft;
}

interface RawCheckoutLine {
	title?: string;
	quantity?: number;
	variant?: { id?: string } | null;
	originalUnitPriceSet?: MoneySet;
}

/** Copy an abandoned checkout into a draft, leaving the checkout untouched. */
export async function convertCheckoutToDraft(
	ctx: ViewerContext,
	input: { storeId: string; id: string },
	deps: WriteDeps = {},
): Promise<DraftOrderShape> {
	const checkoutData = await adminRead<{
		abandonedCheckout?: {
			id?: string;
			name?: string;
			customer?: { displayName?: string; email?: string } | null;
			lineItems?: { nodes?: RawCheckoutLine[] };
		} | null;
	}>(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		{
			storeId: input.storeId,
			group: "ORDERS",
			area: "orders",
			key: "checkout-for-draft",
			document: CHECKOUT_DETAIL,
			variables: { id: input.id },
		},
	);
	const checkout = checkoutData.abandonedCheckout;
	if (!checkout) {
		throw new DomainError(
			"NOT_FOUND",
			"That abandoned checkout no longer exists in Shopify.",
		);
	}
	const lines = (checkout.lineItems?.nodes ?? []).filter(
		(line) => (line.quantity ?? 0) > 0 && (line.title || line.variant?.id),
	);
	if (lines.length === 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"That checkout has no line items, so there is nothing to convert.",
		);
	}

	return createDraftOrder(
		ctx,
		{
			storeId: input.storeId,
			customerEmail: checkout.customer?.email ?? null,
			lineItems: lines.map((line) => ({
				variantId: line.variant?.id ?? null,
				title: line.title ?? null,
				quantity: line.quantity ?? 0,
				originalUnitPrice: line.originalUnitPriceSet?.shopMoney?.amount
					? toMinorUnits(line.originalUnitPriceSet.shopMoney.amount)
					: null,
			})),
		},
		deps,
	);
}

/* ------------------------------------------------------------------ */
/* Abandoned checkouts                                                 */
/* ------------------------------------------------------------------ */

export interface AbandonedCheckoutShape {
	id: string;
	name: string;
	total: number;
	currency: string;
	customerName: string | null;
	customerEmail: string | null;
	recoveryUrl: string | null;
	lineItemCount: number;
	lineItems: DraftLineItem[];
	createdAt: string | null;
}

const CHECKOUT_FIELDS = /* GraphQL */ `
	id
	name
	abandonedCheckoutUrl
	createdAt
	totalPriceSet { shopMoney { amount currencyCode } }
	customer { displayName email }
	lineItems(first: 50) {
		nodes { title quantity }
	}
`;

const CHECKOUT_LIST = /* GraphQL */ `
	query AbandonedCheckouts($first: Int!, $after: String, $query: String) {
		abandonedCheckouts(first: $first, after: $after, query: $query) {
			nodes { ${CHECKOUT_FIELDS} }
			pageInfo { hasNextPage endCursor }
		}
	}
`;

const CHECKOUT_ONE = /* GraphQL */ `
	query AbandonedCheckout($id: ID!) {
		abandonedCheckout(id: $id) { ${CHECKOUT_FIELDS} }
	}
`;

interface RawCheckout {
	id: string;
	name?: string;
	abandonedCheckoutUrl?: string | null;
	createdAt?: string;
	totalPriceSet?: MoneySet;
	customer?: { displayName?: string; email?: string } | null;
	lineItems?: { nodes?: { title?: string; quantity?: number }[] };
}

function toCheckout(raw: RawCheckout): AbandonedCheckoutShape {
	const money = raw.totalPriceSet?.shopMoney;
	const lineItems = (raw.lineItems?.nodes ?? []).map((node) => ({
		title: node.title ?? "",
		quantity: node.quantity ?? 0,
	}));
	return {
		id: raw.id,
		name: raw.name ?? "",
		total: toMinorUnits(money?.amount ?? "0"),
		currency: money?.currencyCode ?? "USD",
		customerName: raw.customer?.displayName ?? null,
		customerEmail: raw.customer?.email ?? null,
		recoveryUrl: raw.abandonedCheckoutUrl ?? null,
		lineItemCount: lineItems.reduce((count, item) => count + item.quantity, 0),
		lineItems,
		createdAt: raw.createdAt ?? null,
	};
}

export async function listAbandonedCheckouts(
	deps: AdminDeps,
	input: {
		storeId: string;
		first?: number | null;
		after?: string | null;
		search?: string | null;
	},
): Promise<ShopifyPage<AbandonedCheckoutShape>> {
	const data = await adminRead<{
		abandonedCheckouts?: { nodes?: RawCheckout[]; pageInfo?: PageInfo };
	}>(deps, {
		storeId: input.storeId,
		group: "ORDERS",
		area: "orders",
		key: "checkouts",
		document: CHECKOUT_LIST,
		variables: {
			first: clampShopifyPage(input.first),
			after: input.after ?? null,
			query: input.search ?? null,
		},
	});
	return {
		nodes: (data.abandonedCheckouts?.nodes ?? []).map(toCheckout),
		hasNextPage: data.abandonedCheckouts?.pageInfo?.hasNextPage ?? false,
		endCursor: data.abandonedCheckouts?.pageInfo?.endCursor ?? null,
	};
}

export async function getAbandonedCheckout(
	deps: AdminDeps,
	storeId: string,
	id: string,
): Promise<AbandonedCheckoutShape | null> {
	const data = await adminRead<{ abandonedCheckout?: RawCheckout | null }>(
		deps,
		{
			storeId,
			group: "ORDERS",
			area: "orders",
			key: "checkout",
			document: CHECKOUT_ONE,
			variables: { id },
		},
	);
	return data.abandonedCheckout ? toCheckout(data.abandonedCheckout) : null;
}
