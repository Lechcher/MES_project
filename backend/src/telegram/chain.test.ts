/**
 * Middleware chain tests, one suite per bot.
 *
 * The failure this file exists for: the pre-login `/login` text handler was
 * registered before the authentication guard and the command surface, and it
 * returned without calling `next()` for every message that was not `/login`.
 * In grammY a middleware that does not call `next()` terminates the chain, so
 * every text message — `/ask`, `/tickets`, plain text, everything except the
 * three commands registered before it — was silently dropped: no reply at all.
 * The per-command tests stub the composer, so they cannot see registration
 * order. These tests drive the real chains through `configureMenuBot` and
 * `configureAiBot`: a real grammY `Bot`, a real (temporary) database, a real
 * update object, and a captured `sendMessage` — a reply, or the defect
 * returns.
 *
 * The updates carry the `bot_command` entity Telegram itself sends, because
 * grammY's `command()` matcher requires it (`Context.has.command` reads
 * `msg.entities`): an update without it matches no command and tests nothing.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Bot } from "grammy";
import { eq } from "drizzle-orm";
import type { AppConfig } from "../config";
import { loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import type { RoleCode } from "../db/enums";
import {
	roles,
	tasks,
	telegramLinks,
	user as userTable,
	userRoles,
} from "../db/schema";
import {
	createTestDatabase,
	insertRoleWithDefaultGrants,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../db/test-db";
import type { BotContext } from "./bot-context";
import { telegramChatHistory } from "./chat-history";
import { setStoredLanguage } from "./language/prefs";
import {
	type BotDependencies,
	configureAiBot,
	configureMenuBot,
} from "./bot";

let testDb: TestDatabase;
let db: DatabaseHandle;
let config: AppConfig;

/** The Telegram identity linked to the seeded MES account. */
const LINKED_TELEGRAM_ID = 71001;
/** A Telegram identity with no link. */
const UNLINKED_TELEGRAM_ID = 71002;
/** A Telegram identity linked to an account holding the management roles. */
const TECH_TELEGRAM_ID = 71003;
/** A Telegram identity whose management role is granted mid-test. */
const ROLE_CHANGE_TELEGRAM_ID = 71004;
/** Telegram identities used only by the sign-out confirmation tests. */
const LOGOUT_SLASH_TELEGRAM_ID = 71005;
const LOGOUT_MENU_TELEGRAM_ID = 71006;
const LOGOUT_LEGACY_TELEGRAM_ID = 71007;
/** A Telegram identity used only by the language tests. */
const LANG_TEXT_ID = 71010;

/** Everything the chain sent back through the Bot API, captured. */
interface BotEdit {
	text: string;
	markup: unknown;
}

interface BotDeletion {
	method: "deleteMessages" | "deleteMessage";
	chatId: unknown;
	messageIds?: number[];
	messageId?: unknown;
}

interface BotTraffic {
	texts: string[];
	/** The `reply_markup` of each message, for keyboard assertions. */
	markups: unknown[];
	/** Navigation edits, kept separate from feature replies. */
	edits: BotEdit[];
	/** History-deletion calls, kept separate from ordinary replies. */
	deletions: BotDeletion[];
	/** Every `answerCallbackQuery` payload, for acknowledgement assertions. */
	acknowledgements: Array<{ text?: string; show_alert?: boolean }>;
}

/** The one reply-able seam: capture every Bot API call the chain produces. */
async function drive(
	bot: Bot<BotContext>,
	update: Record<string, unknown>,
	options: { editError?: Error } = {},
): Promise<BotTraffic> {
	const traffic: BotTraffic = {
		texts: [],
		markups: [],
		edits: [],
		deletions: [],
		acknowledgements: [],
	};
	bot.api.config.use(async (_prev, method, payload) => {
		if (method === "sendMessage") {
			traffic.texts.push(String((payload as { text?: string }).text ?? ""));
			traffic.markups.push((payload as { reply_markup?: unknown }).reply_markup);
		}
		if (method === "deleteMessages") {
			const deletePayload = payload as {
				chat_id?: unknown;
				message_ids?: number[];
			};
			traffic.deletions.push({
				method: "deleteMessages",
				chatId: deletePayload.chat_id,
				messageIds: deletePayload.message_ids,
			});
		}
		if (method === "deleteMessage") {
			const deletePayload = payload as {
				chat_id?: unknown;
				message_id?: unknown;
			};
			traffic.deletions.push({
				method: "deleteMessage",
				chatId: deletePayload.chat_id,
				messageId: deletePayload.message_id,
			});
		}
		if (method === "editMessageText") {
			traffic.edits.push({
				text: String((payload as { text?: string }).text ?? ""),
				markup: (payload as { reply_markup?: unknown }).reply_markup,
			});
			if (options.editError) throw options.editError;
		}
		if (method === "answerCallbackQuery") {
			traffic.acknowledgements.push(
				payload as { text?: string; show_alert?: boolean },
			);
		}
		return { ok: true, result: {} } as never;
	});
	await bot.handleUpdate({ update_id: 1, ...update } as never);
	return traffic;
}

