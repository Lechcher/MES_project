/**
 * Webhook fan-out: verified Shopify payloads → domain listeners.
 *
 * The receiver (`webhooks.ts`) only validates, acknowledges, and publishes;
 * this module subscribes to that typed bus and performs the data work in
 * chunks — the ingestion itself stays fast and idempotent (each domain
 * function keys its writes on Shopify resource identifiers).
 *
 * Wiring happens once per service (see `bootstrap`); the listeners are plain
 * functions, so tests subscribe their own bus without the HTTP layer.
 */

import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { invalidateAdminCache } from "./admin";
import { evaluateRules } from "./automation";
import { deleteProductWebhook, ingestProductWebhook } from "./catalog";
import { refreshCustomerForOrder, upsertCustomerFromShopify } from "./customers";
import { commerceEvent, NOTIFICATION_TOPICS, notifyCommerce } from "./notify";
import {
	ingestCheckoutWebhook,
	ingestOrderWebhook,
	ingestRefundWebhook,
} from "./orders";
import { deactivateStoreByDomain } from "./store-connect";
import type { ShoptifyEventBus } from "./webhooks";

/**
 * Subscribe every domain listener to the module's webhook bus.
 * Returns the unsubscribe handles (tests tear them down).
 */
export function wireShoptifySubscriptions(
	events: ShoptifyEventBus,
	db: DatabaseHandle,
	config?: AppConfig,
): (() => void)[] {
	const unsubscribes: (() => void)[] = [];

	const onOrders = async (
		topic: string,
		shopDomain: string,
		payload: Record<string, unknown>,
	) => {
		const { orderId } = await ingestOrderWebhook(db, { shopDomain, payload });
		if (orderId === "") return;
		await refreshCustomerForOrder(db, {
			email: typeof payload.email === "string" ? payload.email : null,
			phone: typeof payload.phone === "string" ? payload.phone : null,
			orderTotal: 0,
		});
		await evaluateRules(
			db,
			{
				trigger: topic === "orders/create" ? "ORDER_CREATED" : "ORDER_UPDATED",
				storeId: null,
				eventKey: `${topic}:${String(payload.id ?? "")}`,
				row: payload,
				orderId,
			},
			{ config },
		);
	};

	unsubscribes.push(
		events.on("webhook.orders/create", (event) =>
			onOrders("orders/create", event.shopDomain, event.payload),
		),
	);
	unsubscribes.push(
		events.on("webhook.orders/updated", (event) =>
			onOrders("orders/updated", event.shopDomain, event.payload),
		),
	);
	unsubscribes.push(
		events.on("webhook.orders/edited", (event) =>
			onOrders("orders/edited", event.shopDomain, event.payload),
		),
	);
	// Status-only topics carry the whole order as well. Ingesting them keeps
	// the mirror's payment, fulfillment, and cancellation dimensions current
	// even when Shopify sends no `orders/updated` alongside (the notification
	// subscriptions below still push the inbox item).
	for (const topic of [
		"orders/paid",
		"orders/fulfilled",
		"orders/cancelled",
	] as const) {
		unsubscribes.push(
			events.on(`webhook.${topic}`, (event) =>
				onOrders(topic, event.shopDomain, event.payload),
			),
		);
	}
	unsubscribes.push(
		events.on("webhook.refunds/create", async (event) => {
			await ingestRefundWebhook(db, {
				shopDomain: event.shopDomain,
				payload: event.payload,
			});
			await evaluateRules(
				db,
				{
					trigger: "REFUND_CREATED",
					storeId: null,
					eventKey: `refunds/create:${String(event.payload.id ?? "")}`,
					row: event.payload,
				},
				{ config },
			);
		}),
	);
	unsubscribes.push(
		events.on("webhook.products/update", async (event) => {
			await ingestProductWebhook(db, {
				shopDomain: event.shopDomain,
				payload: event.payload,
			});
		}),
	);
	unsubscribes.push(
		events.on("webhook.products/delete", async (event) => {
			await deleteProductWebhook(db, {
				shopDomain: event.shopDomain,
				payload: event.payload,
			});
		}),
	);
	unsubscribes.push(
		events.on("webhook.checkouts/create", async (event) => {
			await ingestCheckoutWebhook(db, {
				shopDomain: event.shopDomain,
				payload: event.payload,
			});
		}),
	);
	unsubscribes.push(
		events.on("webhook.checkouts/update", async (event) => {
			await ingestCheckoutWebhook(db, {
				shopDomain: event.shopDomain,
				payload: event.payload,
			});
		}),
	);
	unsubscribes.push(
		events.on("webhook.app/uninstalled", async (event) => {
			// The store is deactivated locally; history is kept.
			await deactivateStoreByDomain(db, event.shopDomain);
		}),
	);

	// Customer create/update keeps the aggregated profile's name, locale,
	// account state, and last-order date current. The payload never carries
	// order totals; those stay order-derived.
	const onCustomer = async (
		shopDomain: string,
		payload: Record<string, unknown>,
	) => {
		const first = typeof payload.first_name === "string" ? payload.first_name : "";
		const last = typeof payload.last_name === "string" ? payload.last_name : "";
		const displayName = `${first} ${last}`.trim();
		await upsertCustomerFromShopify(db, {
			email: typeof payload.email === "string" ? payload.email : null,
			phone: typeof payload.phone === "string" ? payload.phone : null,
			displayName: displayName === "" ? undefined : displayName,
			locale: typeof payload.locale === "string" ? payload.locale : undefined,
			state:
				typeof payload.state === "string"
					? payload.state.toUpperCase()
					: undefined,
		});
		invalidateAdminCache(shopDomain, "customers");
	};
	unsubscribes.push(
		events.on("webhook.customers/create", (event) =>
			onCustomer(event.shopDomain, event.payload),
		),
	);
	unsubscribes.push(
		events.on("webhook.customers/update", (event) =>
			onCustomer(event.shopDomain, event.payload),
		),
	);

	// Notification-only topics: no local ingestion, just the inbox item and
	// the outbound push for the users holding the matching permission.
	for (const topic of NOTIFICATION_TOPICS) {
		unsubscribes.push(
			events.on(`webhook.${topic}`, async (event) => {
				if (!config) return;
				const notice = commerceEvent(topic, event.shopDomain, event.payload);
				if (!notice) return;
				await notifyCommerce(
					{ db, config },
					{
						...notice,
						shopDomain: event.shopDomain,
						relatedId:
							typeof event.payload.id === "string" ||
							typeof event.payload.id === "number"
								? String(event.payload.id)
								: null,
					},
				);
			}),
		);
	}

	return unsubscribes;
}
