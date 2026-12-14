/**
 * Store administration: the shop profile, the connection, and webhooks.
 *
 * A connected store is only useful while its token works and Shopify can reach
 * the webhook endpoint. Both drift on their own — a scope is revoked, a tunnel
 * hostname rotates — so the console can re-read the profile, prove the token
 * still works, inspect the subscriptions Shopify actually holds, and repair
 * them. Nothing here touches commerce data; it only keeps the connection true.
 */

import { eq } from "drizzle-orm";
import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { type ShoptifyStoreRow, shoptifyStores } from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import { recordAuditEvent } from "../audit";
import { type AdminDeps, storeClientForAdmin } from "./admin";
import {
	createStoreClient,
	decodeTokenEncryptionKey,
	decryptToken,
	requireShopifySettings,
	resolveShopifyWebhookSettings,
	webhookUrlFromOAuthCallback,
} from "./core";
import type { AdminApiClient } from "./types";
import { SHOPTIFY_WEBHOOK_TOPICS, type ShoptifyWebhookTopic } from "./types";

/* ------------------------------------------------------------------ */
/* Shop profile                                                        */
/* ------------------------------------------------------------------ */

/** The shop facts a store console shows and the rest of the module relies on. */
export interface ShopProfile {
	name: string;
	currencyCode: string;
	ianaTimezone: string | null;
	countryCode: string | null;
	primaryDomain: string | null;
	contactEmail: string | null;
	planName: string | null;
	/** Scopes the app actually holds, as reported by `currentAppInstallation`. */
	grantedScopes: string[];
}

const STORE_PROFILE_QUERY = /* GraphQL */ `
	query StoreProfile {
		shop {
			name
			myshopifyDomain
			currencyCode
			ianaTimezone
			contactEmail
			email
			plan {
				displayName
			}
			primaryDomain {
				host
			}
			shopAddress {
				countryCodeV2
			}
		}
		currentAppInstallation {
			accessScopes {
				handle
			}
		}
	}
`;

interface RawStoreProfile {
	shop?: {
		name?: string;
		currencyCode?: string;
		ianaTimezone?: string | null;
		contactEmail?: string | null;
		email?: string | null;
		plan?: { displayName?: string | null } | null;
		primaryDomain?: { host?: string | null } | null;
		shopAddress?: { countryCodeV2?: string | null } | null;
	} | null;
	currentAppInstallation?: {
		accessScopes?: { handle?: string }[] | null;
	} | null;
}

/** Read the shop profile and the scopes the app holds for this store. */
export async function readShopProfile(
	client: AdminApiClient,
): Promise<ShopProfile> {
	const response = (await client.request<RawStoreProfile>(
		STORE_PROFILE_QUERY,
	)) as { data?: RawStoreProfile; errors?: unknown };
	if (response.errors || !response.data?.shop) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify did not describe this shop. Verify the store's access token and retry.",
		);
	}
	const shop = response.data.shop;
	const scopes = (response.data.currentAppInstallation?.accessScopes ?? [])
		.map((scope) => scope.handle ?? "")
		.filter((handle) => handle !== "");
	return {
		name: shop.name?.trim() || "Shopify store",
		currencyCode: shop.currencyCode ?? "USD",
		ianaTimezone: shop.ianaTimezone ?? null,
		countryCode: shop.shopAddress?.countryCodeV2 ?? null,
		primaryDomain: shop.primaryDomain?.host ?? null,
		contactEmail: shop.contactEmail ?? shop.email ?? null,
		planName: shop.plan?.displayName ?? null,
		grantedScopes: scopes,
	};
}

/** Columns a profile read writes; shared by connect, reconnect, and refresh. */
export function profileColumns(profile: ShopProfile) {
	return {
		name: profile.name,
		currency: profile.currencyCode,
		ianaTimezone: profile.ianaTimezone,
		countryCode: profile.countryCode,
		primaryDomain: profile.primaryDomain,
		contactEmail: profile.contactEmail,
		planName: profile.planName,
		scopes: profile.grantedScopes.join(","),
		profileSyncedAt: new Date(),
		updatedAt: new Date(),
	};
}

/**
 * Re-read the shop profile and store it.
 *
 * This is the repair for a store connected through OAuth before the profile was
 * read: its name was the domain and its currency the default.
 */
