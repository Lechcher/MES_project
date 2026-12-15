/**
 * Notification engine: outbound delivery plus the in-app inbox.
 *
 * Documented workflow events are turned into notification records that are
 * delivered through the saved webhook configuration. Delivery is attempted
 * after the domain change is committed, and the outcome is recorded separately
 * so an external outage can neither roll back the domain change nor be reported
 * as a successful delivery.
 *
 * The same events also write one in-app inbox item per affected user, before
 * any delivery attempt, so a recipient's receipt never depends on an external
 * channel being reachable. See the `recipientUserIds` field below.
 */

import { and, count, desc, eq, isNull, notInArray } from "drizzle-orm";
import type { NotificationStatusValue } from "../db/enums";
import {
	notifications,
	telegramBotSettings,
	telegramWebhookConfig,
	userNotifications,
} from "../db/schema";
import { requireViewer } from "../graphql/access";
import type { ViewerContext } from "../graphql/context";
import { DomainError } from "../graphql/errors";
import { deliverTelegramPush } from "../telegram/sender";
import { isLocalOrPrivateHostname } from "./shoptify/core";

/**
 * Validate the configured notification webhook destination (2026-12 audit
 * N14). The URL is fetched server-side, so it must never point inside the
 * deployment: `"strict"` requires public HTTPS with no credentials or
 * fragment and public DNS answers; `"literal"` checks the URL and hostname
 * as written (the save path outside production); `"permissive"` only parses
 * (the delivery path outside production, where a local receiver is a
 * legitimate development setup — the save path already refused it).
 */
export async function assertSafeNotificationWebhookUrl(
	raw: string,
	mode: "strict" | "literal" | "permissive",
): Promise<string> {
	let url: URL;
	try {
		url = new URL(raw.trim());
	} catch {
		throw new DomainError(
			"VALIDATION_FAILED",
			"webhookUrl must be an absolute URL.",
		);
	}
	if (mode === "permissive") return url.toString();
	if (
		url.protocol !== "https:" ||
		url.username !== "" ||
		url.password !== "" ||
		url.hash !== "" ||
		isLocalOrPrivateHostname(url.hostname)
	) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"webhookUrl must be a public HTTPS URL without credentials or a fragment.",
		);
	}
	if (mode === "strict") {
		const { lookup } = await import("node:dns");
		let addresses: { address: string }[];
		try {
			addresses = await new Promise<{ address: string }[]>(
				(resolve, reject) => {
					lookup(
						url.hostname,
						{ all: true },
						(error, found) =>
							error ? reject(error) : resolve(found),
					);
				},
			);
		} catch {
			throw new DomainError(
				"VALIDATION_FAILED",
				"webhookUrl host could not be resolved.",
			);
		}
		const isPrivateAddress = (address: string): boolean => {
			const value = address.toLowerCase();
			return (
				isLocalOrPrivateHostname(value) ||
				isLocalOrPrivateHostname(`[${value}]`)
			);
		};
		if (addresses.some(({ address }) => isPrivateAddress(address))) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"webhookUrl must resolve only to public addresses.",
			);
		}
	}
	return url.toString();
}

export interface NotificationInput {
	template: string;
	recipient?: string | null;
	payload?: unknown;
	relatedType?: string | null;
	relatedId?: string | null;
	/**
	 * The users the event affects, each of whom receives one in-app inbox
	 * item. Resolved by the caller from the record itself — never from
	 * client input — and excluding the acting user unless the event also
	 * affects them.
	 */
	recipientUserIds?: readonly string[] | null;
}

/**
 * How many inbox items one recipient keeps.
 *
 * The inbox is an event receipt, not an archive: the related record stays
 * reachable from the module it belongs to, so an old item is disposable.
 * Pruning happens at write time, oldest first, so the newest-first and
 * unread-first listings the bell and the inbox page issue stay bounded.
 */
export const INBOX_CAP_PER_RECIPIENT = 100;

/**
 * Write one inbox item per affected user, before any delivery attempt.
 *
 * The in-app receipt exists whether or not an outbound channel is enabled:
 * a disabled Telegram group must not cost the recipient their notification.
 */
