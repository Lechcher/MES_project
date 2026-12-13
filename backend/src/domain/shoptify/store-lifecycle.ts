/**
 * Store lifecycle beyond the connection handshake: management groups,
 * archive/restore, and permanent deletion.
 *
 * Groups are an operator decision stored on the store row; restore re-proves
 * the stored token before reactivating; deletion is irreversible and therefore
 * confirmed by repeating the shop domain, cleans up the external webhook
 * subscriptions best-effort, and records what was removed.
 */

import { and, eq, isNotNull, notExists, or, sql } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import type { ShoptifyStoreGroup } from "../../db/enums";
import {
	type ShoptifyStoreRow,
	shoptifyAutomationRules,
	shoptifyCustomers,
	shoptifyFulfillments,
	shoptifyOrderExpenses,
	shoptifyOrders,
	shoptifyPayouts,
	shoptifyProducts,
	shoptifyRefunds,
	shoptifySessions,
	shoptifyStores,
	shoptifyVariants,
} from "../../db/schema";
import type { ViewerContext } from "../../graphql/context";
import { DomainError } from "../../graphql/errors";
import { recordAuditEvent } from "../audit";
import {
	createStoreClient,
	decodeTokenEncryptionKey,
	decryptToken,
	requireShopifySettings,
	resolveShopifyWebhookSettings,
	webhookUrlFromOAuthCallback,
} from "./core";
import { recomputeAllCustomerTotals } from "./customers";
import { normalizeStoreGroups } from "./store-groups";

/** Rows removed with a store, reported to the caller and the audit trail. */
export interface RemovedStoreRows {
	orders: number;
	fulfillments: number;
	refunds: number;
	products: number;
	variants: number;
	payouts: number;
	orderExpenses: number;
	rules: number;
	sessions: number;
	customerProfiles: number;
}

export interface DeleteStoreResult {
	storeId: string;
	shopDomain: string;
	removed: RemovedStoreRows;
	webhookCleanupFailed: boolean;
}

export interface StoreLifecycleDeps {
	/** Injectable transport for the Shopify calls (tests run offline). */
	fetchImpl?: typeof fetch;
}

async function loadStore(
	db: DatabaseHandle,
	storeId: string,
): Promise<ShoptifyStoreRow> {
	const [store] = await db
		.select()
		.from(shoptifyStores)
		.where(eq(shoptifyStores.id, storeId))
		.limit(1);
	if (!store) {
		throw new DomainError("NOT_FOUND", "Store not found.");
	}
	return store;
}

/** Replace a store's management groups; audited with the before/after set. */
export async function setStoreGroups(
	ctx: ViewerContext,
	input: { storeId: string; groups: readonly string[] },
): Promise<ShoptifyStoreRow> {
	const store = await loadStore(ctx.db, input.storeId);
	const groups = normalizeStoreGroups(input.groups);

	if (
		groups.length === store.managedGroups.length &&
		groups.every((group) => store.managedGroups.includes(group))
	) {
		return store;
	}

	await ctx.db
		.update(shoptifyStores)
		.set({ managedGroups: groups, updatedAt: new Date() })
		.where(eq(shoptifyStores.id, store.id));

	// Aggregates are derived from orders of CUSTOMERS stores, so a change to
	// that membership must recompute them rather than wait for the next order.
	if (
		store.managedGroups.includes("CUSTOMERS") !== groups.includes("CUSTOMERS")
	) {
		await recomputeAllCustomerTotals(ctx.db);
	}

	await recordAuditEvent(ctx, {
		action: "shoptify.store.groups.update",
		moduleCode: "shoptify",
		resourceType: "shoptify_store",
		resourceId: store.id,
		oldData: { managedGroups: store.managedGroups },
		newData: { managedGroups: groups },
	});

	return { ...store, managedGroups: groups, updatedAt: new Date() };
}

/**
 * Reactivate an archived store after proving its stored token still works.
 *
 * A rejected token leaves the store archived with an actionable message
 * instead of surfacing as "restored" and failing on the next webhook.
 */
