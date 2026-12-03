/**
 * The language middleware.
 *
 * Mounted first in the pre-login chain, before `/clear`, the login commands
 * and the guard, so every later surface — including the login prompt itself —
 * can read `ctx.lang`. The language is resolved once per update, exactly like
 * the guard resolves the viewer once per update; a read failure falls back to
 * English rather than dropping the update on the floor.
 */

import type { DatabaseHandle } from "../../db";
import type { BotContext } from "../bot-context";
import { DEFAULT_BOT_LANGUAGE } from "./index";
import { loadChatLanguage } from "./prefs";

/** A grammY middleware function for `BotContext`. */
export type BotMiddleware = (
	ctx: BotContext,
	next: () => Promise<void>,
) => Promise<void>;

export interface LanguageMiddlewareDependencies {
	db: DatabaseHandle;
}

/**
 * Resolve the current update's chat language onto the context.
 *
 * `ctx.from.id` is the identity Telegram itself authenticates — the same one
 * the guard links against — so the stored preference and the link follow each
 * other without a second identifier. The client language code is only a hint
 * for chats with no stored choice.
 */
export function languageMiddleware({
	db,
}: LanguageMiddlewareDependencies): BotMiddleware {
	return async (ctx, next) => {
		try {
			ctx.lang = await loadChatLanguage(
				db,
				String(ctx.from?.id ?? ""),
				ctx.from?.language_code,
			);
		} catch {
			// A failed preference read must never cost the user their reply:
			// English is the base language, so the chain continues in it.
			ctx.lang = DEFAULT_BOT_LANGUAGE;
		}
		return next();
	};
}