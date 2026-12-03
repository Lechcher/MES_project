"use client";

/**
 * Header notifications trigger.
 *
 * The entry point of the in-app inbox: the control carries the viewer's
 * unread count and opens the newest items, with a link through to the full
 * inbox page. The count and the list follow the `notifications` live area, so
 * a new item — or the viewer's own mark-read in another tab — updates them
 * without a reload. Below the small breakpoint the trigger keeps only the
 * icon, so the header row still fits a phone; the accessible name carries it
 * at every width.
 */

import { Bell } from "lucide-react";
import Link from "next/link";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  type DocumentedTemplate,
  inboxSummaryParams,
  relatedRecordHref,
  relativeTime,
} from "@/lib/mes/notifications";
import {
  type InboxItem,
  useInboxItems,
  useUnreadInboxCount,
} from "@/lib/mes/queries/notifications";

/** How many recent items the popover shows before pointing at the page. */
const RECENT_ITEMS = 5;

/** The count the badge shows, or `null` when there is nothing to badge. */
export function badgeCount(count: number | null): number | null {
  return count !== null && count > 0 ? count : null;
}

/** One recent item: its event summary, its age, and its unread marker. */
function RecentRow({ item }: { item: InboxItem }) {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const format = useFormatter();
  const summary = t(
    `events.${item.template as DocumentedTemplate}`,
    inboxSummaryParams(item),
  );
  const href = relatedRecordHref(item);

  return (
    <Link
      href={href ?? "/notifications"}
      className="flex items-start gap-2 rounded-[2px] px-2 py-1.5 text-sm transition-colors hover:bg-muted"
    >
      <span
        aria-hidden
        className={
          item.readAt
            ? "mt-1.5 size-1.5 shrink-0 rounded-full bg-transparent"
            : "mt-1.5 size-1.5 shrink-0 rounded-full bg-primary"
        }
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate">{summary}</span>
        <span className="block text-xs text-muted-foreground">
          {format.dateTime(new Date(item.createdAt), {
            dateStyle: "medium",
            timeStyle: "short",
          })}
          {" · "}
          {relativeTime(item.createdAt, locale)}
        </span>
      </span>
    </Link>
  );
}

export function NotificationBell() {
  const t = useTranslations("notifications");
  const countQuery = useUnreadInboxCount();
  const recentQuery = useInboxItems({ limit: RECENT_ITEMS });
  const unread = badgeCount(countQuery.data?.unreadInboxCount ?? null);
  const recent = recentQuery.data?.inboxItems.nodes ?? [];

  return (
    <Popover>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            aria-label={t("trigger")}
            className="relative"
          />
        }
      >
        <Bell aria-hidden className="size-3.5 text-muted-foreground" />
        {unread !== null ? (
          <Badge
            variant="default"
            className="absolute -top-1.5 -right-1.5 min-w-4 px-1 tabular-nums"
          >
            {unread > 99 ? "99+" : unread}
          </Badge>
        ) : null}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 gap-0 p-0">
        <div className="border-b border-border px-3 py-2 text-sm font-medium">
          {t("title")}
          {unread !== null ? (
            <span className="ml-1 text-xs text-muted-foreground">
              {t("unreadCount", { count: unread })}
            </span>
          ) : null}
        </div>
        {recent.length === 0 ? (
          <p className="px-3 py-4 text-sm text-muted-foreground">
            {t("empty")}
          </p>
        ) : (
          <div className="flex flex-col p-1">
            {recent.map((item) => (
              <RecentRow key={item.id} item={item} />
            ))}
          </div>
        )}
        <div className="border-t border-border p-1">
          <Link
            href="/notifications"
            className="block rounded-[2px] px-2 py-1.5 text-center text-sm font-medium text-primary transition-colors hover:bg-muted"
          >
            {t("viewAll")}
          </Link>
        </div>
      </PopoverContent>
    </Popover>
  );
}
