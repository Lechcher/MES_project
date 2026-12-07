"use client";

import {
  CalendarClock,
  FileType2,
  MoreHorizontal,
  Timer,
  Trash2,
  User,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { SecondaryBadge } from "@/components/shared/secondary-badge";
import { StateBadge } from "@/components/shared/state-badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useMesFormat } from "@/lib/mes/i18n/format";
import { useDomainLabels } from "@/lib/mes/i18n/labels";
import type { TaskSummary } from "@/lib/mes/queries/types";

const PRIORITY_MARK: Record<string, string> = {
  URGENT: "#da1e28",
  HIGH: "#ee5c25",
  MEDIUM: "#f1c21b",
  LOW: "#8c8c8c",
};

const TYPE_ICON: Record<string, typeof Timer> = {
  HOURLY: Timer,
  DAILY: FileType2,
  MULTI_DAY: CalendarClock,
};

function typeIcon(taskType: string) {
  return TYPE_ICON[taskType] ?? FileType2;
}

/**
 * A board card: type icon tile, title, state and secondary badges, priority
 * mark, progress, assignee and deadline. No task code (see
 * `frontend/display-labels`). The card is the drag handle; the whole surface
 * is also a button-like link to the inspector selection.
 */
export function BoardCard({
  task,
  selected,
  dragging,
  moveTargets,
  onSelect,
  onDragStart,
  onMoveTo,
}: {
  task: TaskSummary;
  selected: boolean;
  dragging: boolean;
  /** Valid drop targets for this card (keyboard alternative to dragging). */
  moveTargets: { id: string; labelKey: string; cancel?: boolean }[];
  onSelect: () => void;
  onDragStart: (event: React.PointerEvent) => void;
  onMoveTo: (target: { id: string; cancel?: boolean }) => void;
}) {
  const t = useTranslations("jobs.board");
  const tKey = t as unknown as (key: string) => string;
  const labels = useDomainLabels();
  const fmt = useMesFormat();
  const TypeIcon = typeIcon(task.taskType);
  const overdue = task.isOverdue || task.state === "OVERDUE";

  return (
    <button
      type="button"
      data-testid="board-card"
      data-task-id={task.id}
      data-task-state={task.state}
      aria-pressed={selected}
      onPointerDown={onDragStart}
      onClick={onSelect}
      className={[
        "flex w-full cursor-grab touch-none flex-col gap-2 border border-border bg-background p-3 text-left",
        selected ? "border-primary" : "hover:border-muted-foreground/40",
        dragging ? "opacity-30" : "",
      ].join(" ")}
    >
      <div className="flex items-start gap-2">
        <span className="ml-auto">
          <DropdownMenu>
            <DropdownMenuTrigger
              className="flex size-6 items-center justify-center text-muted-foreground hover:text-foreground"
              aria-label={tKey("moveLabel")}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => event.stopPropagation()}
            >
              <MoreHorizontal className="size-4" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {moveTargets.map((target) => (
                <DropdownMenuItem
                  key={target.id}
                  onSelect={() =>
                    onMoveTo({ id: target.id, cancel: target.cancel })
                  }
                >
                  {target.cancel ? (
                    <Trash2 className="size-3.5" aria-hidden />
                  ) : null}
                  {tKey(target.labelKey)}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center border border-border bg-surface-2 text-foreground">
          <TypeIcon className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 text-sm font-medium">{task.title}</span>
        <span
          className="mt-1 size-2 shrink-0 border border-border"
          style={{ backgroundColor: PRIORITY_MARK[task.priority] }}
          title={labels.priority(task.priority)}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <StateBadge code={task.state} />
        {task.badges.map((badge) => (
          <SecondaryBadge
            key={badge}
            badge={badge}
            progressPercentage={task.progressPercentage}
          />
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="font-mono tabular-nums">
          {task.progressPercentage}%
        </span>
        <span className="flex items-center gap-1">
          <User className="size-3" aria-hidden />
          {task.assignedTo?.fullName ?? t("unassigned")}
        </span>
        <span
          className={[
            "flex items-center gap-1",
            overdue ? "text-destructive" : "",
          ].join(" ")}
        >
          <CalendarClock className="size-3" aria-hidden />
          {fmt.date(task.endDate)}
        </span>
      </div>
    </button>
  );
}

/** The ghost that follows the pointer while a card is dragged. */
export function BoardDragGhost({
  task,
  x,
  y,
}: {
  task: TaskSummary;
  x: number;
  y: number;
}) {
  const t = useTranslations("jobs.board");
  const fmt = useMesFormat();
  const TypeIcon = typeIcon(task.taskType);
  return (
    <div
      data-testid="board-drag-ghost"
      className="pointer-events-none fixed z-50 flex w-64 flex-col gap-2 border border-primary bg-background p-3 shadow-none"
      style={{ left: x, top: y }}
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center border border-border bg-surface-2">
          <TypeIcon className="size-3.5" aria-hidden />
        </span>
        <span className="min-w-0 flex-1 text-sm font-medium">{task.title}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <StateBadge code={task.state} />
        <span className="font-mono tabular-nums">
          {task.progressPercentage}%
        </span>
        <span>{task.assignedTo?.fullName ?? t("unassigned")}</span>
        <span className="font-mono">{fmt.date(task.endDate)}</span>
      </div>
    </div>
  );
}
