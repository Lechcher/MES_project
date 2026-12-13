import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../../config";
import { shoptifyStores, systemAuditLogs, user } from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import {
	createCompany,
	createSegment,
	deleteSegment,
	listCompanies,
	listSegmentMembers,
	listSegments,
	updateCompany,
	updateSegment,
} from "./customers-surface";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "d".repeat(64);
const SHOP = "customers.myshopify.com";

beforeEach(() => {
	resetAdminCache();
});

type Seen = {
	bodies: { query?: string; variables?: Record<string, unknown> }[];
};

function transport(
	payloadFor: (body: {
		query?: string;
		variables?: Record<string, unknown>;
	}) => unknown,
	seen: Seen = { bodies: [] },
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

async function setup(groups: string[] = ["CUSTOMERS"]) {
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

const segmentNode = {
	id: "gid://shopify/Segment/1",
	name: "VIP",
	query: "amount_spent > 1000",
	createdAt: "2026-12-01T00:00:00Z",
	lastEditDate: "2026-12-02T00:00:00Z",
};

describe("segments", () => {
	test("lists segments and members", async () => {
		const { db, storeId, config } = await setup();
		const fetchImpl = transport((body) =>
			body.query?.includes("query Segments")
				? {
						data: {
							segments: {
								nodes: [segmentNode],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					}
				: {
						data: {
							customerSegmentMembers: {
								nodes: [
									{
										id: "member-1",
										displayName: "Buyer",
										defaultEmailAddress: { emailAddress: "buyer@example.com" },
										amountSpent: { amount: "120.00", currencyCode: "USD" },
									},
								],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					},
		);

		const page = await listSegments({ db, config, fetchImpl }, { storeId });
		expect(page.nodes[0]?.name).toBe("VIP");
		const members = await listSegmentMembers(
			{ db, config, fetchImpl },
			{ storeId, segmentId: segmentNode.id },
		);
		expect(members.nodes[0]?.amountSpent).toBe(12000);
		expect(members.nodes[0]?.email).toBe("buyer@example.com");
	});

	test("creates, updates, and deletes a segment with audit", async () => {
		const { db, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("SegmentCreate")) {
				return {
					data: { segmentCreate: { segment: segmentNode, userErrors: [] } },
				};
			}
			if (body.query?.includes("SegmentUpdate")) {
				return {
					data: {
						segmentUpdate: {
							segment: { ...segmentNode, name: "Wholesale" },
							userErrors: [],
						},
					},
				};
			}
			return {
				data: {
					segmentDelete: { deletedSegmentId: segmentNode.id, userErrors: [] },
				},
			};
		}, seen);

		await createSegment(
			ctx,
			{ storeId, name: "VIP", query: segmentNode.query },
			{ fetchImpl },
		);
		const updated = await updateSegment(
			ctx,
			{ storeId, id: segmentNode.id, name: "Wholesale" },
			{ fetchImpl },
		);
		expect(updated.name).toBe("Wholesale");
		expect(
			await deleteSegment(ctx, { storeId, id: segmentNode.id }, { fetchImpl }),
		).toBe(true);

		expect(
			(await db.select().from(systemAuditLogs)).map((row) => row.action),
		).toEqual([
			"shoptify.segment.create",
			"shoptify.segment.update",
			"shoptify.segment.delete",
		]);
		expect(seen.bodies[0]?.variables).toEqual({
			name: "VIP",
			query: segmentNode.query,
		});
	});

	test("refuses a store outside CUSTOMERS", async () => {
		const { db, storeId, config } = await setup(["ORDERS"]);
		await expect(
			listSegments(
				{ db, config, fetchImpl: transport(() => ({})) },
				{ storeId },
			),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});
});

describe("companies", () => {
	const companyNode = {
		id: "gid://shopify/Company/1",
		name: "Acme",
		note: "Wholesale",
		customerSince: "2026-12-01T00:00:00Z",
		locations: { nodes: [{ id: "loc-1", name: "HQ" }] },
	};

	test("lists companies with locations", async () => {
		const { db, storeId, config } = await setup();
		const page = await listCompanies(
			{
				db,
				config,
				fetchImpl: transport(() => ({
					data: {
						companies: {
							nodes: [companyNode],
							pageInfo: { hasNextPage: false, endCursor: null },
						},
					},
				})),
			},
			{ storeId },
		);
		expect(page.nodes[0]?.locations[0]?.name).toBe("HQ");
	});

	test("creates a company with a location and updates it", async () => {
		const { db, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport((body) => {
			if (body.query?.includes("CompanyCreate")) {
				return {
					data: { companyCreate: { company: companyNode, userErrors: [] } },
				};
			}
			return {
				data: {
					companyUpdate: {
						company: { ...companyNode, name: "Acme 2" },
						userErrors: [],
					},
				},
			};
		}, seen);

		await createCompany(
			ctx,
			{ storeId, name: "Acme", locationName: "HQ" },
			{ fetchImpl },
		);
		const input = seen.bodies[0]?.variables?.input as {
			company: { name: string };
			companyLocation?: { name: string };
		};
		expect(input.company.name).toBe("Acme");
		expect(input.companyLocation?.name).toBe("HQ");

		const updated = await updateCompany(
			ctx,
			{ storeId, id: companyNode.id, name: "Acme 2" },
			{ fetchImpl },
		);
		expect(updated.name).toBe("Acme 2");
	});

	test("maps a non-B2B shop to an actionable message", async () => {
		const { ctx, storeId } = await setup();
		const fetchImpl = transport(
			() => ({ errors: [{ message: "B2B is not available for this shop" }] }),
			{ bodies: [] },
		);
		await expect(
			createCompany(ctx, { storeId, name: "Acme" }, { fetchImpl }),
		).rejects.toThrow(/B2B/);
	});
});
