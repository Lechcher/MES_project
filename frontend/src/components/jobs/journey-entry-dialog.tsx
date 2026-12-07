"use client";

import { useTranslations } from "next-intl";
import { TaskRequestReview } from "@/components/jobs/task-request-review";
import { AttachmentList } from "@/components/shared/attachment-preview";
import { StateBadge } from "@/components/shared/state-badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { useMesFormat } from "@/lib/mes/i18n/format";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import { canApproveOrReturn } from "@/lib/mes/queries/access";
import type { RoleCode, TaskCompletionRequest } from "@/lib/mes/queries/types";
import type { StageHistory } from "./journey-window";

/**
 * One journey entry's history dialog (design D4 of the jobs-journey-dialogs
 * change): a bento grid carrying the entry's decision plus the state
 * transitions, requests, progress log and attachments of its stage window —
 * the ticket-level rows the detail page no longer renders as sections.
 */
export function JourneyEntryDialog({
  entry,
  history,
  role,
  onChanged,
  open,
  onOpenChange,
}: {
  entry: TaskCompletionRequest | null;
  history: StageHistory | null;
  role: RoleCode | null;
  onChanged: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("jobs.journeyDialog");
  const tDetail = useTranslations("jobs.detail");
  const labels = useDomainLabels();
  const fmt = useMesFormat();
  const approver = canApproveOrReturn(role);

  if (!entry || !history) {
    return (
      <Dialog open={false} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-lg" />
      </Dialog>
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-h-[85vh] overflow-y-auto sm:max-w-[900px]"
        data-testid="journey-entry-dialog"
      >
        <DialogTitle className="flex flex-wrap items-center gap-2 text-base">
          <StateBadge code={entry.state} />
          <span>{entry.title}</span>
        </DialogTitle>
        <DialogDescription className="sr-only">
          {t("description", { title: entry.title })}
        </DialogDescription>

        <div className="grid gap-3 md:grid-cols-2">
          {/* Decision block */}
          <section className="border border-border p-3 md:col-span-2">
            <h3 className="mb-2 text-sm font-semibold">{t("decision")}</h3>
            <dl className="grid grid-cols-2 gap-2 text-sm md:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("requester")}
                </dt>
                <dd>{entry.user.fullName}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("decider")}
                </dt>
                <dd>{entry.reviewedBy?.fullName ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("decisionReason")}
                </dt>
                <dd>{entry.reviewComment ?? "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("decidedAt")}
                </dt>
                <dd className="font-mono text-xs">
                  {fmt.date(entry.reviewedAt ?? entry.updatedAt)}
                </dd>
              </div>
            </dl>
          </section>

          {/* State-transition history */}
          <section className="border border-border p-3">
            <h3 className="mb-2 text-sm font-semibold">
              {tDetail("transitions")}
            </h3>
            {history.stateTransitions.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-28">{tDetail("colWhen")}</TableHead>
                    <TableHead>{tDetail("colFromTo")}</TableHead>
                    <TableHead className="w-28">
                      {tDetail("colActor")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.stateTransitions.map((transition) => (
                    <TableRow key={transition.id}>
                      <TableCell className="font-mono text-xs">
                        {fmt.dateTime(transition.createdAt)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {transition.fromState
                          ? labels.ticketState(transition.fromState)
                          : "—"}{" "}
                        → {labels.ticketState(transition.toState)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {transition.actor?.fullName ?? tDetail("systemActor")}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="text-xs text-muted-foreground">
                {tDetail("noTransitions")}
              </p>
            )}
          </section>

          {/* Requests (extension / late submission) */}
          <section className="border border-border p-3">
            <h3 className="mb-2 text-sm font-semibold">
              {tDetail("requests")}
            </h3>
            {history.requests.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-24">{tDetail("colType")}</TableHead>
                    <TableHead>{tDetail("colReason")}</TableHead>
                    <TableHead className="w-24">
                      {tDetail("colStatus")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.requests.map((request) => (
                    <TableRow key={request.id}>
                      <TableCell className="text-xs">
                        {labels.taskRequestType(request.requestType)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {request.reason}
                      </TableCell>
                      <TableCell className="text-xs">
                        {labels.approvalStatus(request.status)}
                        {approver ? (
                          <TaskRequestReview
                            request={request}
                            onChanged={onChanged}
                            compact
                          />
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="text-xs text-muted-foreground">
                {tDetail("noRequests")}
              </p>
            )}
          </section>

          {/* Progress log */}
          <section className="border border-border p-3 md:col-span-2">
            <h3 className="mb-2 text-sm font-semibold">
              {tDetail("progressLog")}
            </h3>
            {history.progressLogs.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-28">{tDetail("colWhen")}</TableHead>
                    <TableHead className="w-28">{tDetail("colWho")}</TableHead>
                    <TableHead className="w-28">
                      {tDetail("colChange")}
                    </TableHead>
                    <TableHead>{tDetail("colComment")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {history.progressLogs.map((log) => (
                    <TableRow key={log.id}>
                      <TableCell className="font-mono text-xs">
                        {fmt.dateTime(log.createdAt)}
                      </TableCell>
                      <TableCell className="text-xs">
                        {log.user.fullName}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {log.previousPercentage}% → {log.newPercentage}%
                      </TableCell>
                      <TableCell className="text-xs">
                        {log.logComment ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <p className="text-xs text-muted-foreground">
                {tDetail("noProgress")}
              </p>
            )}
          </section>

          {/* Attachments */}
          <section className="border border-border p-3 md:col-span-2">
            <h3 className="mb-2 text-sm font-semibold">
              {tDetail("attachments")}
            </h3>
            <div className="flex flex-col gap-3">
              {entry.attachments.length > 0 ? (
                <div>
                  <p className="mb-1 text-xs text-muted-foreground">
                    {t("evidence")}
                  </p>
                  <AttachmentList attachments={entry.attachments} />
                </div>
              ) : null}
              {entry.decisionAttachments.length > 0 ? (
                <div>
                  <p className="mb-1 text-xs text-muted-foreground">
                    {t("requiredFix")}
                  </p>
                  <AttachmentList attachments={entry.decisionAttachments} />
                </div>
              ) : null}
              {entry.attachments.length === 0 &&
              entry.decisionAttachments.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {tDetail("noAttachments")}
                </p>
              ) : null}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
