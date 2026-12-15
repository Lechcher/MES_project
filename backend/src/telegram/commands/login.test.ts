/**
 * Login surface tests.
 *
 * The pre-login surface is where a chat becomes a session, so its outcomes are
 * the contract: a successful link signs in *and* confirms with the dashboard,
 * `/help` shapes itself to whether the chat is signed in, `/logout`
 * revokes and says what happened (naming the account and the way back), and
 * a bare `/ask` welcomes instead of demanding syntax. Unlinked chats keep the
 * login prompt everywhere.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import type { AppConfig } from "../../config";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	account as accountTable,
	telegramLinkCodes,
	telegramLinks,
	user as userTable,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createAuth } from "../../auth";
import type { BotContext } from "../bot-context";
import {
	generateLinkCode,
	hashLinkCode,
	linkCodeExpiry,
} from "../settings";
import { registerAskCommands } from "./ask";
import { registerLoginCommands } from "./login";

let testDb: TestDatabase;

let db: DatabaseHandle;
let config: AppConfig;
let handlers: Map<string, (ctx: BotContext) => Promise<void>>;
/** The `message:text` handlers, in registration order (the `/login` fallback). */
let textHandlers: Array<
	(ctx: BotContext, next: () => Promise<void>) => Promise<void>
>;

function composer() {
	handlers = new Map();
	textHandlers = [];
	return {
		command: (name: string, handler: (ctx: BotContext) => Promise<void>) => {
			handlers.set(name, handler);
		},
		on: (
			_filter: string,
			handler: (
				ctx: BotContext,
				next: () => Promise<void>,
			) => Promise<void>,
		) => {
			textHandlers.push(handler);
		},
	};
}

function fakeContext(who: { id: number; username?: string }): {
	ctx: BotContext;
	replies: string[];
} {
	const replies: string[] = [];
	const ctx = {
		viewer: null,
		viewerContext: null,
		chat: { id: String(who.id), type: "private" },
		from: { id: who.id, username: who.username ?? null },
		match: "",
		message: { text: "" },
		reply: async (text: string) => {
			replies.push(text);
			return {};
		},
	} as unknown as BotContext;
	return { ctx, replies };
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
	registerLoginCommands(composer() as never, { db, config });
});

afterAll(async () => {
	await testDb.close();
});

async function runCommand(
	name: string,
	who: { id: number; username?: string },
) {
	const { ctx, replies } = fakeContext(who);
	await handlers.get(name)?.(ctx);
	return replies;
}

/**
 * Drive the text fallback chain the way grammY does: each handler either
 * replies or calls `next()`. The `next` a handler receives must lead to the
 * next handler, so a handler that swallows the chain is visible here.
 */
async function runText(
	text: string,
	who: { id: number; username?: string },
): Promise<{ replies: string[]; reached: number }> {
	const { ctx, replies } = fakeContext(who);
	(ctx as unknown as { message: { text: string } }).message.text = text;
	let reached = 0;
	const next = async () => {
		reached += 1;
		const handler = textHandlers[reached];
		if (handler) await handler(ctx, next);
	};
	await textHandlers[0]?.(ctx, next);
	return { replies, reached };
}

describe("/help", () => {
	test("an unlinked chat gets the login prompt", async () => {
		const replies = await runCommand("help", { id: 9001 });
		expect(replies.join("\n")).toContain("/link");
		expect(replies.join("\n")).not.toContain("you are signed in");
	});

	test("a linked chat gets the signed-in menu", async () => {
		await db.insert(userTable).values({
			id: "help-user",
			name: "Help User",
			email: "help@mes.local",
			emailVerified: true,
			userCode: "U-HELP",
		departmentId: TEST_DEPARTMENT_ID,
		});
		await db.insert(telegramLinks).values({
			id: crypto.randomUUID(),
			userId: "help-user",
			telegramUserId: "9002",
			telegramChatId: "9002",
			isActive: true,
		});
		const replies = await runCommand("help", { id: 9002 });
		const text = replies.join("\n");
		expect(text).toContain("you are signed in");
		expect(text).toContain("/dashboard");
		expect(text).toContain("/profile");
		expect(text).toContain("/logout");
	});
});

describe("/logout", () => {
	test("names the account and the way back, and revokes the link", async () => {
		await db.insert(userTable).values({
			id: "logout-user",
			name: "Logout User",
			email: "logout@mes.local",
			emailVerified: true,
			userCode: "U-LOGOUT",
		departmentId: TEST_DEPARTMENT_ID,
		});
		const linkId = crypto.randomUUID();
		await db.insert(telegramLinks).values({
			id: linkId,
			userId: "logout-user",
			telegramUserId: "9003",
			telegramChatId: "9003",
			isActive: true,
		});
		const replies = await runCommand("logout", { id: 9003 });
		const text = replies.join("\n");
		expect(text).toContain("Logout User");
		expect(text).toContain("U-LOGOUT");
		expect(text).toContain("/link");
		const [link] = await db.select().from(telegramLinks).where(eqId(linkId));
		expect(link.isActive).toBe(false);
	});

	test("an unlinked chat is told it is not signed in", async () => {
		const replies = await runCommand("logout", { id: 9004 });
		expect(replies.join("\n")).toContain("not signed in");
	});
});

/**
 * The post-login confirmation is the dashboard, not a bare line: the spec's
 * "Dashboard after login" scenario. A chat that just linked must meet its own
 * summary — identity, the commands its roles unlock, its counts.
 */