async function writeInboxItems(
	ctx: ViewerContext,
	input: NotificationInput,
	payloadText: string | null,
): Promise<void> {
	const recipientIds = [...new Set(input.recipientUserIds ?? [])];
	if (recipientIds.length === 0) return;

	await ctx.db.insert(userNotifications).values(
		recipientIds.map((userId) => ({
			id: crypto.randomUUID(),
			userId,
			template: input.template,
			payload: payloadText,
			relatedType: input.relatedType ?? null,
			relatedId: input.relatedId ?? null,
		})),
	);

	for (const userId of recipientIds) {
		await enforceInboxCap(ctx, userId);
	}
}

/** Drop a recipient's items beyond the cap, oldest first. */
async function enforceInboxCap(
	ctx: ViewerContext,
	userId: string,
): Promise<void> {
	const newest = await ctx.db
		.select({ id: userNotifications.id })
		.from(userNotifications)
		.where(eq(userNotifications.userId, userId))
		.orderBy(desc(userNotifications.createdAt), desc(userNotifications.id))
		.limit(INBOX_CAP_PER_RECIPIENT);
	// At or under the cap nothing is pruned; the delete below would be a
	// no-op even then, but skip the round trip.
	if (newest.length < INBOX_CAP_PER_RECIPIENT) return;

	const keep = new Set(newest.map((row) => row.id));
	await ctx.db
		.delete(userNotifications)
		.where(
			and(
				eq(userNotifications.userId, userId),
				notInArray(userNotifications.id, [...keep]),
			),
		);
}

/**
 * The affected side of a record as the inbox recipients of its event.
 *
 * Applies the change's recipient-resolution rule at a call site: the side is
 * named by the record, not by client input, and the acting user is excluded
 * — an action performed on one's own record does not notify oneself.
 */
export function inboxRecipient(
	userId: string | null | undefined,
	actorId: string,
): string[] {
	return userId && userId !== actorId ? [userId] : [];
}

/** Several affected sides of one record, deduplicated, minus the actor. */
export function inboxRecipients(
	userIds: readonly (string | null | undefined)[],
	actorId: string,
): string[] {
	return [
		...new Set(
			userIds.filter(
				(userId): userId is string => Boolean(userId) && userId !== actorId,
			),
		),
	];
}

/* ------------------------------------------------------------------ */
/* Inbox reads and read state                                          */
/* ------------------------------------------------------------------ */

export interface InboxListResult {
	nodes: (typeof userNotifications.$inferSelect)[];
	totalCount: number;
}

/**
 * The caller's own inbox items, newest first, page by page.
 *
 * The viewer filter is part of every read: an inbox is private to the account
 * it names, enforced here rather than in the resolver so a direct domain call
 * cannot widen it.
 */
export async function listInboxItems(
	ctx: ViewerContext,
	options: { unreadOnly?: boolean; offset: number; limit: number },
): Promise<InboxListResult> {
	const viewer = requireViewer(ctx);
	const conditions = [eq(userNotifications.userId, viewer.id)];
	if (options.unreadOnly) {
		conditions.push(isNull(userNotifications.readAt));
	}
	const where = and(...conditions);

	const [countRow] = await ctx.db
		.select({ value: count() })
		.from(userNotifications)
		.where(where);
	const rows = await ctx.db
		.select()
		.from(userNotifications)
		.where(where)
		.orderBy(desc(userNotifications.createdAt), desc(userNotifications.id))
		.limit(options.limit)
		.offset(options.offset);

	return { nodes: rows, totalCount: countRow?.value ?? 0 };
}

/** The caller's unread item count — the number the header badge shows. */
export async function countUnreadInboxItems(
	ctx: ViewerContext,
): Promise<number> {
	const viewer = requireViewer(ctx);
	const [row] = await ctx.db
		.select({ value: count() })
		.from(userNotifications)
		.where(
			and(
				eq(userNotifications.userId, viewer.id),
				isNull(userNotifications.readAt),
			),
		);
	return row?.value ?? 0;
}

/**
 * Mark one of the caller's items read.
 *
 * Idempotent: reading an already-read item keeps its original read time. An
 * unknown id — or one belonging to another viewer — fails with the standard
 * not-found error, so the response never reveals whether the item exists.
 */
