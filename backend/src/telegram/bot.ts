/**
 * Bot bootstrap.
 *
 * Two specialized bots share one definition of the pre-login surface and the
 * authentication guard, and nothing else:
 *
 * - the **menu bot** serves the role-gated feature surface, the dashboard and
 *   the profile, and delivers notification pushes;
 * - the **AI chat bot** only answers questions through the read-only agent.
 *
 * Both run by long polling, so no public URL is involved, and both stop
 * gracefully through their handle. Each resolves its settings *at start time*
 * — a token may come from the environment or the website, and only the path
 * that decides has to know that. A disabled bot (or one without a token) logs
 * one line and returns null, so the API service and the other bot are
 * untouched. A polling failure is contained the same way: logged, never fatal.
 */

import { Bot, GrammyError } from "grammy";
import type { AppConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { registerAiChatHandlers, replyAiHelp } from "./ai-chat";
import type { BotContext } from "./bot-context";
import { installChatHistoryTracking } from "./chat-history";
import { registerAskCommands } from "./commands/ask";
import { registerClearCommand } from "./commands/clear";
import { registerDashboardCommands } from "./commands/dashboard";
import { registerFeatureCommands } from "./commands/features";
import {
	registerLoginCommands,
	type LoginSurfaceOptions,
} from "./commands/login";
import { registerLanguageCommand } from "./commands/language";
import { registerProfileCommands } from "./commands/profile";
import { authMiddleware } from "./guard";
import { t } from "./language";
import { languageMiddleware } from "./language/middleware";
import {
	registerMenuAiRedirects,
	registerMenuHandlers,
	replySignedInMenu,
} from "./menu";
import { setTelegramSender } from "./sender";
import { resolveAiBotSettings, resolveMenuBotSettings } from "./settings";

export interface BotDependencies {
	db: DatabaseHandle;
	config: AppConfig;
}

/** A running bot: the instance plus its lifecycle controls. */
export interface BotHandle {
	bot: Bot<BotContext>;
	stop(): Promise<void>;
}

/**
 * The surface both bots share: language resolution, the pre-login commands,
 * then the guard.
 *
 * Declared in this order so an unlinked chat reaches exactly `/start`,
 * `/help`, `/link`, `/login`, `/language`, and the private-chat `/clear`
 * cleanup command — all of them already rendered in the chat's language — and
 * everything declared afterwards can treat `ctx.viewerContext` as present.
 * The link is shared between the two bots, so this surface must be one
 * definition, not two copies.
 */
function configurePreLogin(
	bot: Bot<BotContext>,
	{ db, config }: BotDependencies,
	options: LoginSurfaceOptions = {},
): void {
	// Language first: every later surface, including the login prompt itself,
	// reads the language resolved for this update off the context.
	bot.use(languageMiddleware({ db }));
	installChatHistoryTracking(bot);
	registerClearCommand(bot);
	registerLanguageCommand(bot, { db });
	registerLoginCommands(bot, { db, config }, options);
	bot.use(authMiddleware({ db, config }));
}

/**
 * A throwing handler must never kill the polling loop: catch, report, keep
 * the bot alive.
 */
function configureErrorContainment(bot: Bot<BotContext>, label: string): void {
	bot.catch(async (error) => {
		console.error(
			`[mes] telegram ${label} bot error: ${error.error instanceof Error ? error.error.message : String(error.error)}`,
		);
		try {
			await error.ctx.reply(t(error.ctx.lang, "bot.errorGeneric"));
		} catch {
			// The chat itself may be unreachable; nothing more to do.
		}
	});
}

/**
 * Mount the menu bot's chain: the role-gated feature surface, the personal
 * surface, and a helpful reply for everything else.
 */
export function configureMenuBot(
	bot: Bot<BotContext>,
	deps: BotDependencies,
): void {
	configurePreLogin(bot, deps, {
		signedInMenu: (ctx) => replySignedInMenu(ctx, deps.db, deps.config),
	});

	// Feature surface: /notifications /lookup /newticket /audit /status.
	registerFeatureCommands(bot, deps);

	// Personal surface: /dashboard and /profile — the same commands /help
	// advertises, mounted behind the guard so the viewer is always resolved.
	registerDashboardCommands(bot, deps);
	registerProfileCommands(bot, deps);

	// The inline keyboard: a tap runs the same helper as the slash command.
	registerMenuHandlers(bot, deps);

	// The AI surface moved to the AI chat bot; these only point there.
	registerMenuAiRedirects(bot);

	// Unknown commands and stray text must not fail silently.
	bot.on("message:text", async (ctx) => {
		if (ctx.message?.text?.startsWith("/")) {
			await ctx.reply(t(ctx.lang, "bot.unknownCommand"));
			return;
		}
		await ctx.reply(t(ctx.lang, "bot.sendHelp"));
	});

	configureErrorContainment(bot, "menu");
}

/**
 * Mount the AI chat bot's chain: `/ask`, `/model`, and free-text questions.
 *
 * There is deliberately no feature surface here — answering questions is the
 * whole bot, and the agent behind it is read-only.
 */
export function configureAiBot(bot: Bot<BotContext>, deps: BotDependencies): void {
	configurePreLogin(bot, deps, { signedInMenu: replyAiHelp });
	registerAskCommands(bot, deps);
	registerAiChatHandlers(bot, deps);
	configureErrorContainment(bot, "ai");
}

/**
 * Backwards-compatible alias for the pre-split composition: the menu bot.
 */
export const configureBot = configureMenuBot;

/** How many start attempts (initial plus retries) are made before giving up. */
export const POLL_MAX_ATTEMPTS = 5;

/** The first retry delay; each subsequent attempt doubles it, capped below. */
const POLL_BACKOFF_MS = 2000;
const POLL_BACKOFF_CAP_MS = 30000;

/**
 * True when a start failure is Telegram's 409 "another getUpdates is active".
 *
 * Only this error is transient: a watch-mode restart can overlap the previous
 * instance's polling window, and retrying on a fresh instance recovers. Every
 * other failure (401 unauthorized, a network error) is terminal — the
 * supervisor stops and clears the sender.
 */
export function isTelegramConflict(error: unknown): boolean {
	return error instanceof GrammyError && error.error_code === 409;
}

/** Injectable seams for the polling supervisor, so tests can drive it. */
export interface PollSupervisionOptions {
	/** Build a bot instance; defaults to a fresh grammY `Bot`. */
	createBot?: (token: string) => Bot<BotContext>;
	/** Wait between retries; defaults to a real exponential backoff. */
	wait?: (delayMs: number) => Promise<void>;
}

/** The default retry wait: exponential backoff, capped. */
async function defaultWait(delayMs: number): Promise<void> {
	await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
}

/** What one bot polls with: its token, its switch, and its surface. */
export interface PollingBotOptions extends PollSupervisionOptions {
	/** False keeps the bot inert: no polling, no token use. */
	enabled: boolean;
	/** The resolved bot token, or null when none is configured. */
	token: string | null;
	/** Mount the bot's middleware chain. */
	configure: (bot: Bot<BotContext>, deps: BotDependencies) => void;
	/** "menu" or "ai" — labels the log lines so failures are attributable. */
	label: string;
	/**
	 * True only for the menu bot: the running instance is also the
	 * notification engine's Telegram channel, so the sender is registered per
	 * instance and cleared when that bot stops.
	 */
	registerSender?: boolean;
}

/**
 * Start one bot if — and only if — it is enabled with a resolvable token.
 *
 * Returns the running handle, or null when the bot is disabled or has no token.
 * Polling runs in the background: a healthy poll only ends when the bot dies,
 * so the handle returns without awaiting it. A 409 conflict (a superseded
 * instance still holding `getUpdates`) is retried on a fresh instance with a
 * bounded backoff; any other start failure, or exhausting the attempts, logs
 * one line and clears the sender — the API service is never taken down.
 */
export async function startPollingBot(
	deps: BotDependencies,
	options: PollingBotOptions,
): Promise<BotHandle | null> {
	const { enabled, token, configure, label, registerSender = false } = options;
	const createBot =
		options.createBot ?? ((token: string) => new Bot<BotContext>(token));
	const wait = options.wait ?? defaultWait;

	if (!enabled) {
		console.log(
			`[mes] telegram ${label} bot disabled (no environment or website enable)`,
		);
		return null;
	}
	if (!token) {
		console.log(
			`[mes] telegram ${label} bot enabled but no token resolved — configure it in the environment or in Settings → Telegram`,
		);
		return null;
	}

	const state = { current: null as Bot<BotContext> | null, stopped: false };
	const clearSender = () => {
		if (registerSender) setTelegramSender(null);
	};

	// Run polling in the background and supervise retries. Each iteration
	// builds a fresh instance — the running menu-bot instance is also the
	// notification engine's Telegram channel, so the sender is re-registered
	// per instance.
	const supervise = async (): Promise<void> => {
		let attempt = 0;
		while (!state.stopped) {
			const bot = createBot(token);
			state.current = bot;
			configure(bot, deps);
			if (registerSender) {
				setTelegramSender((chatId, text) => bot.api.sendMessage(chatId, text));
			}
			attempt += 1;
			try {
				await bot.start({
					onStart: (info) => {
						console.log(
							`[mes] telegram ${label} bot @${info.username} started (long polling)`,
						);
					},
				});
				// Polling ended without an error (the bot was stopped).
				return;
			} catch (error) {
				if (state.stopped) return;
				if (isTelegramConflict(error) && attempt < POLL_MAX_ATTEMPTS) {
					// A superseded instance holds getUpdates: back off and retry
					// on a fresh one. The failed instance never polled, so there
					// is nothing to stop.
					await wait(
						Math.min(POLL_BACKOFF_MS * 2 ** (attempt - 1), POLL_BACKOFF_CAP_MS),
					);
					if (state.stopped) return;
					continue;
				}
				clearSender();
				console.error(
					`[mes] telegram ${label} bot failed to start: ${error instanceof Error ? error.message : String(error)}`,
				);
				return;
			}
		}
	};

	void supervise().catch((error) => {
		clearSender();
		console.error(
			`[mes] telegram ${label} bot supervisor error: ${error instanceof Error ? error.message : String(error)}`,
		);
	});

	return {
		get bot() {
			return state.current as Bot<BotContext>;
		},
		async stop() {
			// A stopped bot must not keep answering deliveries, and the
			// supervisor must not start a fresh instance mid-shutdown.
			state.stopped = true;
			clearSender();
			const bot = state.current;
			if (bot) await bot.stop();
		},
	};
}

/** The two running bots, or null for each that stayed inert. */
export interface TelegramBots {
	menu: BotHandle | null;
	ai: BotHandle | null;
}

/**
 * Start both bots, each under its own token and switch.
 *
 * The settings are resolved sequentially on purpose: the website settings row
 * is a read-or-create singleton, and two concurrent first reads could both
 * insert it.
 */
export async function startTelegramBots(
	deps: BotDependencies,
	options: PollSupervisionOptions = {},
): Promise<TelegramBots> {
	const menuSettings = await resolveMenuBotSettings(deps.db, deps.config);
	const aiSettings = await resolveAiBotSettings(deps.db, deps.config);

	const menu = await startPollingBot(deps, {
		enabled: menuSettings.enabled,
		token: menuSettings.botToken,
		configure: configureMenuBot,
		label: "menu",
		registerSender: true,
		...options,
	});
	const ai = await startPollingBot(deps, {
		enabled: aiSettings.enabled,
		token: aiSettings.botToken,
		configure: configureAiBot,
		label: "ai",
		...options,
	});
	return { menu, ai };
}

/**
 * Start the menu bot alone.
 *
 * Kept for callers (and tests) that only supervise the menu surface; the
 * service's entrypoint uses `startTelegramBots`.
 */
export async function startTelegramBot(
	deps: BotDependencies,
	options: PollSupervisionOptions = {},
): Promise<BotHandle | null> {
	const settings = await resolveMenuBotSettings(deps.db, deps.config);
	return startPollingBot(deps, {
		enabled: settings.enabled,
		token: settings.botToken,
		configure: configureMenuBot,
		label: "menu",
		registerSender: true,
		...options,
	});
}