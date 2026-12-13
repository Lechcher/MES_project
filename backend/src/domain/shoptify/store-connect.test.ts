import { afterAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { eq } from "drizzle-orm";
import { ConfigurationError, loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { appSettings, shoptifyStores } from "../../db/schema";
import { createTestDatabase, type TestDatabase } from "../../db/test-db";
import { decodeTokenEncryptionKey, decryptToken } from "./core";
import { toStore } from "./shapes";
import {
	beginOAuth,
	completeOAuth,
	connectManualToken,
	registerStoreWebhooks,
} from "./store-connect";
import { SHOPTIFY_WEBHOOK_TOPICS } from "./types";

const open: TestDatabase[] = [];

afterAll(async () => {
	// Closing the generated databases in parallel keeps the teardown well
	// inside the hook timeout under a loaded server.
	await Promise.all(open.map((test) => test.close()));
});

async function freshDatabase(): Promise<DatabaseHandle> {
	const test = await createTestDatabase();
	open.push(test);
	return test.db;
}

const SHOPIFY_ENV = {
	SHOPIFY_API_KEY: "api-key",
	SHOPIFY_API_SECRET: "api-secret",
	SHOPIFY_TOKEN_ENCRYPTION_KEY: "a".repeat(64),
	SHOPIFY_SCOPES: "read_orders,write_orders",
};

async function setup() {
	return {
		db: await freshDatabase(),
		config: loadConfig({ NODE_ENV: "test", ...SHOPIFY_ENV }),
	};
}

const SHOP = "shop.myshopify.com";

function signCallback(query: Record<string, string | undefined>): string {
	const canonical = new URLSearchParams();
	const entries = Object.entries(query)
		.filter(
			(entry): entry is [string, string] =>
				entry[0] !== "hmac" &&
				entry[0] !== "signature" &&
				entry[1] !== undefined &&
				entry[1] !== "",
		)
		.sort(([left], [right]) => left.localeCompare(right));
	for (const [key, value] of entries) canonical.append(key, value);
	return createHmac("sha256", SHOPIFY_ENV.SHOPIFY_API_SECRET)
		.update(canonical.toString())
		.digest("hex");
}

describe("beginOAuth", () => {
	test("builds the authorize URL and records the nonce for the shop", async () => {
		const { db, config } = await setup();
		const result = await beginOAuth({ db, config }, SHOP);

		const url = new URL(result.redirectUrl);
		expect(url.origin + url.pathname).toBe(
			`https://${SHOP}/admin/oauth/authorize`,
		);
		expect(url.searchParams.get("client_id")).toBe("api-key");
		expect(url.searchParams.get("scope")).toBe("read_orders,write_orders");
		expect(url.searchParams.get("state")).toBe(result.nonce);
		expect(url.searchParams.get("redirect_uri")).toContain(
			"/api/v1/shoptify/oauth/callback",
		);

		const [state] = await db
			.select()
			.from(appSettings)
			.where(eq(appSettings.key, `oauth_state:${result.nonce}`));
		expect(state?.value).toBe(SHOP);
	});

	test("refuses to begin when commerce is not configured", async () => {
		const { db } = await setup();
		await expect(
			beginOAuth({ db, config: loadConfig({ NODE_ENV: "test" }) }, SHOP),
		).rejects.toThrow(ConfigurationError);
	});

	test("rejects an invalid shop before recording OAuth state", async () => {
		const { db, config } = await setup();
		await expect(
			beginOAuth({ db, config }, "https://127.0.0.1/admin"),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		expect(await db.select().from(appSettings)).toHaveLength(0);
	});

	test("requires an explicit HTTPS tunnel in development", async () => {
		const { db } = await setup();
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "development-secret",
			BETTER_AUTH_URL: "http://localhost:3001",
			...SHOPIFY_ENV,
		});
		await expect(beginOAuth({ db, config }, SHOP)).rejects.toThrow(
			/HTTPS tunnel callback/,
		);
		expect(await db.select().from(appSettings)).toHaveLength(0);
	});

	test("uses the exact configured development tunnel callback", async () => {
		const { db } = await setup();
		const callback =
			"https://dev-tunnel.example.com/api/v1/shoptify/oauth/callback";
		const config = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "development-secret",
			BETTER_AUTH_URL: "http://localhost:3001",
			...SHOPIFY_ENV,
			SHOPIFY_OAUTH_CALLBACK_URL: callback,
		});
		const result = await beginOAuth({ db, config }, SHOP);
		const redirect = new URL(result.redirectUrl);
		expect(redirect.searchParams.get("redirect_uri")).toBe(callback);
	});
});

