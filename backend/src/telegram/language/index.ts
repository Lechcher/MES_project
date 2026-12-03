/**
 * The bots' language concern: types, catalogs, and the formatter.
 *
 * One module answers "which language is this chat speaking, and what is that
 * string in it", so no handler improvises its own text. English is the base
 * language: the Vietnamese catalog is typed against the English key union, and
 * anything that slips through (an unknown language, a missing entry) renders
 * as English rather than a key, an empty line, or a half-translated sentence.
 *
 * Interpolated values are HTML-escaped here, so call sites pass the raw record
 * value — a ticket title containing `<` must not break the message.
 */

import { en, type MessageId } from "./en";
import { vi } from "./vi";

export type { MessageId };

/** The languages the bots can speak; English is the base. */
export type BotLanguage = "en" | "vi";

/** The fallback when nothing resolves: every string exists in English. */
export const DEFAULT_BOT_LANGUAGE: BotLanguage = "en";

/** Every supported language, in picker order. */
export const BOT_LANGUAGES: readonly BotLanguage[] = ["en", "vi"];

const CATALOGS: Record<BotLanguage, Record<MessageId, string>> = { en, vi };

/** True when the value names a language the bots can speak. */
export function isBotLanguage(value: unknown): value is BotLanguage {
	return value === "en" || value === "vi";
}

/** Escape the three HTML-significant characters for Telegram's HTML subset. */
function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/** Values substituted into a message; escaped on the way in. */
export interface MessageParams {
	readonly [name: string]: string | number;
}

/**
 * Render one message in the chat's language.
 *
 * `lang` may be undefined (a context the middleware never reached, or a test
 * stub): anything that is not a known language renders English, exactly like
 * a missing catalog entry.
 */
export function t(
	lang: BotLanguage | undefined,
	id: MessageId,
	params: MessageParams = {},
): string {
	const catalog = lang !== undefined && lang in CATALOGS ? CATALOGS[lang] : en;
	const template = catalog[id] ?? en[id];
	if (template === undefined) return "";
	return template.replace(/\{(\w+)\}/g, (match, name: string) => {
		const value = params[name];
		if (value === undefined) return match;
		return escapeHtml(String(value));
	});
}