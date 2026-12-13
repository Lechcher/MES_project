/**
 * Commerce notifications: webhook events and explicit issuance writes become
 * inbox items plus the platform's outbound push, addressed to the users who
 * hold the matching commerce permission.
 *
 * A notification never changes the domain outcome: `notify` is best-effort and
 * a missing recipient or channel is silent by design.
 */

import { eq, sql } from "drizzle-orm";
import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { shoptifyStores } from "../../db/schema";
import { createContext } from "../../graphql/context";
import { notify as notifyPlatform } from "../notifications";

/** Users whose effective permissions include `permissionCode`. */
export async function usersWithPermission(
	db: DatabaseHandle,
	permissionCode: string,
): Promise<string[]> {
	const result = await db.execute(sql`
		select u.id as id
		from "user" u
		where u.is_active = true
			and (
				exists (
					select 1
					from user_roles ur
					join role_permissions rp on rp.role_id = ur.role_id
					join permissions p on p.id = rp.permission_id
					where ur.user_id = u.id and p.code = ${permissionCode}
				)
				or exists (
					select 1
					from user_permissions up
					join permissions p on p.id = up.permission_id
					where up.user_id = u.id
						and up.effect = 'GRANT'
						and p.code = ${permissionCode}
				)
			)
			and not exists (
				select 1
				from user_permissions up
				join permissions p on p.id = up.permission_id
				where up.user_id = u.id
					and up.effect = 'DENY'
					and p.code = ${permissionCode}
			)
	`);
	return (result.rows as { id: string }[]).map((row) => String(row.id));
}

export interface CommerceNotifyDeps {
	db: DatabaseHandle;
	config: AppConfig;
}

export interface CommerceNotification {
	/** When set, an archived or unknown store produces no notification. */
	shopDomain?: string;
	template: string;
	payload: Record<string, unknown>;
	permission: string;
	relatedType?: string | null;
	relatedId?: string | null;
}

/** Write the inbox items and the outbound push for one commerce event. */
export async function notifyCommerce(
	deps: CommerceNotifyDeps,
	input: CommerceNotification,
): Promise<void> {
	if (input.shopDomain) {
		const [store] = await deps.db
			.select({ isActive: shoptifyStores.isActive })
			.from(shoptifyStores)
			.where(eq(shoptifyStores.shopDomain, input.shopDomain))
			.limit(1);
		if (!store?.isActive) return;
	}
	const recipients = await usersWithPermission(deps.db, input.permission);
	await notifyPlatform(
		createContext({
			db: deps.db,
			config: deps.config,
			request: { ipAddress: null, userAgent: null },
		}),
		{
			template: input.template,
			payload: input.payload,
			relatedType: input.relatedType ?? null,
			relatedId: input.relatedId ?? null,
			recipientUserIds: recipients,
		},
	);
}

function text(payload: Record<string, unknown>, key: string): string | null {
	const value = payload[key];
	return typeof value === "string" || typeof value === "number"
		? String(value)
		: null;
}

/** Order-family notification payload shared by create/paid/fulfilled/cancelled. */
function orderPayload(shopDomain: string, payload: Record<string, unknown>) {
	return {
		shopDomain,
		orderNumber: text(payload, "name") ?? text(payload, "id") ?? "—",
		total: text(payload, "total_price") ?? "0",
		currency: text(payload, "currency") ?? "USD",
	};
}

/**
 * Map a webhook topic onto the notification it raises.
 *
 * Topics without a notification (collections, gift cards written by the
 * mutation path, draft orders) return null.
 */
export function commerceEvent(
	topic: string,
	shopDomain: string,
	payload: Record<string, unknown>,
): {
	template: string;
	payload: Record<string, unknown>;
	permission: string;
} | null {
	switch (topic) {
		case "orders/create":
		case "orders/paid":
		case "orders/fulfilled":
		case "orders/cancelled": {
			const template =
				topic === "orders/create"
					? "SHOPTIFY_ORDER_CREATED"
					: topic === "orders/paid"
						? "SHOPTIFY_ORDER_PAID"
						: topic === "orders/fulfilled"
							? "SHOPTIFY_ORDER_FULFILLED"
							: "SHOPTIFY_ORDER_CANCELLED";
			return {
				template,
				payload: orderPayload(shopDomain, payload),
				permission: "shoptify.order.view",
			};
		}
		case "refunds/create": {
			const transactions =
				(payload.transactions as { amount?: string; currency?: string }[]) ??
				[];
			return {
				template: "SHOPTIFY_REFUND_CREATED",
				payload: {
					shopDomain,
					orderId: text(payload, "order_id") ?? "—",
					amount: transactions[0]?.amount ?? "0",
					currency: transactions[0]?.currency ?? "USD",
				},
				permission: "shoptify.order.view",
			};
		}
		case "checkouts/create":
		case "checkouts/update":
			return {
				template: "SHOPTIFY_ABANDONED_CHECKOUT",
				payload: {
					shopDomain,
					checkoutName:
						text(payload, "name") ??
						text(payload, "token") ??
						text(payload, "id") ??
						"—",
					total: text(payload, "total_price") ?? "0",
					currency: text(payload, "currency") ?? "USD",
					recoveryUrl: text(payload, "abandoned_checkout_url"),
				},
				permission: "shoptify.order.view",
			};
		case "customers/create":
			return {
				template: "SHOPTIFY_CUSTOMER_CREATED",
				payload: {
					shopDomain,
					customerName:
						[text(payload, "first_name"), text(payload, "last_name")]
							.filter(Boolean)
							.join(" ") || "—",
					customerEmail: text(payload, "email"),
				},
				permission: "shoptify.customer.manage",
			};
		case "discounts/create":
		case "discounts/update":
		case "discounts/delete":
			return {
				template: "SHOPTIFY_DISCOUNT_CHANGED",
				payload: {
					shopDomain,
					discountTitle:
						text(payload, "title") ??
						text(payload, "admin_graphql_api_id") ??
						"—",
					action: topic.split("/")[1] ?? "update",
				},
				permission: "shoptify.discount.manage",
			};
		default:
			return null;
	}
}

/** Topics that raise a notification when a verified webhook arrives. */
export const NOTIFICATION_TOPICS = [
	"orders/create",
	"orders/paid",
	"orders/fulfilled",
	"orders/cancelled",
	"refunds/create",
	"checkouts/create",
	"checkouts/update",
	"customers/create",
	"discounts/create",
	"discounts/update",
	"discounts/delete",
] as const;
