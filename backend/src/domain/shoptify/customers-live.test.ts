import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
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
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { exportShoptifyCustomers } from "./exports";
import {
	adjustStoreCredit,
	bulkStoreCustomers,
	compileCustomerQuery,
	createStoreCustomer,
	createStoreCustomerAddress,
	deleteStoreCustomer,
	getStoreCustomer,
	listStoreCustomers,
	mergeStoreCustomers,
	parseCustomerImport,
	startStoreCustomerImport,
	storeCustomerImportStatus,
	updateStoreCustomerConsent,
	updateStoreCustomerTax,
} from "./customers-live";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "d".repeat(64);
const SHOP = "customers.myshopify.com";

beforeEach(() => {
	resetAdminCache();
});

type Seen = { bodies: { query?: string; variables?: Record<string, unknown> }[] };

function transport(payloadFor: (body: Seen["bodies"][number]) => unknown, seen: Seen = { bodies: [] }) {
	return (async (_input: string | URL | Request, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body ?? "{}")) as Seen["bodies"][number];
		seen.bodies.push(body);
		return new Response(JSON.stringify(payloadFor(body)), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as unknown as typeof fetch;
}

async function setup() {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-4",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Customer Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_customers", decodeTokenEncryptionKey(KEY)),
		managedGroups: ["CUSTOMERS"],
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
			userCode: "ADMIN-4",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, config, ctx };
}

const customerNode = {
	id: "gid://shopify/Customer/1",
	displayName: "Mai Nguyen",
	firstName: "Mai",
	lastName: "Nguyen",
	email: "mai@example.com",
	phone: "+84900000000",
	locale: "vi",
	state: "ENABLED",
	note: "VIP",
	tags: ["VIP", "Wholesale"],
	taxExempt: false,
	taxExemptions: [],
	verifiedEmail: true,
	numberOfOrders: "3",
	amountSpent: { amount: "96.00", currencyCode: "VND" },
	defaultEmailAddress: {
		emailAddress: "mai@example.com",
		marketingState: "SUBSCRIBED",
		marketingOptInLevel: "SINGLE_OPT_IN",
		marketingUpdatedAt: "2026-12-01T00:00:00Z",
	},
	defaultPhoneNumber: {
		phoneNumber: "+84900000000",
		smsMarketingConsent: { state: "NOT_SUBSCRIBED", optInLevel: null, updatedAt: null },
		whatsAppMarketingConsent: { state: "PENDING", optInLevel: null, updatedAt: null },
	},
	defaultAddress: { city: "Ha Noi", province: "Ha Noi", country: "Vietnam" },
	createdAt: "2026-11-01T00:00:00Z",
	updatedAt: "2026-12-01T00:00:00Z",
	canDelete: true,
	mergeable: { isMergeable: true },
	lastOrder: { createdAt: "2026-12-02T00:00:00Z" },
	addressesV2: {
		nodes: [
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
				countryCodeV2: "VN",
				zip: "100000",
				phone: null,
			},
		],
	},
	storeCreditAccounts: {
		nodes: [
			{
				id: "credit-1",
				balance: { amount: "25.00", currencyCode: "VND" },
				transactions: {
					nodes: [
						{
							createdAt: "2026-12-01T00:00:00Z",
							amount: { amount: "25.00", currencyCode: "VND" },
							balanceAfterTransaction: { amount: "25.00", currencyCode: "VND" },
							event: "CREDIT",
						},
					],
				},
			},
		],
	},
	statistics: { rfmGroup: "LOYAL", predictedSpendTier: null },
	orders: {
		nodes: [
			{
				id: "gid://shopify/Order/9",
				name: "#1009",
				createdAt: "2026-12-02T00:00:00Z",
				currentTotalPriceSet: {
					shopMoney: { amount: "32.00", currencyCode: "VND" },
				},
				displayFinancialStatus: "PAID",
				displayFulfillmentStatus: "FULFILLED",
			},
		],
	},
	companyContactProfiles: [],
};

const detailResponse = { data: { customer: customerNode } };

