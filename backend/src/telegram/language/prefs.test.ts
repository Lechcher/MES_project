/**
 * Language preference tests.
 *
 * Resolution order is the whole contract: a stored choice beats the client
 * hint (a Vietnamese-client chat that picked English stays English), the
 * client hint covers regional codes (`vi-VN`), and everything else is English.
 * Persistence is checked against the real table, because the pre-login
 * `/language` command depends on an unlinked chat's row surviving.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import { telegramLanguagePrefs } from "../../db/schema";
import { createTestDatabase, type TestDatabase } from "../../db/test-db";
import {
	getStoredLanguage,
	loadChatLanguage,
	resolveChatLanguage,
	setStoredLanguage,
} from "./prefs";

let testDb: TestDatabase;
let db: DatabaseHandle;

const TELEGRAM_ID = "lang-test-1";

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	await db.delete(telegramLanguagePrefs);
});

afterAll(async () => {
	await db.delete(telegramLanguagePrefs);
	await testDb.close();
});

describe("resolveChatLanguage", () => {
	test("a stored preference beats the client hint", () => {
		expect(resolveChatLanguage("en", "vi")).toBe("en");
		expect(resolveChatLanguage("vi", "en-US")).toBe("vi");
	});

	test("the client hint covers Vietnamese regional codes", () => {
		expect(resolveChatLanguage(null, "vi")).toBe("vi");
		expect(resolveChatLanguage(null, "vi-VN")).toBe("vi");
		expect(resolveChatLanguage(null, "vi_VN")).toBe("vi");
	});

	test("every other client language is English", () => {
		expect(resolveChatLanguage(null, "en")).toBe("en");
		expect(resolveChatLanguage(null, "en-GB")).toBe("en");
		expect(resolveChatLanguage(null, "ja")).toBe("en");
		expect(resolveChatLanguage(null, null)).toBe("en");
		expect(resolveChatLanguage(null, undefined)).toBe("en");
	});
});

describe("stored preference", () => {
	test("an unknown telegram id has none", async () => {
		expect(await getStoredLanguage(db, "never-set")).toBeNull();
	});

	test("a saved choice reads back and replaces the previous one", async () => {
		await setStoredLanguage(db, TELEGRAM_ID, "en");
		expect(await getStoredLanguage(db, TELEGRAM_ID)).toBe("en");
		await setStoredLanguage(db, TELEGRAM_ID, "vi");
		expect(await getStoredLanguage(db, TELEGRAM_ID)).toBe("vi");
		const rows = await db
			.select()
			.from(telegramLanguagePrefs)
			.where(eq(telegramLanguagePrefs.telegramUserId, TELEGRAM_ID));
		expect(rows).toHaveLength(1);
	});

	test("loadChatLanguage prefers the stored row over the client hint", async () => {
		await setStoredLanguage(db, TELEGRAM_ID, "en");
		expect(await loadChatLanguage(db, TELEGRAM_ID, "vi")).toBe("en");
	});

	test("loadChatLanguage falls back to the client hint without a row", async () => {
		await db
			.delete(telegramLanguagePrefs)
			.where(eq(telegramLanguagePrefs.telegramUserId, TELEGRAM_ID));
		expect(await loadChatLanguage(db, TELEGRAM_ID, "vi-VN")).toBe("vi");
		expect(await loadChatLanguage(db, TELEGRAM_ID, "de")).toBe("en");
	});

	test("an empty telegram id never reads the table", async () => {
		expect(await getStoredLanguage(db, "")).toBeNull();
	});
});