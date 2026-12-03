/**
 * The `/language` command.
 *
 * Lets a chat pick the language both bots speak, and remember it per Telegram
 * identity — deliberately mounted *before* the authentication guard, like
 * `/clear`, so an unlinked private chat can set Vietnamese before it ever signs
 * in. The choice grants nothing by itself: it only decides which catalog every
 * later reply is rendered from.
 *
 * Two entry points, one body: the picker keyboard's `lang:<code>` callback and
 * the `/language en|vi` text form (for clients that show no keyboards) both
 * end in `applyLanguage`.
 */

import { type Composer, InlineKeyboard } from "grammy";
import type { DatabaseHandle } from "../../db";
import type { BotContext } from "../bot-context";
import { BOT_LANGUAGES, t, type BotLanguage } from "../language";
import { setStoredLanguage } from "../language/prefs";

export interface LanguageCommandDependencies {
	db: DatabaseHandle;
}

/** The callback-data namespace for the language picker. */
export const LANGUAGE_CALLBACK_PREFIX = "lang:";

/** The option label for one language, in that language. */
function optionLabel(language: BotLanguage): string {
	return t(language, language === "en" ? "language.optionEn" : "language.optionVi");
}

/** The picker keyboard: one button per language, in the chat's language. */
export function languageKeyboard(language: BotLanguage): InlineKeyboard {
	const keyboard = new InlineKeyboard();
	for (const option of BOT_LANGUAGES) {
		keyboard.text(optionLabel(option), `${LANGUAGE_CALLBACK_PREFIX}${option}`);
	}
	keyboard.row();
	return keyboard;
}

/** Parse a requested language code, or null when it names none. */
export function parseLanguageChoice(value: string): BotLanguage | null {
	const normalized = value.trim().toLowerCase();
	return normalized === "en" || normalized === "vi" ? normalized : null;
}

/** The confirmation shown once a choice is stored, in the chosen language. */
function languageConfirmation(language: BotLanguage): string {
	return t(language, "language.changed", { language: optionLabel(language) });
}

/**
 * Store one choice and apply it to the live update.
 *
 * The choice also lands on the context: the rest of this update's replies (and
 * the confirmation the caller renders) use the language just picked, not the
 * one the update started with.
 */
async function persistLanguage(
	ctx: BotContext,
	db: DatabaseHandle,
	language: BotLanguage,
): Promise<void> {
	await setStoredLanguage(db, String(ctx.from?.id ?? ""), language);
	ctx.lang = language;
}

/**
 * Show the picker, optionally with the "pick one of these" line.
 *
 * Also the menu bot's `menu:run:language` button: one picker, two entry
 * points — the `/language` command and the keyboard tap call this same body,
 * and the caller states which led here rather than the function guessing from
 * the context.
 */
export async function replyLanguagePicker(
	ctx: BotContext,
	options: { invalidChoice?: boolean } = {},
): Promise<void> {
	await ctx.reply(
		[
			`<b>${t(ctx.lang, "language.promptTitle")}</b>`,
			"",
			options.invalidChoice === true
				? t(ctx.lang, "language.invalidChoice")
				: t(ctx.lang, "language.promptBody"),
		].join("\n"),
		{ parse_mode: "HTML", reply_markup: languageKeyboard(ctx.lang) },
	);
}

/** True when Telegram is refusing an edit because nothing changed. */
function isMessageNotModified(error: unknown): boolean {
	return (
		error instanceof Error && error.message.includes("message is not modified")
	);
}

/** Register `/language` and its picker callback on one bot's composer. */
export function registerLanguageCommand(
	composer: Composer<BotContext>,
	{ db }: LanguageCommandDependencies,
): void {
	composer.command("language", async (ctx) => {
		const requested = parseLanguageChoice((ctx.match ?? "").toString());
		if (requested === null) {
			// A typed value that names no language is a failed pick, not a bare
			// `/language`: say so above the picker.
			const typed = (ctx.match ?? "").toString().trim() !== "";
			await replyLanguagePicker(ctx, { invalidChoice: typed });
			return;
		}
		await persistLanguage(ctx, db, requested);
		await ctx.reply(languageConfirmation(requested));
	});

	composer.callbackQuery(/^lang:(en|vi)$/, async (ctx) => {
		const data = ctx.callbackQuery?.data ?? "";
		if (!data.startsWith(LANGUAGE_CALLBACK_PREFIX)) return;
		const language = parseLanguageChoice(
			data.slice(LANGUAGE_CALLBACK_PREFIX.length),
		);
		if (language === null) return;
		await persistLanguage(ctx, db, language);
		// The picker becomes its own confirmation: one message, one edit.
		try {
			await ctx.editMessageText(languageConfirmation(language));
		} catch (error) {
			// A repeated tap, or a client that already closed the picker.
			if (!isMessageNotModified(error)) throw error;
		}
	});
}