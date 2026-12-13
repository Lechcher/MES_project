/**
 * Store connection: OAuth handshake, manual Custom App tokens, and webhook
 * registration.
 *
 * The OAuth handshake is implemented directly against Shopify's documented
 * token endpoints rather than through `shopify-api`'s `auth.begin` /
 * `auth.callback`: those functions are bound to a Node-style request/response
 * pair with signed cookies, while this service runs on Elysia's fetch-style
 * handlers. The flow is the documented one — authorize redirect with a CSRF
 * nonce, verify the nonce on callback, exchange the code for a token — and
 * every step is unit-tested without a browser.
 *
 * The per-store nonce lives in `app_settings` (module `shoptify`) rather than
 * a cookie, so the callback and the redirect can be served by different
 * instances and the state survives a restart.
 */

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { appSettings, shoptifyStores } from "../../db/schema";
import { DomainError } from "../../graphql/errors";
import {
	createStoreClient,
	decodeTokenEncryptionKey,
	encryptToken,
	requireShopifyOAuthSettings,
	requireShopifySettings,
	resolveShopifyWebhookSettings,
	webhookUrlFromOAuthCallback,
} from "./core";
import {
	profileColumns,
	readShopProfile,
	syncStoreWebhooks,
	webhookHealthJson,
} from "./store-admin";
import type { ShoptifyWebhookTopic } from "./types";

export interface StoreConnectDependencies {
	db: DatabaseHandle;
	config: AppConfig;
	/** Injectable for tests; defaults to global fetch. */
	fetchImpl?: typeof fetch;
}

/** A resolved OAuth begin: where to send the merchant's browser. */
export interface OAuthBegin {
	redirectUrl: string;
	/** The CSRF nonce recorded for this attempt (tests assert it is stored). */
	nonce: string;
}

function stateSettingKey(nonce: string): string {
	return `oauth_state:${nonce}`;
}

function oauthFailure(code: string, message: string): DomainError {
	return new DomainError("VALIDATION_FAILED", message, { oauthCode: code });
}

/** A valid Shopify-hosted shop domain: `<name>.myshopify.com`. */
const SHOPIFY_DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/;

/** Validate that `shopDomain` is a Shopify-hosted domain, not an IP or literal. */
export function validateShopDomain(shopDomain: string): string {
	const trimmed = shopDomain.trim().toLowerCase();
	if (!SHOPIFY_DOMAIN_RE.test(trimmed)) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shop domain must be a valid Shopify-hosted domain (e.g. my-store.myshopify.com).",
		);
	}
	return trimmed;
}

/**
 * Begin the OAuth handshake for a shop: issue the nonce, record it, return
 * the authorize URL to redirect the browser to.
 */
export async function beginOAuth(
	deps: StoreConnectDependencies,
	shop: string,
): Promise<OAuthBegin> {
	const shopify = requireShopifyOAuthSettings(deps.config);
	const shopDomain = validateShopDomain(shop);
	const nonce = randomBytes(16).toString("hex");
	await deps.db.insert(appSettings).values({
		id: crypto.randomUUID(),
		moduleCode: "shoptify",
		key: stateSettingKey(nonce),
		value: shopDomain,
		isSecret: false,
		description: `OAuth state nonce issued at ${new Date().toISOString()}`,
	});

	const callbackUrl = shopify.oauthCallbackUrl;
	const query = new URLSearchParams({
		client_id: shopify.apiKey,
		scope: shopify.scopes,
		redirect_uri: callbackUrl,
		state: nonce,
	});
	return {
		redirectUrl: `https://${shopDomain}/admin/oauth/authorize?${query.toString()}`,
		nonce,
	};
}

/**
 * Complete the handshake: verify the nonce, verify Shopify's query HMAC,
 * exchange the code, and persist the store with its webhooks registered.
 */