export async function restoreStore(
	ctx: ViewerContext,
	storeId: string,
	deps: StoreLifecycleDeps = {},
): Promise<ShoptifyStoreRow> {
	const store = await loadStore(ctx.db, storeId);
	if (store.isActive) return store;

	const settings = requireShopifySettings(ctx.config);
	const key = decodeTokenEncryptionKey(settings.tokenEncryptionKey);
	const accessToken = decryptToken(store.accessToken, key);
	const client = createStoreClient({
		shopDomain: store.shopDomain,
		accessToken,
		apiVersion: "2026-10",
		fetchImpl: deps.fetchImpl,
	});

	try {
		const result = (await client.request(
			`query ProbeShop { shop { name currencyCode } }`,
		)) as {
			data?: { shop?: { name?: string } };
			errors?: unknown;
		};
		if (result.errors || !result.data?.shop) throw new Error("rejected");
	} catch {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Shopify rejected the stored access token, so the store stayed archived. Reconnect it with a fresh token or OAuth, then restore it.",
		);
	}

	await ctx.db
		.update(shoptifyStores)
		.set({ isActive: true, updatedAt: new Date() })
		.where(eq(shoptifyStores.id, store.id));

	await recordAuditEvent(ctx, {
		action: "shoptify.store.restore",
		moduleCode: "shoptify",
		resourceType: "shoptify_store",
		resourceId: store.id,
		oldData: { isActive: false },
		newData: { isActive: true, shopDomain: store.shopDomain },
	});

	return { ...store, isActive: true, updatedAt: new Date() };
}

/** A fetch that gives every Shopify call a short deadline. */
function withTimeout(base: typeof fetch): typeof fetch {
	return ((input: string | URL | Request, init?: RequestInit) =>
		base(input, {
			...init,
			signal: AbortSignal.timeout(5_000),
		})) as typeof fetch;
}

/**
 * Remove this module's webhook subscriptions for a store.
 *
 * Returns true when cleanup could not be completed; deletion never waits on
 * it, because a revoked token must not keep a store row alive.
 */
async function unregisterStoreWebhooks(options: {
	shopDomain: string;
	accessToken: string;
	callbackUrl: string;
	fetchImpl?: typeof fetch;
}): Promise<boolean> {
	try {
		const client = createStoreClient({
			shopDomain: options.shopDomain,
			accessToken: options.accessToken,
			apiVersion: "2026-10",
			fetchImpl: withTimeout(options.fetchImpl ?? fetch),
		});
		const listed = (await client.request(
			`query StoreWebhookSubscriptions {
				webhookSubscriptions(first: 100) {
					nodes {
						id
						endpoint {
							__typename
							... on WebhookHttpEndpoint { callbackUrl }
						}
					}
				}
			}`,
		)) as {
			errors?: unknown;
			data?: {
				webhookSubscriptions?: {
					nodes?: {
						id: string;
						endpoint?: { callbackUrl?: string };
					}[];
				};
			};
		};
		if (listed.errors) return true;

		const ids = (listed.data?.webhookSubscriptions?.nodes ?? [])
			.filter((node) => node.endpoint?.callbackUrl === options.callbackUrl)
			.map((node) => node.id);

		let failed = false;
		for (const id of ids) {
			try {
				const deleted = (await client.request(
					`mutation DeleteStoreWebhook($id: ID!) {
						webhookSubscriptionDelete(id: $id) {
							deletedWebhookSubscriptionId
							userErrors { field message }
						}
					}`,
					{ variables: { id } },
				)) as {
					errors?: unknown;
					data?: {
						webhookSubscriptionDelete?: {
							userErrors?: { message: string }[];
						};
					};
				};
				const userErrors =
					deleted.data?.webhookSubscriptionDelete?.userErrors ?? [];
				if (deleted.errors || userErrors.length > 0) failed = true;
			} catch {
				failed = true;
			}
		}
		return failed;
	} catch {
		return true;
	}
}

