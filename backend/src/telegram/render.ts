/**
 * Message rendering.
 *
 * Telegram messages are plain text with a small HTML subset. Telegram has no
 * table primitive, so record lists render as **cards**: one short block per
 * record, its identifier in bold and its fields on a single line — readable on
 * a narrow phone screen without depending on monospace alignment the client
 * may not preserve. This module holds no state and performs no I/O, so
 * formatting is unit-testable.
 *
 * Every user-facing string comes from the language catalogs
 * (`./language`), keyed by the chat's resolved language: this module formats,
 * it never words. Values interpolated through `t()` are HTML-escaped there,
 * and `renderCards` escapes record values itself, so nothing raw enters a
 * message.
 */

import { t } from "./language";
import type { BotLanguage } from "./language";

/** Telegram's hard per-message limit. */
export const TELEGRAM_MESSAGE_LIMIT = 4096;

/** Between a card's fields — a symbol, identical in every language. */
const FIELD_SEPARATOR = " · ";

/** One record, ready to render as a card. */
export interface RecordCard {
	/** The record's identifier, rendered bold. */
	readonly primary: string;
	/** A human title, shown after an em dash when present. */
	readonly secondary?: string | null;
	/** The remaining fields, on one line; a null becomes the dash. */
	readonly fields: readonly (string | null)[];
}

/**
 * Render records as cards: `<b>primary</b> — secondary`, then the fields on
 * one line, with a blank line between records.
 *
 * Every value is HTML-escaped here (record values are not catalog strings, so
 * `t()` does not escape them), and an absent field renders as the shared dash
 * placeholder rather than an empty gap. Returns Telegram HTML — callers must
 * send it with `parse_mode: "HTML"`.
 */
export function renderCards(
	lang: BotLanguage,
	cards: readonly RecordCard[],
): string {
	const dash = t(lang, "value.dash");
	return cards
		.map((card) => {
			const head =
				card.secondary !== null && card.secondary !== undefined
					? `<b>${escapeHtml(card.primary)}</b> — ${escapeHtml(card.secondary)}`
					: `<b>${escapeHtml(card.primary)}</b>`;
			const fields = card.fields
				.map((field) => escapeHtml(field ?? dash))
				.join(FIELD_SEPARATOR);
			return fields === "" ? head : `${head}\n${fields}`;
		})
		.join("\n\n");
}

/** Escape the three HTML-significant characters for Telegram's HTML subset. */
export function escapeHtml(text: string): string {
	return text
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;");
}

/** Clip a reply to Telegram's limit, ending on a visible marker. */
export function clipToLimit(lang: BotLanguage, text: string): string {
	if (text.length <= TELEGRAM_MESSAGE_LIMIT) return text;
	return `${text.slice(0, TELEGRAM_MESSAGE_LIMIT - 20)}\n${t(lang, "clip.marker")}`;
}

/** "Page 2 of 5" style footer for paginated answers. */
export function pageFooter(
	lang: BotLanguage,
	page: number,
	totalPages: number,
): string {
	if (totalPages <= 1) return "";
	return t(lang, "page.footer", { page, total: totalPages });
}

/** The login instructions shown to any unlinked chat. */
export function renderLoginPrompt(lang: BotLanguage): string {
	return [
		t(lang, "loginPrompt.title"),
		"",
		t(lang, "loginPrompt.step1"),
		t(lang, "loginPrompt.step2"),
		"",
		t(lang, "loginPrompt.clearHint"),
		"",
		t(lang, "loginPrompt.fallback"),
		t(lang, "loginPrompt.fallbackCommand"),
	].join("\n");
}

/** The roles that may open a ticket — the menu's one role-gated entry. */
const TICKET_CREATOR_ROLES: readonly string[] = [
	"DEPT_HEAD",
	"HR_MANAGER",
	"SUPER_ADMIN",
	"TECH_LEAD",
];

/**
 * The signed-in command menu, one line per command.
 *
 * `/newticket` is the only role-gated entry — every other command is open to
 * any linked viewer — so the same list is exactly what `/help` and the
 * dashboard show, each tailored to the viewer's roles. The AI surface
 * (`/ask`, `/model`) lives on the AI chat bot, not on this menu.
 */