export async function completeOAuth(
	deps: StoreConnectDependencies,
	query: { shop: string; state: string; code: string; hmac?: string } & Record<
		string,
		string | undefined
	>,
): Promise<{ storeId: string; shopDomain: string }> {
	const shopify = requireShopifyOAuthSettings(deps.config);

	// The shop domain must be a valid Shopify-hosted domain before any
	// server-side request is made — blocks SSRF through the OAuth callback.
	const shopDomain = validateShopDomain(query.shop);

	// The nonce must exist, unexpired (10-minute TTL), and issued for this very shop.
	const [stateRow] = await deps.db
		.select()
		.from(appSettings)
		.where(eq(appSettings.key, stateSettingKey(query.state)))
		.limit(1);
	if (!stateRow || stateRow.value !== shopDomain) {
		throw oauthFailure(
			"OAUTH_STATE_MISMATCH",
			"OAuth state mismatch: restart the connection attempt.",
		);
	}
	const stateAge = Date.now() - stateRow.createdAt.getTime();
	if (stateAge > 10 * 60 * 1000) {
		await deps.db
			.delete(appSettings)
			.where(eq(appSettings.key, stateSettingKey(query.state)));
		throw oauthFailure(
			"OAUTH_STATE_EXPIRED",
			"OAuth state expired: restart the connection attempt.",
		);
	}

	// Verify every callback parameter, including timestamp/host, before the
	// nonce is consumed. A bad signature therefore cannot invalidate a retry.
	if (!query.hmac) {
		throw oauthFailure(
			"OAUTH_HMAC_INVALID",
			"OAuth callback HMAC is missing: restart the connection attempt.",
		);
	}
	const computed = createHmac("sha256", shopify.apiSecretKey)
		.update(oauthCallbackMessage(query))
		.digest("hex");
	const expected = Uint8Array.from(Buffer.from(computed, "utf8"));
	const received = Uint8Array.from(Buffer.from(query.hmac, "utf8"));
	if (
		expected.length !== received.length ||
		!timingSafeEqual(expected, received)
	) {
		throw oauthFailure(
			"OAUTH_HMAC_INVALID",
			"OAuth callback HMAC mismatch: restart the connection attempt.",
		);
	}

	await deps.db
		.delete(appSettings)
		.where(eq(appSettings.key, stateSettingKey(query.state)));

	const token = await exchangeCodeForToken(deps, shopDomain, query.code);
	return persistStoreFromToken(deps, shopDomain, token.access_token);
}

/** The canonical message Shopify's callback HMAC is computed over. */
function oauthCallbackMessage(
	params: Record<string, string | undefined>,
): string {
	const canonical = new URLSearchParams();
	const entries = Object.entries(params)
		.filter(
			(entry): entry is [string, string] =>
				entry[0] !== "hmac" &&
				entry[0] !== "signature" &&
				entry[1] !== undefined &&
				entry[1] !== "",
		)
		.sort(([left], [right]) => left.localeCompare(right));
	for (const [key, value] of entries) canonical.append(key, value);
	return canonical.toString();
}

interface TokenResponse {
	access_token: string;
	scope: string;
}

async function exchangeCodeForToken(
	deps: StoreConnectDependencies,
	shop: string,
	code: string,
): Promise<TokenResponse> {
	const shopify = requireShopifyOAuthSettings(deps.config);
	const fetchImpl = deps.fetchImpl ?? fetch;
	const response = await fetchImpl(`https://${shop}/admin/oauth/access_token`, {
		method: "POST",
		headers: { "content-type": "application/json", accept: "application/json" },
		body: JSON.stringify({
			client_id: shopify.apiKey,
			client_secret: shopify.apiSecretKey,
			code,
		}),
	});
	if (!response.ok) {
		throw oauthFailure(
			"OAUTH_TOKEN_EXCHANGE_FAILED",
			`Shopify token exchange failed with status ${response.status}; verify the app credentials and restart the connection attempt.`,
		);
	}
	return (await response.json()) as TokenResponse;
}

/**
 * Connect a store with a manually registered Custom App offline token: the
 * token is verified against the Admin API before anything is stored.
 */
export async function connectManualToken(
	deps: StoreConnectDependencies,
	input: { shopDomain: string; accessToken: string },
): Promise<{ storeId: string; shopDomain: string }> {
	// The shop domain must be a valid Shopify-hosted domain — this blocks
	// SSRF through private IPs, literals, and non-Shopify hosts before any
	// server-side request is made.
	const shopDomain = validateShopDomain(input.shopDomain);
	requireShopifySettings(deps.config);
	if (input.accessToken.trim() === "") {
		throw new DomainError(
			"VALIDATION_FAILED",
			"A Shopify Admin API offline access token is required.",
		);
	}

	// The token is proved before anything is stored: an unusable credential must
	// never leave a store row behind. `readShopProfile` is the same read the
	// console uses to refresh a store, so connect and refresh cannot disagree
	// about what the shop is called or which currency it trades in.
	const probe = createStoreClient({
		shopDomain,
		accessToken: input.accessToken,
		apiVersion: "2026-10",
		fetchImpl: deps.fetchImpl,
	});
	try {
		await readShopProfile(probe);
	} catch {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The offline token was rejected by the Shopify Admin API. Verify the token and its Admin API scopes.",
		);
	}
	return persistStoreFromToken(deps, shopDomain, input.accessToken);
}

/**
 * Deactivate a store by its shop domain.
 *
 * Used by the `app/uninstalled` webhook: the store stops serving data but
 * keeps its history and its row (an admin can reconnect it).
 */
