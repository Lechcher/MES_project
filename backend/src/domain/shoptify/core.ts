/**
 * Shopify commerce core services.
 *
 * Owns the pieces every other shoptify domain file depends on:
 *
 * - **Token custody:** AES-256-GCM encryption for stored Shopify access
 *   tokens. The key never leaves `AppConfig`; plaintext tokens exist only
 *   inside this module's boundary.
 * - **The configured guard:** `requireShopifySettings` turns "commerce not
 *   configured" into one actionable error instead of a confusing failure at
 *   the first Shopify call.
 * - **The Admin API client:** a throttle-aware wrapper around
 *   `createAdminApiClient` that pauses batch work when Shopify's reported
 *   cost-throttle points run low.
 *
 * This module performs no database work itself: stores are read and written
 * by the domains that need them.
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createAdminApiClient } from "@shopify/admin-api-client";
import type { AppConfig, ShopifySettings } from "../../config";
import { ConfigurationError } from "../../config";
import type {
	AdminApiClient,
	AdminGraphQLClientOptions,
	CostedResponse,
} from "./types";

/* ------------------------------------------------------------------ */
/* Token encryption                                                     */
/* ------------------------------------------------------------------ */

/** AES-256-GCM payload layout: 12-byte IV ‖ 16-byte tag ‖ ciphertext. */
const IV_BYTES = 12;
const TAG_BYTES = 16;

/** Concatenate byte parts (node's Buffer.concat types fight the current lib). */
function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

/** Copy node Buffers into plain Uint8Arrays (avoids the lib type friction). */
function toBytes(value: Uint8Array | Buffer): Uint8Array {
	return new Uint8Array(value);
}

/** The 32-byte key material behind the configured hex key. */
export type TokenEncryptionKey = Uint8Array;

/**
 * Decode the configured encryption key.
 *
 * The key is 64 hex characters (32 bytes); anything else would surface as an
 * OpenSSL error at the first encryption, so it is rejected here with an
 * actionable message instead.
 */
export function decodeTokenEncryptionKey(key: string): TokenEncryptionKey {
	if (!/^[0-9a-fA-F]{64}$/.test(key)) {
		throw new ConfigurationError(
			"SHOPIFY_TOKEN_ENCRYPTION_KEY must be 64 hex characters (32 bytes); " +
				"generate one with `openssl rand -hex 32`.",
			["SHOPIFY_TOKEN_ENCRYPTION_KEY"],
		);
	}
	return Uint8Array.from(Buffer.from(key, "hex"));
}

/** Encrypt a Shopify access token for storage. Output is base64 text. */
export function encryptToken(
	plaintext: string,
	key: TokenEncryptionKey,
): string {
	const iv = toBytes(randomBytes(IV_BYTES));
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const ciphertext = concatBytes([
		toBytes(cipher.update(plaintext, "utf8")),
		toBytes(cipher.final()),
	]);
	return Buffer.from(
		concatBytes([iv, toBytes(cipher.getAuthTag()), ciphertext]),
	).toString("base64");
}

/**
 * Decrypt a stored Shopify access token.
 *
 * Throws when the payload is malformed or the authentication tag does not
 * verify (wrong key, rotated key, or tampered value) — never returns
 * garbage.
 */
export function decryptToken(payload: string, key: TokenEncryptionKey): string {
	const raw = Buffer.from(payload, "base64");
	if (raw.length <= IV_BYTES + TAG_BYTES) {
		throw new ConfigurationError("Stored Shopify token is malformed.");
	}
	const decipher = createDecipheriv(
		"aes-256-gcm",
		key,
		toBytes(raw.subarray(0, IV_BYTES)),
	);
	decipher.setAuthTag(toBytes(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)));
	return Buffer.from(
		concatBytes([
			toBytes(decipher.update(toBytes(raw.subarray(IV_BYTES + TAG_BYTES)))),
			toBytes(decipher.final()),
		]),
	).toString("utf8");
}

/* ------------------------------------------------------------------ */
/* OAuth and webhook URLs                                               */
/* ------------------------------------------------------------------ */

