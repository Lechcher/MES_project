/**
 * Shopify webhook intake.
 *
 * Three responsibilities, in this order:
 *
 * 1. **Verify before touching anything.** HMAC-SHA256 over the *raw* request
 *    body against the store's webhook secret, compared with
 *    `crypto.timingSafeEqual`. An unverified payload never reaches the domain.
 * 2. **Answer fast.** Shopify retries any webhook not acknowledged within
 *    ~5 seconds, so the receiver returns HTTP 200 immediately and the data
 *    work runs afterwards on the event bus — never inside the request.
 * 3. **Decouple the data work.** Verified payloads are published as typed
 *    domain events (`webhook.orders/create`, ...); the domains subscribe
 *    (see `orders.ts`, `catalog.ts`) and own the upserts. The receiver stays
 *    read-light, so the acknowledgement never waits on the data work.
 *
 * Webhook topics are registered on store connect (see `oauth.routes.ts`).
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import { shoptifyStores } from "../../db/schema";
import { invalidateAdminCacheForTopic } from "./admin";
import { SHOPTIFY_WEBHOOK_TOPICS, type ShoptifyWebhookTopic } from "./types";

/** The events this module publishes, with their payload shape. */
type WebhookEvent = { shopDomain: string; payload: WebhookPayload };

/**
 * One event per subscribed topic. Deriving the map from the topic list keeps
 * the bus and the webhook registration from drifting: a new topic is
 * publishable and subscribable in the same edit.
 */
export type ShoptifyEventMap = {
	[K in `webhook.${ShoptifyWebhookTopic}`]: WebhookEvent;
};

export type ShoptifyEventName = keyof ShoptifyEventMap;

/** Parsed webhook JSON; unknown shapes live under `payload`. */
export interface WebhookPayload {
	id?: number | string;
	[key: string]: unknown;
}

type Listener<K extends ShoptifyEventName> = (
	event: ShoptifyEventMap[K],
) => void | Promise<void>;

export interface ShoptifyEventBus {
	on<K extends ShoptifyEventName>(event: K, listener: Listener<K>): () => void;
	emit<K extends ShoptifyEventName>(
		event: K,
		payload: ShoptifyEventMap[K],
	): Promise<void>;
}

/** Create the process-local typed bus. One instance per service. */
export function createShoptifyEventBus(): ShoptifyEventBus {
	const listeners = new Map<ShoptifyEventName, Set<Listener<never>>>();
	return {
		on(event, listener) {
			const set = listeners.get(event) ?? new Set();
			set.add(listener as Listener<never>);
			listeners.set(event, set);
			return () => {
				set.delete(listener as Listener<never>);
			};
		},
		async emit(event, payload) {
			// Copy first: a listener that unsubscribes during fan-out must not
			// shift the set under the remaining listeners.
			for (const listener of [...(listeners.get(event) ?? [])]) {
				await listener(payload as never);
			}
		},
	};
}

/**
 * Compute the HMAC Shopify expects for a payload.
 *
 * Base64-encoded SHA-256 of the raw body keyed with the store's webhook
 * secret — the same algorithm Shopify documents for `X-Shopify-Hmac-Sha256`.
 */
export function computeWebhookHmac(rawBody: string, secret: string): string {
	return createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");
}

/**
 * Verify a webhook signature against the store's secret.
 *
 * Constant-time comparison via `timingSafeEqual` (equal lengths are required
 * by it, so a length mismatch is a plain rejection, never a crash). The
 * comparison happens on the raw body — JSON parsing would rewrite the bytes
 * and break every signature.
 */
export function verifyWebhookHmac(input: {
	rawBody: string;
	hmacHeader: string | null | undefined;
	secret: string;
}): boolean {
	if (!input.hmacHeader) return false;
	const expected = computeWebhookHmac(input.rawBody, input.secret);
	const provided = input.hmacHeader.trim();
	const expectedBytes = Buffer.from(expected, "base64");
	let providedBytes: Buffer;
	try {
		providedBytes = Buffer.from(provided, "base64");
	} catch {
		return false;
	}
	if (providedBytes.length !== expectedBytes.length) return false;
	// Copy into plain Uint8Arrays: the current lib's ArrayBufferView does not
	// structurally accept node's Buffer type here.
	return timingSafeEqual(
		new Uint8Array(providedBytes),
		new Uint8Array(expectedBytes),
	);
}

/** What the receiver resolved from the HTTP request. */
export interface WebhookIntake {
	/** Look up the active store by its shop domain. */
	resolveStore(shopDomain: string): Promise<{
		id: string;
		webhookSecret: string | null;
	} | null>;
	/** Publish the verified payload onto the domain bus. */
	publish(
		topic: ShoptifyWebhookTopic,
		shopDomain: string,
		payload: WebhookPayload,
	): Promise<void>;
	/** Has this webhook ID already been processed? (dedup probe). */
	seenWebhookId?: (webhookId: string) => Promise<{ id: string } | null>;
	/** Record this webhook ID as processed (dedup commit). */
	recordWebhookId?: (webhookId: string) => Promise<void>;
}

export type WebhookOutcome =
	| { status: 200; reason: "acknowledged" }
	| { status: 400; reason: "malformed" }
	| { status: 401; reason: "invalid-signature" }
	| { status: 401; reason: "stale-timestamp" }
	| { status: 404; reason: "unknown-store" }
	| { status: 204; reason: "uninteresting-topic" };

