/**
 * The menu bot's inline keyboard.
 *
 * The keyboard is the menu: every button is a feature the linked viewer's
 * roles unlock, built from the *same* gates the commands enforce
 * (`authorize()` for the read surfaces, the ticket-creator roles for
 * `/newticket`), so a role never sees a button it could not run. A tap calls
 * the exact helper the slash command calls — one body, two entry points — and
 * every callback is acknowledged exactly once, so no client hangs.
 *
 * Every label comes from the language catalogs (`./language`) at render time,
 * keyed by the chat's resolved language: the registry below carries ids and
 * gates, never words, so the keyboard, its panels, and its confirmations are
 * one translation surface.
 *
 * Callback updates are not text messages: the guard refuses an unlinked
 * `callback_query` separately (see `guard.ts`), and these handlers only run
 * behind it.
 */

import { type Composer, InlineKeyboard } from "grammy";
import type { AppConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { authorize, hasRole } from "../graphql/access";
import { createContext, type ViewerContext } from "../graphql/context";
import type { BotContext } from "./bot-context";
import { showDashboard } from "./commands/dashboard";
import { clearPrivateChat } from "./commands/clear";
import { replyLanguagePicker } from "./commands/language";
import {
	beginNewTicket,
	replyAudit,
	replyNotifications,
	replyProjects,
	replyStatus,
	replyTickets,
	TICKET_CREATORS,
} from "./commands/features";
import { signOut } from "./commands/logout";
import { replyProfile } from "./commands/profile";
import { BOT_USER_AGENT } from "./guard";
import { type BotLanguage, t } from "./language";
import type { MessageId } from "./language";
import { renderHelp } from "./render";
import { resolveLinkedViewer } from "./settings";

export interface MenuDependencies {
	db: DatabaseHandle;
	config: AppConfig;
}

/** The callback-data namespace, so no other surface can collide with it. */
export const MENU_CALLBACK_PREFIX = "menu:";
/** Telegram's callback-data limit. All values here are static ASCII. */
export const MENU_CALLBACK_MAX_DATA_LENGTH = 64;

type MenuOperation = Parameters<typeof authorize>[1];
type MenuGate = MenuOperation | "ticketCreators" | null;

export const MENU_ACTIONS = [
	{ id: "dashboard", usage: "/dashboard", gate: null },
	{ id: "profile", usage: "/profile", gate: null },
	{ id: "tickets", usage: "/tickets [search]", gate: "tasks" },
	{ id: "projects", usage: "/projects [search]", gate: "projects" },
	{
		id: "notifications",
		usage: "/notifications",
		gate: "notifications",
	},
	{ id: "audit", usage: "/audit", gate: "auditLogs" },
	{ id: "status", usage: "/status", gate: "appSettings" },
	{ id: "newticket", usage: "/newticket", gate: "ticketCreators" },
	{ id: "logout", usage: "/logout", gate: null },
	{ id: "clear", usage: "/clear", gate: null },
	{ id: "language", usage: "/language", gate: null },
] as const satisfies readonly {
	id: string;
	usage: string;
	gate: MenuGate;
}[];

export type MenuActionId = (typeof MENU_ACTIONS)[number]["id"];

/**
 * The catalog key for each leaf action's button label.
 *
 * A literal map rather than a computed `action.${id}` string, so adding an
 * action without a translation is a typecheck failure, not a Vietnamese user
 * seeing a missing or English-only button.
 */
const ACTION_LABEL_IDS = {
	dashboard: "action.dashboard",
	profile: "action.profile",
	tickets: "action.tickets",
	projects: "action.projects",
	notifications: "action.notifications",
	audit: "action.audit",
	status: "action.status",
	newticket: "action.newticket",
	logout: "action.logout",
	clear: "action.clear",
	language: "action.language",
} as const satisfies Record<MenuActionId, MessageId>;

/** One leaf action's button label, in the chat's language. */
export function actionLabel(id: MenuActionId, lang: BotLanguage): string {
	return t(lang, ACTION_LABEL_IDS[id]);
}

export const MENU_COMMANDS = [
	{ id: "dashboard", gate: null, actions: ["dashboard"] },
	{ id: "profile", gate: null, actions: ["profile"] },
	{ id: "tickets", gate: "tasks", actions: ["tickets", "newticket"] },
	{ id: "projects", gate: "projects", actions: ["projects"] },
	{
		id: "notifications",
		gate: "notifications",
		actions: ["notifications"],
	},
	{ id: "audit", gate: "auditLogs", actions: ["audit"] },
	{ id: "status", gate: "appSettings", actions: ["status"] },
	{ id: "newticket", gate: "ticketCreators", actions: ["newticket"] },
	{ id: "help", gate: null, actions: [] },
	{ id: "logout", gate: null, actions: ["logout"] },
] as const satisfies readonly {
	id: string;
	gate: MenuGate;
	actions: readonly MenuActionId[];
}[];

export type MenuCommandId = (typeof MENU_COMMANDS)[number]["id"];

/** The catalog keys for one command panel's texts. */
interface PanelLabelIds {
	readonly label: MessageId;
	readonly title: MessageId;
	readonly description: MessageId;
}

/**
 * The catalog keys for each command's panel texts — the same literal-map
 * discipline as the action labels: a panel without translations fails the
 * typecheck, so the keyboard and its confirmation text cannot drift apart.
 */
const PANEL_LABEL_IDS = {
	dashboard: {
		label: "panel.dashboard.label",
		title: "panel.dashboard.title",
		description: "panel.dashboard.description",
	},
	profile: {
		label: "panel.profile.label",
		title: "panel.profile.title",
		description: "panel.profile.description",
	},
	tickets: {
		label: "panel.tickets.label",
		title: "panel.tickets.title",
		description: "panel.tickets.description",
	},
	projects: {
		label: "panel.projects.label",
		title: "panel.projects.title",
		description: "panel.projects.description",
	},
	notifications: {
		label: "panel.notifications.label",
		title: "panel.notifications.title",
		description: "panel.notifications.description",
	},
	audit: {
		label: "panel.audit.label",
		title: "panel.audit.title",
		description: "panel.audit.description",
	},
	status: {
		label: "panel.status.label",
		title: "panel.status.title",
		description: "panel.status.description",
	},
	newticket: {
		label: "panel.newticket.label",
		title: "panel.newticket.title",
		description: "panel.newticket.description",
	},
	help: {
		label: "panel.help.label",
		title: "panel.help.title",
		description: "panel.help.description",
	},
	logout: {
		label: "panel.logout.label",
		title: "panel.logout.title",
		description: "panel.logout.description",
	},
} as const satisfies Record<MenuCommandId, PanelLabelIds>;

export type MenuCallback =
	| { kind: "main" }
	| { kind: "open"; command: MenuCommandId }
	| { kind: "run"; action: MenuActionId };

function commandDefinition(id: string): (typeof MENU_COMMANDS)[number] | null {
	return MENU_COMMANDS.find((command) => command.id === id) ?? null;
}

function actionDefinition(id: string): (typeof MENU_ACTIONS)[number] | null {
	return MENU_ACTIONS.find((action) => action.id === id) ?? null;
}

/** Parse current callback values and the flat keyboard's legacy values. */
export function parseMenuCallback(data: string): MenuCallback | null {
	if (
		data.length > MENU_CALLBACK_MAX_DATA_LENGTH ||
		!data.startsWith(MENU_CALLBACK_PREFIX)
	) {
		return null;
	}
	const value = data.slice(MENU_CALLBACK_PREFIX.length);
	if (value === "main") return { kind: "main" };
	if (value.startsWith("open:")) {
		const command = commandDefinition(value.slice("open:".length));
		return command ? { kind: "open", command: command.id } : null;
	}
	if (value.startsWith("run:")) {
		const action = actionDefinition(value.slice("run:".length));
		return action ? { kind: "run", action: action.id } : null;
	}
	// A keyboard already delivered by the flat menu opens the same command's
	// submenu. In particular, legacy logout can no longer revoke without a
	// separate confirmation callback.
	const legacy = commandDefinition(value);
	return legacy ? { kind: "open", command: legacy.id } : null;
}

/** True when the viewer's own policy lets them use a registry entry. */
function gateAllowed(ctx: ViewerContext, gate: MenuGate): boolean {
	if (gate === null) return true;
	if (gate === "ticketCreators") return hasRole(ctx, ...TICKET_CREATORS);
	try {
		authorize(ctx, gate);
		return true;
	} catch {
		return false;
	}
}

/** Re-check a leaf action's registry gate before its helper runs. */
function actionAllowed(ctx: ViewerContext, actionId: MenuActionId): boolean {
	const action = actionDefinition(actionId);
	return action ? gateAllowed(ctx, action.gate) : false;
}

/**
 * One main-menu entry: a panel to open, or an action to run right away.
 *
 * The two pre-login cleanup commands (`/clear`, `/language`) live here as
 * run-entries: they are not panels, and a tap should perform them, exactly
 * like the slash command does.
 */
export type MenuMainEntry =
	| { kind: "open"; id: MenuCommandId }
	| { kind: "run"; id: MenuActionId };

/** The main keyboard's entries, in display order. */
export const MENU_MAIN_ENTRIES: readonly MenuMainEntry[] = [
	{ kind: "open", id: "dashboard" },
	{ kind: "open", id: "profile" },
	{ kind: "open", id: "tickets" },
	{ kind: "open", id: "projects" },
	{ kind: "open", id: "notifications" },
	{ kind: "open", id: "audit" },
	{ kind: "open", id: "status" },
	{ kind: "open", id: "newticket" },
	{ kind: "open", id: "help" },
	{ kind: "run", id: "clear" },
	{ kind: "run", id: "language" },
	{ kind: "open", id: "logout" },
];

interface MenuButton {
	action: string;
	label: string;
}

/** One authorized main-menu entry, ready to render as a button. */
interface MainMenuItem {
	kind: "open" | "run";
	id: string;
	label: string;
	callbackData: string;
}

/** The authorized main-menu entries, in their registry display order. */
function mainMenuItems(
	ctx: ViewerContext,
	lang: BotLanguage,
): MainMenuItem[] {
	const items: MainMenuItem[] = [];
	for (const entry of MENU_MAIN_ENTRIES) {
		if (entry.kind === "open") {
			const command = commandDefinition(entry.id);
			if (!command || !gateAllowed(ctx, command.gate)) continue;
			items.push({
				kind: "open",
				id: entry.id,
				label: t(lang, PANEL_LABEL_IDS[entry.id].label),
				callbackData: `${MENU_CALLBACK_PREFIX}open:${entry.id}`,
			});
			continue;
		}
		const action = actionDefinition(entry.id);
		if (!action || !gateAllowed(ctx, action.gate)) continue;
		items.push({
			kind: "run",
			id: entry.id,
			label: actionLabel(entry.id, lang),
			callbackData: `${MENU_CALLBACK_PREFIX}run:${entry.id}`,
		});
	}
	return items;
}

/** The authorized main-menu entries, in their registry display order. */
export function menuButtons(
	ctx: ViewerContext,
	lang: BotLanguage,
): MenuButton[] {
	return mainMenuItems(ctx, lang).map((item) => ({
		action: item.id,
		label: item.label,
	}));
}

export interface MenuPanel {
	text: string;
	keyboard: InlineKeyboard;
}

/** Telegram inline-keyboard rows stay readable at two buttons each. */
const MENU_BUTTONS_PER_ROW = 2;

/**
 * The main inline keyboard: panels open, immediate actions run.
 *
 * Laid out two buttons per row so a fully authorized viewer's twelve entries
 * fit in six rows instead of twelve — each row keeps registry order.
 */
export function buildMenuKeyboard(
	ctx: ViewerContext,
	lang: BotLanguage,
): InlineKeyboard {
	const keyboard = new InlineKeyboard();
	const items = mainMenuItems(ctx, lang);
	for (let index = 0; index < items.length; index += MENU_BUTTONS_PER_ROW) {
		for (const item of items.slice(index, index + MENU_BUTTONS_PER_ROW)) {
			keyboard.text(item.label, item.callbackData);
		}
		// A row separator only between rows: a trailing one would render an
		// empty gap under the last row.
		if (index + MENU_BUTTONS_PER_ROW < items.length) keyboard.row();
	}
	return keyboard;
}

function visibleActions(
	ctx: ViewerContext,
	command: (typeof MENU_COMMANDS)[number],
): (typeof MENU_ACTIONS)[number][] {
	const actions: (typeof MENU_ACTIONS)[number][] = [];
	for (const id of command.actions) {
		const action = actionDefinition(id);
		if (action && gateAllowed(ctx, action.gate)) actions.push(action);
	}
	return actions;
}

/**
 * One submenu's keyboard: its authorized leaf actions, then Main menu.
 *
 * Leaf actions share rows two at a time too — a panel rarely holds more than
 * a couple, so the whole submenu stays a few short rows.
 */
function submenuKeyboard(
	ctx: ViewerContext,
	command: (typeof MENU_COMMANDS)[number],
	lang: BotLanguage,
): InlineKeyboard {
	const keyboard = new InlineKeyboard();
	const actions = visibleActions(ctx, command);
	for (let index = 0; index < actions.length; index += MENU_BUTTONS_PER_ROW) {
		for (const action of actions.slice(index, index + MENU_BUTTONS_PER_ROW)) {
			keyboard.text(
				actionLabel(action.id, lang),
				`${MENU_CALLBACK_PREFIX}run:${action.id}`,
			);
		}
		if (index + MENU_BUTTONS_PER_ROW < actions.length) keyboard.row();
	}
	// Main menu closes the panel on its own row, so it is never tapped by
	// accident next to a feature button.
	if (actions.length > 0) keyboard.row();
	keyboard.text(t(lang, "menu.main"), `${MENU_CALLBACK_PREFIX}main`);
	return keyboard;
}

/** The role-appropriate main-menu panel used by /start and /help. */
export function buildMainMenuPanel(
	ctx: ViewerContext,
	lang: BotLanguage,
): MenuPanel {
	return {
		text: renderHelp(lang, ctx.viewer?.roleCodes ?? []),
		keyboard: buildMenuKeyboard(ctx, lang),
	};
}

/** Build one command panel, or null when the current viewer may not open it. */
export function buildCommandPanel(
	ctx: ViewerContext,
	commandId: MenuCommandId,
	lang: BotLanguage,
): MenuPanel | null {
	const command = commandDefinition(commandId);
	if (!command || !gateAllowed(ctx, command.gate)) return null;
	if (command.id === "help") {
		return {
			text: renderHelp(lang, ctx.viewer?.roleCodes ?? []),
			keyboard: submenuKeyboard(ctx, command, lang),
		};
	}
	const usages = visibleActions(ctx, command).map(
		(action) => `<code>${action.usage}</code>`,
	);
	const panel = PANEL_LABEL_IDS[command.id];
	return {
		text: [
			`<b>${t(lang, panel.title)}</b>`,
			"",
			t(lang, panel.description),
			"",
			...usages,
			"",
			t(lang, "menu.chooseAction"),
		].join("\n"),
		keyboard: submenuKeyboard(ctx, command, lang),
	};
}

/**
 * The signed-in menu: the help text with its keyboard attached.
 *
 * Resolves the viewer itself rather than reading `ctx.viewerContext`:
 * `/start` and `/help` run on the pre-login surface, *before* the guard has
 * built that context — exactly like the post-login dashboard. A callback
 * behind the guard simply re-resolves the same link.
 */
export async function replySignedInMenu(
	ctx: BotContext,
	db: DatabaseHandle,
	config: AppConfig,
): Promise<void> {
	const linked = await resolveLinkedViewer(db, String(ctx.from?.id ?? ""));
	if (!linked) return;
	const viewerCtx = createContext({
		db,
		config,
		request: { ipAddress: null, userAgent: BOT_USER_AGENT },
		viewer: linked.viewer,
	});
	const panel = buildMainMenuPanel(viewerCtx, ctx.lang);
	await ctx.reply(panel.text, {
		parse_mode: "HTML",
		reply_markup: panel.keyboard,
	});
}

/** Run one menu action as the linked viewer. */
async function runMenuAction(
	ctx: BotContext,
	action: MenuActionId,
	{ db, config }: MenuDependencies,
): Promise<void> {
	switch (action) {
		case "dashboard": {
			const viewerCtx = ctx.viewerContext;
			const viewer = ctx.viewer;
			if (!viewerCtx || !viewer) return;
			await showDashboard({
				reply: (text, options) => ctx.reply(text, options),
				viewer,
				viewerCtx,
				lang: ctx.lang,
			});
			return;
		}
		case "profile":
			await replyProfile(ctx, db);
			return;
		case "tickets":
			await replyTickets(ctx);
			return;
		case "projects":
			await replyProjects(ctx);
			return;
		case "notifications":
			await replyNotifications(ctx);
			return;
		case "audit":
			await replyAudit(ctx);
			return;
		case "status":
			await replyStatus(ctx, config);
			return;
		case "newticket":
			await beginNewTicket(ctx);
			return;
		case "logout":
			await signOut(ctx, db);
			return;
		case "clear":
			await clearPrivateChat(ctx);
			return;
		case "language":
			await replyLanguagePicker(ctx);
			return;
		default:
			await ctx.reply(t(ctx.lang, "menu.actionUnavailable"));
	}
}

/**
 * The AI surface does not live on this bot.
 *
 * `/ask` and `/model` used to be served here; after the split they belong to
 * the AI chat bot, so the menu bot points there instead of answering — no
 * agent call, and no budget spent.
 */
export function registerMenuAiRedirects(composer: Composer<BotContext>): void {
	composer.command("ask", async (ctx) => {
		await ctx.reply(t(ctx.lang, "menu.askRedirect"));
	});
	composer.command("model", async (ctx) => {
		await ctx.reply(t(ctx.lang, "menu.modelRedirect"));
	});
}

function isMessageNotModified(error: unknown): boolean {
	return (
		error instanceof Error && error.message.includes("message is not modified")
	);
}

async function editMenuPanel(ctx: BotContext, panel: MenuPanel): Promise<void> {
	try {
		await ctx.editMessageText(panel.text, {
			parse_mode: "HTML",
			reply_markup: panel.keyboard,
		});
	} catch (error) {
		// A repeated tap can race the first edit. The requested panel is already
		// present, so Telegram's not-modified response is a successful no-op.
		if (!isMessageNotModified(error)) throw error;
	}
}

export function registerMenuHandlers(
	composer: Composer<BotContext>,
	deps: MenuDependencies,
): void {
	composer.callbackQuery(/^menu:(.+)$/, async (ctx) => {
		let acknowledgement: { text?: string; show_alert?: boolean } = {};
		try {
			const callback = parseMenuCallback(ctx.callbackQuery?.data ?? "");
			if (!callback) {
				acknowledgement = {
					text: t(ctx.lang, "menu.callbackUnavailable"),
					show_alert: true,
				};
				return;
			}
			const viewerCtx = ctx.viewerContext;
			if (!viewerCtx) return;
			if (callback.kind === "run" && !actionAllowed(viewerCtx, callback.action)) {
				acknowledgement = {
					text: t(ctx.lang, "menu.actionDenied"),
					show_alert: true,
				};
				return;
			}
			if (callback.kind === "main") {
				await editMenuPanel(ctx, buildMainMenuPanel(viewerCtx, ctx.lang));
				return;
			}
			if (callback.kind === "open") {
				const panel = buildCommandPanel(viewerCtx, callback.command, ctx.lang);
				if (!panel) {
					acknowledgement = {
						text: t(ctx.lang, "menu.entryDenied"),
						show_alert: true,
					};
					return;
				}
				await editMenuPanel(ctx, panel);
				return;
			}
			await runMenuAction(ctx, callback.action, deps);
		} finally {
			// Exactly one acknowledgement per tap, even when the feature threw:
			// an unanswered callback leaves the client's spinner running.
			await ctx.answerCallbackQuery(acknowledgement);
		}
	});
}