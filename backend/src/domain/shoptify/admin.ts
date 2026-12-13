/**
 * Shared Admin API access for the management surfaces.
 *
 * Reads go through a short-lived process cache (30 seconds) keyed by shop,
 * resource area, operation, and arguments, so screens can page through live
 * Shopify data without hammering the API. Any successful write invalidates the
 * store's entries, and an incoming webhook invalidates the matching area.
 *
 * Writes are Shopify-first: the call must succeed before the audit event is
 * written, and a rejected write leaves MES unchanged.
 */

import { eq } from "drizzle-orm";
import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import type { ShoptifyStoreGroup } from "../../db/enums";
import { type ShoptifyStoreRow, shoptifyStores } from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import { recordAuditEvent } from "../audit";
import {
	createStoreClient,
	decodeTokenEncryptionKey,
	decryptToken,
	requireShopifySettings,
} from "./core";
import type { AdminApiClient } from "./types";

export type AdminArea = "orders" | "catalog" | "customers" | "discounts";

const CACHE_TTL_MS = 30_000;
const MAX_CACHE_ENTRIES = 500;
const MAX_PAGE_SIZE = 50;

interface CacheEntry {
	expiresAt: number;
	value: unknown;
}

const cache = new Map<string, CacheEntry>();

/** Clear the whole cache; tests use it between cases. */
export function resetAdminCache(): void {
	cache.clear();
}

/** Drop entries for one shop, optionally only one resource area. */
export function invalidateAdminCache(
	shopDomain: string,
	area?: AdminArea,
): void {
	const prefix = `${shopDomain}:`;
	const areaPrefix = area ? `${shopDomain}:${area}:` : prefix;
	for (const key of [...cache.keys()]) {
		if (key.startsWith(areaPrefix)) cache.delete(key);
	}
}

/** Map a webhook topic onto the cache area it makes stale. */
export function adminAreaForTopic(topic: string): AdminArea | null {
	if (
		topic.startsWith("orders/") ||
		topic.startsWith("refunds/") ||
		topic.startsWith("fulfillments/") ||
		topic.startsWith("checkouts/") ||
		topic.startsWith("draft_orders/")
	) {
		return "orders";
	}
	if (
		topic.startsWith("products/") ||
		topic.startsWith("inventory_") ||
		topic.startsWith("collections/") ||
		topic.startsWith("gift_cards/")
	) {
		return "catalog";
	}
	if (topic.startsWith("customers/")) return "customers";
	if (topic.startsWith("discounts/")) return "discounts";
	return null;
}

/** Invalidate the area a received webhook belongs to. */
export function invalidateAdminCacheForTopic(
	shopDomain: string,
	topic: string,
): void {
	const area = adminAreaForTopic(topic);
	if (area) invalidateAdminCache(shopDomain, area);
}

/** Cap a Shopify page size so one screen cannot exhaust the cost budget. */
export function clampShopifyPage(first?: number | null): number {
	if (first === undefined || first === null || !Number.isFinite(first)) {
		return 25;
	}
	return Math.min(Math.max(Math.trunc(first), 1), MAX_PAGE_SIZE);
}

export interface AdminDeps {
	db: DatabaseHandle;
	config: AppConfig;
	fetchImpl?: typeof fetch;
}

/**
 * Load an active store with its Admin API client, without a domain check.
 *
 * Store administration (profile refresh, connection health, webhook repair)
 * is not scoped to a commerce domain, so it reads the store directly; every
 * data surface still goes through `storeForAdmin`.
 */
export async function storeClientForAdmin(
	deps: AdminDeps,
	storeId: string,
): Promise<{ store: ShoptifyStoreRow; client: AdminApiClient }> {
	const [store] = await deps.db
		.select()
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, storeId))
		.limit(1);
	if (!store) {
		throw new DomainError("NOT_FOUND", "Store not found.");
	}
	const settings = requireShopifySettings(deps.config);
	const key = decodeTokenEncryptionKey(settings.tokenEncryptionKey);
	const client = createStoreClient({
		shopDomain: store.shopDomain,
		accessToken: decryptToken(store.accessToken, key),
		apiVersion: "2026-10",
		fetchImpl: deps.fetchImpl,
	});
	return { store, client };
}

