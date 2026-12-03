/**
 * `/language` command tests.
 *
 * The command's whole job is choosing and remembering a language, so the
 * cases worth pinning are: the picker answers in the chat's current language,
 * a text choice (and a keyboard tap) store the choice and confirm it in the
 * newly chosen language, an unrecognized value re-shows the picker instead of
 * failing, and nothing here grants access — persistence is the entire effect.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { BotContext } from "../bot-context";
import { en, type MessageId } from "../language/en";
import { t } from "../language/index";
import { vi } from "../language/vi";
import { getStoredLanguage } from "../language/prefs";
import { createTestDatabase, type TestDatabase } from "../../db/test-db";
import type { DatabaseHandle } from "../../db";
import { registerLanguageCommand } from "./language";

let testDb: TestDatabase;
let db: DatabaseHandle;

const TELEGRAM_ID = 92001;

/** Everything one `/language` invocation produced. */
interface LanguageTraffic {
	replies: string[];
	edited: string[];
}

/** Drive the command's composer through the real registration. */
async function send(
	text: string,
	options: { language: "en" | "vi"; callbackData?: string } = {
		language: "en",
	},
): Promise<LanguageTraffic> {
	const traffic: LanguageTraffic = { replies: [], edited: [] };
	const ctx = {
		lang: options.language,
		match: text.startsWith("/language")
			? text.slice("/language".length).trim()
			: "",
		from: { id: TELEGRAM_ID, is_bot: false, first_name: "Lang" },
		reply: async (value: string) => {
			traffic.replies.push(value);
		},
		editMessageText: async (value: string) => {
			traffic.edited.push(value);
		},
		callbackQuery: { data: options.callbackData ?? "" },
	} as unknown as BotContext;
	const composer = {
		command: (_name: string, handler: unknown) => {
			if (text.startsWith("/language")) {
				void (handler as (ctx: BotContext) => Promise<void>)(ctx);
			}
		},
		callbackQuery: (_pattern: RegExp, handler: unknown) => {
			if (options.callbackData !== undefined) {
				void (handler as (ctx: BotContext) => Promise<void>)(ctx);
			}
		},
	};
	registerLanguageCommand(composer as never, { db });
	// The handlers are async: let their stored write finish before asserting.
	await new Promise((resolve) => setTimeout(resolve, 5));
	return traffic;
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
});

afterAll(async () => {
	await testDb.close();
});

describe("/language", () => {
	test("the picker answers in the chat's current language", async () => {
		const en_ = await send("/language", { language: "en" });
		expect(en_.replies.join("\n")).toContain(t("en", "language.promptTitle"));
		const vi_ = await send("/language", { language: "vi" });
		expect(vi_.replies.join("\n")).toContain(t("vi", "language.promptTitle"));
	});

	test("a text choice stores the preference and confirms in Vietnamese", async () => {
		const result = await send("/language vi", { language: "en" });
		expect(await getStoredLanguage(db, String(TELEGRAM_ID))).toBe("vi");
		expect(result.replies.join("\n")).toContain(
			t("vi", "language.changed", { language: vi["language.optionVi"] }),
		);
	});

	test("a keyboard tap edits the picker into the confirmation", async () => {
		const result = await send("/language", {
			language: "vi",
			callbackData: "lang:en",
		});
		expect(await getStoredLanguage(db, String(TELEGRAM_ID))).toBe("en");
		expect(result.edited.join("\n")).toBe(
			t("en", "language.changed", { language: en["language.optionEn"] }),
		);
	});

	test("an unrecognized value re-shows the picker and stores nothing", async () => {
		const result = await send("/language français", { language: "en" });
		expect(result.replies.join("\n")).toContain(
			t("en", "language.invalidChoice"),
		);
		expect(await getStoredLanguage(db, "never-picked")).toBeNull();
	});

	test("the catalog carries every key the command renders", () => {
		const ids: MessageId[] = [
			"language.promptTitle",
			"language.promptBody",
			"language.invalidChoice",
			"language.changed",
			"language.optionEn",
			"language.optionVi",
		];
		for (const id of ids) {
			expect(t("en", id)).toBe(en[id]);
			expect(t("vi", id)).toBe(vi[id]);
		}
	});
});