export async function markInboxItemRead(ctx: ViewerContext, id: string) {
	const viewer = requireViewer(ctx);

	const [updated] = await ctx.db
		.update(userNotifications)
		.set({ readAt: new Date() })
		.where(
			and(
				eq(userNotifications.id, id),
				eq(userNotifications.userId, viewer.id),
				isNull(userNotifications.readAt),
			),
		)
		.returning();
	if (updated) return updated;

	const [existing] = await ctx.db
		.select()
		.from(userNotifications)
		.where(
			and(
				eq(userNotifications.id, id),
				eq(userNotifications.userId, viewer.id),
			),
		)
		.limit(1);
	if (!existing) {
		throw new DomainError("NOT_FOUND", "The notification was not found.");
	}
	return existing;
}

/** Mark every unread item of the caller's read; returns how many changed. */
export async function markAllInboxItemsRead(
	ctx: ViewerContext,
): Promise<number> {
	const viewer = requireViewer(ctx);
	const rows = await ctx.db
		.update(userNotifications)
		.set({ readAt: new Date() })
		.where(
			and(
				eq(userNotifications.userId, viewer.id),
				isNull(userNotifications.readAt),
			),
		)
		.returning({ id: userNotifications.id });
	return rows.length;
}

export const NOTIFICATION_TEMPLATES = {
	TASK_ACCEPTED: "TASK_ACCEPTED",
	TASK_SUBMITTED: "TASK_SUBMITTED",
	TASK_APPROVED: "TASK_APPROVED",
	TASK_RETURNED: "TASK_RETURNED",
	TASK_CANCELLED: "TASK_CANCELLED",
	TASK_COMPLETION_REQUESTED: "TASK_COMPLETION_REQUESTED",
	TASK_COMPLETION_APPROVED: "TASK_COMPLETION_APPROVED",
	TASK_COMPLETION_REJECTED: "TASK_COMPLETION_REJECTED",
	EXTENSION_REQUESTED: "EXTENSION_REQUESTED",
	LATE_SUBMISSION_EXPLAINED: "LATE_SUBMISSION_EXPLAINED",
	LEAVE_REGISTERED: "LEAVE_REGISTERED",
	LEAVE_APPROVED: "LEAVE_APPROVED",
	LEAVE_REJECTED: "LEAVE_REJECTED",
	PENALTY_LEAVE_ASSIGNED: "PENALTY_LEAVE_ASSIGNED",
	VIOLATION_TICKET_SUBMITTED: "VIOLATION_TICKET_SUBMITTED",
	VIOLATION_TICKET_CONFIRMED: "VIOLATION_TICKET_CONFIRMED",
	VIOLATION_TICKET_REJECTED: "VIOLATION_TICKET_REJECTED",
	SHOPTIFY_ORDER_CREATED: "SHOPTIFY_ORDER_CREATED",
	SHOPTIFY_ORDER_PAID: "SHOPTIFY_ORDER_PAID",
	SHOPTIFY_ORDER_FULFILLED: "SHOPTIFY_ORDER_FULFILLED",
	SHOPTIFY_ORDER_CANCELLED: "SHOPTIFY_ORDER_CANCELLED",
	SHOPTIFY_REFUND_CREATED: "SHOPTIFY_REFUND_CREATED",
	SHOPTIFY_ABANDONED_CHECKOUT: "SHOPTIFY_ABANDONED_CHECKOUT",
	SHOPTIFY_CUSTOMER_CREATED: "SHOPTIFY_CUSTOMER_CREATED",
	SHOPTIFY_DISCOUNT_CHANGED: "SHOPTIFY_DISCOUNT_CHANGED",
	SHOPTIFY_GIFT_CARD_ISSUED: "SHOPTIFY_GIFT_CARD_ISSUED",
} as const;

export async function loadWebhookConfig(ctx: ViewerContext) {
	const [row] = await ctx.db.select().from(telegramWebhookConfig).limit(1);
	return row ?? null;
}

/**
 * The bot's global push-alert toggle, read per dispatch.
 *
 * The Telegram channel is attempted beside the outbound webhook when this is
 * on *and* a live sender is registered (an unstarted bot simply never
 * delivers, which the sender registry reports as a reason, not a success).
 */
async function pushAlertsEnabled(ctx: ViewerContext): Promise<boolean> {
	const [row] = await ctx.db.select().from(telegramBotSettings).limit(1);
	return Boolean(row?.pushAlertsEnabled);
}

