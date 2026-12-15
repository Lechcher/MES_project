/**
 * Ending the bot session.
 *
 * Shared by the `/logout` command and the menu bot's sign-out button, so the
 * revocation and the confirmation wording are one definition. The link is
 * shared by both bots, so revoking it here signs the Telegram identity out of
 * the AI chat bot too.
 */

import type { DatabaseHandle } from "../../db";
import type { BotContext } from "../bot-context";
import { t } from "../language";
import { resolveLinkedViewer, revokeLink } from "../settings";

export async function signOut(
	ctx: BotContext,
	db: DatabaseHandle,
): Promise<void> {
	// Defense in depth (2026-12 audit N18): signing out discloses the linked
	// name and user code, so it never runs in a group or channel.
	if (ctx.chat?.type !== "private") {
		await ctx.reply(t(ctx.lang, "guard.privateChatOnly"));
		return;
	}
	const resolved = await resolveLinkedViewer(db, String(ctx.from?.id ?? ""));
	if (!resolved) {
await ctx.reply(t(ctx.lang, "logout.notSignedIn"));
		return;
	}
	await revokeLink(db, resolved.linkId);
	await ctx.reply(
		t(ctx.lang, "logout.confirm", {
			name: resolved.viewer.fullName,
			code: resolved.viewer.userCode,
		}),
		{ parse_mode: "HTML" },
	);
}