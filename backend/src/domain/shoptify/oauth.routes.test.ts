import { afterAll, describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { shoptifyStores } from "../../db/schema";
import { createTestDatabase, type TestDatabase } from "../../db/test-db";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import { createShoptifyRoutes } from "./oauth.routes";
import { beginOAuth } from "./store-connect";
import { computeWebhookHmac, createShoptifyEventBus } from "./webhooks";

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

const SHOP = "shop.myshopify.com";
const SECRET = "webhook-secret";
const TOKEN_KEY = "a".repeat(64);

async function setup() {
	return { db: await freshDatabase() };
}

async function seedStore(db: DatabaseHandle) {
	await db.insert(shoptifyStores).values({
		id: crypto.randomUUID(),
		name: "Test Store",
		shopDomain: SHOP,
		accessToken: "encrypted-placeholder",
		// The column holds ciphertext, exactly like a connected store.
		webhookSecret: encryptToken(
			SECRET,
			decodeTokenEncryptionKey(TOKEN_KEY),
		),
	});
}

/** The webhook route decrypts the stored secret, so it needs the same key. */
function webhookConfig() {
	return loadConfig({
		NODE_ENV: "test",
		SHOPIFY_TOKEN_ENCRYPTION_KEY: TOKEN_KEY,
	});
}

function post(body: string, headers: Record<string, string>) {
	return new Request("http://localhost/api/v1/shoptify/webhooks", {
		method: "POST",
		headers,
		body,
	});
}

function withValidHmac(query: URLSearchParams): URLSearchParams {
	const canonical = new URLSearchParams(query);
	canonical.sort();
	query.set(
		"hmac",
		createHmac("sha256", "api-secret")
			.update(canonical.toString())
			.digest("hex"),
	);
	return query;
}

function oauthConfig() {
	return loadConfig({
		NODE_ENV: "test",
		SHOPIFY_API_KEY: "api-key",
		SHOPIFY_API_SECRET: "api-secret",
		SHOPIFY_TOKEN_ENCRYPTION_KEY: "a".repeat(64),
		SHOPIFY_SCOPES: "read_orders",
	});
}

describe("shoptify webhook route", () => {
	test("answers 200 fast for a valid webhook and publishes once", async () => {
		const { db } = await setup();
		await seedStore(db);
		const events = createShoptifyEventBus();
		const received: unknown[] = [];
		events.on("webhook.orders/create", (event) => {
			received.push(event.payload);
		});
		const app = createShoptifyRoutes({
			db,
			config: webhookConfig(),
			events,
		});

		const body = JSON.stringify({ id: 99, email: "buyer@example.com" });
		const started = performance.now();
		const response = await app.handle(
			post(body, {
				"content-type": "application/json",
				"x-shopify-topic": "orders/create",
				// Replay headers are part of the delivery contract (N13).
				"x-shopify-webhook-id": `wh-${Math.random()}`,
				"x-shopify-event-time": String(Date.now()),
				"x-shopify-shop-domain": SHOP,
				"x-shopify-hmac-sha256": computeWebhookHmac(body, SECRET),
			}),
		);
		const elapsed = performance.now() - started;

		expect(response.status).toBe(200);
		expect(elapsed).toBeLessThan(500);
		expect(received).toEqual([{ id: 99, email: "buyer@example.com" }]);
	});

	test("answers 401 for a bad signature with no publish", async () => {
		const { db } = await setup();
		await seedStore(db);
		const events = createShoptifyEventBus();
		let published = 0;
		events.on("webhook.orders/create", () => {
			published += 1;
		});
		const app = createShoptifyRoutes({
			db,
			config: webhookConfig(),
			events,
		});

		const body = JSON.stringify({ id: 99 });
		const response = await app.handle(
			post(body, {
				"content-type": "application/json",
				"x-shopify-topic": "orders/create",
				// Replay headers are part of the delivery contract (N13).
				"x-shopify-webhook-id": `wh-${Math.random()}`,
				"x-shopify-event-time": String(Date.now()),
				"x-shopify-shop-domain": SHOP,
				"x-shopify-hmac-sha256": Buffer.from("wrong-sig").toString("base64"),
			}),
		);

		expect(response.status).toBe(401);
		expect(published).toBe(0);
	});

	test("verifies against the decrypted secret, never the stored ciphertext", async () => {
		const { db } = await setup();
		await seedStore(db);
		const [store] = await db.select().from(shoptifyStores);
		const app = createShoptifyRoutes({
			db,
			config: webhookConfig(),
			events: createShoptifyEventBus(),
		});

		const body = JSON.stringify({ id: 99 });
		const response = await app.handle(
			post(body, {
				"content-type": "application/json",
				"x-shopify-topic": "orders/create",
				// Replay headers are part of the delivery contract (N13).
				"x-shopify-webhook-id": `wh-${Math.random()}`,
				"x-shopify-event-time": String(Date.now()),
				"x-shopify-shop-domain": SHOP,
				// Signing with the stored value is what a naive receiver would
				// compare against; it must be rejected.
				"x-shopify-hmac-sha256": computeWebhookHmac(
					body,
					store?.webhookSecret ?? "",
				),
			}),
		);

		expect(response.status).toBe(401);
	});

	test("answers a uniform 401 for a shop with no connected store", async () => {
		const { db } = await setup();
		const app = createShoptifyRoutes({
			db,
			config: webhookConfig(),
			events: createShoptifyEventBus(),
		});

		const body = "{}";
		const response = await app.handle(
			post(body, {
				"x-shopify-topic": "orders/create",
				// Replay headers are part of the delivery contract (N13).
				"x-shopify-webhook-id": `wh-${Math.random()}`,
				"x-shopify-event-time": String(Date.now()),
				"x-shopify-shop-domain": "unknown.myshopify.com",
				"x-shopify-hmac-sha256": Buffer.from("x").toString("base64"),
			}),
		);

		// The HMAC check runs before the store lookup, so an unknown shop is
		// indistinguishable from a bad signature.
		expect(response.status).toBe(401);
	});
});

describe("shoptify OAuth callback route", () => {
	test("validates the full callback and redirects to the connected store", async () => {
		const { db } = await setup();
		const config = oauthConfig();
		const begun = await beginOAuth({ db, config }, SHOP);
		const app = createShoptifyRoutes({
			db,
			config,
			events: createShoptifyEventBus(),
			fetchImpl: (async (input: string | URL | Request, init?: RequestInit) => {
				const url =
					typeof input === "string"
						? input
						: input instanceof URL
							? input.href
							: input.url;
				const body =
					typeof init?.body === "string"
						? init.body
						: input instanceof Request
							? await input.clone().text()
							: "";
				if (url.includes("/admin/oauth/access_token")) {
					return new Response(
						JSON.stringify({
							access_token: "shpat_live_token",
							scope: "read_orders",
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					);
				}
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
										name: "OAuth Store",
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
				});
			}) as unknown as typeof fetch,
		});
		const query = new URLSearchParams({
			shop: SHOP,
			state: begun.nonce,
			code: "auth-code",
			timestamp: "1700000000",
		});
		withValidHmac(query);
		const response = await app.handle(
			new Request(
				`http://localhost/api/v1/shoptify/oauth/callback?${query.toString()}`,
			),
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			`http://localhost:3000/shoptify?connected=${encodeURIComponent(SHOP)}`,
		);
		expect(await db.select().from(shoptifyStores)).toHaveLength(1);
	});

	test("redirects bad HMAC to a safe outcome without storing a token", async () => {
		const { db } = await setup();
		const config = oauthConfig();
		const begun = await beginOAuth({ db, config }, SHOP);
		const app = createShoptifyRoutes({
			db,
			config,
			events: createShoptifyEventBus(),
		});
		const query = new URLSearchParams({
			shop: SHOP,
			state: begun.nonce,
			code: "auth-code",
			timestamp: "1700000000",
			hmac: "0".repeat(64),
		});
		const response = await app.handle(
			new Request(
				`http://localhost/api/v1/shoptify/oauth/callback?${query.toString()}`,
			),
		);
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe(
			"http://localhost:3000/shoptify?error=OAUTH_HMAC_INVALID",
		);
		expect(await db.select().from(shoptifyStores)).toHaveLength(0);
	});

	test("uses a configuration outcome instead of exposing setup details", async () => {
		const { db } = await setup();
		const app = createShoptifyRoutes({
			db,
			config: webhookConfig(),
			events: createShoptifyEventBus(),
		});
		const query = new URLSearchParams({
			shop: SHOP,
			state: "state",
			code: "code",
			hmac: "hmac",
		});
		const response = await app.handle(
			new Request(
				`http://localhost/api/v1/shoptify/oauth/callback?${query.toString()}`,
			),
		);
		expect(response.headers.get("location")).toBe(
			"http://localhost:3000/shoptify?error=OAUTH_CONFIGURATION_INVALID",
		);
	});

	test("uses a generic outcome for an unknown fault and leaks no detail", async () => {
		const { db } = await setup();
		const config = oauthConfig();
		const begun = await beginOAuth({ db, config }, SHOP);
		const app = createShoptifyRoutes({
			db,
			config,
			events: createShoptifyEventBus(),
			fetchImpl: (async () =>
				new Response("invalid-json-shpat_do_not_echo", {
					status: 200,
					headers: { "content-type": "application/json" },
				})) as unknown as typeof fetch,
		});
		const query = withValidHmac(
			new URLSearchParams({
				shop: SHOP,
				state: begun.nonce,
				code: "auth-code",
				timestamp: "1700000000",
			}),
		);
		const response = await app.handle(
			new Request(
				`http://localhost/api/v1/shoptify/oauth/callback?${query.toString()}`,
			),
		);
		const location = response.headers.get("location") ?? "";
		expect(location).toBe(
			"http://localhost:3000/shoptify?error=OAUTH_CONNECTION_FAILED",
		);
		expect(location).not.toContain("invalid-json");
		expect(location).not.toContain("shpat_do_not_echo");
		expect(await db.select().from(shoptifyStores)).toHaveLength(0);
	});
});
