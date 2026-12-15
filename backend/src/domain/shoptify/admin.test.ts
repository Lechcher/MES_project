import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { shoptifyStores, systemAuditLogs, user } from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import {
	adminAreaForTopic,
	adminRead,
	adminWrite,
	clampShopifyPage,
	invalidateAdminCache,
	invalidateAdminCacheForTopic,
	rejectUserErrors,
	resetAdminCache,
	shopifyGraphqlError,
} from "./admin";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import { computeWebhookHmac, intakeWebhook } from "./webhooks";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "a".repeat(64);
const SHOP = "admin.myshopify.com";

beforeEach(() => {
	resetAdminCache();
});

async function setup() {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-1",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Admin Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_admin", decodeTokenEncryptionKey(KEY)),
		managedGroups: ["ORDERS", "DISCOUNTS"],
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
			userCode: "ADMIN-1",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, config, ctx };
}

function jsonFetch(payload: unknown, counter: { calls: number }) {
	return (async () => {
		counter.calls += 1;
		return new Response(JSON.stringify(payload), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as unknown as typeof fetch;
}

describe("adminRead", () => {
	test("caches per shop, area, operation, and arguments until invalidated", async () => {
		const { db, storeId, config } = await setup();
		const counter = { calls: 0 };
		const fetchImpl = jsonFetch(
			{ data: { discounts: { nodes: [{ id: "d1" }] } } },
			counter,
		);
		const read = () =>
			adminRead<{ discounts: { nodes: { id: string }[] } }>(
				{ db, config, fetchImpl },
				{
					storeId,
					group: "DISCOUNTS",
					area: "discounts",
					key: "list",
					document: "query Discounts { discounts(first: 1) { nodes { id } } }",
					variables: { first: 1 },
				},
			);

		expect((await read()).discounts.nodes).toHaveLength(1);
		await read();
		expect(counter.calls).toBe(1);

		await read();
		invalidateAdminCache(SHOP, "discounts");
		await read();
		expect(counter.calls).toBe(2);
	});

	test("refuses a store outside the management group before calling Shopify", async () => {
		const { db, storeId, config } = await setup();
		const counter = { calls: 0 };
		const fetchImpl = jsonFetch({ data: {} }, counter);

		await expect(
			adminRead(
				{ db, config, fetchImpl },
				{
					storeId,
					group: "ANALYTICS",
					area: "discounts",
					key: "list",
					document: "query X { x }",
				},
			),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		expect(counter.calls).toBe(0);
	});
});

describe("adminWrite", () => {
	test("invalidates the cache and audits the write", async () => {
		const { db, ctx, storeId, config } = await setup();
		const counter = { calls: 0 };
		const fetchImpl = jsonFetch(
			{ data: { discountCodeBasicCreate: { userErrors: [] } } },
			counter,
		);

		await adminRead(
			{ db, config, fetchImpl },
			{
				storeId,
				group: "DISCOUNTS",
				area: "discounts",
				key: "list",
				document: "query Discounts { discounts { nodes { id } } }",
			},
		);
		await adminWrite(ctx, {
			storeId,
			group: "DISCOUNTS",
			area: "discounts",
			document:
				"mutation Create { discountCodeBasicCreate { userErrors { message } } }",
			fetchImpl,
			audit: {
				action: "shoptify.discount.create",
				resourceType: "shoptify_discount",
				resourceId: "gid://shopify/DiscountCodeNode/1",
				newData: { code: "SAVE10" },
			},
		});

		const events = await db.select().from(systemAuditLogs);
		expect(events.map((event) => event.action)).toEqual([
			"shoptify.discount.create",
		]);
		expect(events[0]?.newData).toContain("SAVE10");
		expect(events[0]?.newData).not.toContain("shpat_admin");
	});
});

describe("Shopify error mapping", () => {
	test("maps access denial and B2B limitations to actionable messages", () => {
		expect(
			shopifyGraphqlError([
				{ message: "denied", extensions: { code: "ACCESS_DENIED" } },
			]).message,
		).toContain("scopes");
		expect(
			shopifyGraphqlError([{ message: "B2B is not available for this shop" }])
				.message,
		).toContain("B2B");
		expect(
			shopifyGraphqlError([
				{ message: "gift cards are not supported on this plan" },
			]).message,
		).toContain("gift cards");
	});

	test("names the rejected field", () => {
		expect(() =>
			rejectUserErrors(
				[{ field: ["discount", "value"], message: "must be positive" }],
				"Could not save discount",
			),
		).toThrow(/discount\.value|must be positive/);
		try {
			rejectUserErrors(
				[{ field: ["discount", "value"], message: "must be positive" }],
				"Could not save discount",
			);
		} catch (error) {
			expect((error as { details?: unknown }).details).toEqual({
				fields: [{ field: "discount.value", message: "must be positive" }],
			});
		}
	});
});

describe("webhook invalidation", () => {
	test("maps topics to areas and drops the matching cache", async () => {
		const { db, storeId, config } = await setup();
		const counter = { calls: 0 };
		const fetchImpl = jsonFetch(
			{ data: { discounts: { nodes: [] } } },
			counter,
		);

		expect(adminAreaForTopic("discounts/update")).toBe("discounts");
		expect(adminAreaForTopic("orders/create")).toBe("orders");
		expect(adminAreaForTopic("app/uninstalled")).toBeNull();

		const read = () =>
			adminRead(
				{ db, config, fetchImpl },
				{
					storeId,
					group: "DISCOUNTS",
					area: "discounts",
					key: "list",
					document: "query Discounts { discounts { nodes { id } } }",
				},
			);
		await read();
		invalidateAdminCacheForTopic(SHOP, "discounts/update");
		await read();
		expect(counter.calls).toBe(2);
	});

	test("a received webhook invalidates the area before the next read", async () => {
		const { db, storeId, config } = await setup();
		const counter = { calls: 0 };
		const fetchImpl = jsonFetch(
			{ data: { discounts: { nodes: [] } } },
			counter,
		);
		const read = () =>
			adminRead(
				{ db, config, fetchImpl },
				{
					storeId,
					group: "DISCOUNTS",
					area: "discounts",
					key: "list",
					document: "query Discounts { discounts { nodes { id } } }",
				},
			);

		await read();
		const rawBody = JSON.stringify({ id: 1 });
		const outcome = await intakeWebhook(
			{
				resolveStore: async () => ({ id: storeId, webhookSecret: "secret" }),
				publish: async () => {},
			},
			{
				rawBody,
				topic: "discounts/update",
				shopDomain: SHOP,
				hmacHeader: computeWebhookHmac(rawBody, "secret"),
				webhookId: "wh-invalidation-1",
				timestamp: String(Date.now()),
			},
		);

		expect(outcome.status).not.toBe(401);
		await read();
		expect(counter.calls).toBe(2);
	});

	test("caps page sizes", () => {
		expect(clampShopifyPage(undefined)).toBe(25);
		expect(clampShopifyPage(0)).toBe(1);
		expect(clampShopifyPage(500)).toBe(50);
	});
});