describe("customer board", () => {
	test("compiles every supported filter dimension", () => {
		const query = compileCustomerQuery({
			search: "mai@example.com",
			tag: "VIP",
			country: "Vietnam",
			state: "ENABLED",
			emailMarketingState: "subscribed",
			smsMarketingState: "NOT_SUBSCRIBED",
			ordersMin: 1,
			ordersMax: 5,
			spentMin: 5000,
			spentMax: 20000,
			createdAfter: "2026-01-01T00:00:00Z",
			updatedBefore: "2026-12-31T00:00:00Z",
			query: "company:Acme",
		});
		expect(query).toContain('(email:*mai@example.com* OR first_name:"mai@example.com"');
		expect(query).toContain('tag:"VIP"');
		expect(query).toContain('country:"Vietnam"');
		expect(query).toContain("state:enabled");
		expect(query).toContain("email_marketing_state:SUBSCRIBED");
		expect(query).toContain("sms_marketing_state:NOT_SUBSCRIBED");
		expect(query).toContain("orders_count:>=1");
		expect(query).toContain("orders_count:<=5");
		expect(query).toContain("total_spent:>=50");
		expect(query).toContain("total_spent:<=200");
		expect(query).toContain("customer_date:>=2026-01-01");
		expect(query).toContain("updated_at:<=2026-12-31");
		expect(query).toContain("(company:Acme)");
	});

	test("lists the board and counts only the unfiltered store", async () => {
		const { db, storeId, config } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("StoreCustomerCount")) {
				return { data: { customersCount: { count: 5, precision: "EXACT" } } };
			}
			return {
				data: {
					customers: {
						nodes: [customerNode],
						pageInfo: { hasNextPage: true, endCursor: "c1" },
					},
				},
			};
		}, seen);

		const page = await listStoreCustomers({ db, config, fetchImpl }, { storeId });
		expect(page.nodes[0]?.displayName).toBe("Mai Nguyen");
		expect(page.nodes[0]?.amountSpent).toBe(9600);
		expect(page.nodes[0]?.location).toBe("Ha Noi, Vietnam");
		expect(page.nodes[0]?.emailMarketingState).toBe("SUBSCRIBED");
		expect(page.totalCount).toBe(5);
		expect(page.hasNextPage).toBe(true);

		const filtered = await listStoreCustomers(
			{ db, config, fetchImpl },
			{ storeId, filter: { tag: "VIP" } },
		);
		expect(filtered.totalCount).toBeNull();
		const listBody = seen.bodies
			.filter((body) => body.query?.includes("StoreCustomers"))
			.at(-1);
		expect(listBody?.variables?.query).toBe('tag:"VIP"');
	});

	test("sorts aggregate columns within the fetched page", async () => {
		const { db, storeId, config } = await setup();
		const fetchImpl = transport(() => ({
			data: {
				customers: {
					nodes: [
						{ ...customerNode, id: "a", amountSpent: { amount: "5.00", currencyCode: "VND" } },
						{ ...customerNode, id: "b", amountSpent: { amount: "50.00", currencyCode: "VND" } },
					],
					pageInfo: { hasNextPage: false, endCursor: null },
				},
			},
		}));
		const page = await listStoreCustomers(
			{ db, config, fetchImpl },
			{ storeId, sortKey: "AMOUNT_SPENT", direction: "DESC" },
		);
		expect(page.nodes.map((node) => node.id)).toEqual(["b", "a"]);
	});
});