describe("completeOAuth", () => {
	test("rejects a state that was not issued for this shop", async () => {
		const { db, config } = await setup();
		await expect(
			completeOAuth(
				{ db, config },
				{ shop: SHOP, state: "never-issued", code: "c" },
			),
		).rejects.toThrow(/state mismatch/i);
	});

	async function readRequestBody(input: Request | URL): Promise<string> {
		if (input instanceof Request) return input.clone().text();
		return "";
	}

	test("exchanges the code, persists the encrypted store, and consumes the nonce once", async () => {
		const { db, config } = await setup();
		const begun = await beginOAuth({ db, config }, SHOP);

		// Minimal Shopify-shaped transport: the token endpoint, then the
		// webhook-registration mutations that follow the store insert.
		const fetchImpl = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.href
						: input.url;
			if (url.includes("/admin/oauth/access_token")) {
				return new Response(
					JSON.stringify({
						access_token: "shpat_live_token",
						scope: "read_orders,write_orders",
					}),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					} as ResponseInit,
				);
			}
			const body =
				typeof init?.body === "string"
					? init.body
					: typeof input === "string"
						? ""
						: await readRequestBody(input);
			const payload = body.includes("StoreWebhooks")
				? {
						data: {
							webhookSubscriptions: {
								nodes: [],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					}
				: body.includes("StoreProfile")
					? {
							data: {
								shop: {
									name: "Live Store",
									currencyCode: "VND",
									ianaTimezone: "Asia/Ho_Chi_Minh",
									contactEmail: "owner@example.com",
									plan: { displayName: "Basic" },
									primaryDomain: { host: SHOP },
									shopAddress: { countryCodeV2: "VN" },
								},
								currentAppInstallation: {
									accessScopes: [{ handle: "read_orders" }],
								},
							},
						}
					: { data: { webhookSubscriptionCreate: { userErrors: [] } } };
			return new Response(JSON.stringify(payload), {
				status: 200,
				headers: { "content-type": "application/json" },
			} as ResponseInit);
		}) as unknown as typeof fetch;

		const callbackQuery = {
			shop: SHOP,
			state: begun.nonce,
			code: "auth-code",
			timestamp: "1700000000",
		};
		await completeOAuth(
			{ db, config, fetchImpl },
			{ ...callbackQuery, hmac: signCallback(callbackQuery) },
		);

		const [store] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.shopDomain, SHOP));
		expect(store?.isActive).toBe(true);
		expect(store?.accessToken).not.toContain("shpat_live_token");
		expect(store?.managedGroups).toEqual([
			"ORDERS",
			"CATALOG",
			"CUSTOMERS",
			"FINANCE",
			"AUTOMATION",
			"DISCOUNTS",
			"ANALYTICS",
		]);
		const key = decodeTokenEncryptionKey(
			SHOPIFY_ENV.SHOPIFY_TOKEN_ENCRYPTION_KEY,
		);
		expect(decryptToken(store?.accessToken ?? "", key)).toBe(
			"shpat_live_token",
		);
		expect(decryptToken(store?.webhookSecret ?? "", key)).toBe("api-secret");

		const [state] = await db
			.select()
			.from(appSettings)
			.where(eq(appSettings.key, `oauth_state:${begun.nonce}`));
		expect(state).toBeUndefined();

		// A replayed callback with the same nonce is refused.
		await expect(
			completeOAuth(
				{ db, config },
				{ shop: SHOP, state: begun.nonce, code: "auth-code" },
			),
		).rejects.toThrow(/state mismatch/i);
	});

	test("rejects missing or bad HMAC without consuming state or storing a token", async () => {
		const { db, config } = await setup();
		const begun = await beginOAuth({ db, config }, SHOP);
		const callbackQuery = {
			shop: SHOP,
			state: begun.nonce,
			code: "auth-code",
			timestamp: "1700000000",
		};
		await expect(
			completeOAuth({ db, config }, callbackQuery),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		await expect(
			completeOAuth({ db, config }, { ...callbackQuery, hmac: "0".repeat(64) }),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		const [state] = await db
			.select()
			.from(appSettings)
			.where(eq(appSettings.key, `oauth_state:${begun.nonce}`));
		expect(state).toBeDefined();
		expect(await db.select().from(shoptifyStores)).toHaveLength(0);
	});

	test("expires an old nonce before token exchange", async () => {
		const { db, config } = await setup();
		const begun = await beginOAuth({ db, config }, SHOP);
		await db
			.update(appSettings)
			.set({ createdAt: new Date(Date.now() - 11 * 60 * 1000) })
			.where(eq(appSettings.key, `oauth_state:${begun.nonce}`));
		const callbackQuery = {
			shop: SHOP,
			state: begun.nonce,
			code: "auth-code",
			timestamp: "1700000000",
		};
		await expect(
			completeOAuth(
				{ db, config },
				{ ...callbackQuery, hmac: signCallback(callbackQuery) },
			),
		).rejects.toThrow(/state expired/i);
		expect(await db.select().from(shoptifyStores)).toHaveLength(0);
	});

	test("reports token exchange rejection without storing credentials", async () => {
		const { db, config } = await setup();
		const begun = await beginOAuth({ db, config }, SHOP);
		const callbackQuery = {
			shop: SHOP,
			state: begun.nonce,
			code: "bad-code",
			timestamp: "1700000000",
		};
		const fetchImpl = (async () =>
			new Response(JSON.stringify({ error: "invalid_grant" }), {
				status: 401,
				headers: { "content-type": "application/json" },
			})) as unknown as typeof fetch;
		await expect(
			completeOAuth(
				{ db, config, fetchImpl },
				{ ...callbackQuery, hmac: signCallback(callbackQuery) },
			),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		expect(await db.select().from(shoptifyStores)).toHaveLength(0);
	});
});

describe("connectManualToken", () => {
	test("stores the token when the Admin API accepts it", async () => {
		const { db, config } = await setup();
		// The probe goes through the admin-api-client; stub its transport so
		// the unit test needs no network.
		const fetchImpl = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.href
						: input.url;
			if (url.includes("/admin/oauth/access_token")) {
				return new Response(JSON.stringify({ access_token: "t" }), {
					status: 200,
					headers: { "content-type": "application/json" },
				} as ResponseInit);
			}
			return new Response(
				JSON.stringify({
					data: { shop: { name: "Test Store", currencyCode: "EUR" } },
				}),
				{
					status: 200,
					headers: { "content-type": "application/json" },
				} as ResponseInit,
			);
		}) as unknown as typeof fetch;
		await connectManualToken(
			{ db, config, fetchImpl },
			{ shopDomain: SHOP, accessToken: "shpat_offline_token" },
		);

		const [store] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.shopDomain, SHOP));
		expect(store?.name).toBe("Test Store");
		expect(store?.currency).toBe("EUR");
		expect(store?.managedGroups).toEqual([
			"ORDERS",
			"CATALOG",
			"CUSTOMERS",
			"FINANCE",
			"AUTOMATION",
			"DISCOUNTS",
			"ANALYTICS",
		]);
	});

	test("supports localhost-only setup and updates webhook state on reconnect", async () => {
		const db = await freshDatabase();
		const localConfig = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "development-secret",
			BETTER_AUTH_URL: "http://localhost:3001",
			SHOPIFY_TOKEN_ENCRYPTION_KEY: SHOPIFY_ENV.SHOPIFY_TOKEN_ENCRYPTION_KEY,
		});
		const publicConfig = loadConfig({
			NODE_ENV: "development",
			BETTER_AUTH_SECRET: "development-secret",
			BETTER_AUTH_URL: "http://localhost:3001",
			...SHOPIFY_ENV,
			SHOPIFY_OAUTH_CALLBACK_URL:
				"https://dev-tunnel.example.com/api/v1/shoptify/oauth/callback",
		});
		const bodies: string[] = [];
		const fetchImpl = (async (
			input: string | URL | Request,
			init?: RequestInit,
		) => {
			const body =
				typeof init?.body === "string"
					? init.body
					: input instanceof Request
						? await input.clone().text()
						: "";
			bodies.push(body);
			const payload = body.includes("StoreWebhooks")
				? {
						data: {
							webhookSubscriptions: {
								nodes: [],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					}
				: body.includes("RegisterWebhook")
					? { data: { webhookSubscriptionCreate: { userErrors: [] } } }
					: body.includes("StoreProfile")
						? {
								data: {
									shop: {
										name: "Dev Store",
										currencyCode: "USD",
										ianaTimezone: "Asia/Ho_Chi_Minh",
										contactEmail: "owner@example.com",
										plan: { displayName: "Basic" },
										primaryDomain: { host: SHOP },
										shopAddress: { countryCodeV2: "VN" },
									},
									currentAppInstallation: {
										accessScopes: [{ handle: "read_orders" }],
									},
								},
							}
						: { data: {} };
			return new Response(JSON.stringify(payload), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as unknown as typeof fetch;

		await connectManualToken(
			{ db, config: localConfig, fetchImpl },
			{ shopDomain: SHOP, accessToken: "shpat_local_token" },
		);
		let [store] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.shopDomain, SHOP));
		// Connect reads the profile twice (prove the token, then persist) and
		// registers no webhooks without an app secret.
		expect(bodies).toHaveLength(2);
		expect(bodies[0]).toContain("StoreProfile");
		expect(bodies[0]).toContain("currencyCode");
		expect(store?.name).toBe("Dev Store");
		expect(store?.currency).toBe("USD");
		expect(store?.ianaTimezone).toBe("Asia/Ho_Chi_Minh");
		expect(store?.countryCode).toBe("VN");
		expect(store?.webhookSecret).toBeNull();
		expect(store?.accessToken).not.toContain("shpat_local_token");
		const key = decodeTokenEncryptionKey(
			SHOPIFY_ENV.SHOPIFY_TOKEN_ENCRYPTION_KEY,
		);
		expect(decryptToken(store?.accessToken ?? "", key)).toBe(
			"shpat_local_token",
		);

		// Narrowing the groups survives a later reconnect: groups are an
		// operator decision, not a connection artifact.
		await db
			.update(shoptifyStores)
			.set({ managedGroups: ["ORDERS", "CATALOG"] })
			.where(eq(shoptifyStores.shopDomain, SHOP));

		bodies.length = 0;
		await connectManualToken(
			{ db, config: publicConfig, fetchImpl },
			{ shopDomain: SHOP, accessToken: "shpat_local_token" },
		);
		[store] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.shopDomain, SHOP));
		expect(bodies.some((body) => body.includes("RegisterWebhook"))).toBe(true);
		expect(bodies.some((body) => body.includes("http://localhost:3001"))).toBe(
			false,
		);
		expect(decryptToken(store?.webhookSecret ?? "", key)).toBe("api-secret");
		expect(store?.managedGroups).toEqual(["ORDERS", "CATALOG"]);

		bodies.length = 0;
		await connectManualToken(
			{ db, config: localConfig, fetchImpl },
			{ shopDomain: SHOP, accessToken: "shpat_local_token" },
		);
		[store] = await db
			.select()
			.from(shoptifyStores)
			.where(eq(shoptifyStores.shopDomain, SHOP));
		expect(bodies).toHaveLength(2);
		expect(store?.webhookSecret).toBeNull();
	});

	test("rejects a bad token without persisting or echoing it", async () => {
		const { db, config } = await setup();
		const fetchImpl = (async () =>
			new Response(JSON.stringify({ errors: [{ message: "unauthorized" }] }), {
				status: 200,
				headers: { "content-type": "application/json" },
			})) as unknown as typeof fetch;
		await expect(
			connectManualToken(
				{ db, config, fetchImpl },
				{ shopDomain: SHOP, accessToken: "shpat_do_not_echo" },
			),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		try {
			await connectManualToken(
				{ db, config, fetchImpl },
				{ shopDomain: SHOP, accessToken: "shpat_do_not_echo" },
			);
		} catch (error) {
			expect((error as Error).message).not.toContain("shpat_do_not_echo");
		}
		expect(await db.select().from(shoptifyStores)).toHaveLength(0);
	});
});

