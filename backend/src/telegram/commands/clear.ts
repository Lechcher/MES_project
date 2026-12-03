/**
 * The shared private-chat cleanup command.
 *
 * `/clear` is deliberately tiny: it deletes the recent message IDs this process
 * tracked in the current private chat, through Telegram's batched deletion API.
 * It never touches the Telegram link, the MES session, domain data, or the AI
 * agent. It is registered before the authentication guard, so even an unlinked
 * chat can clean the login prompt surface.
 */

import type { Composer } from "grammy";
import type { BotContext } from "../bot-context";
import {
	type InMemoryChatHistoryTracker,
	telegramChatHistory,
} from "../chat-history";
import { t } from "../language";

/**
 * Delete tracked IDs in batches, degrading to one-at-a-time when a batch fails.
 *
 * Telegram skips missing IDs inside a batch, so a requested batch is counted
 * only after a successful call. One old or already-deleted message must not
 * abort the remaining cleanup.
 */
async function deleteTrackedMessages(
	ctx: BotContext,
	chatId: string,
	ids: readonly number[],
	tracker: InMemoryChatHistoryTracker,
): Promise<number> {
	let removed = 0;
	for (const batch of tracker.planDeleteBatches(ids)) {
		try {
			await ctx.api.deleteMessages(chatId, batch);
			removed += batch.length;
		} catch {
			for (const messageId of batch) {
				try {
					await ctx.api.deleteMessage(chatId, messageId);
					removed += 1;
				} catch {
					// The message is missing, too old, or already deleted. The
					// rest of the chat must still be cleaned.
				}
			}
		}
	}
	return removed;
}

/**
 * The `/clear` body: refuse a non-private chat, then delete the tracked IDs.
 *
 * Exported so the menu bot's `menu:run:clear` button runs this exact body —
 * one cleanup implementation, two entry points.
 */
export async function clearPrivateChat(
	ctx: BotContext,
	tracker: InMemoryChatHistoryTracker = telegramChatHistory,
): Promise<void> {
	if (ctx.chat?.type !== "private") {
		await ctx.reply(t(ctx.lang, "clear.privateOnly"));
		return;
	}

	const chatId = String(ctx.chat?.id ?? "");
	if (chatId === "") return;
	const trackedIds = tracker.drainChat(chatId);
	const removed = await deleteTrackedMessages(ctx, chatId, trackedIds, tracker);

	await ctx.reply(
		removed === 0
			? t(ctx.lang, "clear.none")
			: t(ctx.lang, "clear.removed", { count: removed }),
	);
}

/** Register `/clear` on one bot's composer. */
export function registerClearCommand(
	composer: Composer<BotContext>,
	tracker: InMemoryChatHistoryTracker = telegramChatHistory,
): void {
	composer.command("clear", async (ctx) => {
		await clearPrivateChat(ctx, tracker);
	});
}