export const SHOPIFY_OAUTH_CALLBACK_PATH = "/api/v1/shoptify/oauth/callback";
const SHOPIFY_WEBHOOK_PATH = "/api/v1/shoptify/webhooks";

export function isLocalOrPrivateHostname(hostname: string): boolean {
	const host = hostname.toLowerCase();
	if (
		host === "localhost" ||
		host.endsWith(".localhost") ||
		host.endsWith(".local") ||
		host.endsWith(".internal") ||
		host === "host.docker.internal"
	) {
		return true;
	}
	if (host.startsWith("[")) {
		return (
			host === "[::1]" ||
			host.startsWith("[fc") ||
			host.startsWith("[fd") ||
			host.startsWith("[fe8") ||
			host.startsWith("[fe9") ||
			host.startsWith("[fea") ||
			host.startsWith("[feb")
		);
	}
	const parts = host.split(".").map(Number);
	if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part))) {
		return false;
	}
	const [a, b] = parts;
	return (
		a === 0 ||
		a === 10 ||
		a === 127 ||
		(a === 169 && b === 254) ||
		(a === 172 && b >= 16 && b <= 31) ||
		(a === 192 && b === 168)
	);
}

/** Validate the single public callback used by OAuth and webhook registration. */
export function validateOAuthCallbackUrl(
	raw: string,
	options: { allowInsecureLocal?: boolean } = {},
): string {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		throw new ConfigurationError(
			"SHOPIFY_OAUTH_CALLBACK_URL must be an absolute public HTTPS callback URL.",
			["SHOPIFY_OAUTH_CALLBACK_URL"],
		);
	}
	const allowLocal = options.allowInsecureLocal ?? false;
	if (
		(!allowLocal && url.protocol !== "https:") ||
		(allowLocal && url.protocol !== "https:" && url.protocol !== "http:") ||
		url.username !== "" ||
		url.password !== "" ||
		url.search !== "" ||
		url.hash !== "" ||
		url.pathname !== SHOPIFY_OAUTH_CALLBACK_PATH ||
		(!allowLocal && isLocalOrPrivateHostname(url.hostname))
	) {
		throw new ConfigurationError(
			"SHOPIFY_OAUTH_CALLBACK_URL must use public HTTPS, have no credentials, query, or fragment, and end with /api/v1/shoptify/oauth/callback.",
			["SHOPIFY_OAUTH_CALLBACK_URL"],
		);
	}
	return url.toString();
}

/**
 * Resolve OAuth's callback without ever deriving localhost in development.
 * Production may derive from its public auth URL; tests may use local HTTP.
 */
export function resolveOAuthCallbackUrl(config: AppConfig): string | null {
	const configured = config.shopify?.oauthCallbackUrl ?? null;
	const raw =
		configured ??
		(config.isDevelopment
			? null
			: `${config.authUrl.replace(/\/+$/, "")}${SHOPIFY_OAUTH_CALLBACK_PATH}`);
	if (raw === null) return null;
	return validateOAuthCallbackUrl(raw, {
		allowInsecureLocal: config.isTest,
	});
}

/** Derive the webhook endpoint from an already validated OAuth callback. */
export function webhookUrlFromOAuthCallback(callbackUrl: string): string {
	return `${callbackUrl.slice(0, -SHOPIFY_OAUTH_CALLBACK_PATH.length)}${SHOPIFY_WEBHOOK_PATH}`;
}

/* ------------------------------------------------------------------ */
/* Configuration guard                                                  */
/* ------------------------------------------------------------------ */

export type ShopifyTokenSettings = ShopifySettings & {
	tokenEncryptionKey: string;
};
export type ShopifyOAuthSettings = ShopifyTokenSettings & {
	apiKey: string;
	apiSecretKey: string;
	oauthCallbackUrl: string;
};

/** Credentials required to encrypt any stored Shopify access token. */
export function requireShopifySettings(
	config: AppConfig,
): ShopifyTokenSettings {
	if (config.shopify?.tokenEncryptionKey) {
		return config.shopify as ShopifyTokenSettings;
	}
	throw new ConfigurationError(
		"Shopify token storage is not configured: set SHOPIFY_TOKEN_ENCRYPTION_KEY to 64 hex characters generated with `openssl rand -hex 32`.",
		["SHOPIFY_TOKEN_ENCRYPTION_KEY"],
	);
}