/** Load an active store that manages `group`, with its Admin API client. */
export async function storeForAdmin(
	deps: AdminDeps,
	storeId: string,
	group: ShoptifyStoreGroup,
): Promise<{ store: ShoptifyStoreRow; client: AdminApiClient }> {
	const { store, client } = await storeClientForAdmin(deps, storeId);
	if (!store.isActive) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"This store is archived. Restore it in Shopify Stores before managing its data.",
		);
	}
	if (!store.managedGroups.includes(group)) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`This store does not manage ${group.toLowerCase()} data. Enable the ${group} group for it in Shopify Stores first.`,
		);
	}
	return { store, client };
}

/** Map a thrown Admin API client error onto a safe domain error. */
export function shopifyRequestError(error: unknown): DomainError {
	if (error instanceof DomainError) return error;
	const graphQl = (error as { graphQLErrors?: unknown }).graphQLErrors;
	if (graphQl !== undefined) return shopifyGraphqlError(graphQl);
	const message = (error as Error)?.message ?? "";
	if (/Unauthorized|Forbidden|\b401\b|\b403\b/i.test(message)) {
		return new DomainError(
			"VALIDATION_FAILED",
			"Shopify denied this operation. Grant the module's Admin API scopes to the app and reconnect the store.",
		);
	}
	if (/Not Found|\b404\b/i.test(message)) {
		return new DomainError(
			"NOT_FOUND",
			"Shopify did not find this record. Refresh the list and try again.",
		);
	}
	return new DomainError(
		"VALIDATION_FAILED",
		"Shopify could not complete the request. Retry, and check the store's scopes if it persists.",
	);
}

/** A Shopify userError list, as returned by every mutation payload. */
export interface ShopifyUserError {
	field?: readonly string[] | null;
	message: string;
}

/** Throw for a mutation's `userErrors`, naming each field. */
export function rejectUserErrors(
	errors: readonly ShopifyUserError[] | undefined | null,
	action: string,
): void {
	if (!errors || errors.length === 0) return;
	throw new DomainError(
		"VALIDATION_FAILED",
		`${action}: ${errors.map((error) => error.message).join("; ")}`,
		{
			fields: errors.map((error) => ({
				field: error.field?.join(".") ?? null,
				message: error.message,
			})),
		},
	);
}

interface ShopifyGraphqlError {
	message?: string;
	extensions?: { code?: string };
}

/**
 * Map GraphQL-level failures onto safe, actionable domain errors.
 *
 * Shopify messages are safe to surface; scope, throttle, and capability
 * problems get a corrective sentence instead of a bare rejection.
 */
export function shopifyGraphqlError(errors: unknown): DomainError {
	const nested = (errors as { graphQLErrors?: unknown } | null)?.graphQLErrors;
	const list = Array.isArray(errors)
		? (errors as ShopifyGraphqlError[])
		: Array.isArray(nested)
			? (nested as ShopifyGraphqlError[])
			: [errors as ShopifyGraphqlError];
	const message = list
		.map((error) => error?.message ?? "")
		.filter(Boolean)
		.join("; ");
	const codes = list
		.map((error) => error?.extensions?.code ?? "")
		.filter(Boolean);
	if (codes.includes("THROTTLED")) {
		return new DomainError(
			"RATE_LIMITED",
			"Shopify is rate limiting this store. Wait a moment and retry.",
		);
	}
	if (codes.includes("ACCESS_DENIED")) {
		return new DomainError(
			"VALIDATION_FAILED",
			"Shopify denied this operation. Grant the module's Admin API scopes to the app and reconnect the store.",
		);
	}
	if (
		/B2B|company/i.test(message) &&
		/not (?:available|enabled|supported)|requires/i.test(message)
	) {
		return new DomainError(
			"VALIDATION_FAILED",
			"This store does not have B2B enabled, so companies are unavailable.",
		);
	}
	if (
		/gift card/i.test(message) &&
		/not (?:available|enabled|supported)|requires/i.test(message)
	) {
		return new DomainError(
			"VALIDATION_FAILED",
			"This store's Shopify plan does not support gift cards.",
		);
	}
	return new DomainError(
		"VALIDATION_FAILED",
		message === "" ? "Shopify rejected the request." : message,
	);
}

