/**
 * Header notifications trigger — what a viewer sees at rest.
 *
 * The repo mounts no DOM in unit tests, so this renders the trigger
 * statically through `react-dom/server`: enough to assert the control exists
 * with its accessible name and carries no badge while the count is still
 * loading (an unread badge that lies is worse than none). The count → badge
 * rule itself is pinned as a pure function; the live count's arrival and
 * clearing are covered end to end in the shell e2e spec.
 */

import { describe, expect, test } from "bun:test";
import { NextIntlClientProvider } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import en from "../../../messages/en.json";
import vi from "../../../messages/vi.json";
import { badgeCount, NotificationBell } from "./notification-bell";

function render(locale: "en" | "vi", messages: typeof en | typeof vi) {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages} timeZone="UTC">
      <NotificationBell />
    </NextIntlClientProvider>,
  );
}

describe("NotificationBell", () => {
  test("the trigger renders with an accessible name in the active locale", () => {
    const markup = render("en", en);
    expect(markup).toContain(`aria-label="${en.notifications.trigger}"`);

    const vietnamese = render("vi", vi);
    expect(vietnamese).toContain(`aria-label="${vi.notifications.trigger}"`);
  });

  test("no badge shows while the count is still loading", () => {
    // The count arrives through the query; a missing count must render no
    // badge rather than a zero.
    const markup = render("en", en);
    expect(markup).not.toContain("99+");
    expect(markup).not.toMatch(/>0</);
  });
});

describe("badgeCount", () => {
  test("shows the count when there are unread items", () => {
    expect(badgeCount(1)).toBe(1);
    expect(badgeCount(42)).toBe(42);
  });

  test("hides the badge at zero and while the count is unknown", () => {
    expect(badgeCount(0)).toBeNull();
    expect(badgeCount(null)).toBeNull();
  });
});
