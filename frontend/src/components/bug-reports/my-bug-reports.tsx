"use client";

/**
 * The reporter's own reports.
 *
 * Newest first, over the shared responsive table, each row carrying its state
 * as a text label. No claim or resolve affordance appears here — those are
 * the reviewers' actions — and the list follows the `bugReports` live area,
 * so a resolution elsewhere moves the row without a reload.
 */

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { PaginationBar } from "@/components/shared/pagination-bar";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { relativeTime } from "@/lib/mes/notifications";
import {
  type BugReportState,
  useMyBugReports,
} from "@/lib/mes/queries/bugReports";
import { BugReportStateBadge } from "./bug-report-state-badge";

const PAGE_LIMIT = 20;

export function MyBugReports() {
  const t = useTranslations("bugReports.mine");
  const locale = useLocale();
  const [offset, setOffset] = useState(0);
  const query = useMyBugReports({ offset, limit: PAGE_LIMIT });

  if (query.loading && !query.data) return <LoadingState />;
  if (query.error && !query.data) return <ErrorState error={query.error} />;

  const connection = query.data?.myBugReports;
  const reports = connection?.nodes ?? [];
  const pageInfo = connection?.pageInfo ?? {
    offset,
    limit: PAGE_LIMIT,
    totalCount: reports.length,
    hasNextPage: false,
  };

  if (reports.length === 0) {
    return <EmptyState title={t("empty")} description={t("emptyHint")} />;
  }

  return (
    <div className="flex flex-col gap-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.title")}</TableHead>
            <TableHead>{t("columns.location")}</TableHead>
            <TableHead>{t("columns.state")}</TableHead>
            <TableHead>{t("columns.createdAt")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {reports.map((report) => (
            <TableRow key={report.id}>
              <TableCell className="font-medium">{report.title}</TableCell>
              <TableCell className="text-muted-foreground">
                {report.location}
              </TableCell>
              <TableCell>
                <BugReportStateBadge state={report.state as BugReportState} />
              </TableCell>
              <TableCell className="text-muted-foreground">
                {relativeTime(report.createdAt, locale)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <PaginationBar
        pageInfo={pageInfo}
        onOffsetChange={setOffset}
        limit={PAGE_LIMIT}
      />
    </div>
  );
}