/** Permanently delete a store once the caller repeats its shop domain. */
export async function deleteStore(
	ctx: ViewerContext,
	input: { storeId: string; confirmShopDomain: string },
	deps: StoreLifecycleDeps = {},
): Promise<DeleteStoreResult> {
	const store = await loadStore(ctx.db, input.storeId);
	const confirmation = input.confirmShopDomain.trim().toLowerCase();
	if (confirmation !== store.shopDomain) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Type the store's exact shop domain (${store.shopDomain}) to delete it permanently.`,
		);
	}

	// Count everything first: after the cascade the rows are gone.
	const [ordersCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyOrders)
		.where(eq(shoptifyOrders.storeId, store.id));
	const [fulfillmentsCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyFulfillments)
		.innerJoin(
			shoptifyOrders,
			eq(shoptifyFulfillments.orderId, shoptifyOrders.id),
		)
		.where(eq(shoptifyOrders.storeId, store.id));
	const [refundsCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyRefunds)
		.innerJoin(shoptifyOrders, eq(shoptifyRefunds.orderId, shoptifyOrders.id))
		.where(eq(shoptifyOrders.storeId, store.id));
	const [productsCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyProducts)
		.where(eq(shoptifyProducts.storeId, store.id));
	const [variantsCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyVariants)
		.where(eq(shoptifyVariants.storeId, store.id));
	const [payoutsCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyPayouts)
		.where(eq(shoptifyPayouts.storeId, store.id));
	const [expensesCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyOrderExpenses)
		.innerJoin(
			shoptifyOrders,
			eq(shoptifyOrderExpenses.orderId, shoptifyOrders.id),
		)
		.where(eq(shoptifyOrders.storeId, store.id));
	const [rulesCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifyAutomationRules)
		.where(eq(shoptifyAutomationRules.storeId, store.id));
	const [sessionsCount] = await ctx.db
		.select({ count: sql<number>`count(*)` })
		.from(shoptifySessions)
		.where(eq(shoptifySessions.shop, store.shopDomain));

	// Best-effort external cleanup: unregister only this module's callback.
	let webhookCleanupFailed = false;
	const webhook = resolveShopifyWebhookSettings(ctx.config);
	if (webhook) {
		try {
			const settings = requireShopifySettings(ctx.config);
			const key = decodeTokenEncryptionKey(settings.tokenEncryptionKey);
			webhookCleanupFailed = await unregisterStoreWebhooks({
				shopDomain: store.shopDomain,
				accessToken: decryptToken(store.accessToken, key),
				callbackUrl: webhookUrlFromOAuthCallback(webhook.callbackUrl),
				fetchImpl: deps.fetchImpl,
			});
		} catch {
			webhookCleanupFailed = true;
		}
	}

	await ctx.db
		.delete(shoptifySessions)
		.where(eq(shoptifySessions.shop, store.shopDomain));
	await ctx.db.delete(shoptifyStores).where(eq(shoptifyStores.id, store.id));

	// Profiles are derived data with no store FK; drop the ones left with no
	// order at all, and keep profiles another store still contributes to.
	const pruned = await ctx.db
		.delete(shoptifyCustomers)
		.where(
			notExists(
				ctx.db
					.select({ one: sql`1` })
					.from(shoptifyOrders)
					.where(
						or(
							and(
								isNotNull(shoptifyCustomers.email),
								eq(shoptifyOrders.customerEmail, shoptifyCustomers.email),
							),
							and(
								isNotNull(shoptifyCustomers.phone),
								eq(shoptifyOrders.customerPhone, shoptifyCustomers.phone),
							),
						),
					),
			),
		)
		.returning({ id: shoptifyCustomers.id });

	const removed: RemovedStoreRows = {
		orders: Number(ordersCount?.count ?? 0),
		fulfillments: Number(fulfillmentsCount?.count ?? 0),
		refunds: Number(refundsCount?.count ?? 0),
		products: Number(productsCount?.count ?? 0),
		variants: Number(variantsCount?.count ?? 0),
		payouts: Number(payoutsCount?.count ?? 0),
		orderExpenses: Number(expensesCount?.count ?? 0),
		rules: Number(rulesCount?.count ?? 0),
		sessions: Number(sessionsCount?.count ?? 0),
		customerProfiles: pruned.length,
	};

	// Removing the store's orders changes what every surviving profile
	// aggregates; recompute after the prune.
	await recomputeAllCustomerTotals(ctx.db);

	await recordAuditEvent(ctx, {
		action: "shoptify.store.delete",
		moduleCode: "shoptify",
		resourceType: "shoptify_store",
		resourceId: store.id,
		oldData: { shopDomain: store.shopDomain, removed, webhookCleanupFailed },
	});

	return {
		storeId: store.id,
		shopDomain: store.shopDomain,
		removed,
		webhookCleanupFailed,
	};
}