/** Build the message update Telegram sends, entity included. */
function messageUpdate(
	text: string,
	telegramId: number,
	languageCode?: string,
): Record<string, unknown> {
	const commandWord = text.startsWith("/")
		? text.slice(1).split(" ")[0]
		: null;
	const message: Record<string, unknown> = {
		message_id: 1,
		date: Math.floor(Date.now() / 1000),
		chat: { id: telegramId, type: "private" },
		from: {
			id: telegramId,
			is_bot: false,
			first_name: "Chain",
			...(languageCode !== undefined ? { language_code: languageCode } : {}),
		},
		text,
	};
	if (commandWord !== null) {
		message.entities = [
			{ type: "bot_command", offset: 0, length: commandWord.length + 1 },
		];
	}
	return { message };
}

/** Build a non-private chat update from a known private Telegram identity. */
function nonPrivateMessageUpdate(
	text: string,
	telegramId: number,
): Record<string, unknown> {
	const update = messageUpdate(text, telegramId) as { message: Record<string, unknown> };
	update.message.chat = { id: "555001", type: "group" };
	return update;
}

async function ask(
	bot: Bot<BotContext>,
	text: string,
	telegramId: number,
	languageCode?: string,
): Promise<string[]> {
	return (await drive(bot, messageUpdate(text, telegramId, languageCode)))
		.texts;
}

function callbackData(markup: unknown): string[] {
	return (
		(markup as { inline_keyboard?: Array<Array<{ callback_data?: string }>> })
			.inline_keyboard ?? []
	)
		.flat()
		.map((button) => button.callback_data ?? "");
}

/** A menu button tap, as Telegram delivers it. */
function callbackUpdate(
	data: string,
	telegramId: number,
): Record<string, unknown> {
	return {
		callback_query: {
			id: "cbq-1",
			from: { id: telegramId, is_bot: false, first_name: "Chain" },
			chat_instance: "test-chat-instance",
			data,
			message: {
				message_id: 1,
				date: Math.floor(Date.now() / 1000),
				chat: { id: telegramId, type: "private" },
				text: "menu",
			},
		},
	};
}

type Configure = (bot: Bot<BotContext>, deps: BotDependencies) => void;

/** A bot mounted exactly as the service mounts it, minus the polling. */
function configuredBot(configure: Configure): Bot<BotContext> {
	const bot = new Bot<BotContext>("test-token", {
		botInfo: {
			id: 1,
			is_bot: true,
			username: "test_bot",
			first_name: "Test",
			can_join_groups: true,
			can_read_all_group_messages: false,
			supports_inline_queries: false,
			can_connect_to_business: false,
			has_main_web_app: false,
			has_topics_enabled: false,
			allows_users_to_create_topics: false,
			can_manage_bots: false,
			supports_join_request_queries: false,
		},
	});
	configure(bot, { db, config });
	return bot;
}

const menuBot = () => configuredBot(configureMenuBot);
const aiBot = () => configuredBot(configureAiBot);

async function seedLinkedUser(
	id: string,
	options: {
		telegramId?: number;
		roleCodes?: readonly RoleCode[];
		userCode?: string;
	} = {},
) {
	const telegramId = options.telegramId ?? LINKED_TELEGRAM_ID;
	await db.insert(userTable).values({
		id,
		name: id === "chain-tech" ? "Chain Tech" : "Chain User",
		email: `${id}@mes.local`,
		emailVerified: true,
		departmentId: TEST_DEPARTMENT_ID,
		userCode: options.userCode ?? (id === "chain-user" ? "U-CHAIN" : `U-${id}`),
	});
	// The migrations define the codes but not the role rows; suites seed the
	// ones their viewer needs — with their documented default grants, since
	// authorization reads the permission matrix — exactly like the feature
	// and domain suites.
	for (const code of options.roleCodes ?? []) {
		const existing = (
			await db.select().from(roles).where(eq(roles.code, code)).limit(1)
		)[0];
		const roleId = existing?.id ?? (await insertRoleWithDefaultGrants(db, code));
		await db.insert(userRoles).values({
			id: crypto.randomUUID(),
			userId: id,
			roleId,
		});
	}
	await db.insert(telegramLinks).values({
		id: crypto.randomUUID(),
		userId: id,
		telegramUserId: String(telegramId),
		telegramChatId: String(telegramId),
		isActive: true,
	});
}