export async function refreshStoreProfile(
	ctx: ViewerContext,
	storeId: string,
	deps: { fetchImpl?: typeof fetch } = {},
): Promise<ShoptifyStoreRow> {
	const { store, client } = await storeClientForAdmin(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		storeId,
	);
	const profile = await readShopProfile(client);
	const columns = profileColumns(profile);
	await ctx.db
		.update(shoptifyStores)
		.set(columns)
		.where(eq(shoptifyStores.id, store.id));
	await recordAuditEvent(ctx, {
		action: "shoptify.store.profile.refresh",
		moduleCode: "shoptify",
		resourceType: "shoptify_store",
		resourceId: store.id,
		oldData: {
			name: store.name,
			currency: store.currency,
			ianaTimezone: store.ianaTimezone,
		},
		newData: {
			name: columns.name,
			currency: columns.currency,
			ianaTimezone: columns.ianaTimezone,
			scopeCount: profile.grantedScopes.length,
		},
	});
	const [updated] = await ctx.db
		.select()
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, store.id));
	return updated;
}

/* ------------------------------------------------------------------ */
/* Webhooks                                                            */
/* ------------------------------------------------------------------ */

/**
 * Topics this module subscribes to.
 *
 * `SHOPTIFY_WEBHOOK_TOPICS` is the product list; Shopify does not offer gift
 * card webhook topics (`GIFT_CARDS_CREATE` is absent from
 * `WebhookSubscriptionTopic` in 2026-10), so they are filtered out instead of
 * failing on every registration.
 */
export const SUBSCRIBABLE_TOPICS: readonly ShoptifyWebhookTopic[] =
	SHOPTIFY_WEBHOOK_TOPICS.filter((topic) => !topic.startsWith("gift_cards/"));

/** Scopes every commerce domain needs; a missing one disables its writes. */
export const REQUIRED_SCOPES: readonly string[] = [
	"read_orders",
	"write_orders",
	"read_draft_orders",
	"write_draft_orders",
	"read_products",
	"write_products",
	"read_customers",
	"write_customers",
	"read_customer_merge",
	"write_customer_merge",
	"read_customer_data_erasure",
	"write_customer_data_erasure",
	"read_store_credit_accounts",
	"read_store_credit_account_transactions",
	"write_store_credit_account_transactions",
	"read_locales",
	"read_discounts",
	"write_discounts",
	"read_price_rules",
	"write_price_rules",
	"read_inventory",
	"write_inventory",
	"read_inventory_transfers",
	"write_inventory_transfers",
	"read_locations",
	"read_inventory_shipments",
	"write_inventory_shipments",
	"read_fulfillments",
	"write_fulfillments",
	"read_returns",
	"write_returns",
	"read_companies",
	"write_companies",
	"read_gift_cards",
	"write_gift_cards",
	"read_analytics",
	"read_shopify_payments_payouts",
];

/** Required scopes this store's token does not hold. */
export function missingRequiredScopes(
	grantedScopes: readonly string[],
): string[] {
	return REQUIRED_SCOPES.filter((scope) => !grantedScopes.includes(scope));
}

export interface WebhookSubscriptionSummary {
	id: string;
	topic: string;
	uri: string;
}

export interface WebhookInspection {
	callbackUrl: string | null;
	subscriptions: WebhookSubscriptionSummary[];
	/** Topics Shopify does not hold for the expected callback URL. */
	missingTopics: string[];
	/** Subscriptions pointing at this module's path on a different host. */
	stale: WebhookSubscriptionSummary[];
	/** Extra subscriptions for a topic already registered on the expected URL. */
	duplicates: WebhookSubscriptionSummary[];
}

const WEBHOOK_LIST = /* GraphQL */ `
	query StoreWebhooks($after: String) {
		webhookSubscriptions(first: 100, after: $after) {
			nodes {
				id
				topic
				uri
			}
			pageInfo {
				hasNextPage
				endCursor
			}
		}
	}
`;

/** The webhook endpoint this deployment expects Shopify to call. */
export function expectedWebhookUrl(config: AppConfig): string | null {
	const webhook = resolveShopifyWebhookSettings(config);
	if (!webhook) return null;
	return webhookUrlFromOAuthCallback(webhook.callbackUrl);
}

/** Path this module owns; a subscription on it with another host is stale. */
function webhookPath(url: string): string {
	try {
		return new URL(url).pathname;
	} catch {
		return url;
	}
}

/** List every webhook subscription Shopify holds for a store. */
async function listWebhookSubscriptions(
	client: AdminApiClient,
): Promise<WebhookSubscriptionSummary[]> {
	const all: WebhookSubscriptionSummary[] = [];
	let after: string | null = null;
	for (let page = 0; page < 10; page += 1) {
		const response = (await client.request<{
			webhookSubscriptions?: {
				nodes?: { id?: string; topic?: string; uri?: string }[];
				pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
			};
		}>(WEBHOOK_LIST, { variables: { after } })) as {
			data?: {
				webhookSubscriptions?: {
					nodes?: { id?: string; topic?: string; uri?: string }[];
					pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
				};
			};
			errors?: unknown;
		};
		if (response.errors) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"Shopify did not list this store's webhooks. Verify the app's `read_webhooks` access and retry.",
			);
		}
		const connection = response.data?.webhookSubscriptions;
		for (const node of connection?.nodes ?? []) {
			if (!node.id || !node.topic || !node.uri) continue;
			all.push({ id: node.id, topic: node.topic, uri: node.uri });
		}
		if (!connection?.pageInfo?.hasNextPage) break;
		after = connection.pageInfo.endCursor ?? null;
		if (!after) break;
	}
	return all;
}

