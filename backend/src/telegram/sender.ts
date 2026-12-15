/**
 * Outbound Telegram delivery.
 *
 * The notification engine (best-effort, failure-isolated, never rolls back
 * the domain change) gains Telegram as a delivery target. The engine lives in
 * `domain/notifications.ts` and must not depend on the bot's runtime, so the
 * sender is registered here at bot start and stays `null` everywhere else —
 * tests register a recording sender, and an unstarted bot simply never
 * delivers (no throw, no silent success).
 */

import { and, eq } from "drizzle-orm";
import type { DatabaseHandle } from "../db";
import { telegramLinks } from "../db/schema";
import { t } from "./language";
import type { BotLanguage } from "./language";
import { getStoredLanguage } from "./language/prefs";

/** The one function the running bot provides: send text to a chat id. */
export type TelegramSender = (
	chatId: string,
	text: string,
) => Promise<unknown> | unknown;

let sender: TelegramSender | null = null;

/** Register the live sender (called by `startTelegramBot`). */
export function setTelegramSender(next: TelegramSender | null): void {
	sender = next;
}

/** True when a live sender can deliver right now. */
export function telegramSenderReady(): boolean {
	return sender !== null;
}

/**
 * The language one recipient's push wrapper is written in.
 *
 * The stored `/language` preference of that Telegram identity; an unread or
 * absent preference falls back to English, exactly like every other surface.
 */
async function pushWrapperLanguage(
	db: DatabaseHandle,
	telegramUserId: string,
): Promise<BotLanguage | undefined> {
	try {
		const stored = await getStoredLanguage(db, telegramUserId);
		return stored ?? undefined;
	} catch {
		return undefined;
	}
}

/**
 * Deliver one message to a specific recipient's linked Telegram chat.
 *
 * When `recipientUserId` is given, only that user's active links receive the
 * message — a notification never broadcasts to every linked chat. When
 * omitted, all active links receive it (legacy broadcast path, kept for
 * callers that intentionally fan out).
 *
 * The bot's global push-alert toggle decides whether this channel is
 * attempted at all; each active link gets the message. The wrapper around the
 * notification content is rendered in each recipient's own chosen language, so
 * one shared dispatch reaches a Vietnamese reader and an English reader in the
 * language each picked. Failures are reported per chat and never propagate —
 * the caller records the outcome on the notification row, exactly like the
 * webhook path.
 */
export async function deliverTelegramPush(
	db: DatabaseHandle,
	text: string,
	recipientUserId?: string | null,
): Promise<{ delivered: boolean; reasons: string[] }> {
	if (!sender) {
		return { delivered: false, reasons: ["Telegram push is not active."] };
	}

	const links = await db
		.select()
		.from(telegramLinks)
		.where(
			recipientUserId !== null && recipientUserId !== undefined
				? and(
						eq(telegramLinks.isActive, true),
						eq(telegramLinks.userId, recipientUserId),
				  )
				: eq(telegramLinks.isActive, true),
		);
	if (links.length === 0) {
		return {
			delivered: false,
			reasons: recipientUserId
				? ["No linked Telegram account for the recipient."]
				: ["No linked Telegram accounts."],
		};
	}

	const reasons: string[] = [];
	let delivered = false;
	for (const link of links) {
		// Private chats only (2026-12 audit N18): a link recorded from a
		// group chat must never receive personal pushes. In a private chat
		// the chat id is the user id; anything else is not private.
		if (link.telegramChatId !== link.telegramUserId) {
			reasons.push(
				`${link.telegramChatId}: skipped non-private linked chat.`,
			);
			continue;
		}
		try {
			const language = await pushWrapperLanguage(db, link.telegramUserId);
			await sender(
				link.telegramChatId,
				`${t(language, "push.header")}\n${text}`,
			);
			delivered = true;
		} catch (error) {
			reasons.push(
				`${link.telegramChatId}: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	}
	return { delivered, reasons };
}