async function linkIsActive(telegramId: number): Promise<boolean> {
	const rows = await db
		.select()
		.from(telegramLinks)
		.where(eq(telegramLinks.telegramUserId, String(telegramId)));
	return rows.some((row) => row.isActive);
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
		TELEGRAM_BOT_ENABLED: "true",
		TELEGRAM_AI_MONTHLY_QUOTA: "5",
	});
	await seedLinkedUser("chain-user");
	await seedLinkedUser("chain-tech", {
		telegramId: TECH_TELEGRAM_ID,
		roleCodes: ["TECH_LEAD"],
		userCode: "U-TECH",
	});
});

afterAll(async () => {
	await testDb.close();
});

describe("menu bot: the authentication guard sits on the chain", () => {
	test("an unlinked chat asking a question gets the login prompt, not silence", async () => {
		const replies = await ask(menuBot(), "/ask any overdue tickets?", UNLINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/link");
	});

	test("a message the login handler does not handle still reaches the chain", async () => {
		const replies = await ask(menuBot(), "just chatting", UNLINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/link");
	});

	test("a linked chat's plain text gets the fallback reply", async () => {
		const replies = await ask(menuBot(), "just chatting", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/help");
	});

	test("an unknown command gets exactly one reply", async () => {
		const replies = await ask(menuBot(), "/nope", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("Unknown command");
	});
});

describe("clear command: pre-guard, both bots", () => {
	test("/clear is reachable before login on the menu bot", async () => {
		telegramChatHistory.reset();
		const traffic = await drive(
			menuBot(),
			messageUpdate("/clear", UNLINKED_TELEGRAM_ID),
		);
		expect(traffic.deletions).toHaveLength(1);
		expect(traffic.deletions[0].method).toBe("deleteMessages");
		expect(traffic.deletions[0].messageIds).toEqual([1]);
		expect(traffic.texts).toHaveLength(1);
		expect(traffic.texts[0]).toContain("removed 1");
		expect(traffic.texts[0]).not.toContain("/link");
	});

	test("/clear is reachable before login on the AI chat bot", async () => {
		telegramChatHistory.reset();
		const traffic = await drive(
			aiBot(),
			messageUpdate("/clear", UNLINKED_TELEGRAM_ID),
		);
		expect(traffic.deletions).toHaveLength(1);
		expect(traffic.deletions[0].method).toBe("deleteMessages");
		expect(traffic.deletions[0].messageIds).toEqual([1]);
		expect(traffic.texts).toHaveLength(1);
		expect(traffic.texts[0]).toContain("removed 1");
	});

	test("/clear refuses a non-private chat and calls no deletion", async () => {
		telegramChatHistory.reset();
		const traffic = await drive(
			menuBot(),
			nonPrivateMessageUpdate("/clear", LINKED_TELEGRAM_ID),
		);
		expect(traffic.deletions).toHaveLength(0);
		expect(traffic.texts).toHaveLength(1);
		expect(traffic.texts[0]).toContain("private chat");
	});

	test("/clear keeps the shared bot link active", async () => {
		telegramChatHistory.reset();
		const traffic = await drive(
			menuBot(),
			messageUpdate("/clear", LINKED_TELEGRAM_ID),
		);
		expect(traffic.deletions).toHaveLength(1);
		expect(await linkIsActive(LINKED_TELEGRAM_ID)).toBe(true);

		const profile = await ask(menuBot(), "/profile", LINKED_TELEGRAM_ID);
		expect(profile.join("\n")).toContain("U-CHAIN");
	});
});

describe("language command: pre-guard, both bots", () => {
	/** A Telegram identity used only by the language tests. */
	const LANG_TAP_ID = 71011;

	test("an unlinked chat picks Vietnamese and every later reply follows", async () => {
		const bot = menuBot();
		const picked = await drive(
			bot,
			messageUpdate("/language vi", LANG_TEXT_ID),
		);
		expect(picked.texts.join("\n")).toContain("Đã đặt ngôn ngữ: Tiếng Việt");

		// The picker itself is now Vietnamese: the stored choice leads.
		const picker = await drive(
			bot,
			messageUpdate("/language", LANG_TEXT_ID),
		);
		expect(picker.texts.join("\n")).toContain("Chọn ngôn ngữ cho bot");

		// Re-picking replaces the choice, and confirms in the new one.
		const back = await drive(
			bot,
			messageUpdate("/language en", LANG_TEXT_ID),
		);
		expect(back.texts.join("\n")).toContain("Language set to English");
	});

	test("the picker keyboard carries both language callbacks", async () => {
		const traffic = await drive(
			menuBot(),
			messageUpdate("/language", UNLINKED_TELEGRAM_ID),
		);
		expect(callbackData(traffic.markups[0])).toEqual(["lang:en", "lang:vi"]);
	});

	test("a keyboard tap stores the choice and edits the picker into the confirmation", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("lang:vi", LANG_TAP_ID),
		);
		expect(traffic.texts).toHaveLength(0);
		expect(traffic.edits).toHaveLength(1);
		expect(traffic.edits[0].text).toContain("Đã đặt ngôn ngữ: Tiếng Việt");

		const follows = await drive(
			menuBot(),
			messageUpdate("/language", LANG_TAP_ID),
		);
		expect(follows.texts.join("\n")).toContain("Chọn ngôn ngữ cho bot");
	});

	test("the AI chat bot serves the same command", async () => {
		const picked = await ask(aiBot(), "/language vi", 71013);
		expect(picked.join("\n")).toContain("Đã đặt ngôn ngữ: Tiếng Việt");
		const picker = await ask(aiBot(), "/language", 71013);
		expect(picker.join("\n")).toContain("Chọn ngôn ngữ cho bot");
	});

	test("an unrecognized choice re-shows the picker and stores nothing", async () => {
		const traffic = await drive(
			menuBot(),
			messageUpdate("/language leet", 71012),
		);
		expect(traffic.texts.join("\n")).toContain("Choose a language:");
		expect(traffic.texts.join("\n")).toContain("/language en");
		const picker = await drive(
			menuBot(),
			messageUpdate("/language", 71012),
		);
		expect(picker.texts.join("\n")).toContain("Pick the language");
	});
});

describe("Vietnamese surfaces: one command per surface, both bots", () => {
	// No stored preference here: the client language codes the chat, so these
	// asserts exercise the client-hint half of the resolution ladder.

	test("the unlinked menu bot answers in Vietnamese", async () => {
		const replies = await ask(menuBot(), "/help", UNLINKED_TELEGRAM_ID, "vi");
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("Đăng nhập để dùng bot này");
		expect(replies[0]).toContain("/link LINK-XXXX");
		// The guard's refusal, not the English prompt.
		expect(replies[0]).not.toContain("Sign in to use this bot");
	});

	test("the menu bot's command replies and fallbacks are Vietnamese", async () => {
		const tickets = await ask(menuBot(), "/tickets", TECH_TELEGRAM_ID, "vi");
		expect(tickets.join("\n")).toContain("Không có ticket nào khớp.");

		const unknown = await ask(menuBot(), "/nope", LINKED_TELEGRAM_ID, "vi");
		expect(unknown[0]).toContain("Lệnh không xác định");

		const plain = await ask(
			menuBot(),
			"xin chào",
			LINKED_TELEGRAM_ID,
			"vi",
		);
		expect(plain[0]).toContain("Gửi /help để xem menu");
	});

	test("the menu bot's guided ticket flow is Vietnamese", async () => {
		const bot = menuBot();
		const started = await drive(
			bot,
			messageUpdate("/newticket", TECH_TELEGRAM_ID, "vi"),
		);
		expect(started.texts.join("\n")).toContain("Ticket mới. Gửi tiêu đề");

		const title = await ask(bot, "Sửa máy bơm", TECH_TELEGRAM_ID, "vi");
		expect(title.join("\n")).toContain("Loại?");

		const cancelled = await ask(bot, "/cancel", TECH_TELEGRAM_ID, "vi");
		expect(cancelled.join("\n")).toContain("Đã huỷ tạo ticket");
	});

	test("the AI chat bot's help, hint, and redirect are Vietnamese", async () => {
		const help = await ask(aiBot(), "/help", UNLINKED_TELEGRAM_ID, "vi");
		expect(help[0]).toContain("Đăng nhập để dùng bot này");

		const bare = await ask(aiBot(), "/ask", LINKED_TELEGRAM_ID, "vi");
		expect(bare[0]).toContain("trợ lý tìm kiếm MES");

		const redirect = await ask(aiBot(), "/tickets", LINKED_TELEGRAM_ID, "vi");
		expect(redirect[0]).toContain("bot menu MES");
	});

	test("the menu bot's AI redirect is Vietnamese", async () => {
		const replies = await ask(menuBot(), "/ask", LINKED_TELEGRAM_ID, "vi");
		expect(replies[0]).toContain("bot chat AI");
	});

	test("a stored English choice beats a Vietnamese client", async () => {
		await setStoredLanguage(db, String(LANG_TEXT_ID), "en");
		const replies = await ask(menuBot(), "/help", LANG_TEXT_ID, "vi");
		expect(replies[0]).toContain("Sign in to use this bot");
	});
});

describe("menu bot: the command surface is mounted behind the guard", () => {
	test("/dashboard answers a linked chat", async () => {
		const replies = await ask(menuBot(), "/dashboard", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("Chain User");
	});

	test("/dashboard refuses an unlinked chat with the login prompt", async () => {
		const replies = await ask(menuBot(), "/dashboard", UNLINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/link");
	});

	test("/profile answers a linked chat", async () => {
		const replies = await ask(menuBot(), "/profile", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("U-CHAIN");
	});

	test("/profile refuses an unlinked chat with the login prompt", async () => {
		const replies = await ask(menuBot(), "/profile", UNLINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/link");
	});

	test("/help answers an unlinked chat with the login instructions", async () => {
		const replies = await ask(menuBot(), "/help", UNLINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/link");
	});

	test("/help answers a linked chat with the signed-in menu", async () => {
		const replies = await ask(menuBot(), "/help", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/dashboard");
		expect(replies[0]).toContain("/profile");
	});
});

describe("menu bot: the inline keyboard", () => {
	test("/help attaches a keyboard with the viewer's buttons", async () => {
		const traffic = await drive(menuBot(), messageUpdate("/help", LINKED_TELEGRAM_ID));
		expect(traffic.texts).toHaveLength(1);
		const actions = callbackData(traffic.markups[0]);
		expect(actions).toContain("menu:open:dashboard");
		expect(actions).toContain("menu:open:profile");
		// The seeded viewer has no management or ticket-creator role, so the
		// gated buttons are hidden rather than refused on tap.
		expect(actions).not.toContain("menu:open:newticket");
		expect(actions).not.toContain("menu:open:audit");
		expect(actions).not.toContain("menu:open:status");
	});

	test("main-menu navigation edits panels in place without running a feature", async () => {
		const bot = menuBot();
		const opened = await drive(
			bot,
			callbackUpdate("menu:open:profile", LINKED_TELEGRAM_ID),
		);
		expect(opened.texts).toHaveLength(0);
		expect(opened.edits).toHaveLength(1);
		expect(opened.edits[0].text).toContain("Profile");
		expect(callbackData(opened.edits[0].markup)).toEqual([
			"menu:run:profile",
			"menu:main",
		]);
		expect(opened.acknowledgements).toHaveLength(1);

		const main = await drive(bot, callbackUpdate("menu:main", LINKED_TELEGRAM_ID));
		expect(main.texts).toHaveLength(0);
		expect(main.edits).toHaveLength(1);
		expect(main.edits[0].text).toContain("MES menu bot");
		expect(callbackData(main.edits[0].markup)).toContain("menu:open:profile");
		expect(main.acknowledgements).toHaveLength(1);
	});

	test("a legacy flat-menu callback opens its submenu instead of executing", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:profile", LINKED_TELEGRAM_ID),
		);
		expect(traffic.texts).toHaveLength(0);
		expect(traffic.edits).toHaveLength(1);
		expect(traffic.edits[0].text).toContain("Profile");
		expect(traffic.acknowledgements).toHaveLength(1);
	});

	test("an unknown callback is one harmless alert with no edit or feature reply", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:open:unknown", LINKED_TELEGRAM_ID),
		);
		expect(traffic.texts).toHaveLength(0);
		expect(traffic.edits).toHaveLength(0);
		expect(traffic.acknowledgements).toHaveLength(1);
		expect(traffic.acknowledgements[0].show_alert).toBe(true);
		expect(traffic.acknowledgements[0].text).toContain("not available");
	});

	test("a not-modified edit is an acknowledged idempotent no-op", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:open:profile", LINKED_TELEGRAM_ID),
			{ editError: new Error("Bad Request: message is not modified") },
		);
		expect(traffic.texts).toHaveLength(0);
		expect(traffic.edits).toHaveLength(1);
		expect(traffic.acknowledgements).toHaveLength(1);
	});

	test("a button tap produces the same reply as the slash command", async () => {
		const slash = await ask(menuBot(), "/profile", LINKED_TELEGRAM_ID);
		const tapped = await drive(
			menuBot(),
			callbackUpdate("menu:run:profile", LINKED_TELEGRAM_ID),
		);
		expect(tapped.texts).toEqual(slash);
		expect(tapped.acknowledgements).toHaveLength(1);
	});

	test("the main keyboard offers /clear and /language as direct buttons", async () => {
		const traffic = await drive(
			menuBot(),
			messageUpdate("/help", LINKED_TELEGRAM_ID),
		);
		const actions = callbackData(traffic.markups[0]);
		expect(actions).toContain("menu:run:clear");
		expect(actions).toContain("menu:run:language");
		// Sign out stays a panel: a destructive entry never runs on one tap.
		expect(actions).toContain("menu:open:logout");
	});

	test("the clear button deletes tracked messages like the command", async () => {
		telegramChatHistory.reset();
		// A prior message in the chat is what the tracker knows about.
		await ask(menuBot(), "/profile", LINKED_TELEGRAM_ID);
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:run:clear", LINKED_TELEGRAM_ID),
		);
		expect(traffic.deletions).toHaveLength(1);
		expect(traffic.deletions[0].method).toBe("deleteMessages");
		expect(traffic.texts.join("\n")).toContain("Cleared this chat");
		expect(traffic.acknowledgements).toHaveLength(1);
		// Cleanup never signs the viewer out.
		expect(await linkIsActive(LINKED_TELEGRAM_ID)).toBe(true);
	});

	test("the language button opens the picker", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:run:language", LINKED_TELEGRAM_ID),
		);
		expect(traffic.texts.join("\n")).toContain("Choose the bot language");
		expect(callbackData(traffic.markups[0])).toEqual(["lang:en", "lang:vi"]);
		expect(traffic.acknowledgements).toHaveLength(1);
	});

	test("a restricted panel callback is refused without rendering or reading", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:open:status", LINKED_TELEGRAM_ID),
		);
		expect(traffic.texts).toHaveLength(0);
		expect(traffic.edits).toHaveLength(0);
		expect(traffic.acknowledgements).toHaveLength(1);
		expect(traffic.acknowledgements[0].show_alert).toBe(true);
		expect(traffic.acknowledgements[0].text).toContain("You do not have access");
	});

	test("a manually crafted restricted action is refused before its helper runs", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:run:audit", LINKED_TELEGRAM_ID),
		);
		expect(traffic.texts).toHaveLength(0);
		expect(traffic.edits).toHaveLength(0);
		expect(traffic.acknowledgements).toHaveLength(1);
		expect(traffic.acknowledgements[0].show_alert).toBe(true);
		expect(traffic.acknowledgements[0].text).toContain("You do not have access");
	});

	test("an old keyboard is re-authorized against current permissions", async () => {
		await seedLinkedUser("chain-role-change", {
			telegramId: ROLE_CHANGE_TELEGRAM_ID,
			userCode: "U-ROLE",
		});
		const denied = await drive(
			menuBot(),
			callbackUpdate("menu:run:audit", ROLE_CHANGE_TELEGRAM_ID),
		);
		expect(denied.texts).toHaveLength(0);
		expect(denied.acknowledgements[0].show_alert).toBe(true);

		const [role] = await db
			.select()
			.from(roles)
			.where(eq(roles.code, "TECH_LEAD"))
			.limit(1);
		await db.insert(userRoles).values({
			id: crypto.randomUUID(),
			userId: "chain-role-change",
			roleId: role.id,
		});
		const allowed = await drive(
			menuBot(),
			callbackUpdate("menu:run:audit", ROLE_CHANGE_TELEGRAM_ID),
		);
		expect(allowed.texts.join("\n")).toContain("No audit entries recorded yet.");
		expect(allowed.edits).toHaveLength(0);
		expect(allowed.acknowledgements).toHaveLength(1);
		expect(allowed.acknowledgements[0].show_alert).toBeUndefined();

		await db
			.delete(userRoles)
			.where(eq(userRoles.userId, "chain-role-change"));
		const revoked = await drive(
			menuBot(),
			callbackUpdate("menu:run:audit", ROLE_CHANGE_TELEGRAM_ID),
		);
		expect(revoked.texts).toHaveLength(0);
		expect(revoked.edits).toHaveLength(0);
		expect(revoked.acknowledgements[0].show_alert).toBe(true);
	});

	test("an unlinked tap is refused with an alert, and nothing runs", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:profile", UNLINKED_TELEGRAM_ID),
		);
		expect(traffic.texts).toHaveLength(0);
		expect(traffic.acknowledgements).toHaveLength(1);
		expect(traffic.acknowledgements[0].show_alert).toBe(true);
	});

	test("a dashboard tap renders the viewer's own dashboard", async () => {
		const traffic = await drive(
			menuBot(),
			callbackUpdate("menu:run:dashboard", LINKED_TELEGRAM_ID),
		);
		expect(traffic.texts.join("\n")).toContain("Chain User");
		expect(traffic.acknowledgements).toHaveLength(1);
	});

	const leafActions = [
		["dashboard", "dashboard"],
		["profile", "profile"],
		["tickets", "tickets"],
		["projects", "projects"],
		["notifications", "notifications"],
		["audit", "audit"],
		["status", "status"],
	] as const;

	// Uptime is the only real-time value these replies share; normalize it so
	// the parity assertion compares the same render, not the clock.
	const normalizeForParity = (texts: readonly string[]) =>
		texts.map((text) => text.replace(/uptime: \d+ min/, "uptime"));

	for (const [action, command] of leafActions) {
		test(`the ${action} leaf action equals its slash command`, async () => {
			const slash = await ask(menuBot(), `/${command}`, TECH_TELEGRAM_ID);
			const tapped = await drive(
				menuBot(),
				callbackUpdate(`menu:run:${action}`, TECH_TELEGRAM_ID),
			);
			expect(normalizeForParity(tapped.texts)).toEqual(normalizeForParity(slash));
			expect(tapped.edits).toHaveLength(0);
			expect(tapped.acknowledgements).toHaveLength(1);
		});
	}

	test("the new-ticket leaf action starts the same guided flow", async () => {
		const slash = await ask(menuBot(), "/newticket", TECH_TELEGRAM_ID);
		expect(slash.join("\n")).toContain("New ticket");
		const tapped = await drive(
			menuBot(),
			callbackUpdate("menu:run:newticket", TECH_TELEGRAM_ID),
		);
		expect(tapped.texts).toEqual(slash);
		expect(tapped.edits).toHaveLength(0);
		expect(tapped.acknowledgements).toHaveLength(1);
		// Leave no draft behind for the remaining technical-role tests.
		const cancel = await ask(menuBot(), "/cancel", TECH_TELEGRAM_ID);
		expect(cancel.join("\n")).toContain("cancelled");
	});

	test("menu callbacks do not consume the ticket draft's text continuation", async () => {
		const bot = menuBot();
		const started = await drive(
			bot,
			callbackUpdate("menu:run:newticket", TECH_TELEGRAM_ID),
		);
		expect(started.texts.join("\n")).toContain("New ticket. Send the title");

		const title = await ask(bot, "Telegram menu smoke ticket", TECH_TELEGRAM_ID);
		expect(title.join("\n")).toContain("Type?");

		const canceled = await ask(bot, "/cancel", TECH_TELEGRAM_ID);
		expect(canceled.join("\n")).toContain("Ticket creation cancelled.");
	});

	test("search arguments still reach the slash-command features", async () => {
		const tickets = await ask(menuBot(), "/tickets maintenance", TECH_TELEGRAM_ID);
		expect(tickets.join("\n")).not.toContain("Unknown command");
		expect(tickets.join("\n")).toContain("No tickets match.");
		const projects = await ask(menuBot(), "/projects fab", TECH_TELEGRAM_ID);
		expect(projects.join("\n")).not.toContain("Unknown command");
		expect(projects.join("\n")).toContain("No projects match.");
	});

	test("menu registration leaves command fallbacks and plain text intact", async () => {
		const unknown = await ask(menuBot(), "/nope", LINKED_TELEGRAM_ID);
		expect(unknown).toHaveLength(1);
		expect(unknown[0]).toContain("Unknown command. Send /help for the list.");
		const plain = await ask(menuBot(), "hello menu bot", LINKED_TELEGRAM_ID);
		expect(plain).toHaveLength(1);
		expect(plain[0]).toContain("Send /help for the menu");
	});
});

