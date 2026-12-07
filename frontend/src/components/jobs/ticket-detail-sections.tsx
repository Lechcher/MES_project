"use client";

import { useTranslations } from "next-intl";
import { TaskActions } from "@/components/jobs/task-actions";
import { TaskJourney } from "@/components/jobs/task-journey";
import { SecondaryBadge } from "@/components/shared/secondary-badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { useMesFormat } from "@/lib/mes/i18n/format";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import { multiDayMilestone } from "@/lib/mes/queries/registries";

import type { RoleCode, TaskDetail } from "@/lib/mes/queries/types";

/**
 * The sections of a ticket's detail page: the summary cards, the facts row, the
 * description, the lifecycle actions, and the journey list.
 *
 * The ticket's history — state transitions, requests, progress log and
 * attachments — is no longer rendered here; it lives in the journey entries'
 * dialogs (`journey-entry-dialog.tsx`).
 */
export function TicketDetailsSections({
  task,
  role,
  viewerId,
  onChanged,
}: {
  task: TaskDetail;
  role: RoleCode | null;
  viewerId: string;
  onChanged: () => void;
}) {
  const t = useTranslations("jobs.detail");
  const tList = useTranslations("jobs.list");
  const labels = useDomainLabels();
  const fmt = useMesFormat();

  return (
    <div className="flex flex-col gap-6">
      {task.badges.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {task.badges.map((badge) => (
            <SecondaryBadge
              key={badge}
              badge={badge}
              progressPercentage={task.progressPercentage}
            />
          ))}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader>
            <CardTitle>{t("stateCard")}</CardTitle>
            <CardDescription>{labels.ticketState(task.state)}</CardDescription>
          </CardHeader>
          <CardContent>
            {task.isOverdue ? (
              <span className="text-sm font-medium text-destructive">
                {t("overdueNote")}
              </span>
            ) : (
              <span className="text-sm text-muted-foreground">
                {t("onTrack")}
              </span>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("priorityCard")}</CardTitle>
            <CardDescription>{labels.priority(task.priority)}</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {labels.taskType(task.taskType)}
            {task.isUrgentHourly ? t("urgentHourlySuffix") : ""}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("progressCard")}</CardTitle>
            {/* A tilde marks an estimate: the percentage is derived from the
                stage ledger, not entered by hand. */}
            <CardDescription>~{task.progressPercentage}%</CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {stageLedgerLabel(task, t)}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{t("deadlineCard")}</CardTitle>
            <CardDescription>
              {fmt.dateTime(task.extendedDeadline ?? task.endDate)}
            </CardDescription>
          </CardHeader>
          <CardContent className="text-sm">
            {task.extendedDeadline
              ? t("extendedFrom", { date: fmt.dateTime(task.endDate) })
              : (task.project?.name ?? tList("generalOperations"))}
          </CardContent>
        </Card>
      </div>

      <dl className="grid gap-3 border border-border p-4 text-sm md:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">{t("assignee")}</dt>
          <dd>{task.assignedTo?.fullName ?? t("unassigned")}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("department")}</dt>
          <dd>{task.department?.name ?? "—"}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("project")}</dt>
          <dd>{task.project?.name ?? tList("generalOperations")}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{t("created")}</dt>
          <dd>{fmt.dateTime(task.createdAt)}</dd>
        </div>
      </dl>

      <section>
        <h2 className="mb-2 text-sm font-semibold">{t("description")}</h2>
        <p className="max-w-prose text-sm text-muted-foreground">
          {task.description ?? t("noDescription")}
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold">{t("lifecycle")}</h2>
        <TaskActions
          task={task}
          role={role}
          viewerId={viewerId}
          onChanged={onChanged}
        />
      </section>

      <section>
        <h2 className="mb-2 text-sm font-semibold">{t("journeyTitle")}</h2>
        <TaskJourney
          entries={task.journey}
          task={task}
          role={role}
          onChanged={onChanged}
        />
      </section>
    </div>
  );
}

/**
 * The progress card's stage-ledger line.
 *
 * The percentage above is derived from the journey, so this line says where the
 * number came from: how many stages are approved, and against how many were
 * planned (or that the total is still open-ended). A multi-day ticket with no
 * journey at all keeps the legacy milestone label, which still describes rows
 * recorded before this model.
 */
function stageLedgerLabel(
  task: TaskDetail,
  t: ReturnType<typeof useTranslations<"jobs.detail">>,
) {
  const approved = task.journey.filter(
    (entry) => entry.state === "APP" && entry.scope === "MILESTONE",
  ).length;
  const planned = task.plannedStageCount;

  if (approved > 0) {
    // The values object is annotated so the translator's generic inference
    // stays flat over the whole message catalogue.
    const approvedCount: Record<string, number> = { approved };
    return (
      t("progressStageLedger", approvedCount) +
      (planned && planned > 0
        ? ` ${t("progressStagePlanned", { planned })}`
        : ` — ${t("progressStageOpenEnded")}`)
    );
  }

  if (task.taskType === "MULTI_DAY") {
    const legacy = multiDayMilestone(task.progressPercentage);
    if (legacy) {
      return t("progressLegacyMilestone", { label: legacy });
    }
    return t("belowMilestone");
  }

  return task.assignedTo?.fullName ?? t("unassigned");
}