export async function deactivateStoreByDomain(
	db: DatabaseHandle,
	shopDomain: string,
): Promise<boolean> {
	const [store] = await db
		.select({ id: shoptifyStores.id })
		.from(shoptifyStores)
		.where(eq(shoptifyStores.shopDomain, shopDomain))
		.limit(1);
	if (!store) return false;
	await db
		.update(shoptifyStores)
		.set({ isActive: false, updatedAt: new Date() })
		.where(eq(shoptifyStores.id, store.id));
	return true;
}

/**
 * Persist the store (encrypting its token), read its shop profile, and make
 * its webhook subscriptions match this module.
 *
 * Webhooks registered through the Admin API are signed with the app's API
 * secret, so that is what the store row records as its webhook secret —
 * encrypted like the access token.
 */
export async function persistStoreFromToken(
	deps: StoreConnectDependencies,
	shopDomain: string,
	accessToken: string,
): Promise<{ storeId: string; shopDomain: string }> {
	const shopify = requireShopifySettings(deps.config);
	const webhook = resolveShopifyWebhookSettings(deps.config);
	const key = decodeTokenEncryptionKey(shopify.tokenEncryptionKey);

	const client = createStoreClient({
		shopDomain,
		accessToken,
		apiVersion: "2026-10",
		fetchImpl: deps.fetchImpl,
	});

	// The profile is read before the upsert so a store is never stored with a
	// placeholder name or a default currency: the row records what Shopify says.
	const profile = await readShopProfile(client);
	const columns = profileColumns(profile);

	// Read-after-write so reconnecting an existing store returns its real id
	// (an `onConflictDoUpdate` keeps the original row's id).
	const [existing] = await deps.db
		.select({ id: shoptifyStores.id })
		.from(shoptifyStores)
		.where(eq(shoptifyStores.shopDomain, shopDomain))
		.limit(1);

	await deps.db
		.insert(shoptifyStores)
		.values({
			id: existing?.id ?? crypto.randomUUID(),
			shopDomain,
			accessToken: encryptToken(accessToken, key),
			webhookSecret: webhook ? encryptToken(webhook.apiSecretKey, key) : null,
			isActive: true,
			...columns,
		})
		.onConflictDoUpdate({
			target: shoptifyStores.shopDomain,
			set: {
				accessToken: encryptToken(accessToken, key),
				webhookSecret: webhook ? encryptToken(webhook.apiSecretKey, key) : null,
				isActive: true,
				...columns,
			},
		});

	const [storeRow] = await deps.db
		.select({ id: shoptifyStores.id })
		.from(shoptifyStores)
		.where(eq(shoptifyStores.shopDomain, shopDomain))
		.limit(1);
	const storeId = storeRow?.id ?? "";

	if (webhook) {
		// Idempotent: reconnect adds only the topics Shopify is missing and
		// removes subscriptions left on a previous callback host, so a rotated
		// tunnel does not leave two generations behind.
		const callbackUrl = webhookUrlFromOAuthCallback(webhook.callbackUrl);
		const result = await syncStoreWebhooks(client, callbackUrl);
		await deps.db
			.update(shoptifyStores)
			.set({
				webhookHealth: webhookHealthJson(result.inspection),
				updatedAt: new Date(),
			})
			.where(eq(shoptifyStores.id, storeId));
	}

	return { storeId, shopDomain };
}

/**
 * Register the module's webhook topics for one store.
 *
 * Failures are collected per topic: one unsupported topic must not abort the
 * rest of the registration.
 */
export async function registerStoreWebhooks(options: {
	client: ReturnType<typeof createStoreClient>;
	callbackUrl: string;
	topics: readonly ShoptifyWebhookTopic[];
}): Promise<{
	registered: string[];
	failed: { topic: string; error: string }[];
}> {
	const registered: string[] = [];
	const failed: { topic: string; error: string }[] = [];

	for (const topic of options.topics) {
		try {
			const response = (await options.client.request(
				`mutation RegisterWebhook($topic: WebhookSubscriptionTopic!, $url: URL!) {
					webhookSubscriptionCreate(topic: $topic, webhookSubscription: { callbackUrl: $url, format: JSON }) {
						webhookSubscription { id }
						userErrors { field message }
					}
				}`,
				{
					variables: {
						topic: topic.toUpperCase().replace("/", "_"),
						url: options.callbackUrl,
					},
				},
			)) as {
				errors?: unknown;
				data?: {
					webhookSubscriptionCreate?: { userErrors?: { message: string }[] };
				};
			};
			if (response.errors) throw new Error("GraphQL errors returned");
			const userErrors =
				response.data?.webhookSubscriptionCreate?.userErrors ?? [];
			if (userErrors.length > 0) {
				throw new Error(userErrors.map((e) => e.message).join("; "));
			}
			registered.push(topic);
		} catch (error) {
			failed.push({ topic, error: (error as Error).message });
		}
	}

	return { registered, failed };
}
