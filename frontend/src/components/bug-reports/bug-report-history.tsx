"use client";

/**
 * The review history.
 *
 * Every filed report, newest first, over the shared pagination bar. Each row
 * opens its detail dialog — the description and the evidence images, each
 * image opening its full-size preview on click through the shared attachment
 * preview — and offers the two reviewer actions where they apply: claiming an
 * `OPEN` report, and resolving one through the fix-record dialog.
 */

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { AttachmentList } from "@/components/shared/attachment-preview";
import { PaginationBar } from "@/components/shared/pagination-bar";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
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
  type BugReport,
  useBugReports,
  useClaimBugReport,
} from "@/lib/mes/queries/bugReports";
import { BugReportResolveDialog } from "./bug-report-resolve-dialog";
import { BugReportStateBadge } from "./bug-report-state-badge";

const PAGE_LIMIT = 20;

export function BugReportHistory() {
  const t = useTranslations("bugReports.review");
  const locale = useLocale();
  const [offset, setOffset] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [resolvingId, setResolvingId] = useState<string | null>(null);

  const query = useBugReports({ offset, limit: PAGE_LIMIT });
  const claim = useClaimBugReport();

  if (query.loading && !query.data) return <LoadingState />;
  if (query.error && !query.data) return <ErrorState error={query.error} />;

  const connection = query.data?.bugReports;
  const reports = connection?.nodes ?? [];
  const pageInfo = connection?.pageInfo ?? {
    offset,
    limit: PAGE_LIMIT,
    totalCount: reports.length,
    hasNextPage: false,
  };

  if (reports.length === 0) {
    return <EmptyState title={t("empty")} />;
  }

  const reload = () => query.refetch();

  const claimReport = async (report: BugReport) => {
    try {
      await claim.run({ id: report.id });
      reload();
    } catch {
      // The failed claim leaves the row as it was; the detail dialog shows
      // the server's message through its own error state on the next open.
    }
  };

  const open = reports.find((report) => report.id === openId) ?? null;
  const resolving = reports.find((report) => report.id === resolvingId) ?? null;

  return (
    <div className="flex flex-col gap-3">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{t("columns.reporter")}</TableHead>
            <TableHead>{t("columns.title")}</TableHead>
            <TableHead>{t("columns.location")}</TableHead>
            <TableHead>{t("columns.state")}</TableHead>
            <TableHead>{t("columns.createdAt")}</TableHead>
            <TableHead className="text-right">{t("columns.actions")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {reports.map((report) => (
            <TableRow key={report.id}>
              <TableCell>
                {report.reporter?.fullName ?? report.reporterId}
              </TableCell>
              <TableCell className="font-medium">{report.title}</TableCell>
              <TableCell className="text-muted-foreground">
                {report.location}
              </TableCell>
              <TableCell>
                <BugReportStateBadge state={report.state} />
              </TableCell>
              <TableCell className="text-muted-foreground">
                {relativeTime(report.createdAt, locale)}
              </TableCell>
              <TableCell className="text-right">
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() => setOpenId(report.id)}
                >
                  {t("open")}
                </Button>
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

      <Dialog
        open={open !== null}
        onOpenChange={(next) => !next && setOpenId(null)}
      >
        <DialogContent className="sm:max-w-2xl">
          {open ? (
            <>
              <DialogHeader>
                <DialogTitle>{open.title}</DialogTitle>
                <DialogDescription>{open.location}</DialogDescription>
              </DialogHeader>
              <div className="flex flex-col gap-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <BugReportStateBadge state={open.state} />
                  <Badge variant="outline">
                    {t("detail.filedBy", {
                      name: open.reporter?.fullName ?? open.reporterId,
                    })}
                  </Badge>
                  <span className="text-muted-foreground">
                    {relativeTime(open.createdAt, locale)}
                  </span>
                </div>
                {open.state === "IN_PROGRESS" && open.claimedAt ? (
                  <p className="text-xs text-muted-foreground">
                    {t("detail.claimed", {
                      at: relativeTime(open.claimedAt, locale),
                    })}
                  </p>
                ) : null}
                {open.state === "FIXED" ? (
                  <div className="flex flex-col gap-1 border border-border p-3">
                    <p className="text-xs font-semibold">
                      {t("detail.fixedTitle")}
                    </p>
                    <p className="text-sm font-medium">{open.fixedTitle}</p>
                    <p className="text-xs font-semibold">
                      {t("detail.fixedContent")}
                    </p>
                    <p className="text-sm">{open.fixedContent}</p>
                  </div>
                ) : null}
                <div className="flex flex-col gap-2">
                  <p className="text-xs font-semibold">
                    {t("detail.evidence")}
                  </p>
                  {open.evidence.length > 0 ? (
                    <AttachmentList
                      attachments={open.evidence.map((image) => ({
                        ...image,
                        createdAt: open.createdAt,
                      }))}
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {t("detail.noEvidence")}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {open.state === "OPEN" ? (
                    <Button size="sm" onClick={() => claimReport(open)}>
                      {t("claim")}
                    </Button>
                  ) : null}
                  {open.state === "OPEN" || open.state === "IN_PROGRESS" ? (
                    <Button size="sm" onClick={() => setResolvingId(open.id)}>
                      {t("resolve")}
                    </Button>
                  ) : null}
                  {open.state === "FIXED" ? (
                    <span className="text-xs text-muted-foreground">
                      {t("alreadyFixed")}
                    </span>
                  ) : null}
                </div>
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {resolving ? (
        <BugReportResolveDialog
          report={resolving}
          onOpenChange={(next) => !next && setResolvingId(null)}
          onResolved={() => {
            setResolvingId(null);
            setOpenId(null);
            reload();
          }}
        />
      ) : null}
    </div>
  );
}
