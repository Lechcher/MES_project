/**
 * The feature surface.
 *
 * One file per feature, all mounted behind the authentication guard:
 *
 * - `/notifications` — the notification log, newest first (the same rows the
 *   web surface's management log shows; the notification log is
 *   management-only, and this surface enforces exactly that gate).
 * - `/lookup` and its subcommands — read-only module lookups reusing the
 *   domain functions, so department scoping and per-module authorization are
 *   the web app's, not a re-implementation.
 * - `/newticket` — the guided job-ticket flow, gated to the roles permitted
 *   to create tickets, writing through the same `createTask` domain function
 *   the mutation calls.
 * - `/audit` — recent audit entries under the existing Audit Log gate.
 * - `/status` — service health plus recent failures, secrets never included.
 *
 * Every reply-producing body is an exported helper: the slash command and the
 * menu bot's inline-keyboard callback call the same function, so a button tap
 * can never drift from the command it mirrors.
 *
 * Registered behind the guard: `ctx.viewerContext` is always present here.
 */

import type { Composer } from "grammy";
import type { AppConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import { listAuditLogs } from "../../domain/audit-log";
import { listNotifications as listNotificationRows } from "../../domain/settings";
import { createTask, listTasks } from "../../domain/tasks";
import { authorize, hasRole } from "../../graphql/access";
import type { BotContext } from "../bot-context";
import { t } from "../language";
import { clipToLimit, escapeHtml, renderCards } from "../render";
import { handleNewTicketText, hasDraft, startNewTicket } from "./newticket";

export interface FeatureCommandDependencies {
	db: DatabaseHandle;
	config: AppConfig;
}

/** Roles allowed to create tickets — the web surface's `createTask` policy. */
export const TICKET_CREATORS = [
	"DEPT_HEAD",
	"HR_MANAGER",
	"SUPER_ADMIN",
	"TECH_LEAD",
] as const;

/* ------------------------------------------------------------------ */
/* /notifications                                                     */
/* ------------------------------------------------------------------ */

export async function replyNotifications(ctx: BotContext): Promise<void> {
	const viewerCtx = ctx.viewerContext;
	if (!viewerCtx) return;
	const lang = ctx.lang;
	// The same operation policy the GraphQL notification log uses:
	// management roles. Others are refused before any row is read.
	try {
		authorize(viewerCtx, "notifications");
	} catch {
		await ctx.reply(t(lang, "notifications.denied"));
		return;
	}

	const page = await listNotificationRows(viewerCtx, {
		offset: 0,
		limit: 10,
	});
	if (page.nodes.length === 0) {
		await ctx.reply(t(lang, "notifications.none"));
		return;
	}

	const dash = t(lang, "value.dash");
	const cards = page.nodes.map((row) => ({
		primary: row.template ?? dash,
		fields: [
			row.channel,
			row.status,
			row.createdAt.toISOString().slice(0, 16).replace("T", " "),
		],
	}));
	await ctx.reply(
		clipToLimit(
			lang,
			`${t(lang, "notifications.title", {
				total: page.totalCount,
			})}\n${renderCards(lang, cards)}`,
		),
		{ parse_mode: "HTML" },
	);
}

/* ------------------------------------------------------------------ */
/* /lookup                                                            */
/* ------------------------------------------------------------------ */

export async function replyLookup(ctx: BotContext): Promise<void> {
	await ctx.reply(
		[
			"<b>Lookup</b> — pick a view:",
			"/tickets [search] — job tickets",
			"/projects [search] — projects",
			"",
			"Planning &amp; Performance information is available through the AI chat bot —",
			"its agent answers with the same data these views show.",
		].join("\n"),
		{ parse_mode: "HTML" },
	);
}

export async function replyTickets(
	ctx: BotContext,
	search = "",
): Promise<void> {
	const viewerCtx = ctx.viewerContext;
	if (!viewerCtx) return;
	const lang = ctx.lang;
	try {
		const scope = authorize(viewerCtx, "tasks");
		const page = await listTasks(viewerCtx, scope, {
			filter: { search: search === "" ? null : search },
			offset: 0,
			limit: 10,
		});
		if (page.nodes.length === 0) {
			await ctx.reply(t(lang, "tickets.none"));
			return;
		}
		const dash = t(lang, "value.dash");
		const cards = page.nodes.map((task) => ({
			primary: task.taskCode,
			secondary: task.title,
			fields: [
				task.state,
				task.priority,
				task.progressPercentage > 0 ? `${task.progressPercentage}%` : dash,
			],
		}));
		await ctx.reply(
			clipToLimit(
				lang,
				`${t(lang, "tickets.title", {
					total: page.pageInfo.totalCount,
				})}\n${renderCards(lang, cards)}`,
			),
			{ parse_mode: "HTML" },
		);
	} catch {
		await ctx.reply(t(lang, "tickets.denied"));
	}
}

export async function replyProjects(
	ctx: BotContext,
	search = "",
): Promise<void> {
	const viewerCtx = ctx.viewerContext;
	if (!viewerCtx) return;
	const lang = ctx.lang;
	try {
		const scope = authorize(viewerCtx, "projects");
		const { listProjects } = await import("../../domain/tasks");
		const page = await listProjects(viewerCtx, scope, {
			filter: { search: search === "" ? null : search },
			offset: 0,
			limit: 10,
		});
		if (page.nodes.length === 0) {
			await ctx.reply(t(lang, "projects.none"));
			return;
		}
		const cards = page.nodes.map((project) => ({
			primary: project.code,
			secondary: project.name,
			fields: [
				t(lang, project.isActive ? "value.active" : "value.inactive"),
			],
		}));
		await ctx.reply(
			clipToLimit(
				lang,
				`${t(lang, "projects.title", {
					total: page.pageInfo.totalCount,
				})}\n${renderCards(lang, cards)}`,
			),
			{ parse_mode: "HTML" },
		);
	} catch {
		await ctx.reply(t(lang, "projects.denied"));
	}
}

/* ------------------------------------------------------------------ */
/* /newticket                                                         */
/* ------------------------------------------------------------------ */

export async function beginNewTicket(ctx: BotContext): Promise<void> {
	const viewerCtx = ctx.viewerContext;
	const viewer = ctx.viewer;
	if (!viewerCtx || !viewer) return;
	const lang = ctx.lang;

	// Authorize *before* the first prompt: an unauthorized user is never
	// asked for details they could not submit anyway.
	if (!hasRole(viewerCtx, ...TICKET_CREATORS)) {
		await ctx.reply(t(lang, "newticket.denied"));
		return;
	}

	startNewTicket(String(ctx.chat?.id ?? ""), {
		title: "",
		taskType: null,
		priority: null,
		assigneeIds: [],
		description: null,
		step: "title",
	});
	await ctx.reply(t(lang, "newticket.start"));
}

/* ------------------------------------------------------------------ */
/* /audit + /status                                                   */
/* ------------------------------------------------------------------ */

export async function replyAudit(ctx: BotContext): Promise<void> {
	const viewerCtx = ctx.viewerContext;
	if (!viewerCtx) return;
	const lang = ctx.lang;
	try {
		authorize(viewerCtx, "auditLogs");
	} catch {
		await ctx.reply(t(lang, "audit.denied"));
		return;
	}

	const page = await listAuditLogs(viewerCtx, { offset: 0, limit: 10 });
	if (page.nodes.length === 0) {
		await ctx.reply(t(lang, "audit.none"));
		return;
	}
	const dash = t(lang, "value.dash");
	const cards = page.nodes.map((event) => ({
		primary: event.action,
		fields: [
			event.moduleCode ?? dash,
			event.createdAt.toISOString().slice(0, 16).replace("T", " "),
		],
	}));
	await ctx.reply(
		clipToLimit(
			lang,
			`${t(lang, "audit.title", { total: page.totalCount })}\n${renderCards(
				lang,
				cards,
			)}`,
		),
		{ parse_mode: "HTML" },
	);
}

export async function replyStatus(
	ctx: BotContext,
	config: AppConfig,
): Promise<void> {
	const viewerCtx = ctx.viewerContext;
	if (!viewerCtx) return;
	const lang = ctx.lang;
	try {
		authorize(viewerCtx, "appSettings");
	} catch {
		await ctx.reply(t(lang, "status.denied"));
		return;
	}

	// Health comes from the service's own liveness contract; failures come
	// from the notification log, which records every delivery failure.
	// Never secrets, tokens, or credential material.
	const failed = await listNotificationRows(viewerCtx, {
		filter: { status: "FAILED" },
		offset: 0,
		limit: 5,
	});

	const dash = t(lang, "value.dash");
	const lines = [
		t(lang, "status.title"),
		t(lang, "status.env", { value: escapeHtml(config.env) }),
		t(lang, "status.uptime", { minutes: Math.floor(process.uptime() / 60) }),
		t(lang, "status.failedDeliveries", {
			recent: failed.nodes.length,
			total: failed.totalCount,
		}),
	];
	if (failed.nodes.length === 0) {
		lines.push(t(lang, "status.none"));
	} else {
		for (const row of failed.nodes) {
			lines.push(
				`  ${row.template ?? dash} — ${escapeHtml(
					row.errorMessage ?? t(lang, "status.unknownError"),
				)}`,
			);
		}
	}
	await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
}

/* ------------------------------------------------------------------ */
/* Registration                                                       */
/* ------------------------------------------------------------------ */

export function registerFeatureCommands(
	composer: Composer<BotContext>,
	// Handlers read the database and configuration off `ctx.viewerContext`,
	// not from the registration dependencies.
	{ config }: FeatureCommandDependencies,
): void {
	composer.command("notifications", replyNotifications);
	composer.command("lookup", replyLookup);
	composer.command("tickets", async (ctx) => {
		await replyTickets(ctx, (ctx.match ?? "").toString().trim());
	});
	composer.command("projects", async (ctx) => {
		await replyProjects(ctx, (ctx.match ?? "").toString().trim());
	});
	composer.command("newticket", beginNewTicket);
	composer.command("audit", replyAudit);

	// Draft continuation: a chat mid-flow sends plain text that belongs to
	// the flow, not to a command. Registered after the commands (so commands
	// still win) and before the bot's catch-all fallback.
	composer.on("message:text", async (ctx, next) => {
		const chatId = String(ctx.chat?.id ?? "");
		if (!hasDraft(chatId)) return next();
		const handled = await handleNewTicketText(
			ctx,
			ctx.viewerContext,
			ctx.message?.text ?? "",
			{ createTask: createTask as never },
		);
		if (handled) return;
		return next();
	});

	composer.command("status", async (ctx) => {
		await replyStatus(ctx, config);
	});
}