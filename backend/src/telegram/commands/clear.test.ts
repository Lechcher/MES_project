/**
 * Cleanup command tests.
 *
 * The command's safety comes from two choices it must never silently lose: it
 * must refuse non-private chats, and it must not stop cleaning the remaining
 * tracked messages after Telegram refuses one batch or one message ID.
 */

import { describe, expect, test } from "bun:test";
import type { BotContext } from "../bot-context";
import { InMemoryChatHistoryTracker } from "../chat-history";
import { registerClearCommand } from "./clear";

interface ClearContext {
	ctx: BotContext;
	replies: string[];
	deletedBatches: number[][];
	deletedSingle: number[];
	deleteMessagesCalls: number;
}

function makeContext(options?: {
	private?: boolean;
	deleteMessages?: (ids: number[]) => Promise<true>;
	deleteMessage?: (id: number) => Promise<true>;
}): ClearContext {
	const replies: string[] = [];
	const deletedBatches: number[][] = [];
	const deletedSingle: number[] = [];
	let deleteMessagesCalls = 0;
	const ctx = {
		chat: { id: "42", type: options?.private === false ? "group" : "private" },
		reply: async (text: string) => {
			replies.push(text);
		},
		api: {
			deleteMessages: async (_chatId: string, ids: number[]) => {
				deleteMessagesCalls += 1;
				deletedBatches.push(ids);
				return (options?.deleteMessages ?? (async () => true as const))([
					...ids,
				]);
			},
			deleteMessage: async (_chatId: string, messageId: number) => {
				deletedSingle.push(messageId);
				return (options?.deleteMessage ?? (async () => true as const))(
					messageId,
				);
			},
		},
	} as unknown as BotContext;
	return {
		ctx,
		replies,
		deletedBatches,
		deletedSingle,
		get deleteMessagesCalls() {
			return deleteMessagesCalls;
		},
	};
}

function trackerWith(tracker: InMemoryChatHistoryTracker, ids: number[]): void {
	for (const id of ids) {
		tracker.trackIncomingMessage({
			chatId: "42",
			chatType: "private",
			messageId: id,
		});
	}
}

async function runClear(ctx: BotContext, tracker: InMemoryChatHistoryTracker) {
	const commands = new Map<string, (ctx: BotContext) => Promise<void>>();
	registerClearCommand(
		{
			command: (name: string, handler: (ctx: BotContext) => Promise<void>) => {
				commands.set(name, handler);
			},
		} as never,
		tracker,
	);
	await commands.get("clear")?.(ctx);
}

describe("/clear", () => {
	test("removes tracked messages in one batch", async () => {
		const tracker = new InMemoryChatHistoryTracker();
		trackerWith(tracker, [1, 2]);
		const test = makeContext();
		await runClear(test.ctx, tracker);
		expect(test.deletedBatches).toEqual([[1, 2]]);
		expect(test.deletedSingle).toEqual([]);
		expect(test.replies).toHaveLength(1);
		expect(test.replies[0]).toContain("removed 2");
		expect(tracker.drainChat("42")).toEqual([]);
	});

	test("falls back to single deletion when a batch fails", async () => {
		const tracker = new InMemoryChatHistoryTracker();
		trackerWith(tracker, [3, 4]);
		const test = makeContext({
			deleteMessages: async () => {
				throw new Error("Bad Request: message too old");
			},
			deleteMessage: async (id) => (id === 3 ? true : Promise.reject(new Error("gone"))),
		});
		await runClear(test.ctx, tracker);
		expect(test.deletedBatches).toEqual([[3, 4]]);
		expect(test.deletedSingle).toEqual([3, 4]);
		expect(test.replies[0]).toContain("removed 1");
	});

	test("refuses non-private chats without deleting anything", async () => {
		const tracker = new InMemoryChatHistoryTracker();
		trackerWith(tracker, [5]);
		const test = makeContext({ private: false });
		await runClear(test.ctx, tracker);
		expect(test.deletedBatches).toEqual([]);
		expect(test.deletedSingle).toEqual([]);
		expect(test.replies[0]).toContain("private chat");
	});

	test("reports honestly when nothing can be deleted", async () => {
		const tracker = new InMemoryChatHistoryTracker();
		const test = makeContext();
		await runClear(test.ctx, tracker);
		expect(test.deletedBatches).toEqual([]);
		expect(test.replies[0]).toContain("no messages this bot is allowed");
	});
});