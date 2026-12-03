/**
 * The pre-hydration locale script.
 *
 * A viewer whose interface language is Vietnamese must not be handed a document
 * that declares English — screen readers pronounce the whole page with English
 * rules until the element's `lang` changes, and React hydrates too late to fix
 * that before the first frame. The document element's language therefore has to
 * be written by a plain browser script that runs before hydration, which cannot
 * import a module and cannot be deferred behind the JS bundle.
 *
 * Like the theme script beside it, the body is a raw string whose every
 * interpolated value is a compile-time constant from `./config` — no user
 * input, cookie value, or request data reaches it, so the string cannot be
 * steered into escaping its script tag. `pre-paint.test.ts` runs the raw script
 * against stubbed cookies and asserts it resolves every input exactly as
 * `parseMesLocale` does, which is the only guard either side has against the
 * two restatements of the read drifting apart.
 */

import { DEFAULT_LOCALE, LOCALE_COOKIE, MES_LOCALES } from "./config";

/**
 * The pre-paint script body, ready for `dangerouslySetInnerHTML`.
 *
 * Reads the same `mes_locale` cookie the provider adopts, with the same
 * fallback to the default locale, and writes the resolved locale onto the
 * document element before first paint.
 */
export function prePaintLocaleScript(): string {
  const cookie = JSON.stringify(LOCALE_COOKIE);
  const locales = JSON.stringify(MES_LOCALES);
  const fallback = JSON.stringify(DEFAULT_LOCALE);

  return (
    `(function(){var cookie=${cookie},locales=${locales},fallback=${fallback};` +
    `function read(){var parts=document.cookie.split(";");` +
    `for(var i=0;i<parts.length;i++){var p=parts[i],s=p.indexOf("=");` +
    `if(s===-1)continue;if(p.slice(0,s).trim()!==cookie)continue;` +
    `var v=p.slice(s+1).trim();` +
    `return locales.indexOf(v)===-1?fallback:v;}return fallback;}` +
    `document.documentElement.lang=read();})();`
  );
}
