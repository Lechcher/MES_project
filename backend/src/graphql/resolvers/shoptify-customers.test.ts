/**
 * Customers and companies over the real schema.
 *
 * The unit suites prove the domain helpers and the fixture-driven Playwright
 * suite proves the screens. Neither can catch a field that resolves through the
 * wrong root, so these tests execute the customer read operations end to end
 * through `executeGraphQL` against a stubbed Shopify transport: a query the
 * query root does not answer comes back as `null` (or an internal error for a
 * non-null field) instead of data.
 */

import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { type Auth, createAuth } from "../../auth";
import { type AppConfig, loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	departments,
	roles,
	session,
	shoptifyStores,
	user,
	userRoles,
} from "../../db/schema";
import {
	createTestDatabase,
	insertRoleWithDefaultGrants,
	type TestDatabase,
} from "../../db/test-db";
import { decodeTokenEncryptionKey, encryptToken } from "../../domain/shoptify/core";
import { resetAdminCache } from "../../domain/shoptify/admin";
import { executeGraphQL } from "../index";

const KEY = "e".repeat(64);
const SHOP = "customers-wiring.myshopify.com";
const VIEWER_ID = crypto.randomUUID();
const STORE_ID = crypto.randomUUID();
const CUSTOMER_ID = "gid://shopify/Customer/1";
const COMPANY_ID = "gid://shopify/Company/7";
const SEGMENT_ID = "gid://shopify/Segment/9";

const BOARD_QUERY = /* GraphQL */ `
	query Board($storeId: ID!) {
		shoptifyStoreCustomers(storeId: $storeId, first: 5) {
			nodes {
				id
				displayName
				amountSpent
				currency
			}
			pageInfo {
				hasNextPage
				endCursor
			}
			totalCount
		}
	}
`;

const DETAIL_QUERY = /* GraphQL */ `
	query Detail($storeId: ID!, $id: ID!) {
		shoptifyStoreCustomer(storeId: $storeId, id: $id) {
			id
			displayName
			email
			addresses {
				id
				city
			}
			storeCreditAccounts {
				id
				balance
			}
		}
	}
`;

const IMPORT_STATUS_QUERY = /* GraphQL */ `
	query ImportStatus($storeId: ID!, $operationId: ID!) {
		shoptifyStoreCustomerImportStatus(
			storeId: $storeId
			operationId: $operationId
		) {
			id
			status
			objectCount
		}
	}
`;

const COMPANY_QUERY = /* GraphQL */ `
	query Company($storeId: ID!, $id: ID!) {
		shoptifyCompany(storeId: $storeId, id: $id) {
			id
			name
			contactsCount
			locationsCount
			ordersCount
			totalSpent
			currency
		}
	}
`;

const SEGMENT_MEMBERS_QUERY = /* GraphQL */ `
	query Members($storeId: ID!, $segmentId: ID!) {
		shoptifySegmentMembers(storeId: $storeId, segmentId: $segmentId, first: 5) {
			totalCount
			nodes {
				id
				displayName
				numberOfOrders
				amountSpent
				currency
			}
			pageInfo {
				hasNextPage
				endCursor
			}
		}
	}
`;

const customerNode = {
	id: CUSTOMER_ID,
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
		smsMarketingConsent: {
			state: "NOT_SUBSCRIBED",
			optInLevel: null,
			updatedAt: null,
		},
		whatsAppMarketingConsent: {
			state: "PENDING",
			optInLevel: null,
			updatedAt: null,
		},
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
				id: "gid://shopify/MailingAddress/1",
				city: "Ha Noi",
				country: "Vietnam",
				countryCodeV2: "VN",
			},
		],
	},
	storeCreditAccounts: { nodes: [] },
	statistics: { rfmGroup: "DORMANT", predictedSpendTier: null },
	orders: { nodes: [] },
	companyContactProfiles: [],
};