describe("menu bot: keyboard sign out and shared-link confirmation", () => {
	test("/logout stays an immediate slash-command sign-out", async () => {
		await seedLinkedUser("chain-logout-slash", {
			telegramId: LOGOUT_SLASH_TELEGRAM_ID,
		});
		const replies = await ask(menuBot(), "/logout", LOGOUT_SLASH_TELEGRAM_ID);
		expect(replies.join("\n")).toContain("Signed out");
		expect(await linkIsActive(LOGOUT_SLASH_TELEGRAM_ID)).toBe(false);
	});

	test("keyboard sign out asks first, cancellation keeps the link, and confirmation revokes it", async () => {
		await seedLinkedUser("chain-logout-menu", {
			telegramId: LOGOUT_MENU_TELEGRAM_ID,
		});
		const bot = menuBot();
		const opened = await drive(
			bot,
			callbackUpdate("menu:open:logout", LOGOUT_MENU_TELEGRAM_ID),
		);
		expect(opened.texts).toHaveLength(0);
		expect(opened.edits[0].text).toContain("Sign out");
		expect(callbackData(opened.edits[0].markup)).toEqual([
			"menu:run:logout",
			"menu:main",
		]);
		expect(await linkIsActive(LOGOUT_MENU_TELEGRAM_ID)).toBe(true);

		const cancelled = await drive(
			bot,
			callbackUpdate("menu:main", LOGOUT_MENU_TELEGRAM_ID),
		);
		expect(cancelled.texts.join("\n")).not.toContain("Signed out");
		expect(await linkIsActive(LOGOUT_MENU_TELEGRAM_ID)).toBe(true);

		const confirmed = await drive(
			bot,
			callbackUpdate("menu:run:logout", LOGOUT_MENU_TELEGRAM_ID),
		);
		expect(confirmed.texts.join("\n")).toContain("Signed out");
		expect(confirmed.acknowledgements).toHaveLength(1);
		expect(await linkIsActive(LOGOUT_MENU_TELEGRAM_ID)).toBe(false);
	});

	test("a legacy sign-out button asks first, then confirmation shares the revocation", async () => {
		await seedLinkedUser("chain-logout-legacy", {
			telegramId: LOGOUT_LEGACY_TELEGRAM_ID,
		});
		const legacy = await drive(
			menuBot(),
			callbackUpdate("menu:logout", LOGOUT_LEGACY_TELEGRAM_ID),
		);
		expect(legacy.texts).toHaveLength(0);
		expect(legacy.edits[0].text).toContain("Sign out");
		expect(await linkIsActive(LOGOUT_LEGACY_TELEGRAM_ID)).toBe(true);

		const confirmed = await drive(
			menuBot(),
			callbackUpdate("menu:run:logout", LOGOUT_LEGACY_TELEGRAM_ID),
		);
		expect(confirmed.texts.join("\n")).toContain("Signed out");
		expect(await linkIsActive(LOGOUT_LEGACY_TELEGRAM_ID)).toBe(false);
	});

	test("after sign-out both menus refuse and the AI bot asks for login", async () => {
		const menuAfterLogout = await drive(
			menuBot(),
			callbackUpdate("menu:open:profile", LOGOUT_MENU_TELEGRAM_ID),
		);
		expect(menuAfterLogout.texts).toHaveLength(0);
		expect(menuAfterLogout.edits).toHaveLength(0);
		expect(menuAfterLogout.acknowledgements[0].show_alert).toBe(true);

		const aiAfterLogout = await ask(
			aiBot(),
			"/ask how many tickets?",
			LOGOUT_MENU_TELEGRAM_ID,
		);
		expect(aiAfterLogout).toHaveLength(1);
		expect(aiAfterLogout[0]).toContain("/link");
	});
});