/** Compare what Shopify holds against what this module needs. */
export function inspectSubscriptions(
	subscriptions: WebhookSubscriptionSummary[],
	callbackUrl: string | null,
): WebhookInspection {
	if (!callbackUrl) {
		return {
			callbackUrl: null,
			subscriptions,
			missingTopics: SUBSCRIBABLE_TOPICS.map((topic) =>
				topic.toUpperCase().replace("/", "_"),
			),
			stale: [],
			duplicates: [],
		};
	}
	const path = webhookPath(callbackUrl);
	const expected = new Set(
		SUBSCRIBABLE_TOPICS.map((topic) => topic.toUpperCase().replace("/", "_")),
	);
	const heldOnUrl = new Set<string>();
	const stale: WebhookSubscriptionSummary[] = [];
	const duplicates: WebhookSubscriptionSummary[] = [];

	for (const subscription of subscriptions) {
		const onExpectedUrl = subscription.uri === callbackUrl;
		const onOurPath = webhookPath(subscription.uri) === path;
		if (onExpectedUrl) {
			if (heldOnUrl.has(subscription.topic)) duplicates.push(subscription);
			else heldOnUrl.add(subscription.topic);
		} else if (onOurPath) {
			// Our path, another host: a rotated tunnel that will never be called.
			stale.push(subscription);
		}
	}

	const missingTopics = [...expected].filter((topic) => !heldOnUrl.has(topic));
	return { callbackUrl, subscriptions, missingTopics, stale, duplicates };
}

export interface StoreHealth {
	storeId: string;
	checkedAt: Date;
	tokenValid: boolean;
	shopName: string | null;
	currency: string | null;
	grantedScopes: string[];
	missingScopes: string[];
	callbackUrl: string | null;
	registeredTopics: string[];
	missingTopics: string[];
	staleCount: number;
	duplicateCount: number;
	lastSyncAt: Date | null;
}

/** The JSON written to `shoptify_stores.webhook_health`. */
export function webhookHealthJson(
	inspection: WebhookInspection,
	extra: { missingScopes: string[] } = { missingScopes: [] },
): string {
	return JSON.stringify({
		checkedAt: new Date().toISOString(),
		callbackUrl: inspection.callbackUrl,
		missingTopics: inspection.missingTopics,
		staleCount: inspection.stale.length + inspection.duplicates.length,
		missingScopes: extra.missingScopes,
	});
}

/** Persist the inspection so the store list can flag drift without a re-check. */
async function storeWebhookHealth(
	db: DatabaseHandle,
	storeId: string,
	inspection: WebhookInspection,
	extra: { missingScopes: string[] } = { missingScopes: [] },
): Promise<void> {
	await db
		.update(shoptifyStores)
		.set({
			webhookHealth: webhookHealthJson(inspection, extra),
			updatedAt: new Date(),
		})
		.where(eq(shoptifyStores.id, storeId));
}

/**
 * Live connection check: prove the token works, list the scopes it holds, and
 * compare the webhook subscriptions with what this module expects.
 */
export async function checkStoreHealth(
	ctx: ViewerContext,
	storeId: string,
	deps: { fetchImpl?: typeof fetch } = {},
): Promise<StoreHealth> {
	const { store, client } = await storeClientForAdmin(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		storeId,
	);
	const profile = await readShopProfile(client);
	const grantedScopes = profile.grantedScopes;
	const missingScopes = missingRequiredScopes(grantedScopes);
	const callbackUrl = expectedWebhookUrl(ctx.config);
	const inspection = inspectSubscriptions(
		await listWebhookSubscriptions(client),
		callbackUrl,
	);
	await storeWebhookHealth(ctx.db, store.id, inspection, { missingScopes });

	return {
		storeId: store.id,
		checkedAt: new Date(),
		tokenValid: true,
		shopName: profile.name,
		currency: profile.currencyCode,
		grantedScopes: [...grantedScopes].sort(),
		missingScopes,
		callbackUrl,
		registeredTopics: inspection.subscriptions
			.filter((subscription) => subscription.uri === callbackUrl)
			.map((subscription) => subscription.topic)
			.sort(),
		missingTopics: inspection.missingTopics,
		staleCount: inspection.stale.length + inspection.duplicates.length,
		duplicateCount: inspection.duplicates.length,
		lastSyncAt: store.lastSyncAt ?? null,
	};
}