describe("post-login dashboard", () => {
	test("a successful link code confirms with the dashboard", async () => {
		await db.insert(userTable).values({
			id: "dash-user",
			name: "Dash User",
			email: "dash@mes.local",
			emailVerified: true,
			userCode: "U-DASH",
		departmentId: TEST_DEPARTMENT_ID,
		});
		const code = generateLinkCode();
		await db.insert(telegramLinkCodes).values({
			userId: "dash-user",
			codeHash: await hashLinkCode(code),
			expiresAt: linkCodeExpiry(config),
		});

		const { ctx, replies } = fakeContext({ id: 9101 });
		(ctx as unknown as { match: string }).match = code;
		await handlers.get("link")?.(ctx);

		const text = replies.join("\n");
		expect(text).toContain("Dash User");
		expect(text).toContain("U-DASH");
		expect(text).not.toContain("✅ Linked. Welcome");
	});

	test("a successful credentials sign-in confirms with the dashboard", async () => {
		const auth = createAuth(db, config);
		// Every account carries a department: supply it as the auth-layer
		// default exactly like the development seed does, so the sign-up
		// satisfies the NOT NULL foreign key.
		const authContext = await (
			auth as unknown as {
				$context: Promise<{
					options?: {
						user?: {
							additionalFields?: Record<
								string,
								{ defaultValue?: unknown }
							>;
						};
					};
				}>;
			}
		).$context;
		const departmentField =
			authContext.options?.user?.additionalFields?.departmentId;
		const previousDefault = departmentField?.defaultValue;
		if (departmentField) departmentField.defaultValue = TEST_DEPARTMENT_ID;
		try {
			await auth.api.signUpEmail({
				body: {
					email: "creds@mes.local",
					password: "dev-password-2026!",
					name: "Creds User",
				},
			});
		} finally {
			if (departmentField) departmentField.defaultValue = previousDefault;
		}
		const { replies } = await runText(
			"/login creds@mes.local dev-password-2026!",
			{ id: 9102 },
		);
		const text = replies.join("\n");
		expect(text).toContain("Creds User");
		expect(text).not.toContain("✅ Signed in as");
	});
});

describe("credential guessing over /login is throttled (2026-12 audit N2)", () => {
	test("repeated wrong passwords lock the chat and no link is written", async () => {
		// Insert the credential directly: sign-up would allocate a generated
		// user code from existing codes in this database, which the earlier
		// fixtures have already made non-numeric.
		const userId = "tg-throttled-user";
		await db.insert(userTable).values({
			id: userId,
			name: "TG Throttled",
			email: "tg-throttled@mes.local",
			emailVerified: true,
			userCode: "U-TGTHR",
			departmentId: TEST_DEPARTMENT_ID,
			isActive: true,
		});
		await db.insert(accountTable).values({
			id: crypto.randomUUID(),
			accountId: userId,
			providerId: "credential",
			userId,
			password: await hashPassword("dev-password-2026!"),
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		const chatId = 9201;

		for (let i = 0; i < 5; i += 1) {
			const { replies } = await runText(
				"/login tg-throttled@mes.local wrong-password",
				{ id: chatId },
			);
			expect(replies.join("\n")).toContain("Sign-in failed");
		}

		// Even the correct password is refused while locked, generically.
		const { replies } = await runText(
			"/login tg-throttled@mes.local dev-password-2026!",
			{ id: chatId },
		);
		expect(replies.join("\n")).toContain("Sign-in failed");
		const links = await db
			.select()
			.from(telegramLinks)
			.where(eq(telegramLinks.telegramUserId, String(chatId)));
		expect(links).toHaveLength(0);
	});
});

/**
 * The regression this change exists for: the `/login` text handler is
 * registered before the guard and the command surface, so a return without
 * `next()` silently drops every other text message. The handler must yield.
 */
describe("the login text handler yields the chain", () => {
	test("a message that is not /login reaches the next handler", async () => {
		const { replies, reached } = await runText("just chatting", { id: 9103 });
		expect(reached).toBeGreaterThan(0);
		expect(replies).toHaveLength(0);
	});

	test("a /login message is handled and does not need the chain", async () => {
		const { replies } = await runText("/login", { id: 9104 });
		expect(replies.join("\n")).toContain("Usage");
	});
});

describe("bare /ask", () => {
	test("welcomes, and runs no agent call", async () => {
		const askHandlers = new Map<string, (ctx: BotContext) => Promise<void>>();
		const askComposer = {
			command: (name: string, handler: (ctx: BotContext) => Promise<void>) => {
				askHandlers.set(name, handler);
			},
			on: () => {},
		};
		registerAskCommands(askComposer as never, {
			db,
			config: loadConfig({
				NODE_ENV: "test",
				MES_DATABASE_URL: testDb.connectionString,
				TELEGRAM_AI_MONTHLY_QUOTA: "5",
			}),
		});
		const { ctx, replies } = fakeContext({ id: 9005 });
		(ctx as unknown as { match: string }).match = "";
		(ctx as unknown as { viewer: unknown }).viewer = {
			id: "ask-user",
			userCode: "U-ASK",
			fullName: "Ask User",
			email: "ask@mes.local",
			departmentId: null,
			isActive: true,
			roleCodes: ["EMPLOYEE"],
		};
		await askHandlers.get("ask")?.(ctx);
		const text = replies.join("\n");
		expect(text).toContain("Welcome");
		expect(text).toContain("read-only");
	});
});

function eqId(id: string) {
	return eq(telegramLinks.id, id);
}