const companyNode = {
	id: COMPANY_ID,
	name: "Acme Wholesale",
	note: null,
	customerSince: "2026-01-01T00:00:00Z",
	contactsCount: { count: 2 },
	locationsCount: { count: 1 },
	ordersCount: { count: 4 },
	totalSpent: { amount: "1200.00", currencyCode: "VND" },
	contacts: { nodes: [] },
	locations: { nodes: [] },
};

let testDb: TestDatabase;
let db: DatabaseHandle;
let config: AppConfig;
let auth: Auth;
let token: string;
let originalFetch: typeof fetch;

function shopifyAnswer(query: string): unknown {
	if (query.includes("customersCount")) {
		return { customersCount: { count: 5, precision: "EXACT" } };
	}
	if (query.includes("query StoreCustomers(")) {
		return {
			customers: {
				nodes: [customerNode],
				pageInfo: { hasNextPage: true, endCursor: "cursor-1" },
			},
		};
	}
	if (query.includes("query StoreCustomer(")) {
		return { customer: customerNode };
	}
	if (query.includes("customerSegmentMembers")) {
		return {
			customerSegmentMembers: {
				totalCount: 42,
				edges: [
					{
						cursor: "member-1",
						node: {
							id: CUSTOMER_ID,
							displayName: "Mai Nguyen",
							numberOfOrders: "3",
							defaultEmailAddress: { emailAddress: "mai@example.com" },
							amountSpent: { amount: "96.00", currencyCode: "VND" },
						},
					},
				],
				pageInfo: { hasNextPage: false, endCursor: "member-1" },
			},
		};
	}
	if (query.includes("bulkOperation(")) {
		return {
			bulkOperation: {
				id: "gid://shopify/BulkOperation/9",
				status: "RUNNING",
				errorCode: null,
				objectCount: 3,
				url: null,
			},
		};
	}
	if (query.includes("query Company(")) {
		return { company: companyNode };
	}
	throw new Error(`Unexpected Shopify document: ${query.slice(0, 80)}`);
}

function stubTransport(): typeof fetch {
	return (async (_input: string | URL | Request, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body ?? "{}")) as { query?: string };
		return new Response(
			JSON.stringify({ data: shopifyAnswer(String(body.query ?? "")) }),
			{ status: 200, headers: { "content-type": "application/json" } },
		);
	}) as unknown as typeof fetch;
}

