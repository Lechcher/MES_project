"use client";

/**
 * Bug-report lifecycle badge.
 *
 * The state's name renders as text — never the code token alone, and never
 * color alone — so an unread state survives a grayscale print and a screen
 * reader alike.
 */

import { useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import type { BugReportState } from "@/lib/mes/queries/bugReports";

const VARIANT_BY_STATE: Record<
  BugReportState,
  "default" | "secondary" | "outline"
> = {
  OPEN: "outline",
  IN_PROGRESS: "secondary",
  FIXED: "default",
};

export function BugReportStateBadge({ state }: { state: BugReportState }) {
  const t = useTranslations("bugReports.states");
  return <Badge variant={VARIANT_BY_STATE[state]}>{t(state)}</Badge>;
}
