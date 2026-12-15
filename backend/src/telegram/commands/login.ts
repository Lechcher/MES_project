/**
 * Pre-login commands.
 *
 * `/start`, `/help` explain the surface; `/link` and `/login` authenticate
 * (link code preferred, credentials as the fallback); `/logout` ends the bot
 * session. These are the only commands reachable before the guard middleware
 * in `bot.ts` — everything else is declared behind it.
 */

import type { Composer } from "grammy";
import { verifyCredentials } from "../../auth";
import { checkThrottle, recordFailure, recordSuccess } from "../../auth/throttle";
import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { createContext } from "../../graphql/context";
import type { BotContext } from "../bot-context";
import { BOT_USER_AGENT } from "../guard";
import { t } from "../language";
import type { BotLanguage } from "../language";
import { renderHelp, renderLoginPrompt } from "../render";
import {
	consumeLinkCode,
	resolveLinkedViewer,
	upsertLink,
} from "../settings";
import { showDashboard } from "./dashboard";
import { signOut } from "./logout";

export interface LoginCommandDependencies {
	db: DatabaseHandle;
	config: AppConfig;
}

/**
 * What a signed-in chat sees on `/start` and `/help`.
 *
 * Injected per bot: the menu bot answers with its inline-keyboard menu, the
 * AI chat bot with its question usage. The pre-login surface is otherwise one
 * definition shared by both bots.
 */
export interface LoginSurfaceOptions {
	signedInMenu?: (ctx: BotContext) => Promise<void>;
}

/** The generic credential failure — identical for unknown or wrong. */
function invalidCredentials(lang: BotLanguage): string {
	return t(lang, "login.invalidCredentials");
}

/**
 * Linking, signing in, and signing out are private-chat acts (2026-12 audit
 * N18): in a group they would bind the group's chat id as the delivery
 * target and disclose linked identity to every member. `/start` and
 * `/help` stay reachable everywhere; these three refuse first.
 */
async function refuseUnlessPrivate(ctx: BotContext): Promise<boolean> {
	if (ctx.chat?.type === "private") return false;
	await ctx.reply(t(ctx.lang, "guard.privateChatOnly"));
	return true;
}

export function registerLoginCommands(
	composer: Composer<BotContext>,
	{ db, config }: LoginCommandDependencies,
	options: LoginSurfaceOptions = {},
): void {
	/** The signed-in reply, defaulting to the plain text menu. */
	const signedInMenu =
		options.signedInMenu ??
		(async (ctx: BotContext) => {
			const linked = await resolveLinkedViewer(db, String(ctx.from?.id ?? ""));
			if (!linked) return;
			await ctx.reply(renderHelp(ctx.lang, linked.viewer.roleCodes), {
				parse_mode: "HTML",
			});
		});

	composer.command("start", async (ctx) => {
		const linked = await resolveLinkedViewer(db, String(ctx.from?.id ?? ""));
		if (linked) {
			await signedInMenu(ctx);
			return;
		}
		await ctx.reply(renderLoginPrompt(ctx.lang), { parse_mode: "HTML" });
	});

	composer.command("help", async (ctx) => {
		const linked = await resolveLinkedViewer(db, String(ctx.from?.id ?? ""));
		if (linked) {
			await signedInMenu(ctx);
			return;
		}
		await ctx.reply(renderLoginPrompt(ctx.lang), { parse_mode: "HTML" });
	});

	composer.command("link", async (ctx) => {
		if (await refuseUnlessPrivate(ctx)) return;
		const code = (ctx.match ?? "").toString().trim().toUpperCase();
		if (code === "") {
			await ctx.reply(
t(ctx.lang, "link.usage"),
				{ parse_mode: "HTML" },
			);
			return;
		}

		const telegramUserId = String(ctx.from?.id ?? "");
		const telegramChatId = String(ctx.chat?.id ?? "");
		const consumed = await consumeLinkCode(
			db,
			code,
			telegramUserId,
			telegramChatId,
			ctx.from?.username ?? null,
		);

		if (!consumed) {
			await ctx.reply(
t(ctx.lang, "link.invalid"),
			);
			return;
		}

		const { loadViewer } = await import("../../auth");
		const viewer = await loadViewer(db, consumed.userId);
		if (!viewer) {
			await ctx.reply(
t(ctx.lang, "link.inactive"),
				{ parse_mode: "HTML" },
			);
			return;
		}
		// The link confirmation is the dashboard: identity, the commands the
		// viewer's roles unlock, and their own counts — the same summary
		// `/dashboard` re-renders, built before the guard's context exists.
		await showDashboard({
			reply: (text, options) => ctx.reply(text, options),
			viewer,
			lang: ctx.lang,
			viewerCtx: createContext({
				db,
				config,
				request: { ipAddress: null, userAgent: BOT_USER_AGENT },
				viewer,
			}),
		});
	});

	// Every other message must continue down the chain: this handler is
	// registered before the guard and the command surface, so returning
	// without `next()` would silently drop every text message that is not
	// `/login` — no reply, no login prompt, no command.
	composer.on("message:text", async (ctx, next) => {
		const text = ctx.message?.text ?? "";
		if (!text.startsWith("/login")) return next();
		if (await refuseUnlessPrivate(ctx)) return;
		if (
			String(ctx.from?.id ?? "") &&
			(await resolveLinkedViewer(db, String(ctx.from.id)))
		) {
			await ctx.reply(
t(ctx.lang, "login.alreadySignedIn"),
			);
			return;
		}

		const parts = text.slice("/login".length).trim().split(/\s+/);
		const [identifier, password] = parts;
		if (!identifier || !password) {
			await ctx.reply(
t(ctx.lang, "login.usage"),
				{ parse_mode: "HTML" },
			);
			return;
		}

		// Delete the credential message where Telegram allows it, before any
		// processing that could fail and leave it in the history.
		try {
			await ctx.deleteMessage();
		} catch {
			// No delete rights (or the message is too old): proceed anyway —
			// the credentials are never stored by us either way.
		}

		// Throttle credential guessing on this surface too (2026-12 audit
		// N2): identity is the Telegram chat, source is the bot itself.
		const throttleIdentity = `telegram:${String(ctx.from?.id ?? "")}`;
		const blocked = await checkThrottle(db, throttleIdentity, "telegram");
		if (blocked) {
			await ctx.reply(invalidCredentials(ctx.lang));
			return;
		}

		const viewer = await verifyCredentials(db, identifier, password);
		if (!viewer) {
			await recordFailure(db, throttleIdentity, "telegram");
await ctx.reply(invalidCredentials(ctx.lang));
			return;
		}
		await recordSuccess(db, throttleIdentity, "telegram");

		await upsertLink(db, {
			userId: viewer.id,
			telegramUserId: String(ctx.from?.id ?? ""),
			telegramChatId: String(ctx.chat?.id ?? ""),
			telegramUsername: ctx.from?.username ?? null,
		});
		// The sign-in confirmation is the dashboard, exactly as after `/link`.
		await showDashboard({
			reply: (text, options) => ctx.reply(text, options),
			viewer,
			lang: ctx.lang,
			viewerCtx: createContext({
				db,
				config,
				request: { ipAddress: null, userAgent: BOT_USER_AGENT },
				viewer,
			}),
		});
	});

	composer.command("logout", async (ctx) => {
		if (await refuseUnlessPrivate(ctx)) return;
		await signOut(ctx, db);
	});
}