function execute(
	query: string,
	variables: Record<string, unknown>,
	bearer = token,
) {
	return executeGraphQL(
		{ query, variables },
		{
			db,
			config,
			auth,
			request: new Request("http://localhost:3001/api/v1/graphql", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${bearer}`,
				},
				body: JSON.stringify({ query, variables }),
			}),
		},
	);
}

beforeAll(async () => {
	originalFetch = globalThis.fetch;
	testDb = await createTestDatabase();
	db = testDb.db;
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
		SHOPIFY_TOKEN_ENCRYPTION_KEY: KEY,
	});
	auth = createAuth(db, config);

	const departmentId = crypto.randomUUID();
	await db.insert(departments).values({
		id: departmentId,
		code: "ENG",
		name: "Engineering",
	});
	await insertRoleWithDefaultGrants(db, "SUPER_ADMIN");
	await db.insert(user).values({
		id: VIEWER_ID,
		name: "Admin",
		email: "admin@example.test",
		userCode: "ADMIN-1",
		departmentId,
		isActive: true,
		emailVerified: true,
	});
	const [role] = await db.select().from(roles);
	await db.insert(userRoles).values({
		id: crypto.randomUUID(),
		userId: VIEWER_ID,
		roleId: role.id,
	});
	token = `token-${crypto.randomUUID()}`;
	await db.insert(session).values({
		id: crypto.randomUUID(),
		token,
		userId: VIEWER_ID,
		expiresAt: new Date(Date.now() + 60 * 60 * 1000),
		createdAt: new Date(),
		updatedAt: new Date(),
		ipAddress: null,
		userAgent: null,
	});

	await db.insert(shoptifyStores).values({
		id: STORE_ID,
		name: "Wiring Store",
		shopDomain: SHOP,
		accessToken: encryptToken(
			"shpat_customer_wiring",
			decodeTokenEncryptionKey(KEY),
		),
		managedGroups: ["CUSTOMERS"],
	});

	globalThis.fetch = stubTransport();
});

afterEach(() => {
	resetAdminCache();
});

afterAll(async () => {
	globalThis.fetch = originalFetch;
	await testDb.close();
});

describe("store customer reads over the real schema", () => {
	test("the board is answered by the query root with its page", async () => {
		const result = await execute(BOARD_QUERY, { storeId: STORE_ID });
		expect(result.errors).toBeUndefined();
		const board = (
			result.data as {
				shoptifyStoreCustomers: {
					nodes: { id: string; displayName: string }[];
					pageInfo: { hasNextPage: boolean; endCursor: string | null };
					totalCount: number | null;
				};
			}
		).shoptifyStoreCustomers;
		expect(board.nodes.map((node) => node.id)).toEqual([CUSTOMER_ID]);
		expect(board.nodes[0]?.displayName).toBe("Mai Nguyen");
		expect(board.pageInfo).toEqual({
			hasNextPage: true,
			endCursor: "cursor-1",
		});
		expect(board.totalCount).toBe(5);
	});

	test("one customer profile is answered rather than null", async () => {
		const result = await execute(DETAIL_QUERY, {
			storeId: STORE_ID,
			id: CUSTOMER_ID,
		});
		expect(result.errors).toBeUndefined();
		const detail = (
			result.data as {
				shoptifyStoreCustomer: {
					id: string;
					displayName: string;
					email: string;
					addresses: { id: string; city: string | null }[];
					storeCreditAccounts: { id: string; balance: number }[];
				} | null;
			}
		).shoptifyStoreCustomer;
		expect(detail).not.toBeNull();
		expect(detail?.id).toBe(CUSTOMER_ID);
		expect(detail?.addresses[0]?.city).toBe("Ha Noi");
		expect(detail?.storeCreditAccounts).toEqual([]);
	});

	test("the import status read is answered", async () => {
		const result = await execute(IMPORT_STATUS_QUERY, {
			storeId: STORE_ID,
			operationId: "gid://shopify/BulkOperation/9",
		});
		expect(result.errors).toBeUndefined();
		const status = (
			result.data as {
				shoptifyStoreCustomerImportStatus: {
					id: string;
					status: string;
					objectCount: number;
				};
			}
		).shoptifyStoreCustomerImportStatus;
		expect(status.id).toBe("gid://shopify/BulkOperation/9");
		expect(status.status).toBe("RUNNING");
		expect(status.objectCount).toBe(3);
	});

	test("one company is answered rather than null", async () => {
		const result = await execute(COMPANY_QUERY, {
			storeId: STORE_ID,
			id: COMPANY_ID,
		});
		expect(result.errors).toBeUndefined();
		const company = (
			result.data as {
				shoptifyCompany: {
					id: string;
					name: string;
					ordersCount: number;
					currency: string | null;
				} | null;
			}
		).shoptifyCompany;
		expect(company).not.toBeNull();
		expect(company?.name).toBe("Acme Wholesale");
		expect(company?.ordersCount).toBe(4);
		expect(company?.currency).toBe("VND");
	});

	test("segment members keep their total and page", async () => {
		const result = await execute(SEGMENT_MEMBERS_QUERY, {
			storeId: STORE_ID,
			segmentId: SEGMENT_ID,
		});
		expect(result.errors).toBeUndefined();
		const members = (
			result.data as {
				shoptifySegmentMembers: {
					totalCount: number | null;
					nodes: { id: string; displayName: string }[];
					pageInfo: { hasNextPage: boolean; endCursor: string | null };
				};
			}
		).shoptifySegmentMembers;
		expect(members.totalCount).toBe(42);
		expect(members.nodes.map((node) => node.id)).toEqual([CUSTOMER_ID]);
		expect(members.pageInfo).toEqual({
			hasNextPage: false,
			endCursor: "member-1",
		});
	});
});