describe("customer detail", () => {
	test("maps addresses, consents, credit, statistics, orders, and companies", async () => {
		const { db, storeId, config } = await setup();
		const fetchImpl = transport(() => detailResponse);
		const detail = await getStoreCustomer(
			{ db, config, fetchImpl },
			storeId,
			customerNode.id,
		);
		expect(detail.addresses).toHaveLength(1);
		expect(detail.addresses[0]?.isDefault).toBe(true);
		expect(detail.emailConsent).toEqual({
			state: "SUBSCRIBED",
			optInLevel: "SINGLE_OPT_IN",
			updatedAt: "2026-12-01T00:00:00Z",
		});
		expect(detail.smsConsent.state).toBe("NOT_SUBSCRIBED");
		expect(detail.whatsAppConsent.state).toBe("PENDING");
		expect(detail.storeCreditAccounts[0]?.balance).toBe(2500);
		expect(detail.storeCreditAccounts[0]?.transactions[0]?.event).toBe("CREDIT");
		expect(detail.statistics.rfmGroup).toBe("LOYAL");
		expect(detail.orders[0]?.name).toBe("#1009");
		expect(detail.orders[0]?.total).toBe(3200);
	});

	test("an unknown customer is a not-found failure", async () => {
		const { db, storeId, config } = await setup();
		const fetchImpl = transport(() => ({ data: { customer: null } }));
		await expect(
			getStoreCustomer({ db, config, fetchImpl }, storeId, "missing"),
		).rejects.toThrow("Customer not found.");
	});
});

