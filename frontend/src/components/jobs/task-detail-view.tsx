"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { TicketDetailsSections } from "@/components/jobs/ticket-detail-sections";
import { AppPageHeader } from "@/components/shared/app-page-header";
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from "@/components/shared/query-states";
import { StateBadge } from "@/components/shared/state-badge";
import { Button } from "@/components/ui/button";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import { TASK_QUERY } from "@/lib/mes/queries/jobs";

import type { RoleCode, TaskDetail } from "@/lib/mes/queries/types";
import { useApiQuery } from "@/lib/mes/queries/use-api";
import { useRoleCode, useViewer } from "@/lib/mes/session";

/**
 * Full ticket detail page (deep links, notifications, narrow viewports).
 * The sections themselves are shared with the board's inspector panel.
 */
export function TaskDetailView() {
  const params = useParams<{ id: string }>();
  const viewer = useViewer();
  const role = useRoleCode() as RoleCode | null;
  const t = useTranslations("jobs.detail");
  const labels = useDomainLabels();

  const { data, loading, error, refetch } = useApiQuery<{
    task: TaskDetail | null;
  }>(
    TASK_QUERY,
    { id: params.id },
    {
      enabled: Boolean(params.id),
      liveArea: "tickets",
    },
  );

  if (!viewer) return null;

  const task = data?.task ?? null;

  return (
    <div>
      <AppPageHeader
        eyebrow={labels.module("jobs")}
        title={task?.title ?? t("fallbackTitle")}
        description={task?.title ?? t("loading")}
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<Link href="/jobs" />}
            >
              {t("backToList")}
            </Button>
            {task ? <StateBadge code={task.state} /> : null}
          </>
        }
      />

      {error ? <ErrorState error={error} onRetry={refetch} /> : null}
      {loading && !data ? <LoadingState label={t("loadingTicket")} /> : null}

      {!loading && !error && task === null ? (
        <EmptyState
          title={t("unavailableTitle")}
          description={t("unavailableDescription")}
        />
      ) : null}

      {task ? (
        <div className="flex flex-col gap-6">
          <TicketDetailsSections
            task={task}
            role={role}
            viewerId={viewer.id}
            onChanged={refetch}
          />
        </div>
      ) : null}
    </div>
  );
}
