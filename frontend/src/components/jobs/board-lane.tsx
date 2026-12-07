"use client";

import { useTranslations } from "next-intl";
import { BoardCard } from "@/components/jobs/board-card";
import {
  DONE_WINDOWS,
  type DoneWindowValue,
  type LaneDefinition,
} from "@/components/jobs/board-model";
import type { TaskSummary } from "@/lib/mes/queries/types";

/**
 * One board lane: header with the label and count, an optional done-window
 * control (Done lane only), the cards in board order, and the insertion
 * placeholder a drag currently marks. The lane is a drop zone.
 */
export function BoardLane({
  lane,
  tasks,
  hiddenCount,
  doneWindow,
  onDoneWindowChange,
  selectedTaskId,
  draggingTaskId,
  dropIndex,
  overflowCount,
  onRegisterLane,
  onCardSelect,
  onCardDragStart,
  onCardMoveTo,
  moveTargetsFor,
  children,
}: {
  lane: LaneDefinition;
  tasks: TaskSummary[];
  /** Done-lane tickets outside the done window, for the footer note. */
  hiddenCount: number;
  doneWindow: DoneWindowValue;
  onDoneWindowChange?: (value: DoneWindowValue) => void;
  selectedTaskId: string | null;
  draggingTaskId: string | null;
  /** Where a drag would insert inside this lane, or null. */
  dropIndex: number | null;
  /** Tickets in this lane beyond the rendered page, for the footer. */
  overflowCount: number;
  onRegisterLane: (element: HTMLDivElement | null) => void;
  onCardSelect: (task: TaskSummary) => void;
  onCardDragStart: (task: TaskSummary, event: React.PointerEvent) => void;
  onCardMoveTo: (
    task: TaskSummary,
    target: { id: string; cancel?: boolean },
  ) => void;
  moveTargetsFor: (
    task: TaskSummary,
  ) => { id: string; labelKey: string; cancel?: boolean }[];
  children?: React.ReactNode;
}) {
  const t = useTranslations("jobs.board");
  // Lane labels and done-window option ids are data-defined keys; one cast
  // mirrors the domain-label helpers instead of inlining keys per lane.
  const tKey = t as unknown as (
    key: string,
    values?: Record<string, unknown>,
  ) => string;

  return (
    <section
      ref={onRegisterLane}
      data-testid="board-lane"
      data-lane={lane.id}
      className="flex h-full w-72 shrink-0 flex-col border border-border bg-background lg:w-80"
      aria-label={tKey(lane.labelKey)}
    >
      <header className="flex items-center justify-between gap-2 border-b border-border px-3 py-2">
        <h2 className="text-xs font-semibold tracking-wide uppercase">
          {tKey(lane.labelKey)}
        </h2>
        <span className="font-mono text-xs text-muted-foreground tabular-nums">
          {tasks.length}
        </span>
      </header>

      {lane.windowed ? (
        <div className="flex items-center gap-2 border-b border-border px-3 py-2">
          <label
            htmlFor={`done-window-${lane.id}`}
            className="text-xs text-muted-foreground"
          >
            {t("doneWindowLabel")}
          </label>
          <select
            id={`done-window-${lane.id}`}
            data-testid="done-window"
            className="flex-1 border border-border bg-surface-1 px-2 py-1 text-xs"
            value={doneWindow}
            onChange={(event) =>
              onDoneWindowChange?.(event.target.value as DoneWindowValue)
            }
          >
            {DONE_WINDOWS.map((option) => (
              <option key={option.id} value={option.id}>
                {tKey(`doneWindow.${option.id}`)}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto overscroll-contain p-2">
        {tasks.map((task, index) => (
          <div key={task.id} data-card-index={index}>
            {dropIndex === index && draggingTaskId !== task.id ? (
              <DropPlaceholder />
            ) : null}
            <BoardCard
              task={task}
              selected={task.id === selectedTaskId}
              dragging={task.id === draggingTaskId}
              moveTargets={moveTargetsFor(task)}
              onSelect={() => onCardSelect(task)}
              onDragStart={(event) => onCardDragStart(task, event)}
              onMoveTo={(target) => onCardMoveTo(task, target)}
            />
          </div>
        ))}
        {dropIndex != null && dropIndex >= tasks.length ? (
          <DropPlaceholder />
        ) : null}
        {tasks.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {t("laneEmpty")}
          </p>
        ) : null}
      </div>

      {lane.windowed && hiddenCount > 0 ? (
        <footer className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
          {t("doneHidden", { count: hiddenCount })}
        </footer>
      ) : null}

      {overflowCount > 0 ? (
        <footer className="border-t border-border px-3 py-2 text-xs text-muted-foreground">
          {t("laneOverflow", { count: overflowCount })}
        </footer>
      ) : null}

      {children}
    </section>
  );
}

function DropPlaceholder() {
  const t = useTranslations("jobs.board");
  return (
    <div
      data-testid="board-drop-placeholder"
      className="h-10 border border-dashed border-primary"
      aria-hidden
    >
      <span className="sr-only">{t("dropHere")}</span>
    </div>
  );
}