describe("customer writes", () => {
	test("creates a customer and returns the refreshed profile", async () => {
		const { db, storeId, config, ctx } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("mutation CustomerCreate")) {
				return { data: { customerCreate: { customer: { id: customerNode.id }, userErrors: [] } } };
			}
			return detailResponse;
		}, seen);
		const detail = await createStoreCustomer(
			ctx,
			{
				storeId,
				email: "mai@example.com",
				firstName: "Mai",
				lastName: "Nguyen",
				tags: ["VIP"],
				taxExempt: false,
			},
			{ fetchImpl },
		);
		expect(detail.id).toBe(customerNode.id);
		const create = seen.bodies.find((body) => body.query?.includes("CustomerCreate"));
		expect(create?.variables).toMatchObject({
			input: { email: "mai@example.com", firstName: "Mai", tags: "VIP" },
		});
		const audits = await db.select().from(systemAuditLogs);
		expect(audits.some((row) => row.action === "shoptify.customer.create")).toBe(true);
	});

	test("deletes a customer", async () => {
		const { db, storeId, config, ctx } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({ data: { customerDelete: { deletedCustomerId: "1", userErrors: [] } } }),
			seen,
		);
		const deleted = await deleteStoreCustomer(
			ctx,
			{ storeId, id: customerNode.id },
			{ fetchImpl },
		);
		expect(deleted).toBe(true);
	});

	test("adds an address with the default flag", async () => {
		const { db, storeId, config, ctx } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("AddressCreate")) {
				return { data: { customerAddressCreate: { customerAddress: { id: "addr-2" }, userErrors: [] } } };
			}
			return detailResponse;
		}, seen);
		await createStoreCustomerAddress(
			ctx,
			{
				storeId,
				customerId: customerNode.id,
				address1: "2 Street",
				city: "Ha Noi",
				countryCode: "VN",
				setAsDefault: true,
			},
			{ fetchImpl },
		);
		const call = seen.bodies.find((body) => body.query?.includes("AddressCreate"));
		expect(call?.variables).toMatchObject({
			customerId: customerNode.id,
			address: { address1: "2 Street", city: "Ha Noi", countryCode: "VN" },
			setAsDefault: true,
		});
	});

	test("writes email consent through the dedicated mutation", async () => {
		const { db, storeId, config, ctx } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("EmailConsent")) {
				return { data: { customerEmailMarketingConsentUpdate: { customer: { id: customerNode.id }, userErrors: [] } } };
			}
			return detailResponse;
		}, seen);
		await updateStoreCustomerConsent(
			ctx,
			{
				storeId,
				customerId: customerNode.id,
				channel: "EMAIL",
				state: "subscribed",
				optInLevel: "single_opt_in",
			},
			{ fetchImpl },
		);
		const call = seen.bodies.find((body) => body.query?.includes("EmailConsent"));
		expect(call?.variables).toMatchObject({
			input: {
				customerId: customerNode.id,
				emailMarketingConsent: {
					marketingState: "SUBSCRIBED",
					marketingOptInLevel: "SINGLE_OPT_IN",
				},
			},
		});
	});

	test("diffs tax exemptions with add and remove", async () => {
		const { db, storeId, config, ctx } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("RemoveExemptions")) {
				return { data: { customerRemoveTaxExemptions: { customer: { id: customerNode.id }, userErrors: [] } } };
			}
			if (body.query?.includes("AddExemptions")) {
				return { data: { customerAddTaxExemptions: { customer: { id: customerNode.id }, userErrors: [] } } };
			}
			if (body.query?.includes("CustomerUpdate")) {
				return { data: { customerUpdate: { customer: { id: customerNode.id }, userErrors: [] } } };
			}
			return detailResponse;
		}, seen);
		await updateStoreCustomerTax(
			ctx,
			{
				storeId,
				customerId: customerNode.id,
				taxExempt: true,
				addExemptions: ["US_CA_RESELLER_EXEMPTION"],
				removeExemptions: ["EU_REVERSE_CHARGE_EXEMPTION_RULE"],
			},
			{ fetchImpl },
		);
		const writes = seen.bodies.map((body) => body.query ?? "");
		expect(writes.some((query) => query.includes("CustomerUpdate"))).toBe(true);
		expect(writes.some((query) => query.includes("RemoveExemptions"))).toBe(true);
		expect(writes.some((query) => query.includes("AddExemptions"))).toBe(true);
	});

	test("credits store credit with the minor-unit amount", async () => {
		const { db, storeId, config, ctx } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("mutation Credit")) {
				return { data: { storeCreditAccountCredit: { storeCreditAccount: { id: "credit-1" }, userErrors: [] } } };
			}
			return detailResponse;
		}, seen);
		await adjustStoreCredit(
			ctx,
			{
				storeId,
				customerId: customerNode.id,
				accountId: "credit-1",
				direction: "CREDIT",
				amount: 2500,
				currency: "VND",
				note: "Goodwill",
				notify: true,
			},
			{ fetchImpl },
		);
		const call = seen.bodies.find((body) => body.query?.includes("mutation Credit"));
		expect(call?.variables).toMatchObject({
			id: "credit-1",
			input: { creditAmount: { amount: "25.00", currencyCode: "VND" }, notify: true },
		});
	});

	test("surfaces an insufficient-balance debit", async () => {
		const { db, storeId, config, ctx } = await setup();
		const fetchImpl = transport((body) =>
			body.query?.includes("mutation Debit")
				? {
						data: {
							storeCreditAccountDebit: {
								storeCreditAccount: null,
								userErrors: [{ field: ["debitAmount"], message: "Insufficient balance." }],
							},
						},
					}
				: detailResponse,
		);
		await expect(
			adjustStoreCredit(
				ctx,
				{
					storeId,
					customerId: customerNode.id,
					accountId: "credit-1",
					direction: "DEBIT",
					amount: 9900,
					currency: "VND",
				},
				{ fetchImpl },
			),
		).rejects.toThrow("Insufficient balance.");
	});

	test("merges with the chosen field sources", async () => {
		const { db, storeId, config, ctx } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({ data: { customerMerge: { resultingCustomerId: "keep", userErrors: [] } } }),
			seen,
		);
		const resulting = await mergeStoreCustomers(
			ctx,
			{
				storeId,
				keepId: "keep",
				mergeId: "merge",
				keepEmailFrom: "merge",
			},
			{ fetchImpl },
		);
		expect(resulting).toBe("keep");
		const call = seen.bodies[0];
		expect(call?.variables).toMatchObject({
			customerOneId: "keep",
			customerTwoId: "merge",
			overrideFields: { customerIdOfEmailToKeep: "merge" },
		});
	});
});

