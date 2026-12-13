/**
 * Shopify HTTP surface: the OAuth callback and the webhook receiver.
 *
 * These endpoints are the module's raw HTTP routes — everything else is
 * GraphQL on `/api/v1/graphql`. They are mounted from `backend/src/index.ts`
 * alongside the platform's existing routes (export downloads, file upload,
 * SSE stream, Better Auth), so the module adds no separate route prefix
 * beyond these paths.
 *
 * The webhook receiver reads the raw request body *before* any parsing: HMAC
 * validation happens on those exact bytes (see `webhooks.ts`). Because no
 * Elysia body schema is declared, the framework hands us the untouched
 * `Request` and this file owns the whole body lifecycle.
 */

import { and, eq } from "drizzle-orm";
import { Elysia } from "elysia";
import { type AppConfig, ConfigurationError } from "../../config";
import type { DatabaseHandle } from "../../db";
import { shopifyWebhookDedup } from "../../db/schema";
import { DomainError } from "../../graphql/errors";
import {
	decryptToken,
	decodeTokenEncryptionKey,
	requireShopifySettings,
} from "./core";
import { completeOAuth } from "./store-connect";
import {
	intakeWebhook,
	resolveStoreForWebhook,
	type ShoptifyEventBus,
	webhookHeaders,
} from "./webhooks";

export interface ShoptifyRouteDependencies {
	db: DatabaseHandle;
	config: AppConfig;
	/** The typed bus verified payloads are published onto. */
	events: ShoptifyEventBus;
	/** Injectable transport for the token exchange (tests run offline). */
	fetchImpl?: typeof fetch;
}

function oauthErrorCode(error: unknown): string {
	if (error instanceof ConfigurationError) return "OAUTH_CONFIGURATION_INVALID";
	if (error instanceof DomainError) {
		const code = error.details?.oauthCode;
		if (typeof code === "string" && /^[A-Z_]+$/.test(code)) return code;
		return "OAUTH_CALLBACK_REJECTED";
	}
	return "OAUTH_CONNECTION_FAILED";
}

/**
 * Decrypt the store's webhook secret before HMAC verification.
 *
 * `shoptify_stores.webhook_secret` always holds ciphertext (the connect flow
 * encrypts the app secret), so verifying against the stored value would
 * reject every genuine delivery. A missing key or an unreadable payload is a
 * rejected signature, never a 500: this endpoint must not reveal whether the
 * row is readable.
 */
function webhookSecretFor(
	config: AppConfig,
	stored: string | null,
): string | null {
	if (!stored) return null;
	try {
		const key = decodeTokenEncryptionKey(
			requireShopifySettings(config).tokenEncryptionKey,
		);
		return decryptToken(stored, key);
	} catch {
		return null;
	}
}

/**
 * Build the module's routes. Created once per service from the injected
 * dependencies (same pattern as the file/export routes in `index.ts`).
 */
export function createShoptifyRoutes(deps: ShoptifyRouteDependencies) {
	return new Elysia({ name: "mes-shoptify-routes" })
		.post("/api/v1/shoptify/webhooks", async ({ request, set }) => {
			// Raw bytes first — never let a framework parse rewrite them.
			const rawBody = await request.text();
			const headers = webhookHeaders(request.headers);
			const outcome = await intakeWebhook(
				{
					resolveStore: async (shopDomain) => {
						const store = await resolveStoreForWebhook(deps.db, shopDomain);
						if (!store) return null;
						return {
							id: store.id,
							webhookSecret: webhookSecretFor(deps.config, store.webhookSecret),
						};
					},
					publish: async (topic, shopDomain, payload) => {
						await deps.events.emit(
							`webhook.${topic}` as never,
							{
								shopDomain,
								payload,
							} as never,
						);
					},
					seenWebhookId: async (webhookId) => {
						const [row] = await deps.db
							.select()
							.from(shopifyWebhookDedup)
							.where(eq(shopifyWebhookDedup.id, webhookId))
							.limit(1);
						return row ?? null;
					},
					recordWebhookId: async (webhookId) => {
						await deps.db.insert(shopifyWebhookDedup).values({
							id: webhookId,
						});
					},
				},
				{
					rawBody,
					topic: headers.topic ?? "",
					shopDomain: headers.shopDomain,
					hmacHeader: headers.hmacHeader,
					webhookId: headers.webhookId ?? null,
					timestamp: headers.timestamp ?? null,
				},
			);
			set.status = outcome.status;
			// A 2xx body stays tiny: Shopify only needs the fast
			// acknowledgement, and an empty body keeps the response fast.
			return outcome.status >= 200 && outcome.status < 300
				? "OK"
				: { error: outcome.reason };
		})
		.get("/api/v1/shoptify/oauth/callback", async ({ query, set }) => {
			// The merchant's browser lands here with the authorization code:
			// the handshake verifies the state nonce, exchanges the code,
			// stores the encrypted token, and registers the webhooks.
			try {
				const result = await completeOAuth(
					{ db: deps.db, config: deps.config, fetchImpl: deps.fetchImpl },
					{
						...Object.fromEntries(
							Object.entries(query).map(([key, value]) => [
								key,
								value === undefined ? undefined : String(value),
							]),
						),
						shop: String(query.shop ?? ""),
						state: String(query.state ?? ""),
						code: String(query.code ?? ""),
						hmac: query.hmac ? String(query.hmac) : undefined,
					},
				);
				set.status = 302;
				set.headers.location = `${deps.config.webOrigin}/shoptify?connected=${encodeURIComponent(result.shopDomain)}`;
				return "";
			} catch (error) {
				set.status = 302;
				set.headers.location = `${deps.config.webOrigin}/shoptify?error=${oauthErrorCode(error)}`;
				return "";
			}
		});
}
