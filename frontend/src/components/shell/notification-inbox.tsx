"use client";

/**
 * In-app notification inbox screen.
 *
 * The viewer's own items, newest first, over the shared responsive table: an
 * unread-only filter, per-row and bulk read actions, relative timestamps, and
 * a link to each item's related record. Both the list and the count follow the
 * `notifications` live area, so a new item — or a read action in another tab —
 * refreshes this screen in place.
 */

import { CheckCheck } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { AppPageHeader } from "@/components/shared/app-page-header";
import {
  PaginationBar,
  SectionHeader,
} from "@/components/shared/pagination-bar";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  type DocumentedTemplate,
  inboxSummaryParams,
  relatedRecordHref,
  relativeTime,
} from "@/lib/mes/notifications";
import {
  useInboxItems,
  useMarkAllInboxItemsRead,
  useMarkInboxItemRead,
  useUnreadInboxCount,
} from "@/lib/mes/queries/notifications";
import { useViewer } from "@/lib/mes/session";

const PAGE_LIMIT = 20;

export function NotificationInbox() {
  const t = useTranslations("notifications");
  const locale = useLocale();
  const viewer = useViewer();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [offset, setOffset] = useState(0);

  const itemsQuery = useInboxItems({ unreadOnly, offset, limit: PAGE_LIMIT });
  const countQuery = useUnreadInboxCount();
  const markOne = useMarkInboxItemRead();
  const markAll = useMarkAllInboxItemsRead();

  if (!viewer) return null;

  const items = itemsQuery.data?.inboxItems.nodes ?? [];
  const pageInfo = itemsQuery.data?.inboxItems.pageInfo ?? {
    offset,
    limit: PAGE_LIMIT,
    totalCount: items.length,
    hasNextPage: false,
  };
  const unread = countQuery.data?.unreadInboxCount ?? 0;

  const markRead = async (id: string) => {
    await markOne.run({ id });
    await itemsQuery.refetch();
  };

  const markAllRead = async () => {
    await markAll.run();
    await itemsQuery.refetch();
  };

  return (
    <div>
      <AppPageHeader title={t("title")} description={t("emptyHint")} />
      <section>
        <SectionHeader
          title={t("filterLabel")}
          description={t("unreadCount", { count: unread })}
          action={
            <>
              <Button
                variant={unreadOnly ? "default" : "outline"}
                size="sm"
                aria-pressed={unreadOnly}
                onClick={() => {
                  setUnreadOnly(true);
                  setOffset(0);
                }}
              >
                {t("filterUnread")}
              </Button>
              <Button
                variant={unreadOnly ? "outline" : "default"}
                size="sm"
                aria-pressed={!unreadOnly}
                onClick={() => {
                  setUnreadOnly(false);
                  setOffset(0);
                }}
              >
                {t("filterAll")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={unread === 0 || markAll.loading}
                onClick={markAllRead}
              >
                <CheckCheck aria-hidden />
                {t("markAllRead")}
              </Button>
            </>
          }
        />

        {itemsQuery.error ? (
          <ErrorState error={itemsQuery.error} onRetry={itemsQuery.refetch} />
        ) : null}
        {itemsQuery.loading && !itemsQuery.data ? (
          <LoadingState label={t("loading")} rows={5} />
        ) : null}

        {itemsQuery.data && items.length === 0 ? (
          <EmptyState
            title={unreadOnly ? t("noUnread") : t("empty")}
            description={t("emptyHint")}
          />
        ) : null}

        {items.length > 0 ? (
          <>
            <Table>
              <TableCaption>{t("title")}</TableCaption>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">{t("colState")}</TableHead>
                  <TableHead>{t("colEvent")}</TableHead>
                  <TableHead className="w-40">{t("colWhen")}</TableHead>
                  <TableHead className="w-32">{t("colRecord")}</TableHead>
                  <TableHead className="w-32">{t("colAction")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item) => {
                  const href = relatedRecordHref(item);
                  return (
                    <TableRow key={item.id}>
                      <TableCell>
                        {item.readAt ? (
                          <Badge variant="secondary">{t("colRead")}</Badge>
                        ) : (
                          <Badge variant="default">{t("filterUnread")}</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-sm">
                        {t(
                          `events.${item.template as DocumentedTemplate}`,
                          inboxSummaryParams(item),
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {relativeTime(item.createdAt, locale)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {href ? (
                          <a
                            href={href}
                            className="text-primary underline underline-offset-4"
                          >
                            {t("openRecord")}
                          </a>
                        ) : (
                          "—"
                        )}
                      </TableCell>
                      <TableCell>
                        {item.readAt ? null : (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={markOne.loading}
                            onClick={() => markRead(item.id)}
                          >
                            {t("markRead")}
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <PaginationBar
              className="mt-4"
              pageInfo={pageInfo}
              limit={PAGE_LIMIT}
              onOffsetChange={setOffset}
            />
          </>
        ) : null}
      </section>
    </div>
  );
}
