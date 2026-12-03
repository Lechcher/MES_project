/**
 * Private-chat message IDs for the Telegram cleanup command.
 *
 * The Bot API can delete messages only by ID, and the inbound bots do not keep
 * a message history. This in-memory tracker records just the IDs the current
 * process needs so `/clear` can delete the recent private-chat messages Telegram
 * allows a bot to delete. It never records message content, user data, or MES
 * domain state.
 *
 * Bounded by design: a busy or long-running chat must not grow the process's
 * memory without limit. It is not a durable store and is intentionally reset
 * when the process restarts.
 */

import type { Bot } from "grammy";
import type { BotContext } from "./bot-context";

/** Telegram's batched deletion limit. */
export const CHAT_HISTORY_DELETE_BATCH_SIZE = 100;

/** Retained IDs per private chat; older IDs are dropped FIFO. */
export const CHAT_HISTORY_MAX_TRACKED_IDS = 300;

/** Outgoing Bot API methods whose result carries a new message ID. */
const OUTGOING_SEND_METHODS = new Set([
	"sendAnimation",
	"sendAudio",
	"sendChecklist",
	"sendContact",
	"sendDice",
	"sendDocument",
	"sendLocation",
	"sendMediaGroup",
	"sendMessage",
	"sendPhoto",
	"sendPoll",
	"sendSticker",
	"sendVenue",
	"sendVideo",
	"sendVideoNote",
	"sendVoice",
]);

export interface IncomingMessageInput {
	chatId?: string | number | null;
	chatType?: string | null;
	messageId?: number | null;
}

export interface ApiResultInput {
	method: string;
	payload: unknown;
	result: unknown;
}

function normalizeChatId(chatId: string | number | null | undefined): string | null {
	if (typeof chatId === "number" && Number.isInteger(chatId) && chatId > 0) {
		return String(chatId);
	}
	if (typeof chatId === "string" && chatId !== "") {
		return chatId;
	}
	return null;
}

function messageIdFromResult(result: unknown): number | null {
	if (Array.isArray(result)) {
		for (const item of result) {
			const id = messageIdFromResult(item);
			if (id !== null) return id;
		}
		return null;
	}
	if (typeof result === "object" && result !== null) {
		const id = (result as { message_id?: unknown }).message_id;
		if (typeof id === "number" && Number.isInteger(id) && id > 0) {
			return id;
		}
		const nested = (result as { result?: unknown }).result;
		return messageIdFromResult(nested);
	}
	return null;
}

export class InMemoryChatHistoryTracker {
	private readonly idsByChat = new Map<string, number[]>();
	private readonly seenByChat = new Map<string, Set<number>>();
	private readonly privateChats = new Set<string>();

	constructor(
		private readonly maxTrackedIds: number = CHAT_HISTORY_MAX_TRACKED_IDS,
	) {}

	/** Record a private incoming message ID; non-private chats are ignored. */
	trackIncomingMessage(input: IncomingMessageInput): void {
		if (input.chatType !== "private") return;
		const chatId = normalizeChatId(input.chatId);
		if (!chatId) return;
		// The API result itself carries no chat type, so a private chat is
		// remembered only after a private update proves it. An unknown group
		// or channel is therefore never treated as private.
		this.privateChats.delete(chatId);
		this.privateChats.add(chatId);
		while (this.privateChats.size > this.maxTrackedIds) {
			const oldest = this.privateChats.values().next().value;
			if (oldest === undefined) break;
			this.privateChats.delete(oldest);
		}
		this.trackMessageId(chatId, input.messageId);
	}

	/** Record the message ID returned by an outgoing Bot API method. */
	trackApiResult(input: ApiResultInput): void {
		if (!OUTGOING_SEND_METHODS.has(input.method)) return;
		const payload =
			typeof input.payload === "object" && input.payload !== null
				? (input.payload as { chat_id?: unknown })
				: {};
		const chatId = normalizeChatId(payload.chat_id as string | number | null);
		if (!chatId || !this.privateChats.has(chatId)) return;
		this.trackMessageId(chatId, messageIdFromResult(input.result));
	}

	/** Remove and return all IDs tracked for one private chat. */
	drainChat(chatId: string | number): number[] {
		const key = normalizeChatId(chatId);
		if (!key) return [];
		const ids = this.idsByChat.get(key) ?? [];
		this.idsByChat.delete(key);
		this.seenByChat.delete(key);
		return ids;
	}

	/** Chunk message IDs into Telegram's at-most-100 deletion batches. */
	planDeleteBatches(
		ids: readonly number[],
		batchSize: number = CHAT_HISTORY_DELETE_BATCH_SIZE,
	): number[][] {
		if (batchSize <= 0) {
			throw new Error("Chat history batch size must be positive");
		}
		const batches: number[][] = [];
		for (let index = 0; index < ids.length; index += batchSize) {
			batches.push(ids.slice(index, index + batchSize));
		}
		return batches;
	}

	/** Drop every tracked ID; a test seam so suites start from empty state. */
	reset(): void {
		this.idsByChat.clear();
		this.seenByChat.clear();
		this.privateChats.clear();
	}

	private trackMessageId(
		chatId: string | null,
		messageId?: number | null,
	): void {
		if (!chatId) return;
		if (
			typeof messageId !== "number" ||
			!Number.isInteger(messageId) ||
			messageId <= 0
		) {
			return;
		}

		let ids = this.idsByChat.get(chatId);
		let seen = this.seenByChat.get(chatId);
		if (!ids || !seen) {
			ids = [];
			seen = new Set<number>();
			this.idsByChat.set(chatId, ids);
			this.seenByChat.set(chatId, seen);
		}
		if (seen.has(messageId)) return;

		ids.push(messageId);
		seen.add(messageId);
		while (ids.length > this.maxTrackedIds) {
			const dropped = ids.shift();
			if (dropped !== undefined) seen.delete(dropped);
		}
	}
}

/**
 * Track private incoming messages and bot replies for one bot instance.
 *
 * Installed before the guard so both bots share one definition: the incoming
 * message middleware runs first, then the Bot API transformer records the IDs
 * of replies sent afterward.
 */
export function installChatHistoryTracking(
	bot: Bot<BotContext>,
	tracker: InMemoryChatHistoryTracker = telegramChatHistory,
): void {
	bot.on("message", async (ctx, next) => {
		tracker.trackIncomingMessage({
			chatId: ctx.chat?.id ?? null,
			chatType: ctx.chat?.type ?? null,
			messageId: ctx.message?.message_id ?? null,
		});
		return next();
	});

	bot.api.config.use(async (prev, method, payload) => {
		const result = await prev(method, payload);
		tracker.trackApiResult({ method, payload, result });
		return result;
	});
}

/** The chat tracker shared by both inbound bots. */
export const telegramChatHistory = new InMemoryChatHistoryTracker();