export interface WebhookRepairResult {
	storeId: string;
	created: string[];
	removed: number;
	failed: { topic: string; error: string }[];
	health: StoreHealth;
}

export interface WebhookSyncResult {
	created: string[];
	removed: number;
	failed: { topic: string; error: string }[];
	/** State after the repair. */
	inspection: WebhookInspection;
}

/**
 * Make Shopify's subscriptions match this module: delete stale and duplicate
 * subscriptions, then create every missing topic on `callbackUrl`.
 *
 * Failures are reported per topic rather than thrown: one unsupported topic
 * must not stop the rest, and the operator needs to see which one it was.
 */
export async function syncStoreWebhooks(
	client: AdminApiClient,
	callbackUrl: string,
): Promise<WebhookSyncResult> {
	const before = inspectSubscriptions(
		await listWebhookSubscriptions(client),
		callbackUrl,
	);

	let removed = 0;
	for (const subscription of [...before.stale, ...before.duplicates]) {
		const response = (await client.request<{
			webhookSubscriptionDelete?: { userErrors?: { message?: string }[] };
		}>(
			`mutation DeleteWebhook($id: ID!) {
				webhookSubscriptionDelete(id: $id) {
					deletedWebhookSubscriptionId
					userErrors { field message }
				}
			}`,
			{ variables: { id: subscription.id } },
		)) as {
			data?: {
				webhookSubscriptionDelete?: {
					userErrors?: { message?: string }[];
				};
			};
			errors?: unknown;
		};
		const userErrors =
			response.data?.webhookSubscriptionDelete?.userErrors ?? [];
		if (!response.errors && userErrors.length === 0) removed += 1;
	}

	const created: string[] = [];
	const failed: { topic: string; error: string }[] = [];
	for (const topic of before.missingTopics) {
		const response = (await client.request<{
			webhookSubscriptionCreate?: { userErrors?: { message?: string }[] };
		}>(
			`mutation RegisterWebhook($topic: WebhookSubscriptionTopic!, $url: URL!) {
				webhookSubscriptionCreate(topic: $topic, webhookSubscription: { callbackUrl: $url, format: JSON }) {
					webhookSubscription { id }
					userErrors { field message }
				}
			}`,
			{ variables: { topic, url: callbackUrl } },
		)) as {
			data?: {
				webhookSubscriptionCreate?: {
					userErrors?: { message?: string }[];
				};
			};
			errors?: unknown;
		};
		const userErrors =
			response.data?.webhookSubscriptionCreate?.userErrors ?? [];
		if (response.errors || userErrors.length > 0) {
			failed.push({
				topic,
				error:
					userErrors.map((error) => error.message).join("; ") ||
					"Shopify rejected this topic.",
			});
			continue;
		}
		created.push(topic);
	}

	// Re-inspect so callers and the stored health reflect what Shopify holds now.
	const after = inspectSubscriptions(
		await listWebhookSubscriptions(client),
		callbackUrl,
	);
	return { created, removed, failed, inspection: after };
}

/**
 * Repair the store's webhooks from a viewer context, with an audit trail.
 */
export async function repairStoreWebhooks(
	ctx: ViewerContext,
	storeId: string,
	deps: { fetchImpl?: typeof fetch } = {},
): Promise<WebhookRepairResult> {
	const { store, client } = await storeClientForAdmin(
		{ db: ctx.db, config: ctx.config, fetchImpl: deps.fetchImpl },
		storeId,
	);
	const callbackUrl = expectedWebhookUrl(ctx.config);
	if (!callbackUrl) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Webhook settings are incomplete. Configure the app's API secret and public HTTPS callback, then retry.",
		);
	}

	const result = await syncStoreWebhooks(client, callbackUrl);

	await recordAuditEvent(ctx, {
		action: "shoptify.store.webhooks.repair",
		moduleCode: "shoptify",
		resourceType: "shoptify_store",
		resourceId: store.id,
		newData: {
			callbackUrl,
			created: result.created,
			removed: result.removed,
			failed: result.failed.map((failure) => failure.topic),
		},
	});

	const health = await checkStoreHealth(ctx, store.id, deps);
	return {
		storeId: store.id,
		created: result.created,
		removed: result.removed,
		failed: result.failed,
		health,
	};
}

/** Exported for the connect flow, which registers without a viewer context. */
export { listWebhookSubscriptions };