/**
 * Intake one webhook request.
 *
 * Order is deliberate: raw body (never JSON) first, then HMAC, then topic
 * resolution, then publish, then 200. The HTTP layer awaits this function
 * only to learn the status — heavy listeners must not block the response,
 * so subscribers are expected to defer their own work (the publisher awaits
 * listeners; see `emit`, whose implementations keep their writes chunked).
 */
export async function intakeWebhook(
	intake: WebhookIntake,
	request: {
		rawBody: string;
		topic: string;
		shopDomain: string | null;
		hmacHeader: string | null;
		webhookId?: string | null;
		timestamp?: string | null;
	},
): Promise<WebhookOutcome> {
	if (!request.shopDomain || !request.topic) {
		return { status: 400, reason: "malformed" };
	}

	// No HMAC header at all: uniform 401, never disclose whether the store
	// exists. The store lookup happens *after* HMAC verification so an
	// unauthenticated caller cannot probe connected shops.
	if (!request.hmacHeader) {
		return { status: 401, reason: "invalid-signature" };
	}

	// Replay protection (2026-12 audit N13): the webhook id and event time
	// are part of the delivery contract — a delivery without them is not
	// deduplicable or freshness-checkable, so it is refused outright rather
	// than processed unchecked.
	if (!request.webhookId) {
		return { status: 400, reason: "malformed" };
	}
	const ts = Number(request.timestamp);
	if (
		request.timestamp === null ||
		request.timestamp === undefined ||
		Number.isNaN(ts) ||
		Math.abs(Date.now() - ts) > 5 * 60 * 1000
	) {
		return { status: 401, reason: "stale-timestamp" };
	}

	const store = await intake.resolveStore(request.shopDomain);
	if (!store) return { status: 401, reason: "invalid-signature" };
	if (!store.webhookSecret) return { status: 401, reason: "invalid-signature" };

	if (
		!verifyWebhookHmac({
			rawBody: request.rawBody,
			hmacHeader: request.hmacHeader,
			secret: store.webhookSecret,
		})
	) {
		return { status: 401, reason: "invalid-signature" };
	}

	// Deduplicate only verified deliveries: an unverified caller must not
	// learn an id was seen, nor poison the dedup set.
	const seen = (await intake.seenWebhookId?.(request.webhookId)) ?? null;
	if (seen) {
		return { status: 200, reason: "acknowledged" };
	}
	await intake.recordWebhookId?.(request.webhookId);

	// A verified event makes live Admin reads for its resource area stale.
	invalidateAdminCacheForTopic(request.shopDomain, request.topic);

	let payload: WebhookPayload;
	try {
		payload = JSON.parse(request.rawBody) as WebhookPayload;
	} catch {
		return { status: 400, reason: "malformed" };
	}

	if (!SUBSCRIBED_TOPICS.includes(request.topic as ShoptifyWebhookTopic)) {
		return { status: 204, reason: "uninteresting-topic" };
	}

	// Bind the verified body to its routing (2026-12 audit N13): the HMAC
	// covers the body only, so the shop claim inside a signed payload must
	// agree with the routed shop domain, and a shop-scoped topic must carry
	// its object id. `app/uninstalled` always carries the shop claim.
	const shopClaim =
		typeof payload.myshopify_domain === "string"
			? payload.myshopify_domain
			: null;
	if (shopClaim !== null && shopClaim !== request.shopDomain) {
		return { status: 401, reason: "invalid-signature" };
	}
	if (request.topic === "app/uninstalled" && shopClaim === null) {
		return { status: 401, reason: "invalid-signature" };
	}
	if (payload.id === undefined || payload.id === null) {
		return { status: 400, reason: "malformed" };
	}

	await intake.publish(
		request.topic as ShoptifyWebhookTopic,
		request.shopDomain,
		payload,
	);

	return { status: 200, reason: "acknowledged" };
}

/**
 * Topics this module accepts and processes; anything else is ignored.
 *
 * `gift_cards/*` is accepted even though Shopify exposes no
 * `WebhookSubscriptionTopic` for it in 2026-10 (so it is never subscribed):
 * dropping the handler would also drop a delivery from an app that does send
 * it. The connect flow filters those two topics before registering.
 */
const SUBSCRIBED_TOPICS: readonly ShoptifyWebhookTopic[] =
	SHOPTIFY_WEBHOOK_TOPICS;

/** Read the store the webhook is for from Shopify's headers. */
export function webhookHeaders(headers: Headers): {
	topic: string | null;
	shopDomain: string | null;
	hmacHeader: string | null;
	webhookId: string | null;
	timestamp: string | null;
} {
	return {
		topic: headers.get("x-shopify-topic"),
		shopDomain: headers.get("x-shopify-shop-domain"),
		hmacHeader: headers.get("x-shopify-hmac-sha256"),
		webhookId: headers.get("x-shopify-webhook-id"),
		timestamp: headers.get("x-shopify-event-time"),
	};
}

/** Load the active store row for a shop domain (adapter over the schema). */
export async function resolveStoreForWebhook(
	db: DatabaseHandle,
	shopDomain: string,
): Promise<{ id: string; webhookSecret: string | null } | null> {
	const [store] = await db
		.select({
			id: shoptifyStores.id,
			webhookSecret: shoptifyStores.webhookSecret,
		})
		.from(shoptifyStores)
		.where(eq(shoptifyStores.shopDomain, shopDomain))
		.limit(1);
	return store ?? null;
}
