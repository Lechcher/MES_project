/**
 * Rendering tests.
 *
 * Formatting is pure, so the properties worth pinning are the ones a broken
 * render would lose silently: the card structure (identifier bold, fields on
 * one line, blank line between records), HTML escaping (a title with `<` must
 * not break the message), the dash placeholder for an absent field, clipping
 * to Telegram's limit, the role-aware help listing, and the language seam —
 * the same render in Vietnamese must come from the catalog, with stored
 * values untouched.
 */

import { describe, expect, test } from "bun:test";
import { vi } from "./language/vi";
import {
	clipToLimit,
	escapeHtml,
	pageFooter,
	renderCards,
	renderDashboard,
	renderHelp,
	renderLoginPrompt,
	renderProfile,
	TELEGRAM_MESSAGE_LIMIT,
} from "./render";

describe("renderCards", () => {
	test("renders one card per record: bold identifier, field line, blank line", () => {
		const cards = renderCards("en", [
			{
				primary: "T202612-0006",
				secondary: "Telegram submenu live smoke ticket",
				fields: ["REQ", "MEDIUM", "50%"],
			},
			{
				primary: "PRJ-MES",
				secondary: "MES Rollout",
				fields: ["active"],
			},
		]);
		expect(cards).toContain("<b>T202612-0006</b> — Telegram submenu live smoke ticket");
		expect(cards).toContain("REQ · MEDIUM · 50%");
		// A blank line separates the two records, so a wrap never joins them.
		expect(cards).toContain("50%\n\n<b>PRJ-MES</b>");
		// No monospace block and no column padding anywhere.
		expect(cards).not.toContain("<pre>");
		expect(cards).not.toContain("─");
	});

	test("a card without a secondary title is one line plus its fields", () => {
		const cards = renderCards("en", [
			{ primary: "TASK_APPROVED", fields: ["telegram", "SENT", "2026-12-01 03:21"] },
		]);
		expect(cards).toBe(
			"<b>TASK_APPROVED</b>\ntelegram · SENT · 2026-12-01 03:21",
		);
	});

	test("a card without fields is just its bold identifier", () => {
		expect(renderCards("en", [{ primary: "T-0010", fields: [] }])).toBe(
			"<b>T-0010</b>",
		);
	});

	test("a null or absent field renders as the dash placeholder", () => {
		const cards = renderCards("en", [
			{ primary: "T-0010", secondary: "Roadmap review slot", fields: ["REQ", null] },
		]);
		expect(cards).toContain("REQ · —");
		// The Vietnamese dash is the Vietnamese catalog's dash.
		expect(renderCards("vi", [{ primary: "T-0010", fields: [null] }])).toBe(
			`<b>T-0010</b>\n${vi["value.dash"]}`,
		);
	});

	test("a crafted title cannot inject markup", () => {
		const cards = renderCards("en", [
			{
				primary: "T-1",
				secondary: "Fix <b>reactor</b> & pump",
				fields: ["REQ"],
			},
		]);
		expect(cards).toContain("&lt;b&gt;reactor&lt;/b&gt; &amp; pump");
		expect(cards).not.toContain("<b>reactor</b>");
	});

	test("the Vietnamese card keeps record values and localizes nothing", () => {
		const cards = renderCards("vi", [
			{
				primary: "PRJ-QA",
				secondary: "Quality Gates",
				fields: ["active"],
			},
		]);
		expect(cards).toBe("<b>PRJ-QA</b> — Quality Gates\nactive");
	});
});

describe("escapeHtml", () => {
	test("escapes the three significant characters", () => {
		expect(escapeHtml("<b>&</b>")).toBe("&lt;b&gt;&amp;&lt;/b&gt;");
	});
});

describe("clipToLimit", () => {
	test("passes short messages through untouched", () => {
		expect(clipToLimit("en", "short")).toBe("short");
	});

	test("clips oversized messages with a visible marker", () => {
		const clipped = clipToLimit("en", "x".repeat(TELEGRAM_MESSAGE_LIMIT + 500));
		expect(clipped.length).toBeLessThanOrEqual(TELEGRAM_MESSAGE_LIMIT);
		expect(clipped.endsWith("… (truncated)")).toBe(true);
	});
});

describe("pageFooter", () => {
	test("is empty for a single page", () => {
		expect(pageFooter("en", 1, 1)).toBe("");
	});

	test("numbers the pages otherwise", () => {
		expect(pageFooter("en", 2, 5)).toBe("\n<i>Page 2 of 5</i>");
		expect(pageFooter("vi", 2, 5)).toBe("\n<i>Trang 2/5</i>");
	});
});