describe("menu bot: the AI surface redirects to the AI chat bot", () => {
	test("/ask points at the AI chat bot and runs no agent call", async () => {
		const replies = await ask(menuBot(), "/ask any overdue tickets?", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("AI chat bot");
	});

	test("/model points at the AI chat bot", async () => {
		const replies = await ask(menuBot(), "/model", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("AI chat bot");
	});
});

describe("AI chat bot: questions, and only questions", () => {
	test("a linked chat's /ask reaches the AI surface", async () => {
		const replies = await ask(aiBot(), "/ask any overdue tickets?", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		// The endpoint is unconfigured in tests, which is the documented
		// degradation path: reaching it at all is what proves the AI command
		// surface is on the chain and answers.
		expect(replies[0]).toContain("not configured");
	});

	test("an unlinked chat's question gets the login prompt", async () => {
		const replies = await ask(aiBot(), "/ask any overdue tickets?", UNLINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/link");
	});

	test("a free-text question reaches the agent without a command", async () => {
		const replies = await ask(aiBot(), "which tickets are overdue?", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("not configured");
	});

	test("an unlinked chat's free text gets the login prompt", async () => {
		const replies = await ask(aiBot(), "which tickets are overdue?", UNLINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("/link");
	});

	test("an empty message gets the usage hint and runs no agent call", async () => {
		const replies = await ask(aiBot(), "   ", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("read-only");
		expect(replies[0]).toContain("/ask");
	});

	test("a bare /ask welcomes without an agent call", async () => {
		const replies = await ask(aiBot(), "/ask", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("read-only");
	});

	test("a feature command points at the menu bot", async () => {
		const replies = await ask(aiBot(), "/tickets", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("menu bot");
	});

	test("an unknown command is answered, not dropped", async () => {
		const replies = await ask(aiBot(), "/nope", LINKED_TELEGRAM_ID);
		expect(replies).toHaveLength(1);
		expect(replies[0]).toContain("menu bot");
	});
});

describe("record cards on the list surfaces", () => {
	test("an English /tickets reply is cards, not a table", async () => {
		await db.insert(tasks).values({
			id: crypto.randomUUID(),
			taskCode: "T-CARD-CHAIN",
			title: "Chain card ticket",
			state: "REQ",
			priority: "MEDIUM",
			progressPercentage: 10,
			assignedTo: "chain-tech",
		});
		const replies = await ask(menuBot(), "/tickets", TECH_TELEGRAM_ID);
		const text = replies.join("\n");
		expect(text).toContain("<b>T-CARD-CHAIN</b> — Chain card ticket");
		expect(text).toContain("REQ · MEDIUM · 10%");
		expect(text).not.toContain("<pre>");
	});

	test("a Vietnamese /tickets reply keeps the card with Vietnamese labels", async () => {
		const replies = await ask(menuBot(), "/tickets", TECH_TELEGRAM_ID, "vi");
		const text = replies.join("\n");
		expect(text).toContain("<b>T-CARD-CHAIN</b> — Chain card ticket");
		expect(text).toContain("<b>Ticket</b> (1 tổng)");
		expect(text).not.toContain("<pre>");
	});

	test("a filtered empty list stays the plain no-records reply", async () => {
		const replies = await ask(
			menuBot(),
			"/tickets nothing-matches-this",
			TECH_TELEGRAM_ID,
		);
		expect(replies.join("\n")).toContain("No tickets match");
	});
});