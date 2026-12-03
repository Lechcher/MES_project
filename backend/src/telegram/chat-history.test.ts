/**
 * Private-chat tracker tests.
 *
 * The cleanup command is only as safe as this tracker: it must remember only
 * private-chat IDs, never duplicate them, never grow without bound, and hand
 * `/clear` deletion batches inside Telegram's 100-message API limit.
 */

import { describe, expect, test } from "bun:test";
import type { Bot } from "grammy";
import type { BotContext } from "./bot-context";
import {
	installChatHistoryTracking,
	InMemoryChatHistoryTracker,
} from "./chat-history";

describe("telegram chat-history tracker", () => {
	test("dedupes incoming and outgoing IDs per private chat", () => {
		const tracker = new InMemoryChatHistoryTracker();
		tracker.trackIncomingMessage({
			chatId: 100,
			chatType: "private",
			messageId: 1,
		});
		tracker.trackIncomingMessage({
			chatId: "100",
			chatType: "private",
			messageId: 1,
		});
		tracker.trackApiResult({
			method: "sendMessage",
			payload: { chat_id: "100" },
			result: { message_id: 42 },
		});
		expect(tracker.drainChat("100")).toEqual([1, 42]);
		expect(tracker.drainChat("100")).toEqual([]);
	});

	test("ignores non-private and invalid input without creating a chat", () => {
		const tracker = new InMemoryChatHistoryTracker();
		tracker.trackIncomingMessage({
			chatId: "group-1",
			chatType: "group",
			messageId: 7,
		});
		tracker.trackApiResult({
			method: "sendMessage",
			payload: { chat_id: "group-1" },
			result: { message_id: 8 },
		});
		tracker.trackIncomingMessage({
			chatId: "private-1",
			chatType: "private",
			messageId: 0,
		});
		tracker.trackApiResult({
			method: "editMessageText",
			payload: { chat_id: "private-2" },
			result: { message_id: 9 },
		});
		expect(tracker.drainChat("group-1")).toEqual([]);
		expect(tracker.drainChat("private-1")).toEqual([]);
		expect(tracker.drainChat("private-2")).toEqual([]);
	});

	test("keeps only the newest bounded IDs for a chat", () => {
		const tracker = new InMemoryChatHistoryTracker(2);
		tracker.trackIncomingMessage({
			chatId: "private-1",
			chatType: "private",
			messageId: 1,
		});
		tracker.trackIncomingMessage({
			chatId: "private-1",
			chatType: "private",
			messageId: 2,
		});
		tracker.trackIncomingMessage({
			chatId: "private-1",
			chatType: "private",
			messageId: 3,
		});
		expect(tracker.drainChat("private-1")).toEqual([2, 3]);
	});

	test("chunks deletion batches at Telegram's 100-message limit", () => {
		const tracker = new InMemoryChatHistoryTracker();
		expect(tracker.planDeleteBatches([])).toEqual([]);
		expect(tracker.planDeleteBatches([1, 2, 3], 2)).toEqual([[1, 2], [3]]);
		const many = Array.from({ length: 205 }, (_, index) => index + 1);
		const batches = tracker.planDeleteBatches(many);
		expect(batches).toHaveLength(3);
		expect(batches[0]).toHaveLength(100);
		expect(batches[1]).toHaveLength(100);
		expect(batches[2]).toHaveLength(5);
	});

	test("reset clears every tracked chat", () => {
		const tracker = new InMemoryChatHistoryTracker();
		tracker.trackIncomingMessage({
			chatId: "private-1",
			chatType: "private",
			messageId: 1,
		});
		tracker.trackIncomingMessage({
			chatId: "private-2",
			chatType: "private",
			messageId: 2,
		});
		tracker.reset();
		expect(tracker.drainChat("private-1")).toEqual([]);
		expect(tracker.drainChat("private-2")).toEqual([]);
	});
});

describe("telegram chat-history wiring", () => {
	test("installed tracking records incoming and tracked outgoing IDs", async () => {
		const tracker = new InMemoryChatHistoryTracker();
		const messageHandlers: Array<
			(
				ctx: {
					chat?: { id?: string | number | null; type?: string | null };
					message?: { message_id?: number | null };
				},
				next: () => Promise<void>,
			) => Promise<void>
		> = [];
		const apiMiddlewares: Array<
			(
				prev: () => Promise<unknown>,
				method: string,
				payload: unknown,
			) => Promise<unknown>
		> = [];
		const fakeBot = {
			on: (_update: "message", handler: (typeof messageHandlers)[number]) => {
				messageHandlers.push(handler);
			},
			api: {
				config: {
					use: (middleware: (typeof apiMiddlewares)[number]) => {
						apiMiddlewares.push(middleware);
					},
				},
			},
		};

		installChatHistoryTracking(fakeBot as unknown as Bot<BotContext>, tracker);
		expect(messageHandlers).toHaveLength(1);
		expect(apiMiddlewares).toHaveLength(1);

		await messageHandlers[0]?.(
			{
				chat: { id: "777", type: "private" },
				message: { message_id: 500 },
			},
			async () => {},
		);

		const outgoing = apiMiddlewares[0];
		const apiResult = await outgoing?.(
			async () => ({ ok: true, result: { message_id: 501 } }),
			"sendMessage",
			{ chat_id: "777" },
		);
		expect(apiResult).toEqual({ ok: true, result: { message_id: 501 } });
		expect(tracker.drainChat("777")).toEqual([500, 501]);
	});
});