describe("help and login prompt", () => {
	test("the help lists /newticket only for ticket creators", () => {
		const manager = renderHelp("en", ["DEPT_HEAD"]);
		const employee = renderHelp("en", ["EMPLOYEE"]);
		expect(manager).toContain("/newticket");
		expect(employee).not.toContain("/newticket");
	});

	test("the login prompt names the preferred flow first", () => {
		const prompt = renderLoginPrompt("en");
		expect(prompt.indexOf("/link")).toBeGreaterThan(-1);
		expect(prompt.indexOf("/link")).toBeLessThan(prompt.indexOf("/login"));
	});

	test("the login prompt advertises the private-chat cleanup command", () => {
		const prompt = renderLoginPrompt("en");
		expect(prompt).toContain("/clear");
		expect(prompt).toContain("private chats only");
	});

	test("the Vietnamese login prompt is the catalog's Vietnamese text", () => {
		const prompt = renderLoginPrompt("vi");
		expect(prompt).toContain(vi["loginPrompt.title"]);
		expect(prompt).toContain(vi["loginPrompt.step2"]);
		expect(prompt).toContain("/link LINK-XXXX");
	});
});

describe("dashboard and profile", () => {
	const counts = { myOpenTickets: 3, notifications: 7 };

	test("the dashboard shows identity, counts, and the role menu", () => {
		const dashboard = renderDashboard("en", {
			fullName: "Chain User",
			userCode: "U-CHAIN",
			department: "Headquarters",
			roleCodes: ["EMPLOYEE"],
			counts,
		});
		expect(dashboard).toContain("Chain User");
		expect(dashboard).toContain("U-CHAIN");
		expect(dashboard).toContain("open tickets assigned to you: 3");
		expect(dashboard).toContain("notifications: 7");
		expect(dashboard).toContain("/dashboard");
	});

	test("a refused count renders a dash, never a number or an error", () => {
		const dashboard = renderDashboard("en", {
			fullName: "Chain User",
			userCode: "U-CHAIN",
			department: null,
			roleCodes: ["EMPLOYEE"],
			counts: { myOpenTickets: null, notifications: null },
		});
		expect(dashboard).toContain("Department: —");
		expect(dashboard).toContain("open tickets assigned to you: —");
		expect(dashboard).toContain("notifications: —");
	});

	test("the Vietnamese dashboard keeps stored values and localizes labels", () => {
		const dashboard = renderDashboard("vi", {
			fullName: "Chain User",
			userCode: "U-CHAIN",
			department: "Headquarters",
			roleCodes: ["EMPLOYEE"],
			counts,
		});
		// Labels localized; record values untouched.
		expect(dashboard).toContain("Chain User");
		expect(dashboard).toContain("U-CHAIN");
		expect(dashboard).toContain(
			"ticket đang mở được giao cho bạn: 3",
		);
		expect(dashboard).toContain("thông báo: 7");
		expect(dashboard).toContain("Phòng ban: Headquarters");
	});

	test("a crafted name cannot inject markup", () => {
		const dashboard = renderDashboard("en", {
			fullName: "<b>evil</b>",
			userCode: "U-X",
			department: null,
			roleCodes: [],
			counts,
		});
		expect(dashboard).toContain("&lt;b&gt;evil&lt;/b&gt;");
		expect(dashboard).not.toContain("<b>evil</b>");
	});

	test("the profile lists the linked account, with a dash for gaps", () => {
		const profile = renderProfile("en", {
			fullName: "Chain User",
			userCode: "U-CHAIN",
			email: "chain@mes.local",
			department: null,
			roleCodes: ["EMPLOYEE"],
			linkedSince: "2026-12-01 03:21",
			lastSeen: null,
			telegramUsername: "chain_user",
		});
		expect(profile).toContain("name: Chain User");
		expect(profile).toContain("email: chain@mes.local");
		expect(profile).toContain("department: —");
		expect(profile).toContain("last seen: —");
		expect(profile).toContain("telegram: @chain_user");
	});

	test("the Vietnamese profile localizes every label", () => {
		const profile = renderProfile("vi", {
			fullName: "Chain User",
			userCode: "U-CHAIN",
			email: "chain@mes.local",
			department: "Headquarters",
			roleCodes: ["EMPLOYEE"],
			linkedSince: "2026-12-01 03:21",
			lastSeen: "2026-12-01 08:43",
			telegramUsername: "chain_user",
		});
		expect(profile).toContain(vi["profile.title"]);
		expect(profile).toContain("tên: Chain User");
		expect(profile).toContain("email: chain@mes.local");
		expect(profile).toContain("phòng ban: Headquarters");
		expect(profile).toContain("telegram: @chain_user");
	});
});