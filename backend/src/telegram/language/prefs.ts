/**
 * The stored language preference.
 *
 * The preference belongs to the Telegram identity, not to the MES account: an
 * unlinked chat picks its language before signing in, and the choice survives
 * link, logout, and relink. Reads and writes go through this module so the
 * table has exactly one accessor set — the same discipline `settings.ts`
 * applies to bot settings and model preferences.
 */

import { eq } from "drizzle-orm";
import type { DatabaseHandle } from "../../db";
import { telegramLanguagePrefs } from "../../db/schema";
import {
	type BotLanguage,
	DEFAULT_BOT_LANGUAGE,
	isBotLanguage,
} from "./index";

/** One Telegram identity's stored language, or null when never set. */
export async function getStoredLanguage(
	db: DatabaseHandle,
	telegramUserId: string,
): Promise<BotLanguage | null> {
	if (telegramUserId === "") return null;
	const [row] = await db
		.select({ language: telegramLanguagePrefs.language })
		.from(telegramLanguagePrefs)
		.where(eq(telegramLanguagePrefs.telegramUserId, telegramUserId))
		.limit(1);
	return row?.language !== undefined && isBotLanguage(row.language)
		? row.language
		: null;
}

/** Persist one Telegram identity's language choice. */
export async function setStoredLanguage(
	db: DatabaseHandle,
	telegramUserId: string,
	language: BotLanguage,
): Promise<void> {
	await db
		.insert(telegramLanguagePrefs)
		.values({ telegramUserId, language, updatedAt: new Date() })
		.onConflictDoUpdate({
			target: telegramLanguagePrefs.telegramUserId,
			set: { language, updatedAt: new Date() },
		});
}

/**
 * Resolve one chat's language: the stored preference wins, then the Telegram
 * client's language code (`vi`, `vi-VN`, … → Vietnamese, anything else → the
 * English default).
 *
 * A chat that picked English on a Vietnamese client stays English: the stored
 * preference is an explicit choice, the client code is only a hint.
 */
export function resolveChatLanguage(
	stored: BotLanguage | null,
	clientLanguageCode: string | null | undefined,
): BotLanguage {
	if (stored !== null) return stored;
	const code = (clientLanguageCode ?? "").trim().toLowerCase();
	if (code === "vi" || code.startsWith("vi-") || code.startsWith("vi_")) {
		return "vi";
	}
	return DEFAULT_BOT_LANGUAGE;
}

/** The language for one live update: stored preference, else the client hint. */
export async function loadChatLanguage(
	db: DatabaseHandle,
	telegramUserId: string,
	clientLanguageCode: string | null | undefined,
): Promise<BotLanguage> {
	const stored = await getStoredLanguage(db, telegramUserId);
	return resolveChatLanguage(stored, clientLanguageCode);
}