/**
 * Create a pending notification and attempt delivery.
 * Returns the recorded status: `SENT` only when the webhook accepted it.
 */
export async function dispatchNotification(
	ctx: ViewerContext,
	input: NotificationInput,
): Promise<{ id: string; status: NotificationStatusValue }> {
	const config = await loadWebhookConfig(ctx);
	const id = crypto.randomUUID();
	const payloadText =
		input.payload === undefined || input.payload === null
			? null
			: JSON.stringify(input.payload);

	const enabled = Boolean(config?.isEnabled && config?.webhookUrl);

	await ctx.db.insert(notifications).values({
		id,
		channel: "TELEGRAM",
		template: input.template,
		recipient: input.recipient ?? config?.alertGroupChatId ?? null,
		payload: payloadText,
		status: "PENDING",
		attempts: 0,
		relatedType: input.relatedType ?? null,
		relatedId: input.relatedId ?? null,
	});

	// The in-app receipt is written before any delivery attempt, so a
	// disabled or failing outbound path still leaves the recipients' inboxes
	// holding the event.
	await writeInboxItems(ctx, input, payloadText);

	if (!ctx.config.allowOutboundNotifications) {
		await ctx.db
			.update(notifications)
			.set({
				status: "FAILED",
				attempts: 1,
				errorMessage:
					"Outbound notifications are disabled in this environment.",
				updatedAt: new Date(),
			})
			.where(eq(notifications.id, id));

		return { id, status: "FAILED" };
	}

	const push = await pushAlertsEnabled(ctx);
	if (!enabled && !push) {
		// Disabled configuration is not a failure: record the reason and stop.
		await ctx.db
			.update(notifications)
			.set({
				status: "FAILED",
				attempts: 1,
				errorMessage:
					"Telegram notifications are not enabled or not configured.",
				updatedAt: new Date(),
			})
			.where(eq(notifications.id, id));

		return { id, status: "FAILED" };
	}

	const reasons: string[] = [];
	let deliveredAny = false;

	if (enabled) {
		try {
			// Re-validate before fetching (N14): a row written before the
			// save-time guard, or edited directly, must not turn the backend
			// into an internal-network client. Redirects are never followed.
			const target = await assertSafeNotificationWebhookUrl(
				config?.webhookUrl ?? "",
				ctx.config.env === "production" ? "strict" : "permissive",
			);
			const response = await fetch(target, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: payloadText ?? JSON.stringify({ template: input.template, id }),
				redirect: "manual",
			});
			if (!response.ok) {
				throw new Error(`Telegram webhook responded ${response.status}`);
			}
			deliveredAny = true;
		} catch (error) {
			reasons.push(
				`webhook: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}

	if (push) {
		// The same message text the webhook carries, as the alert summary.
		const pushText = JSON.stringify({
			template: input.template,
			relatedType: input.relatedType ?? null,
			relatedId: input.relatedId ?? null,
			payload: payloadText ? JSON.parse(payloadText) : null,
		});
		const outcome = await deliverTelegramPush(
			ctx.db,
			pushText,
			input.recipient ?? null,
		);
		if (outcome.delivered) deliveredAny = true;
		reasons.push(...outcome.reasons);
	}

	if (deliveredAny) {
		// SENT with the failing targets still recorded: a partially delivered
		// broadcast is a success for the notification but not a silent one.
		await ctx.db
			.update(notifications)
			.set({
				status: "SENT",
				attempts: 1,
				sentAt: new Date(),
				...(reasons.length > 0 ? { errorMessage: reasons.join("; ") } : {}),
				updatedAt: new Date(),
			})
			.where(eq(notifications.id, id));

		return { id, status: "SENT" };
	}

	await ctx.db
		.update(notifications)
		.set({
			status: "FAILED",
			attempts: 1,
			errorMessage:
				reasons.join("; ") || "No delivery channel accepted the message.",
			updatedAt: new Date(),
		})
		.where(eq(notifications.id, id));

	return { id, status: "FAILED" };
}

/**
 * Fire a notification for a domain event without letting delivery problems
 * escape into the caller's committed transaction.
 */
export async function notify(
	ctx: ViewerContext,
	input: NotificationInput,
): Promise<void> {
	try {
		await dispatchNotification(ctx, input);
	} catch {
		// Notification records are best-effort; the domain change already committed.
	}
}
