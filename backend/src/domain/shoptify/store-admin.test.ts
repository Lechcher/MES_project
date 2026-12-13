import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { shoptifyStores } from "../../db/schema";
import { createTestDatabase, type TestDatabase } from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import {
	inspectSubscriptions,
	missingRequiredScopes,
	syncStoreWebhooks,
} from "./store-admin";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

async function freshDatabase(): Promise<DatabaseHandle> {
	const test = await createTestDatabase();
	open.push(test);
	return test.db;
}

const KEY = "a".repeat(64);
const SHOP = "health.myshopify.com";
const CALLBACK = "https://tunnel.example.com/api/v1/shoptify/webhooks";

function subscription(
	topic: string,
	uri = CALLBACK,
	id = `gid://shopify/WebhookSubscription/${topic}`,
) {
	return { id, topic, uri };
}

describe("inspectSubscriptions", () => {
	test("reports missing topics, stale hosts, and duplicates", () => {
		const inspection = inspectSubscriptions(
			[
				subscription("ORDERS_CREATE"),
				subscription("ORDERS_CREATE", CALLBACK, "gid://dupe/1"),
				subscription(
					"PRODUCTS_UPDATE",
					"https://old-tunnel.example.com/api/v1/shoptify/webhooks",
				),
				// Another app's webhook: not ours to touch.
				subscription("CARTS_UPDATE", "https://other.example.com/hooks"),
			],
			CALLBACK,
		);

		expect(inspection.missingTopics).not.toContain("ORDERS_CREATE");
		expect(inspection.missingTopics).toContain("APP_UNINSTALLED");
		expect(inspection.stale.map((entry) => entry.topic)).toEqual([
			"PRODUCTS_UPDATE",
		]);
		expect(inspection.duplicates.map((entry) => entry.topic)).toEqual([
			"ORDERS_CREATE",
		]);
	});

	test("a store without webhook settings reports every topic missing", () => {
		const inspection = inspectSubscriptions([], null);
		expect(inspection.missingTopics).toContain("ORDERS_CREATE");
		expect(inspection.stale).toEqual([]);
	});
});

describe("missingRequiredScopes", () => {
	test("lists the scopes the token does not hold", () => {
		const missing = missingRequiredScopes(["read_orders", "write_orders"]);
		expect(missing).toContain("read_products");
		expect(missing).not.toContain("read_orders");
		expect(missing).not.toContain("write_orders");
	});
});

describe("syncStoreWebhooks", () => {
	test("deletes the old generation and creates only the missing topics", async () => {
		const deleted: string[] = [];
		const created: string[] = [];
		let listing = 0;
		const client = {
			request: async (
				document: string,
				options?: { variables?: Record<string, unknown> },
			) => {
				if (document.includes("StoreWebhooks")) {
					listing += 1;
					// First listing: one stale generation and one current topic.
					// Later listings report what the repair created.
					const nodes =
						listing === 1
							? [
									subscription(
										"ORDERS_CREATE",
										"https://old.example.com/api/v1/shoptify/webhooks",
									),
									subscription("APP_UNINSTALLED"),
								]
							: [
									subscription("ORDERS_CREATE"),
									subscription("APP_UNINSTALLED"),
									...created.map((topic) => subscription(topic)),
								];
					return {
						data: {
							webhookSubscriptions: {
								nodes,
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					};
				}
				if (document.includes("DeleteWebhook")) {
					deleted.push(String(options?.variables?.id));
					return { data: { webhookSubscriptionDelete: { userErrors: [] } } };
				}
				created.push(String(options?.variables?.topic));
				return { data: { webhookSubscriptionCreate: { userErrors: [] } } };
			},
		};

		const result = await syncStoreWebhooks(client as never, CALLBACK);

		expect(deleted).toEqual([
			"gid://shopify/WebhookSubscription/ORDERS_CREATE",
		]);
		expect(result.removed).toBe(1);
		expect(created).toContain("ORDERS_CREATE");
		expect(created).not.toContain("APP_UNINSTALLED");
		expect(result.failed).toEqual([]);
		expect(result.inspection.missingTopics).toEqual([]);
	});

	test("reports a rejected topic without stopping the rest", async () => {
		const client = {
			request: async (
				document: string,
				options?: { variables?: Record<string, unknown> },
			) => {
				if (document.includes("StoreWebhooks")) {
					return {
						data: {
							webhookSubscriptions: {
								nodes: [],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					};
				}
				if (options?.variables?.topic === "PRODUCTS_UPDATE") {
					return {
						data: {
							webhookSubscriptionCreate: {
								userErrors: [{ message: "topic not supported" }],
							},
						},
					};
				}
				return { data: { webhookSubscriptionCreate: { userErrors: [] } } };
			},
		};

		const result = await syncStoreWebhooks(client as never, CALLBACK);
		expect(result.failed).toEqual([
			{ topic: "PRODUCTS_UPDATE", error: "topic not supported" },
		]);
		expect(result.created.length).toBeGreaterThan(1);
	});
});

describe("store health", () => {
	test("records the inspection on the store row", async () => {
		const db = await freshDatabase();
		const config = loadConfig({
			NODE_ENV: "test",
			SHOPIFY_API_KEY: "api-key",
			SHOPIFY_API_SECRET: "api-secret",
			SHOPIFY_TOKEN_ENCRYPTION_KEY: KEY,
			SHOPIFY_OAUTH_CALLBACK_URL:
				"https://tunnel.example.com/api/v1/shoptify/oauth/callback",
		});
		const storeId = crypto.randomUUID();
		await db.insert(shoptifyStores).values({
			id: storeId,
			name: "Health",
			shopDomain: SHOP,
			accessToken: encryptToken("shpat_health", decodeTokenEncryptionKey(KEY)),
		});
		const ctx = createContext({
			db,
			config,
			request: { ipAddress: null, userAgent: "test" },
			viewer: {
				id: crypto.randomUUID(),
				userCode: "ADMIN-2",
				fullName: "Admin",
				email: "admin@example.com",
				departmentId: null,
				isActive: true,
				roleCodes: ["SUPER_ADMIN"],
			},
		});

		const { checkStoreHealth } = await import("./store-admin");
		const health = await checkStoreHealth(ctx, storeId, {
			fetchImpl: (async () =>
				new Response(
					JSON.stringify({
						data: {
							shop: {
								name: "Healthy Store",
								currencyCode: "VND",
								ianaTimezone: "Asia/Ho_Chi_Minh",
								contactEmail: "owner@example.com",
								plan: { displayName: "Basic" },
								primaryDomain: { host: SHOP },
								shopAddress: { countryCodeV2: "VN" },
							},
							currentAppInstallation: {
								accessScopes: [
									{ handle: "read_orders" },
									{ handle: "write_orders" },
								],
							},
						},
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				)) as unknown as typeof fetch,
		});

		expect(health.tokenValid).toBe(true);
		expect(health.shopName).toBe("Healthy Store");
		expect(health.currency).toBe("VND");
		expect(health.missingScopes).toContain("read_products");
		expect(health.missingScopes).not.toContain("read_orders");

		const [stored] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.id, storeId));
		expect(stored?.webhookHealth).toContain("missingTopics");
		expect(stored?.webhookHealth).toContain(
			"https://tunnel.example.com/api/v1/shoptify/webhooks",
		);
	});
});