describe("registerStoreWebhooks", () => {
	test("registers every subscribed topic and isolates failures", async () => {
		const seen: string[] = [];
		const client = {
			request: async (
				_document: string,
				options?: { variables?: Record<string, unknown> },
			) => {
				const topic = options?.variables?.topic as string;
				seen.push(topic);
				if (topic === "PRODUCTS_UPDATE") {
					return { errors: [{ message: "topic not supported" }] };
				}
				return { data: { webhookSubscriptionCreate: { userErrors: [] } } };
			},
		};

		const result = await registerStoreWebhooks({
			client: client as never,
			callbackUrl: "https://api.example.com/api/v1/shoptify/webhooks",
			topics: ["orders/create", "products/update", "app/uninstalled"],
		});

		expect(seen).toEqual([
			"ORDERS_CREATE",
			"PRODUCTS_UPDATE",
			"APP_UNINSTALLED",
		]);
		expect(result.registered).toEqual(["orders/create", "app/uninstalled"]);
		expect(result.failed).toEqual([
			{ topic: "products/update", error: expect.any(String) },
		]);
	});
});

describe("registerStoreWebhooks full topic list", () => {
	test("subscribes every managed topic", async () => {
		const client = {
			request: async <T>() =>
				({ data: { webhookSubscriptionCreate: { userErrors: [] } } }) as T,
		};
		const result = await registerStoreWebhooks({
			client: client as never,
			callbackUrl: "https://api.example.com/api/v1/shoptify/webhooks",
			topics: SHOPTIFY_WEBHOOK_TOPICS,
		});
		expect(result.failed).toEqual([]);
		expect(result.registered).toEqual([...SHOPTIFY_WEBHOOK_TOPICS]);
	});
});

describe("toStore", () => {
	test("returns managed groups in canonical order", () => {
		const row = {
			id: "store-1",
			name: "Store",
			shopDomain: SHOP,
			accessToken: "encrypted",
			webhookSecret: null,
			scopes: "read_orders",
			managedGroups: ["AUTOMATION", "FINANCE", "ORDERS"],
			currency: "USD",
			ianaTimezone: null,
			countryCode: null,
			primaryDomain: null,
			contactEmail: null,
			planName: null,
			profileSyncedAt: null,
			webhookHealth: null,
			isActive: true,
			lastSyncAt: null,
			createdAt: new Date(0),
			updatedAt: new Date(0),
		};
		expect(toStore(row).managedGroups).toEqual([
			"ORDERS",
			"FINANCE",
			"AUTOMATION",
		]);
		expect(toStore(row).scopes).toEqual(["read_orders"]);
	});
});
