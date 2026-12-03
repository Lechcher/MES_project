/**
 * Language middleware tests.
 *
 * The middleware is the one seam that decides the language before every other
 * surface runs, so the cases worth pinning are the ones a broken chain loses
 * silently: the stored preference, the client-hint fallback, and a failed
 * read degrading to English instead of dropping the update.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import { telegramLanguagePrefs } from "../../db/schema";
import { createTestDatabase, type TestDatabase } from "../../db/test-db";
import type { BotContext } from "../bot-context";
import { languageMiddleware } from "./middleware";
import { setStoredLanguage } from "./prefs";

let testDb: TestDatabase;
let db: DatabaseHandle;

const TELEGRAM_ID = 91001;

function fakeContext(overrides: {
	id?: number;
	languageCode?: string;
}): BotContext {
	return {
		from: {
			id: overrides.id ?? TELEGRAM_ID,
			is_bot: false,
			first_name: "Lang",
			...(overrides.languageCode !== undefined
				? { language_code: overrides.languageCode }
				: {}),
		},
	} as unknown as BotContext;
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	await db.delete(telegramLanguagePrefs);
});

afterAll(async () => {
	await db.delete(telegramLanguagePrefs);
	await testDb.close();
});

describe("languageMiddleware", () => {
	test("the stored preference is resolved onto the context", async () => {
		await setStoredLanguage(db, String(TELEGRAM_ID), "vi");
		const ctx = fakeContext({ languageCode: "en" });
		let continued = false;
		await languageMiddleware({ db })(ctx, async () => {
			continued = true;
		});
		expect(continued).toBe(true);
		expect(ctx.lang).toBe("vi");
	});

	test("the client language codes the chat without a preference", async () => {
		await db
			.delete(telegramLanguagePrefs)
			.where(eq(telegramLanguagePrefs.telegramUserId, String(TELEGRAM_ID)));
		const ctx = fakeContext({ languageCode: "vi-VN" });
		await languageMiddleware({ db })(ctx, async () => {});
		expect(ctx.lang).toBe("vi");
	});

	test("a failed read keeps the chain in English", async () => {
		const brokenDb = {
			select: () => {
				throw new Error("database unavailable");
			},
		} as unknown as DatabaseHandle;
		const ctx = fakeContext({ languageCode: "vi" });
		let continued = false;
		await languageMiddleware({ db: brokenDb })(ctx, async () => {
			continued = true;
		});
		expect(continued).toBe(true);
		expect(ctx.lang).toBe("en");
	});
});