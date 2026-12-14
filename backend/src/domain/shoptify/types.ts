/**
 * Shared aliases for the Shopify commerce domain.
 *
 * Keeps the official SDK types behind our own names so the rest of the domain
 * never imports SDK type names directly.
 */

/** Minimal per-store Admin API client used by this module. */
export interface AdminApiClient {
	request<TData = unknown>(
		document: string,
		options?: { variables?: Record<string, unknown> },
	): Promise<{ data?: TData; errors?: unknown; extensions?: unknown }>;
}

/** Options accepted when constructing `@shopify/admin-api-client`. */
export interface AdminGraphQLClientOptions {
	storeDomain: string;
	apiVersion: string;
	accessToken: string;
	retries?: number;
	customFetchApi?: typeof fetch;
}

/** Cost-throttle block Shopify returns on every GraphQL response. */
export interface ThrottleStatus {
	currentlyAvailable?: number;
	maximumAvailable?: number;
	restoreRate?: number;
}

/** A parsed Shopify Admin API response carrying its cost extension. */
export interface CostedResponse<T> {
	data?: T;
	errors?: unknown;
	extensions?: { cost?: { throttleStatus?: ThrottleStatus } };
}

/**
 * Webhook topics this module wants from a store.
 *
 * Not every entry is subscribable: `gift_cards/*` has no matching
 * `WebhookSubscriptionTopic` in 2026-10. `SUBSCRIBABLE_TOPICS` in
 * `store-admin.ts` is the list actually registered.
 */
export const SHOPTIFY_WEBHOOK_TOPICS = [
	"orders/create",
	"orders/updated",
	"orders/edited",
	"orders/paid",
	"orders/fulfilled",
	"orders/cancelled",
	"draft_orders/create",
	"draft_orders/update",
	"draft_orders/delete",
	"checkouts/create",
	"checkouts/update",
	"refunds/create",
	"fulfillments/create",
	"fulfillments/update",
	"products/update",
	"products/delete",
	"collections/create",
	"collections/update",
	"collections/delete",
	"inventory_levels/update",
	"customers/create",
	"customers/update",
	"discounts/create",
	"discounts/update",
	"discounts/delete",
	"gift_cards/create",
	"gift_cards/update",
	"app/uninstalled",
] as const;

export type ShoptifyWebhookTopic = (typeof SHOPTIFY_WEBHOOK_TOPICS)[number];
