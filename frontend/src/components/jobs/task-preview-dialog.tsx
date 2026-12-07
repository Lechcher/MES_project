"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { StateBadge } from "@/components/shared/state-badge";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { useMesFormat } from "@/lib/mes/i18n/format";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import type { TaskSummary } from "@/lib/mes/queries/types";

/**
 * The board's ticket preview: a minimum-information dialog (design D2 of the
 * jobs-journey-dialogs change). It carries only the ticket's identity — title,
 * state badge, priority, progress, assignee and deadline — and links to the
 * full detail page where the lifecycle actions live. No actions, no history
 * tables, no attachments: the board's job stays queue-scanning.
 */
export function TaskPreviewDialog({
  task,
  open,
  onOpenChange,
}: {
  task: TaskSummary | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations("jobs.board");
  const labels = useDomainLabels();
  const fmt = useMesFormat();

  return (
    <Dialog open={open && task !== null} onOpenChange={onOpenChange}>
      {task ? (
        <DialogContent
          className="sm:max-w-md"
          data-testid="board-preview-dialog"
        >
          <DialogTitle className="text-base font-medium">
            {task.title}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t("previewDescription")}
          </DialogDescription>

          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <StateBadge code={task.state} />
              <span className="text-xs text-muted-foreground">
                {labels.priority(task.priority)}
              </span>
              <span className="text-xs text-muted-foreground">
                {labels.taskType(task.taskType)}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("previewAssignee")}
                </dt>
                <dd>{task.assignedTo?.fullName ?? t("unassigned")}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("previewDeadline")}
                </dt>
                <dd className="font-mono text-xs">{fmt.date(task.endDate)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">
                  {t("previewProgress")}
                </dt>
                <dd className="font-mono text-xs">
                  ~{task.progressPercentage}%
                </dd>
              </div>
            </dl>

            <div className="flex justify-end">
              <DialogClose
                nativeButton={false}
                render={<Link href={`/jobs/tasks/${task.id}`} />}
                className="inline-flex h-8 items-center border border-primary px-3 text-sm text-primary hover:bg-primary hover:text-primary-foreground"
              >
                {t("previewOpenFull")}
              </DialogClose>
            </div>
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  );
}
