/**
 * Menu keyboard tests.
 *
 * The keyboard is the menu, so its buttons are the authorization surface:
 * a role must never be offered a feature it cannot run. These cases pin the
 * button set per role against the same operation policies the commands use —
 * an employee gets their own lookups, an HR manager adds the management views,
 * and only the technical roles get audit and server status.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import type { RoleCode } from "../db/enums";
import { createTestDatabase, type TestDatabase } from "../db/test-db";
import {
	createContext,
	type Viewer,
	type ViewerContext,
} from "../graphql/context";
import {
	buildCommandPanel,
	buildMainMenuPanel,
	buildMenuKeyboard,
	MENU_ACTIONS,
	MENU_CALLBACK_MAX_DATA_LENGTH,
	MENU_CALLBACK_PREFIX,
	MENU_COMMANDS,
	MENU_MAIN_ENTRIES,
	menuButtons,
	parseMenuCallback,
} from "./menu";

let testDb: TestDatabase;
let db: DatabaseHandle;

function viewerCtx(roleCodes: RoleCode[]): ViewerContext {
	const viewer: Viewer = {
		id: "menu-user",
		userCode: "U-MENU",
		fullName: "Menu User",
		email: "menu@mes.local",
		departmentId: null,
		isActive: true,
		roleCodes,
	};
	return createContext({
		db,
		config: loadConfig({ NODE_ENV: "test" }),
		request: { ipAddress: null, userAgent: "telegram-bot" },
		viewer,
	});
}

function buttonActions(roleCodes: RoleCode[], lang: "en" | "vi" = "en"): string[] {
	return menuButtons(viewerCtx(roleCodes), lang).map((button) => button.action);
}

function buttonLabels(keyboard: unknown): string[] {
	return (
		(keyboard as { inline_keyboard?: Array<Array<{ text?: string }>> })
			.inline_keyboard ?? []
	)
		.flat()
		.map((button) => button.text ?? "");
}

function callbackValues(keyboard: unknown): string[] {
	return (
		(keyboard as { inline_keyboard?: Array<Array<{ callback_data?: string }>> })
			.inline_keyboard ?? []
	)
		.flat()
		.map((button) => button.callback_data ?? "");
}

function keyboardRows(keyboard: unknown): string[][] {
	return (
		(keyboard as { inline_keyboard?: Array<Array<{ callback_data?: string }>> })
			.inline_keyboard ?? []
	).map((row) => row.map((button) => button.callback_data ?? ""));
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
});

afterAll(async () => {
	await testDb.close();
});

describe("menu buttons follow the viewer's roles", () => {
	test("an employee gets their own lookups and nothing management", () => {
		const actions = buttonActions(["EMPLOYEE"]);
		expect(actions).toContain("dashboard");
		expect(actions).toContain("profile");
		expect(actions).toContain("tickets");
		expect(actions).toContain("help");
		expect(actions).toContain("logout");
		expect(actions).not.toContain("projects");
		expect(actions).not.toContain("notifications");
		expect(actions).not.toContain("audit");
		expect(actions).not.toContain("status");
		expect(actions).not.toContain("newticket");
	});

	test("an HR manager adds projects, notifications and ticket creation", () => {
		const actions = buttonActions(["HR_MANAGER"]);
		expect(actions).toContain("projects");
		expect(actions).toContain("notifications");
		expect(actions).toContain("newticket");
		expect(actions).not.toContain("audit");
		expect(actions).not.toContain("status");
	});

	test("a technical lead gets the whole menu", () => {
		const actions = buttonActions(["TECH_LEAD"]);
		for (const action of [
			"dashboard",
			"profile",
			"tickets",
			"projects",
			"notifications",
			"audit",
			"status",
			"newticket",
			"help",
			"logout",
		]) {
			expect(actions).toContain(action);
		}
	});
});

describe("the keyboard is namespaced and well formed", () => {
	test("every main-menu button is a panel or an action with bounded data", () => {
		const callbacks = callbackValues(buildMenuKeyboard(viewerCtx(["TECH_LEAD"]), "en"));
		// Every authorized entry is offered: the panels, plus the two direct
		// cleanup buttons.
		expect(callbacks.length).toBe(MENU_MAIN_ENTRIES.length);
		for (const callback of callbacks) {
			expect(
				callback.startsWith(`${MENU_CALLBACK_PREFIX}open:`) ||
					callback.startsWith(`${MENU_CALLBACK_PREFIX}run:`),
			).toBe(true);
			expect(callback.length).toBeLessThanOrEqual(MENU_CALLBACK_MAX_DATA_LENGTH);
		}
		expect(callbacks).toContain("menu:run:clear");
		expect(callbacks).toContain("menu:run:language");
	});

	test("the main keyboard is compact: at most two buttons per row", () => {
		const rows = keyboardRows(buildMenuKeyboard(viewerCtx(["TECH_LEAD"]), "en"));
		for (const row of rows) {
			expect(row.length).toBeLessThanOrEqual(2);
			expect(row.length).toBeGreaterThan(0);
		}
		// Twelve entries fit in six rows, not twelve.
		expect(rows.length).toBe(MENU_MAIN_ENTRIES.length / 2);
	});

	test("a submenu keyboard keeps its rows at two buttons each", () => {
		const rows = keyboardRows(
			buildCommandPanel(viewerCtx(["TECH_LEAD"]), "tickets", "en")?.keyboard,
		);
		for (const row of rows) {
			expect(row.length).toBeLessThanOrEqual(2);
		}
		// Both leaf actions share one row, and Main menu closes the panel.
		expect(rows).toEqual([
			["menu:run:tickets", "menu:run:newticket"],
			["menu:main"],
		]);
	});
});

describe("command panels", () => {
	test("the main panel renders signed-in help with its navigation keyboard", () => {
		const panel = buildMainMenuPanel(viewerCtx(["EMPLOYEE"]), "en");
		expect(panel.text).toContain("MES menu bot");
		expect(callbackValues(panel.keyboard)).toContain("menu:open:dashboard");
		expect(callbackValues(panel.keyboard)).not.toContain("menu:open:audit");
	});

	test("every panel has guidance, authorized leaf actions, and Main menu", () => {
		const ctx = viewerCtx(["TECH_LEAD"]);
		for (const command of MENU_COMMANDS) {
			const panel = buildCommandPanel(ctx, command.id, "en");
			expect(panel).not.toBeNull();
			const callbacks = callbackValues(panel?.keyboard);
			expect(callbacks).toContain("menu:main");
			for (const actionId of command.actions) {
				expect(callbacks).toContain(`menu:run:${actionId}`);
				const action = MENU_ACTIONS.find((candidate) => candidate.id === actionId);
				expect(panel?.text).toContain(action?.usage ?? "");
			}
			for (const callback of callbacks) {
				expect(callback.startsWith(MENU_CALLBACK_PREFIX)).toBe(true);
				expect(callback.length).toBeLessThanOrEqual(MENU_CALLBACK_MAX_DATA_LENGTH);
			}
		}
	});

	test("restricted panels are absent and ticket creation is gated in both panels", () => {
		const employee = viewerCtx(["EMPLOYEE"]);
		for (const command of ["projects", "notifications", "audit", "status", "newticket"] as const) {
			expect(buildCommandPanel(employee, command, "en")).toBeNull();
		}
		const employeeTickets = buildCommandPanel(employee, "tickets", "en");
		expect(callbackValues(employeeTickets?.keyboard)).toContain("menu:run:tickets");
		expect(callbackValues(employeeTickets?.keyboard)).not.toContain("menu:run:newticket");

		const creator = viewerCtx(["HR_MANAGER"]);
		expect(callbackValues(buildCommandPanel(creator, "tickets", "en")?.keyboard)).toContain(
			"menu:run:newticket",
		);
		expect(buildCommandPanel(creator, "newticket", "en")?.text).toContain(
			"/cancel",
		);
	});

	test("help is a reference panel and sign out explains the shared confirmation", () => {
		const ctx = viewerCtx(["EMPLOYEE"]);
		expect(buildCommandPanel(ctx, "help", "en")?.text).toContain("/clear");
		expect(callbackValues(buildCommandPanel(ctx, "help", "en")?.keyboard)).toEqual([
			"menu:main",
		]);
		const signOut = buildCommandPanel(ctx, "logout", "en");
		expect(signOut?.text).toContain("both bots");
		expect(signOut?.text).toContain("/logout");
		expect(callbackValues(signOut?.keyboard)).toEqual([
			"menu:run:logout",
			"menu:main",
		]);
	});

	test("the Vietnamese menu renders labels, titles, and buttons from the Vietnamese catalog", () => {
		const ctx = viewerCtx(["TECH_LEAD"]);
		const main = buildMainMenuPanel(ctx, "vi");
		expect(main.text).toContain("Bot menu MES");
		const tickets = buildCommandPanel(ctx, "tickets", "vi");
		expect(tickets?.text).toContain("Ticket");
		expect(buttonLabels(tickets?.keyboard)).toContain("🎫 Danh sách ticket");
		expect(buttonLabels(tickets?.keyboard)).toContain("🏠 Menu chính");
		// The same role gate holds: an employee's Vietnamese menu is the same
		// authorized set, only re-worded.
		const employee = buildMainMenuPanel(viewerCtx(["EMPLOYEE"]), "vi");
		expect(callbackValues(employee.keyboard)).not.toContain("menu:open:audit");

		// The two direct cleanup buttons are Vietnamese too.
		const labels = buttonLabels(main.keyboard);
		expect(labels).toContain("🧹 Dọn chat");
		expect(labels).toContain("🌐 Ngôn ngữ");
	});
});

describe("menu callback parsing", () => {
	test("recognizes Main menu, every command panel, and every leaf action", () => {
		expect(parseMenuCallback("menu:main")).toEqual({ kind: "main" });
		for (const command of MENU_COMMANDS) {
			expect(parseMenuCallback(`menu:open:${command.id}`)).toEqual({
				kind: "open",
				command: command.id,
			});
		}
		for (const action of MENU_ACTIONS) {
			expect(parseMenuCallback(`menu:run:${action.id}`)).toEqual({
				kind: "run",
				action: action.id,
			});
		}
	});

	test("maps every flat-menu callback to its submenu, including sign out", () => {
		for (const command of MENU_COMMANDS) {
			expect(parseMenuCallback(`menu:${command.id}`)).toEqual({
				kind: "open",
				command: command.id,
			});
		}
	});

	test("rejects unknown, malformed, foreign, and oversized callback data", () => {
		for (const data of [
			"menu:unknown",
			"menu:open:unknown",
			"menu:run:unknown",
			"menu:open:",
			"other:profile",
			`menu:${"x".repeat(MENU_CALLBACK_MAX_DATA_LENGTH)}`,
		]) {
			expect(parseMenuCallback(data)).toBeNull();
		}
	});
});