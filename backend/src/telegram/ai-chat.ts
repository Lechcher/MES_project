/**
 * The AI chat bot's free-text surface.
 *
 * After the guard and after `/ask` and `/model`, a text message *is* the
 * question: no command prefix needed. The handler is a thin adapter over the
 * same `answerAgentQuestion` path `/ask` uses, so the read-only agent, the
 * per-user budget and the model resolution stay one definition.
 *
 * Registered behind the guard: `ctx.viewer` is always present here. An empty
 * message costs no budget, and a command this bot does not serve is answered
 * with a pointer to the menu bot rather than silence.
 */

import type { Composer } from "grammy";
import type { BotContext } from "./bot-context";
import {
	answerAgentQuestion,
	askUsageHint,
	type AskCommandDependencies,
} from "./commands/ask";
import { t } from "./language";
import type { BotLanguage } from "./language";

/** Where feature commands belong, told to anyone who sends one here. */
function featuresLiveOnTheMenuBot(lang: BotLanguage): string {
	return t(lang, "ai.featuresOnMenuBot");
}

/**
 * The AI bot's own signed-in help, injected into the shared pre-login surface.
 *
 * No keyboard and no feature menu here: this bot only answers questions, and
 * its help says exactly that.
 */
export async function replyAiHelp(ctx: BotContext): Promise<void> {
	const lang = ctx.lang;
	await ctx.reply(
		[
t(lang, "ai.helpTitle"),
			"",
t(lang, "ai.helpScope"),
t(lang, "ai.helpReadOnly"),
			"",
t(lang, "ai.helpIntro"),
t(lang, "ai.cmdAsk"),
t(lang, "ai.cmdModel"),
t(lang, "ai.cmdClear"),
t(lang, "ai.cmdLogout"),
		].join("\n"),
		{ parse_mode: "HTML" },
	);
}

export function registerAiChatHandlers(
	composer: Composer<BotContext>,
	deps: AskCommandDependencies,
): void {
	composer.on("message:text", async (ctx) => {
		const text = (ctx.message?.text ?? "").trim();

		// An empty message is not a question: hint, and spend no budget.
		if (text === "") {
await ctx.reply(askUsageHint(ctx.lang));
			return;
		}

		// `/ask` and `/model` are registered before this handler and win; any
		// other command belongs to the menu bot's surface, not this one.
		if (text.startsWith("/")) {
await ctx.reply(featuresLiveOnTheMenuBot(ctx.lang));
			return;
		}

		await answerAgentQuestion(deps, ctx, text);
	});
}