function cachedValue<T>(key: string): T | null {
	const hit = cache.get(key);
	if (!hit) return null;
	if (hit.expiresAt <= Date.now()) {
		cache.delete(key);
		return null;
	}
	return hit.value as T;
}

function storeValue(key: string, value: unknown): void {
	if (cache.size >= MAX_CACHE_ENTRIES) {
		const oldest = cache.keys().next().value;
		if (oldest !== undefined) cache.delete(oldest);
	}
	cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, value });
}

export interface AdminReadOptions {
	storeId: string;
	group: ShoptifyStoreGroup;
	area: AdminArea;
	/** Operation identity inside the area, e.g. "drafts". */
	key: string;
	document: string;
	variables?: Record<string, unknown>;
}

/** Read from Shopify through the short-lived cache. */
export async function adminRead<T>(
	deps: AdminDeps,
	options: AdminReadOptions,
): Promise<T> {
	const { store, client } = await storeForAdmin(
		deps,
		options.storeId,
		options.group,
	);
	const cacheKey = `${store.shopDomain}:${options.area}:${options.key}:${JSON.stringify(options.variables ?? {})}`;
	const hit = cachedValue<T>(cacheKey);
	if (hit !== null) return hit;

	let response: { data?: T; errors?: unknown };
	try {
		response = (await client.request(options.document, {
			variables: options.variables ?? {},
		})) as { data?: T; errors?: unknown };
	} catch (error) {
		throw shopifyRequestError(error);
	}
	if (response.errors) throw shopifyGraphqlError(response.errors);
	const data = response.data as T;
	storeValue(cacheKey, data);
	return data;
}

export interface WriteDeps {
	fetchImpl?: typeof fetch;
}

export interface AdminWriteOptions {
	storeId: string;
	group: ShoptifyStoreGroup;
	area: AdminArea;
	document: string;
	variables?: Record<string, unknown>;
	/** Injectable transport for tests; omitted means the global fetch. */
	fetchImpl?: typeof fetch;
	audit: {
		action: string;
		resourceType: string;
		resourceId?: string | null;
		newData?: unknown;
		oldData?: unknown;
	};
}

/** Execute a Shopify mutation, invalidate the cache, and audit the write. */
export async function adminWrite<T>(
	ctx: ViewerContext,
	options: AdminWriteOptions,
): Promise<T> {
	const { store, client } = await storeForAdmin(
		{ db: ctx.db, config: ctx.config, fetchImpl: options.fetchImpl },
		options.storeId,
		options.group,
	);
	let response: { data?: T; errors?: unknown };
	try {
		response = (await client.request(options.document, {
			variables: options.variables ?? {},
		})) as { data?: T; errors?: unknown };
	} catch (error) {
		throw shopifyRequestError(error);
	}
	if (response.errors) throw shopifyGraphqlError(response.errors);

	invalidateAdminCache(store.shopDomain, options.area);
	await recordAuditEvent(ctx, {
		action: options.audit.action,
		moduleCode: "shoptify",
		resourceType: options.audit.resourceType,
		resourceId: options.audit.resourceId ?? null,
		newData: options.audit.newData,
		oldData: options.audit.oldData,
	});
	return response.data as T;
}