describe("bulk and import", () => {
	test("reports a per-customer bulk result", async () => {
		const { db, storeId, config, ctx } = await setup();
		const fetchImpl = transport((body) => {
			if (body.query?.includes("StoreCustomer(")) {
				if (body.variables?.id === "missing") return { data: { customer: null } };
				return detailResponse;
			}
			if (body.query?.includes("CustomerUpdate")) {
				return { data: { customerUpdate: { customer: { id: customerNode.id }, userErrors: [] } } };
			}
			return detailResponse;
		});
		const results = await bulkStoreCustomers(
			ctx,
			{
				storeId,
				customerIds: [customerNode.id, "missing"],
				action: "ADD_TAGS",
				tags: ["Loyal"],
			},
			{ fetchImpl },
		);
		expect(results).toHaveLength(2);
		expect(results[0]?.ok).toBe(true);
		expect(results[1]?.ok).toBe(false);
	});

	test("parses the import file and rejects rows without a contact", () => {
		const parsed = parseCustomerImport(
			"email,first_name,phone,tags\nmai@example.com,Mai,,VIP|Loyal\n,NoContact,,\n",
		);
		expect(parsed.rows).toHaveLength(1);
		expect(parsed.rows[0]?.input).toMatchObject({
			email: "mai@example.com",
			firstName: "Mai",
			tags: "VIP,Loyal",
		});
		expect(parsed.problems[0]?.line).toBe(3);
	});
});

describe("import and export", () => {
	test("starts an import and reports each row", async () => {
		const { ctx, storeId } = await setup();
		const calls: { url: string; body?: string }[] = [];
		const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			calls.push({ url, body: typeof init?.body === "string" ? init.body : undefined });
			if (url === "https://upload.test/1") {
				return new Response("ok", { status: 200 });
			}
			if (url === "https://result.test/1") {
				return new Response(
					'{"data":{"customerCreate":{"userErrors":[]}}}\n{"data":{"customerCreate":{"userErrors":[{"field":["email"],"message":"Invalid email"}]}}}\n',
					{ status: 200 },
				);
			}
			const body = JSON.parse(String(init?.body ?? "{}")) as {
				query?: string;
			};
			if (body.query?.includes("StagedUploadsCreate")) {
				return Response.json({
					data: {
						stagedUploadsCreate: {
							stagedTargets: [
								{
									url: "https://upload.test/1",
									parameters: [{ name: "key", value: "tmp/customers.jsonl" }],
								},
							],
							userErrors: [],
						},
					},
				});
			}
			if (body.query?.includes("BulkRun")) {
				return Response.json({
					data: {
						bulkOperationRunMutation: {
							bulkOperation: { id: "op-1", status: "CREATED" },
							userErrors: [],
						},
					},
				});
			}
			return Response.json({
				data: {
					bulkOperation: {
						id: "op-1",
						status: "COMPLETED",
						errorCode: null,
						objectCount: 2,
						url: "https://result.test/1",
					},
				},
			});
		}) as unknown as typeof fetch;

		const started = await startStoreCustomerImport(
			ctx,
			{
				storeId,
				csv: "email,first_name\nmai@example.com,Mai\nbad@,Bad\n",
			},
			{ fetchImpl },
		);
		expect(started.operationId).toBe("op-1");
		expect(started.rows).toBe(2);
		expect(calls.some((call) => call.url === "https://upload.test/1")).toBe(true);

		const status = await storeCustomerImportStatus(
			ctx,
			{ storeId, operationId: "op-1" },
			{ fetchImpl },
		);
		expect(status.status).toBe("COMPLETED");
		expect(status.succeeded).toBe(1);
		expect(status.failed[0]?.message).toBe("Invalid email");
	});

	test("exports the board to CSV with the chosen columns", async () => {
		const { db, storeId, config, ctx } = await setup();
		const fetchImpl = transport(() => ({
			data: {
				customers: {
					nodes: [customerNode],
					pageInfo: { hasNextPage: false, endCursor: null },
				},
			},
		}));
		const artifact = await exportShoptifyCustomers(
			ctx,
			{ storeId, format: "CSV", columns: ["displayName", "email", "amountSpent"] },
			{ fetchImpl },
		);
		expect(artifact.fileName.endsWith(".csv")).toBe(true);
		const text = await readFile(join(config.exportDir, artifact.fileName), "utf8");
		expect(text.split("\r\n")[0]).toBe("Customer,Email,Amount spent");
		expect(text).toContain("Mai Nguyen,mai@example.com,96.00");
		expect(await db.query.exportArtifacts.findFirst()).toBeTruthy();
	});
});
