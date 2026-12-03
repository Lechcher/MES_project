"use client";

import { useTranslations } from "next-intl";

/**
 * Skip link — the first focus stop of the authenticated shell.
 *
 * Hidden until focused, so keyboard and screen-reader users can jump past the
 * navigation to the main content, then focus styles it as a visible control.
 */
export function ShellSkipLink() {
  const t = useTranslations("shell");
  return (
    <a
      href="#main-content"
      className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:border focus:border-border focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:text-foreground"
    >
      {t("skipToContent")}
    </a>
  );
}
