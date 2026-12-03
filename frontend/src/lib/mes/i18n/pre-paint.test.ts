/**
 * The locale pre-paint script's tests.
 *
 * The script and `parseMesLocale` restate one read twice, by necessity — the
 * inline script runs in a browser before the bundle loads. Every input is
 * resolved through both and the results must agree; this is the only guard
 * either side has.
 */

import { describe, expect, test } from "bun:test";
import { DEFAULT_LOCALE, LOCALE_COOKIE, parseMesLocale } from "./config";
import { prePaintLocaleScript } from "./pre-paint";

/** Run the raw script against a stubbed document and read back the lang. */
function scriptLang(cookie: string): string {
  const root = { lang: "" };
  const run = new Function("window", "document", prePaintLocaleScript());
  run({}, { cookie, documentElement: root });
  return root.lang;
}

describe("prePaintLocaleScript", () => {
  const COOKIES = [
    `${LOCALE_COOKIE}=vi`,
    `${LOCALE_COOKIE}=en`,
    `${LOCALE_COOKIE}=fr`,
    `${LOCALE_COOKIE}=`,
    `session=abc; ${LOCALE_COOKIE}=vi`,
    "session=abc",
    "",
  ];

  test("always writes a supported locale", () => {
    for (const cookie of COOKIES) {
      expect(["en", "vi"]).toContain(scriptLang(cookie));
    }
  });

  test("resolves every input exactly as parseMesLocale does", () => {
    for (const cookie of COOKIES) {
      expect(scriptLang(cookie)).toBe(parseMesLocale(readCookie(cookie)));
    }
  });

  test("an unknown or absent locale falls back to the default", () => {
    expect(scriptLang(`${LOCALE_COOKIE}=fr`)).toBe(DEFAULT_LOCALE);
    expect(scriptLang("")).toBe(DEFAULT_LOCALE);
  });

  test("the script interpolates the cookie name, locale list, and fallback from config", () => {
    // Single-sourced, so a rename of the cookie or a new locale cannot leave
    // the inline script reading a value nothing writes.
    const source = prePaintLocaleScript();
    expect(source).toContain(`"${LOCALE_COOKIE}"`);
    expect(source).toContain(`"${DEFAULT_LOCALE}"`);
  });

  test("the script body is a compile-time constant", () => {
    // No request data, user input, or cookie value is interpolated, so the
    // string cannot be steered into escaping its script tag.
    const source = prePaintLocaleScript();
    expect(source).not.toContain("</script");
    expect(source).not.toContain("${");
  });
});

/** The cookie value the script would find, for the equivalence case. */
function readCookie(cookie: string): string | undefined {
  for (const part of cookie.split(";")) {
    const separator = part.indexOf("=");
    if (separator === -1) continue;
    if (part.slice(0, separator).trim() !== LOCALE_COOKIE) continue;
    return part.slice(separator + 1).trim();
  }
  return undefined;
}