/** Credentials and callback required specifically for the OAuth handshake. */
export function requireShopifyOAuthSettings(
	config: AppConfig,
): ShopifyOAuthSettings {
	const settings = requireShopifySettings(config);
	if (!settings.apiKey || !settings.apiSecretKey) {
		throw new ConfigurationError(
			"Shopify OAuth is not configured: set SHOPIFY_API_KEY and SHOPIFY_API_SECRET, or use a manual offline token in development.",
			["SHOPIFY_API_KEY", "SHOPIFY_API_SECRET"],
		);
	}
	const callbackUrl = resolveOAuthCallbackUrl(config);
	if (callbackUrl === null) {
		throw new ConfigurationError(
			"Shopify development OAuth requires SHOPIFY_OAUTH_CALLBACK_URL to be a public HTTPS tunnel callback ending with /api/v1/shoptify/oauth/callback; use a manual offline token for localhost-only development.",
			["SHOPIFY_OAUTH_CALLBACK_URL"],
		);
	}
	return {
		...settings,
		apiKey: settings.apiKey,
		apiSecretKey: settings.apiSecretKey,
		oauthCallbackUrl: callbackUrl,
	};
}

/** Webhook prerequisites; null means an intentional local-only connection. */
export function resolveShopifyWebhookSettings(config: AppConfig): {
	apiSecretKey: string;
	callbackUrl: string;
} | null {
	const apiSecretKey = config.shopify?.apiSecretKey;
	if (!apiSecretKey) return null;
	const callbackUrl = resolveOAuthCallbackUrl(config);
	if (callbackUrl === null) return null;
	return { apiSecretKey, callbackUrl };
}

/* ------------------------------------------------------------------ */
/* Admin API client                                                     */
/* ------------------------------------------------------------------ */

/**
 * Build a per-store Admin API client wrapper.
 *
 * `retries: 3` covers transient 429/503; throttle-aware batch helpers read
 * the cost block on the response (see `throttleAwareRequest`). `fetchImpl`
 * is forwarded as the client's custom fetch so tests can run offline.
 */
export function createStoreClient(options: {
	shopDomain: string;
	accessToken: string;
	apiVersion: string;
	fetchImpl?: typeof fetch;
}): AdminApiClient {
	return createAdminApiClient({
		storeDomain: options.shopDomain,
		apiVersion: options.apiVersion,
		accessToken: options.accessToken,
		retries: 3,
		customFetchApi: options.fetchImpl,
	} satisfies AdminGraphQLClientOptions) as unknown as AdminApiClient;
}

/**
 * Run a request and pause batch work while Shopify reports low cost points.
 *
 * `throttleStatus` rides on every response's `extensions.cost` block; when
 * `currentlyAvailable` drops below the configured threshold the caller waits
 * before the next chunk. A missing or malformed block is treated as "no
 * information" and never blocks a call.
 */
export async function throttleAwareRequest<T>(
	options: {
		client: AdminApiClient;
		threshold: number;
		wait?: (ms: number) => Promise<void>;
	},
	document: string,
	variables?: Record<string, unknown>,
): Promise<CostedResponse<T>> {
	const wait = options.wait ?? defaultWait;
	const guard = options.threshold;

	for (let attempt = 1; ; attempt += 1) {
		const response = (await options.client.request(document, {
			variables,
		})) as CostedResponse<T>;
		const available =
			response?.extensions?.cost?.throttleStatus?.currentlyAvailable;
		if (typeof available !== "number" || available >= guard) {
			return response;
		}
		// Points restore at a fixed rate; a short, capped back-off keeps the
		// batch caller progressing without hammering the API.
		await wait(Math.min(250 * attempt, 2000));
	}
}

const defaultWait = (ms: number): Promise<void> =>
	new Promise((resolve) => setTimeout(resolve, ms));
