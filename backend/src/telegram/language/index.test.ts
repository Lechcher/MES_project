/**
 * Language catalog tests.
 *
 * The properties worth pinning are the ones a broken catalog loses silently:
 * a key that exists in English but not Vietnamese (a Vietnamese reader losing
 * a surface), a lookup with an unknown language or id (must render English,
 * never a key or a crash), and interpolated values (must be HTML-escaped so a
 * title with `<` cannot break the message).
 */

import { describe, expect, test } from "bun:test";
import { en, type MessageId } from "./en";
import { isBotLanguage, t } from "./index";
import { vi } from "./vi";

const englishKeys = Object.keys(en) as MessageId[];

describe("catalog parity", () => {
	test("every English key has a Vietnamese entry", () => {
		const missing = englishKeys.filter((key) => {
			const value = vi[key];
			return typeof value !== "string" || value.trim() === "";
		});
		expect(missing).toEqual([]);
	});

	test("Vietnamese does not invent extra keys", () => {
		const extra = Object.keys(vi).filter(
			(key) => !(key in en),
		);
		expect(extra).toEqual([]);
	});

	test("a Vietnamese entry differs from its English one", () => {
		// Guards a copy-paste catalog that passes parity but says nothing.
		// These are identical on purpose: a label, an emoji-only marker, or a
		// placeholder-only line where Vietnamese legitimately uses the same
		// text (an email label, the language names, the em dash).
		const intentionallyIdentical: readonly MessageId[] = [
			"profile.email",
			"profile.telegram",
			"newticket.domainError",
			"ask.unavailable",
			"language.optionEn",
			"language.optionVi",
			"value.dash",
		];
		const identical = englishKeys.filter(
			(key) => en[key] === vi[key],
		);
		expect(identical).toEqual([...intentionallyIdentical]);
	});
});

describe("language detection", () => {
	test("names only the supported languages", () => {
		expect(isBotLanguage("en")).toBe(true);
		expect(isBotLanguage("vi")).toBe(true);
		expect(isBotLanguage("fr")).toBe(false);
		expect(isBotLanguage(undefined)).toBe(false);
	});
});

describe("t", () => {
	test("renders the English string for English", () => {
		expect(t("en", "clear.privateOnly")).toBe(en["clear.privateOnly"]);
	});

	test("renders the Vietnamese string for Vietnamese", () => {
		expect(t("vi", "clear.privateOnly")).toBe(vi["clear.privateOnly"]);
	});

	test("an unknown or absent language renders English", () => {
		expect(t(undefined, "logout.notSignedIn")).toBe(
			en["logout.notSignedIn"],
		);
		expect(t("fr" as never, "logout.notSignedIn")).toBe(
			en["logout.notSignedIn"],
		);
	});

	test("an unknown id renders nothing, never a raw key", () => {
		expect(t("vi", "no.such.id" as MessageId)).toBe("");
		expect(t("en", "no.such.id" as MessageId, { count: 2 })).toBe("");
	});

	test("substitutes and escapes interpolated values", () => {
		const rendered = t("en", "newticket.created", {
			code: "T-1",
			title: "Fix <b>reactor</b> & pump",
		});
		expect(rendered).toContain("<b>T-1</b>");
		expect(rendered).toContain(
			"Fix &lt;b&gt;reactor&lt;/b&gt; &amp; pump",
		);
		expect(rendered).not.toContain("<b>reactor</b>");
	});

	test("a missing parameter leaves its placeholder untouched", () => {
		expect(t("en", "clear.removed")).toBe(en["clear.removed"]);
	});
});