function commandMenu(
	lang: BotLanguage,
	roleCodes: readonly string[],
): string[] {
	const lines = [
		t(lang, "cmd.notifications"),
		t(lang, "cmd.lookup"),
		t(lang, "cmd.audit"),
		t(lang, "cmd.status"),
		t(lang, "cmd.dashboard"),
		t(lang, "cmd.profile"),
	];
	if (TICKET_CREATOR_ROLES.some((role) => roleCodes.includes(role))) {
		lines.push(t(lang, "cmd.newticket"));
	}
	lines.push(t(lang, "cmd.clear"));
	lines.push(t(lang, "cmd.logout"));
	return lines;
}

/** The `/help` overview: the signed-in command menu. */
export function renderHelp(
	lang: BotLanguage,
	roleCodes: readonly string[],
): string {
	return [
		t(lang, "help.menuTitle"),
		"",
		...commandMenu(lang, roleCodes),
		"",
		t(lang, "help.askAi"),
	].join("\n");
}

/** The dashboard's two counts, or null when a read was refused. */
export interface DashboardCounts {
	/** Open tickets assigned to the viewer, or null when unauthorized. */
	readonly myOpenTickets: number | null;
	/** The viewer's notifications, or null when unauthorized. */
	readonly notifications: number | null;
}

/** What the dashboard shows: who the viewer is and what waits for them. */
export interface DashboardRenderInput {
	readonly fullName: string;
	readonly userCode: string;
	readonly department: string | null;
	readonly roleCodes: readonly string[];
	readonly counts: DashboardCounts;
}

/**
 * Render the dashboard.
 *
 * Identity first, then the two counts — a dash marks a read authorization
 * refused, never a number and never an error — then the role-appropriate
 * command menu.
 */
export function renderDashboard(
	lang: BotLanguage,
	input: DashboardRenderInput,
): string {
	const { fullName, userCode, department, roleCodes, counts } = input;
	const dash = t(lang, "value.dash");
	return [
		`<b>${escapeHtml(fullName)}</b> <i>(${escapeHtml(userCode)})</i>`,
		t(lang, "dashboard.department", {
			value: department ? escapeHtml(department) : dash,
		}),
		"",
		t(lang, "dashboard.openTickets", { count: counts.myOpenTickets ?? dash }),
		t(lang, "dashboard.notifications", {
			count: counts.notifications ?? dash,
		}),
		"",
		...commandMenu(lang, roleCodes),
	].join("\n");
}

/** What the profile shows: the linked account and the link facts. */
export interface ProfileRenderInput {
	readonly fullName: string;
	readonly userCode: string;
	readonly email: string;
	readonly department: string | null;
	readonly roleCodes: readonly string[];
	readonly linkedSince: string | null;
	readonly lastSeen: string | null;
	readonly telegramUsername: string | null;
}

/**
 * Render the linked account.
 *
 * Every value belongs to the viewer themself and is escaped before it enters
 * the message, so a crafted name or username cannot inject markup; a missing
 * value renders as a dash. No other user's data and no secrets appear here.
 */
export function renderProfile(
	lang: BotLanguage,
	input: ProfileRenderInput,
): string {
	const {
		fullName,
		userCode,
		email,
		department,
		roleCodes,
		linkedSince,
		lastSeen,
		telegramUsername,
	} = input;
	const dash = t(lang, "value.dash");
	const roles =
		roleCodes.length > 0 ? roleCodes.map(escapeHtml).join(", ") : dash;
	const lines = [
		t(lang, "profile.title"),
		"",
		t(lang, "profile.name", { value: escapeHtml(fullName) }),
		t(lang, "profile.userCode", { value: escapeHtml(userCode) }),
		t(lang, "profile.email", { value: escapeHtml(email) }),
		t(lang, "profile.department", {
			value: department ? escapeHtml(department) : dash,
		}),
		t(lang, "profile.roles", { value: roles }),
		t(lang, "profile.linkedSince", { value: linkedSince ?? dash }),
		t(lang, "profile.lastSeen", { value: lastSeen ?? dash }),
	];
	if (telegramUsername)
		lines.push(
			t(lang, "profile.telegram", { value: escapeHtml(telegramUsername) }),
		);
	return lines.join("\n");
}