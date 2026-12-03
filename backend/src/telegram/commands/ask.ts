/**
 * The AI surface: `/ask` and `/model`.
 *
 * `/ask` runs the read-only agent (`../ai/agent.ts`) as the linked viewer.
 * `/model` lists the cached catalog from the configured OpenAI-compatible
 * endpoint and switches the caller's model — persisted in
 * `telegram_user_prefs`, so the choice survives restarts without changing
 * anyone else's default.
 *
 * Registered behind the guard: `ctx.viewerContext` is always present here.
 */

import type { Composer } from "grammy";
import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { askAgent } from "../ai/agent";
import {
	CATALOG_MAX_AGE_MS,
	catalogAgeMs,
	isKnownModel,
	loadModelCatalog,
	refreshModelCatalog,
} from "../ai/catalog";
import type { BotContext } from "../bot-context";
import { t } from "../language";
import type { BotLanguage } from "../language";
import { clipToLimit } from "../render";
import { resolveBotSettings, setUserModel } from "../settings";

export interface AskCommandDependencies {
	db: DatabaseHandle;
	config: AppConfig;
}

/**
 * The usage hint a bare or empty question gets, per language.
 *
 * A function rather than a constant because the hint is user-facing text like
 * every other reply. Never spends AI budget, in any language.
 */
export function askUsageHint(lang: BotLanguage): string {
	return t(lang, "ask.usage");
}

/**
 * Answer one question as the linked viewer, through the read-only agent.
 *
 * Shared by `/ask` and by the AI chat bot's free-text surface, so the budget,
 * the model resolution and the unavailable/budget replies are one definition
 * — there is only one agent and one read-only boundary.
 */
export async function answerAgentQuestion(
	{ db, config }: AskCommandDependencies,
	ctx: BotContext,
	question: string,
): Promise<void> {
	const viewer = ctx.viewer;
	if (!viewer) return;

	const settings = await resolveBotSettings(db, config);
	const outcome = await askAgent(
		{ db, config },
		{
			viewer,
			question,
			settings: {
				aiBaseUrl: settings.aiBaseUrl,
				aiApiKey: settings.aiApiKey,
			},
		},
	);

	const lang = ctx.lang;
	switch (outcome.kind) {
		case "answered":
			await ctx.reply(clipToLimit(lang, outcome.text));
			return;
		case "budget-exhausted":
			await ctx.reply(
				t(lang, "ask.budgetExhausted", { limit: outcome.limit }),
			);
			return;
		case "unavailable":
			await ctx.reply(t(lang, "ask.unavailable", { reason: outcome.reason }));
			return;
	}
}

export function registerAskCommands(
	composer: Composer<BotContext>,
	deps: AskCommandDependencies,
): void {
	const { db, config } = deps;
	composer.command("ask", async (ctx) => {
		const question = (ctx.match ?? "").toString().trim();
		if (question === "") {
			await ctx.reply(askUsageHint(ctx.lang));
			return;
		}
		await answerAgentQuestion(deps, ctx, question);
	});

	composer.command("model", async (ctx) => {
		const viewer = ctx.viewer;
		if (!viewer) return;
		const requested = (ctx.match ?? "").toString().trim();
		const lang = ctx.lang;

		if (requested === "") {
			const age = await catalogAgeMs(db);
			const catalog = await loadModelCatalog(db);
			if (catalog.length === 0) {
				await ctx.reply(t(lang, "model.noneCached"));
				return;
			}
			const stale = age !== null && age > CATALOG_MAX_AGE_MS;
			const lines = catalog.map((row) => `• ${row.modelId}`);
			await ctx.reply(
				[
					t(lang, "model.listTitle"),
					...lines,
					"",
					t(lang, "model.switchHint"),
					stale ? t(lang, "model.stale") : "",
				]
					.filter((line) => line !== "")
					.join("\n"),
			);
			return;
		}

		if (requested === "refresh") {
			const settings = await resolveBotSettings(db, config);
			if (!settings.aiBaseUrl) {
				await ctx.reply(t(lang, "model.notConfigured"));
				return;
			}
			try {
				const entries = await refreshModelCatalog(db, settings);
				await ctx.reply(
					t(lang, "model.refreshed", { count: entries.length }),
				);
			} catch {
				await ctx.reply(t(lang, "model.refreshFailed"));
			}
			return;
		}

		// A model id must come from the endpoint's catalog — an arbitrary
		// string would only fail later, at call time, with a confusing error.
		const cache = await loadModelCatalog(db);
		const known = cache.length === 0 || (await isKnownModel(db, requested));
		if (!known) {
			await ctx.reply(t(lang, "model.unknown", { model: requested }));
			return;
		}

		await setUserModel(db, viewer.id, requested);
await ctx.reply(t(lang, "model.set", { model: requested }));
	});
}
