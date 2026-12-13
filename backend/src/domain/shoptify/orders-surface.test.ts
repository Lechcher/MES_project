import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	shoptifyOrders,
	shoptifyStores,
	systemAuditLogs,
	user,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import {
	calculateDraftOrder,
	completeDraftOrder,
	convertCheckoutToDraft,
	createDraftOrder,
	deleteDraftOrder,
	resolveDraftPaymentTerms,
	duplicateDraftOrder,
	getAbandonedCheckout,
	getDraftOrder,
	listAbandonedCheckouts,
	listDraftOrders,
	markDraftPaid,
	sendDraftInvoice,
	updateDraftOrder,
} from "./orders-surface";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "b".repeat(64);
const SHOP = "drafts.myshopify.com";

beforeEach(() => {
	resetAdminCache();
});

async function setup(groups: string[] = ["ORDERS"]) {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-2",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Draft Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_drafts", decodeTokenEncryptionKey(KEY)),
		managedGroups: groups,
	});
	const config = loadConfig({
		NODE_ENV: "test",
		SHOPIFY_TOKEN_ENCRYPTION_KEY: KEY,
	});
	const ctx = createContext({
		db,
		config,
		request: { ipAddress: null, userAgent: "test" },
		viewer: {
			id: adminId,
			userCode: "ADMIN-2",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, config, ctx };
}

function transport(
	payloadFor: (body: {
		query?: string;
		variables?: Record<string, unknown>;
	}) => unknown,
	seen: { bodies: { query?: string; variables?: Record<string, unknown> }[] },
) {
	return (async (_input: string | URL | Request, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body ?? "{}")) as {
			query?: string;
			variables?: Record<string, unknown>;
		};
		seen.bodies.push(body);
		return new Response(JSON.stringify(payloadFor(body)), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as unknown as typeof fetch;
}

const draftNode = {
	id: "gid://shopify/DraftOrder/1",
	name: "#D1",
	email: "buyer@example.com",
	status: "OPEN",
	totalPriceSet: { shopMoney: { amount: "125.50", currencyCode: "USD" } },
	customer: { displayName: "Buyer", email: "buyer@example.com" },
	createdAt: "2026-12-01T00:00:00Z",
	updatedAt: "2026-12-02T00:00:00Z",
	order: null,
	lineItems: { nodes: [{ title: "Desk Lamp", quantity: 2 }] },
	paymentTerms: {
		paymentTermsType: "NET",
		dueInDays: 30,
		// Shopify's `due` is a boolean flag, not a date.
		due: false,
		paymentSchedules: {
			nodes: [
				{ issuedAt: "2026-12-01T00:00:00Z", dueAt: "2026-12-31T00:00:00Z" },
			],
		},
	},
};

describe("draft orders", () => {
	test("lists drafts with minor-unit totals and paging", async () => {
		const { db, storeId, config } = await setup();
		const seen = {
			bodies: [] as { query?: string; variables?: Record<string, unknown> }[],
		};
		const fetchImpl = transport(
			() => ({
				data: {
					draftOrders: {
						nodes: [draftNode],
						pageInfo: { hasNextPage: true, endCursor: "c1" },
					},
				},
			}),
			seen,
		);

		const page = await listDraftOrders(
			{ db, config, fetchImpl },
			{ storeId, first: 2 },
		);

		expect(page.nodes[0]?.total).toBe(12550);
		expect(page.nodes[0]?.lineItems).toEqual([
			{ title: "Desk Lamp", quantity: 2 },
		]);
		// A false `due` flag used to land in a DateTime field and failed the
		// whole page's serialisation, so the two values stay separate.
		expect(page.nodes[0]?.dueNow).toBe(false);
		expect(page.nodes[0]?.dueAt).toBe("2026-12-31T00:00:00Z");
		expect(seen.bodies[0]?.query).toContain("paymentSchedules(first: 5)");
		expect(page.hasNextPage).toBe(true);
		expect(page.endCursor).toBe("c1");
		expect(seen.bodies[0]?.variables).toMatchObject({ first: 2 });
	});

	test("a draft without payment terms has no due date and is not due", async () => {
		const { db, storeId, config } = await setup();
		const { paymentTerms: _omitted, ...withoutTerms } = draftNode;
		const result = await getDraftOrder(
			{
				db,
				config,
				fetchImpl: transport(() => ({ data: { draftOrder: withoutTerms } }), {
					bodies: [],
				}),
			},
			storeId,
			draftNode.id,
		);
		expect(result?.dueNow).toBe(false);
		expect(result?.dueAt).toBeNull();
	});

	test("creates a draft mapping variant and custom lines", async () => {
		const { db, ctx, storeId, config } = await setup();
		const seen = {
			bodies: [] as { query?: string; variables?: Record<string, unknown> }[],
		};
		const fetchImpl = transport(
			() => ({
				data: {
					draftOrderCreate: { draftOrder: draftNode, userErrors: [] },
				},
			}),
			seen,
		);

		const draft = await createDraftOrder(
			ctx,
			{
				storeId,
				customerEmail: "buyer@example.com",
				lineItems: [
					{ variantId: "gid://shopify/ProductVariant/9", quantity: 1 },
					{ title: "Gift wrap", quantity: 1, originalUnitPrice: 500 },
				],
			},
			{ fetchImpl },
		);

		expect(draft.id).toBe(draftNode.id);
		const input = seen.bodies[0]?.variables?.input as {
			lineItems: {
				variantId?: string;
				title?: string;
				originalUnitPrice?: string;
				quantity?: number;
			}[];
		};
		expect(input.lineItems[0]).toEqual({
			variantId: "gid://shopify/ProductVariant/9",
			quantity: 1,
		});
		expect(input.lineItems[1]).toMatchObject({
			title: "Gift wrap",
			originalUnitPrice: "5.00",
		});

		const events = await db.select().from(systemAuditLogs);
		expect(events.map((event) => event.action)).toEqual([
			"shoptify.draft.create",
		]);
	});

	test("updates, completes, and deletes a draft", async () => {
		const { db, ctx, storeId, config } = await setup();
		const seen = {
			bodies: [] as { query?: string; variables?: Record<string, unknown> }[],
		};
		const fetchImpl = transport((body) => {
			if (body.query?.includes("DraftOrderUpdate")) {
				return {
					data: {
						draftOrderUpdate: {
							draftOrder: { ...draftNode, name: "#D2" },
							userErrors: [],
						},
					},
				};
			}
			if (body.query?.includes("DraftOrderComplete")) {
				return {
					data: {
						draftOrderComplete: {
							draftOrder: {
								...draftNode,
								status: "COMPLETED",
								order: { id: "gid://shopify/Order/9", name: "#1009" },
							},
							userErrors: [],
						},
					},
				};
			}
			return {
				data: { draftOrderDelete: { deletedId: draftNode.id, userErrors: [] } },
			};
		}, seen);

		const updated = await updateDraftOrder(
			ctx,
			{
				storeId,
				id: draftNode.id,
				lineItems: [
					{ variantId: "gid://shopify/ProductVariant/9", quantity: 2 },
				],
			},
			{ fetchImpl },
		);
		expect(updated.name).toBe("#D2");

		const completed = await completeDraftOrder(
			ctx,
			{ storeId, id: draftNode.id },
			{ fetchImpl },
		);
		expect(completed.status).toBe("COMPLETED");
		expect(completed.orderId).toBe("gid://shopify/Order/9");

		expect(
			await deleteDraftOrder(ctx, { storeId, id: draftNode.id }, { fetchImpl }),
		).toBe(true);

		expect(
			(await db.select().from(systemAuditLogs)).map((row) => row.action),
		).toEqual([
			"shoptify.draft.update",
			"shoptify.draft.complete",
			"shoptify.draft.delete",
		]);
	});

	test("a Shopify field error becomes a validation error naming the field", async () => {
		const { db, ctx, storeId, config } = await setup();
		const fetchImpl = transport(
			() => ({
				data: {
					draftOrderCreate: {
						draftOrder: null,
						userErrors: [
							{
								field: ["lineItems", "0", "quantity"],
								message: "must be positive",
							},
						],
					},
				},
			}),
			{ bodies: [] },
		);

		await expect(
			createDraftOrder(
				ctx,
				{
					storeId,
					lineItems: [
						{ variantId: "gid://shopify/ProductVariant/9", quantity: 0 },
					],
				},
				{ fetchImpl },
			),
		).rejects.toMatchObject({
			code: "VALIDATION_FAILED",
			details: {
				fields: [
					{ field: "lineItems.0.quantity", message: "must be positive" },
				],
			},
		});
	});

	test("refuses a store outside ORDERS", async () => {
		const { db, storeId, config } = await setup(["CATALOG"]);
		await expect(
			listDraftOrders(
				{
					db,
					config,
					fetchImpl: transport(() => ({}), { bodies: [] }),
				},
				{ storeId },
			),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});

	test("detail resolves null when Shopify has no such draft", async () => {
		const { db, storeId, config } = await setup();
		const page = await getDraftOrder(
			{
				db,
				config,
				fetchImpl: transport(() => ({ data: { draftOrder: null } }), {
					bodies: [],
				}),
			},
			storeId,
			"gid://shopify/DraftOrder/404",
		);
		expect(page).toBeNull();
	});
});

describe("abandoned checkouts", () => {
	const checkoutNode = {
		id: "gid://shopify/AbandonedCheckout/1",
		name: "#C1",
		abandonedCheckoutUrl: "https://shop.myshopify.com/checkouts/recover/abc",
		createdAt: "2026-12-03T00:00:00Z",
		totalPriceSet: { shopMoney: { amount: "80.00", currencyCode: "USD" } },
		customer: { displayName: "Buyer", email: "buyer@example.com" },
		lineItems: { nodes: [{ title: "Chair", quantity: 1 }] },
	};

	test("lists totals, recovery URL, and line count without writing orders", async () => {
		const { db, storeId, config } = await setup();
		const fetchImpl = transport(
			() => ({
				data: {
					abandonedCheckouts: {
						nodes: [checkoutNode],
						pageInfo: { hasNextPage: false, endCursor: null },
					},
				},
			}),
			{ bodies: [] },
		);

		const page = await listAbandonedCheckouts(
			{ db, config, fetchImpl },
			{ storeId },
		);
		expect(page.nodes[0]?.total).toBe(8000);
		expect(page.nodes[0]?.lineItemCount).toBe(1);
		expect(page.nodes[0]?.recoveryUrl).toContain("/checkouts/recover/");
		expect(await db.select().from(shoptifyOrders)).toHaveLength(0);
	});

	test("detail returns the recovery link", async () => {
		const { db, storeId, config } = await setup();
		const checkout = await getAbandonedCheckout(
			{
				db,
				config,
				fetchImpl: transport(
					() => ({ data: { abandonedCheckout: checkoutNode } }),
					{ bodies: [] },
				),
			},
			storeId,
			checkoutNode.id,
		);
		expect(checkout?.customerEmail).toBe("buyer@example.com");
		expect(checkout?.recoveryUrl).toContain("recover");
	});
});

describe("draft totals, invoices, and payment", () => {
	test("calculates totals without saving a draft", async () => {
		const { db, ctx, storeId, config } = await setup();
		const seen = { bodies: [] as { query?: string; variables?: Record<string, unknown> }[] };
		const totals = await calculateDraftOrder(
			{
				db,
				config,
				fetchImpl: transport(
					() => ({
						data: {
							draftOrderCalculate: {
								calculatedDraftOrder: {
									currencyCode: "USD",
									subtotalPriceSet: { shopMoney: { amount: "90.00", currencyCode: "USD" } },
									totalDiscountsSet: { shopMoney: { amount: "10.00", currencyCode: "USD" } },
									totalPriceSet: { shopMoney: { amount: "112.50", currencyCode: "USD" } },
									amountDueNowSet: { shopMoney: { amount: "112.50", currencyCode: "USD" } },
									amountDueLaterSet: { shopMoney: { amount: "0.00", currencyCode: "USD" } },
									shippingLine: { originalPriceSet: { shopMoney: { amount: "15.00", currencyCode: "USD" } } },
									taxLines: [{ priceSet: { shopMoney: { amount: "7.50", currencyCode: "USD" } } }],
								},
								userErrors: [],
							},
						},
					}),
					seen,
				),
			},
			{
				storeId,
				customerEmail: "buyer@example.com",
				lineItems: [{ title: "Desk Lamp", quantity: 1, originalUnitPrice: 9000 }],
			},
		);

		expect(totals).toEqual({
			currency: "USD",
			subtotal: 9000,
			discountTotal: 1000,
			shipping: 1500,
			tax: 750,
			total: 11250,
			amountDueNow: 11250,
			amountDueLater: 0,
		});
		expect(seen.bodies).toHaveLength(1);
		// Calculation is a read: no audit event is written for it.
		const audits = await db
			.select()
			.from(systemAuditLogs)
			.where(eq(systemAuditLogs.action, "shoptify.draft.create"));
		expect(audits).toHaveLength(0);
		void ctx;
	});

	test("payment terms resolve through the store's templates", async () => {
		const { db, storeId, config } = await setup();
		const seen = { bodies: [] as { query?: string; variables?: Record<string, unknown> }[] };
		const deps = {
			db,
			config,
			fetchImpl: transport(
				() => ({
					data: {
						paymentTermsTemplates: [
							{ id: "gid://shopify/PaymentTermsTemplate/1", dueInDays: 30 },
							{ id: "gid://shopify/PaymentTermsTemplate/2", dueInDays: 14 },
						],
					},
				}),
				seen,
			),
		};
		expect(
			await resolveDraftPaymentTerms(deps, storeId, { type: "NET", dueInDays: 14 }),
		).toMatchObject({
			paymentTermsTemplateId: "gid://shopify/PaymentTermsTemplate/2",
		});
		expect(
			(await resolveDraftPaymentTerms(deps, storeId, {
				type: "NET",
				dueInDays: 14,
			}))?.paymentSchedules[0]?.dueAt,
		).toBeString();
		expect(seen.bodies[0]?.variables?.type).toBe("NET");
		const missing = await resolveDraftPaymentTerms(deps, storeId, {
			type: "NET",
			dueInDays: 7,
		}).catch((thrown: unknown) => thrown);
		expect((missing as Error).message).toContain("no payment-terms template");
		expect(await resolveDraftPaymentTerms(deps, storeId, null)).toBeNull();
	});

	test("a draft with terms sends the resolved template id", async () => {
		const { ctx, storeId } = await setup();
		const seen = { bodies: [] as { query?: string; variables?: Record<string, unknown> }[] };
		await createDraftOrder(
			ctx,
			{
				storeId,
				customerEmail: "buyer@example.com",
				paymentTerms: { type: "NET", dueInDays: 30 },
				lineItems: [{ title: "Desk Lamp", quantity: 1, originalUnitPrice: 1000 }],
			},
			{
				fetchImpl: transport((body) => {
					if (body.query?.includes("paymentTermsTemplates")) {
						return {
							data: {
								paymentTermsTemplates: [
									{ id: "gid://shopify/PaymentTermsTemplate/1", dueInDays: 30 },
								],
							},
						};
					}
					return {
						data: { draftOrderCreate: { draftOrder: draftNode, userErrors: [] } },
					};
				}, seen),
			},
		);
		const create = seen.bodies.find((body) => body.query?.includes("draftOrderCreate"));
		const input = create?.variables?.input as {
			paymentTerms: {
				paymentTermsTemplateId: string;
				paymentSchedules: { issuedAt: string; dueAt: string }[];
			};
		};
		expect(input.paymentTerms.paymentTermsTemplateId).toBe(
			"gid://shopify/PaymentTermsTemplate/1",
		);
		const [schedule] = input.paymentTerms.paymentSchedules;
		const days =
			(new Date(schedule?.dueAt ?? 0).getTime() -
				new Date(schedule?.issuedAt ?? 0).getTime()) /
			(24 * 60 * 60 * 1000);
		expect(Math.round(days)).toBe(30);
	});

	test("sends an invoice and keeps the invoice facts", async () => {
		const { ctx, storeId } = await setup();
		const seen = { bodies: [] as { query?: string; variables?: Record<string, unknown> }[] };
		const draft = await sendDraftInvoice(
			ctx,
			{
				storeId,
				id: draftNode.id,
				email: "buyer@example.com",
				customMessage: "Here is your quote",
			},
			{
				fetchImpl: transport(
					() => ({
						data: {
							draftOrderInvoiceSend: {
								draftOrder: {
									...draftNode,
									status: "INVOICE_SENT",
									invoiceUrl: "https://shop.example.com/invoice/1",
									invoiceSentAt: "2026-12-05T00:00:00Z",
								},
								userErrors: [],
							},
						},
					}),
					seen,
				),
			},
		);
		expect(draft.status).toBe("INVOICE_SENT");
		expect(draft.invoiceUrl).toContain("/invoice/1");
		const email = seen.bodies[0]?.variables?.email as {
			to: string;
			customMessage: string;
		};
		expect(email).toEqual({
			to: "buyer@example.com",
			customMessage: "Here is your quote",
		});
	});

	test("an invoice delivery failure keeps the draft", async () => {
		const { ctx, storeId } = await setup();
		const error = await sendDraftInvoice(
			ctx,
			{ storeId, id: draftNode.id },
			{
				fetchImpl: transport(
					() => ({
						data: {
							draftOrderInvoiceSend: {
								draftOrder: null,
								userErrors: [{ message: "Email could not be delivered" }],
							},
						},
					}),
					{ bodies: [] },
				),
			},
		).catch((thrown: unknown) => thrown);
		expect((error as Error).message).toContain("could not be delivered");
	});

	test("marking a draft paid completes it and marks the order", async () => {
		const { ctx, storeId } = await setup();
		const seen = { bodies: [] as { query?: string; variables?: Record<string, unknown> }[] };
		const draft = await markDraftPaid(
			ctx,
			{ storeId, id: draftNode.id },
			{
				fetchImpl: transport((body) => {
					if (body.query?.includes("orderMarkAsPaid")) {
						return {
							data: {
								orderMarkAsPaid: {
									order: { id: "gid://shopify/Order/1" },
									userErrors: [],
								},
							},
						};
					}
					if (body.query?.includes("CompletedOrderStatus")) {
						return {
							data: {
								order: {
									id: "gid://shopify/Order/1",
									displayFinancialStatus: "AUTHORIZED",
								},
							},
						};
					}
					return {
						data: {
							draftOrderComplete: {
								draftOrder: {
									...draftNode,
									status: "COMPLETED",
									order: {
										id: "gid://shopify/Order/1",
										name: "#1001",
									},
								},
								userErrors: [],
							},
						},
					};
				}, seen),
			},
		);
		expect(draft.status).toBe("COMPLETED");
		expect(draft.orderId).toBe("gid://shopify/Order/1");
		expect(seen.bodies).toHaveLength(3);
		const paidCall = seen.bodies[2]?.variables?.input as { id: string };
		expect(paidCall.id).toBe("gid://shopify/Order/1");
	});

	test("a draft completed as paid is not asked to pay twice", async () => {
		const { ctx, storeId } = await setup();
		const seen = { bodies: [] as { query?: string; variables?: Record<string, unknown> }[] };
		const draft = await markDraftPaid(
			ctx,
			{ storeId, id: draftNode.id },
			{
				fetchImpl: transport((body) => {
					if (body.query?.includes("CompletedOrderStatus")) {
						return {
							data: {
								order: {
									id: "gid://shopify/Order/2",
									displayFinancialStatus: "PAID",
								},
							},
						};
					}
					return {
						data: {
							draftOrderComplete: {
								draftOrder: {
									...draftNode,
									status: "COMPLETED",
									order: { id: "gid://shopify/Order/2", name: "#1002" },
								},
								userErrors: [],
							},
						},
					};
				}, seen),
			},
		);
		expect(draft.status).toBe("COMPLETED");
		expect(seen.bodies.some((body) => body.query?.includes("orderMarkAsPaid"))).toBe(
			false,
		);
	});

	test("duplicates a draft without touching the original", async () => {
		const { ctx, storeId } = await setup();
		const seen = { bodies: [] as { query?: string; variables?: Record<string, unknown> }[] };
		const copy = await duplicateDraftOrder(
			ctx,
			{ storeId, id: draftNode.id },
			{
				fetchImpl: transport(
					() => ({
						data: {
							draftOrderDuplicate: {
								draftOrder: { ...draftNode, id: "gid://shopify/DraftOrder/2" },
								userErrors: [],
							},
						},
					}),
					seen,
				),
			},
		);
		expect(copy.id).toBe("gid://shopify/DraftOrder/2");
		expect(seen.bodies[0]?.variables?.id).toBe(draftNode.id);
	});

	test("converts a checkout into a draft and creates no order", async () => {
		const { db, ctx, storeId } = await setup();
		const seen = { bodies: [] as { query?: string; variables?: Record<string, unknown> }[] };
		const sourceCheckout = {
			id: "gid://shopify/AbandonedCheckout/7",
			name: "#C7",
			customer: { displayName: "Buyer", email: "buyer@example.com" },
		};
		const draft = await convertCheckoutToDraft(
			ctx,
			{ storeId, id: sourceCheckout.id },
			{
				fetchImpl: transport(
					(body) =>
						body.query?.includes("draftOrderCreate")
							? {
									data: {
										draftOrderCreate: { draftOrder: draftNode, userErrors: [] },
									},
								}
							: {
									data: {
										abandonedCheckout: {
											id: sourceCheckout.id,
											name: sourceCheckout.name,
											customer: sourceCheckout.customer,
											lineItems: {
												nodes: [
													{
														title: "Desk Lamp",
														quantity: 2,
														variant: { id: "gid://shopify/ProductVariant/9" },
														originalUnitPriceSet: {
															shopMoney: { amount: "40.00", currencyCode: "USD" },
														},
													},
												],
											},
										},
									},
								},
					seen,
				),
			},
		);
		expect(draft.id).toBe(draftNode.id);
		expect(await db.select().from(shoptifyOrders)).toHaveLength(0);
		const createBody = seen.bodies.find((body) => body.query?.includes("draftOrderCreate"));
		const input = createBody?.variables?.input as {
			lineItems: { variantId?: string; quantity?: number }[];
			email?: string;
		};
		expect(input.lineItems[0]).toEqual({
			variantId: "gid://shopify/ProductVariant/9",
			quantity: 2,
		});
		expect(input.email).toBe("buyer@example.com");
	});

	test("refuses a checkout with no line items", async () => {
		const { ctx, storeId } = await setup();
		const sourceCheckout = {
			id: "gid://shopify/AbandonedCheckout/7",
			name: "#C7",
			customer: { displayName: "Buyer", email: "buyer@example.com" },
		};
		const error = await convertCheckoutToDraft(
			ctx,
			{ storeId, id: sourceCheckout.id },
			{
				fetchImpl: transport(
					() => ({
						data: {
							abandonedCheckout: {
								id: sourceCheckout.id,
								name: sourceCheckout.name,
								customer: sourceCheckout.customer,
								lineItems: { nodes: [] },
							},
						},
					}),
					{ bodies: [] },
				),
			},
		).catch((thrown: unknown) => thrown);
		expect((error as Error).message).toContain("no line items");
	});
});
