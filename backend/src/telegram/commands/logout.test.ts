/**
 * Sign-out helper tests.
 *
 * `/logout` and the menu bot's confirmed sign-out action share this helper, so
 * its two outcomes must stay exact: an unlinked chat is told nothing changed,
 * and a linked chat is revoked with a confirmation that names the outcome.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import { telegramLinks, user as userTable } from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import type { BotContext } from "../bot-context";
import { signOut } from "./logout";

let testDb: TestDatabase;
let db: DatabaseHandle;

const TELEGRAM_ID = 51234;
const UNLINKED_TELEGRAM_ID = 51235;

function botContext(replies: string[], telegramId: number): BotContext {
	return {
		from: { id: telegramId },
		chat: { id: telegramId, type: "private" },
		reply: async (text: string) => {
			replies.push(text);
		},
	} as unknown as BotContext;
}

async function activeLinkCount(): Promise<number> {
	const rows = await db
		.select()
		.from(telegramLinks)
		.where(andEq());
	return rows.filter((row) => row.isActive).length;
}

function andEq() {
	return eq(telegramLinks.telegramUserId, String(TELEGRAM_ID));
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	await db.insert(userTable).values({
		id: "logout-user",
		name: "Logout User",
		email: "logout-user@mes.local",
		emailVerified: true,
		userCode: "U-LOGOUT",
		departmentId: TEST_DEPARTMENT_ID,
	});
	await db.insert(telegramLinks).values({
		id: crypto.randomUUID(),
		userId: "logout-user",
		telegramUserId: String(TELEGRAM_ID),
		telegramChatId: String(TELEGRAM_ID),
		isActive: true,
	});
});

afterAll(async () => {
	await testDb.close();
});

describe("signOut", () => {
	test("an unlinked chat is told nothing changed", async () => {
		const replies: string[] = [];
		await signOut(botContext(replies, UNLINKED_TELEGRAM_ID), db);
		expect(replies).toEqual(["You are not signed in on this bot."]);
	});

	test("a linked chat is revoked and told how to reconnect", async () => {
		const replies: string[] = [];
		await signOut(botContext(replies, TELEGRAM_ID), db);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("Signed out");
		expect(replies[0]).toContain("Logout User");
		expect(replies[0]).toContain("/link");
		expect(await activeLinkCount()).toBe(0);
	});
});