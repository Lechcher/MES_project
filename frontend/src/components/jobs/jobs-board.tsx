"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { BoardDragGhost } from "@/components/jobs/board-card";
import { BoardLane } from "@/components/jobs/board-lane";
import {
  type DoneWindowValue,
  groupTasksByLane,
  LANES,
  type LaneId,
  resolveDrop,
} from "@/components/jobs/board-model";
import { InlineAlert } from "@/components/shared/query-states";
import { useErrorText } from "@/lib/mes/i18n/error-text";
import { canApproveOrReturn, canCancelTicket } from "@/lib/mes/queries/access";
import {
  ACCEPT_TASK_MUTATION,
  MOVE_TASK_BOARD_POSITION_MUTATION,
} from "@/lib/mes/queries/jobs";
import type { RoleCode, TaskSummary } from "@/lib/mes/queries/types";
import { useMutation, useRoleCode, useViewer } from "@/lib/mes/session";

/** Where a drag ended: a lane slot, the cancel strip, or nowhere. */
interface DropTarget {
  lane: LaneId | null;
  cancelZone: boolean;
  /** Slot index inside the lane's current cards. */
  index: number;
  /** Neighbour ids around the slot in that lane. */
  beforeTaskId: string | null;
  afterTaskId: string | null;
}

interface DragState {
  task: TaskSummary;
  pointerId: number;
  offsetX: number;
  offsetY: number;
  x: number;
  y: number;
}

/**
 * The Jobs board: five lifecycle lanes, pointer-draggable cards, and drops that
 * dispatch into the same guarded actions the detail view offers (accept,
 * completion/review dialogs, cancel) or a same-lane reorder. A cross-lane
 * transition runs through the server's own action, which appends the card to
 * the end of its new lane (per the spec); only a same-lane drop reorders.
 */
export function JobsBoard({
  tasks,
  selectedTaskId,
  doneWindow,
  laneTotals,
  doneHiddenCount,
  onDoneWindowChange,
  onSelectTask,
  onOpenIntent,
  onRefresh,
}: {
  tasks: TaskSummary[];
  selectedTaskId: string | null;
  doneWindow: DoneWindowValue;
  /** Per-lane count of tickets beyond the rendered page. */
  laneTotals: Record<LaneId, number>;
  /** Done tickets outside the current window, for the lane's footer note. */
  doneHiddenCount: number;
  onDoneWindowChange: (value: DoneWindowValue) => void;
  onSelectTask: (task: TaskSummary) => void;
  onOpenIntent: (taskId: string) => void;
  onRefresh: () => void;
}) {
  const t = useTranslations("jobs.board");
  // Drop refusals name a key chosen by the drop rules; one cast mirrors the
  // domain-label helpers instead of inlining keys per refusal.
  const tKey = t as unknown as (key: string) => string;
  const errorText = useErrorText();
  const viewer = useViewer();
  const role = useRoleCode() as RoleCode | null;
  const accept = useMutation<unknown>(ACCEPT_TASK_MUTATION);
  const isApprover = canApproveOrReturn(role);
  const movePosition = useMutation<unknown>(MOVE_TASK_BOARD_POSITION_MUTATION);

  const grouped = groupTasksByLane(tasks);

  const laneRefs = useRef(new Map<LaneId, HTMLDivElement>());
  const cancelRef = useRef<HTMLDivElement | null>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);

  const registerLane = useCallback(
    (lane: LaneId) => (element: HTMLDivElement | null) => {
      if (element) laneRefs.current.set(lane, element);
      else laneRefs.current.delete(lane);
    },
    [],
  );

  /** The cards a lane currently renders, excluding the dragged one. */
  const laneCards = useCallback(
    (lane: LaneId, draggedId: string | null): TaskSummary[] => {
      const list = grouped.get(lane) ?? [];
      return draggedId ? list.filter((card) => card.id !== draggedId) : list;
    },
    [grouped],
  );

  const computeTarget = useCallback(
    (pointerX: number, pointerY: number): DropTarget | null => {
      for (const lane of LANES) {
        const element = laneRefs.current.get(lane.id);
        if (!element) continue;
        const rect = element.getBoundingClientRect();
        if (
          pointerX < rect.left ||
          pointerX > rect.right ||
          pointerY < rect.top ||
          pointerY > rect.bottom
        ) {
          continue;
        }
        const withoutDragged = laneCards(lane.id, drag?.task.id ?? null);
        const slot = insertionIndex(element, pointerY, drag?.task.id ?? null);
        return {
          lane: lane.id,
          cancelZone: false,
          index: slot,
          beforeTaskId: withoutDragged[slot - 1]?.id ?? null,
          afterTaskId: withoutDragged[slot]?.id ?? null,
        };
      }
      const cancelElement = cancelRef.current;
      if (cancelElement) {
        const rect = cancelElement.getBoundingClientRect();
        if (
          pointerX >= rect.left &&
          pointerX <= rect.right &&
          pointerY >= rect.top &&
          pointerY <= rect.bottom
        ) {
          return {
            lane: null,
            cancelZone: true,
            index: 0,
            beforeTaskId: null,
            afterTaskId: null,
          };
        }
      }
      return null;
    },
    [drag, laneCards],
  );

  /** Lanes (and the cancel strip) the viewer may move this card to. */
  const moveTargetsFor = useCallback(
    (task: TaskSummary) => {
      if (task.state === "APP" || task.state === "CAN") return [];
      const targets: { id: string; labelKey: string; cancel?: boolean }[] = [];
      for (const lane of LANES) {
        const action = resolveDrop({
          sourceState: task.state,
          targetLane: lane.id,
          isApprover,
          canCancel: false,
        });
        if (action.kind !== "refuse") {
          targets.push({ id: lane.id, labelKey: lane.labelKey });
        }
      }
      if (canCancelTicket(role, task.assignedTo?.id === viewer?.id)) {
        targets.push({
          id: "cancel",
          labelKey: "drop.cancelZone",
          cancel: true,
        });
      }
      return targets;
    },
    [isApprover, role, viewer?.id],
  );

  const commitDrop = useCallback(
    async (task: TaskSummary, drop: DropTarget) => {
      const action = resolveDrop({
        sourceState: task.state,
        targetLane: drop.lane ?? "REQ",
        targetIsCancelZone: drop.cancelZone,
        isApprover,
        canCancel:
          task.state !== "APP" &&
          task.state !== "CAN" &&
          canCancelTicket(role, task.assignedTo?.id === viewer?.id),
      });
      switch (action.kind) {
        case "accept":
          try {
            await accept.run({ taskId: task.id });
            onRefresh();
          } catch (cause) {
            setRefusal(errorText(cause));
          }
          return;
        case "reorder":
          try {
            await movePosition.run({
              taskId: task.id,
              beforeTaskId: drop.beforeTaskId,
              afterTaskId: drop.afterTaskId,
            });
          } catch (cause) {
            setRefusal(errorText(cause));
          }
          return;
        case "complete":
        case "cancel":
        case "approve":
        case "return":
          // Dialogs and reviews open in the inspector; a drop on a lane that
          // needs them simply selects the card so the action is taken there.
          onOpenIntent(task.id);
          return;
        case "refuse":
          setRefusal(tKey(action.messageKey));
          return;
      }
    },
    [
      accept,
      errorText,
      isApprover,
      movePosition,
      onOpenIntent,
      onRefresh,
      role,
      tKey,
      viewer?.id,
    ],
  );

  const onCardMoveTo = useCallback(
    (task: TaskSummary, target: { id: string; cancel?: boolean }) => {
      if (target.cancel) {
        void commitDrop(task, {
          lane: null,
          cancelZone: true,
          index: 0,
          beforeTaskId: null,
          afterTaskId: null,
        });
        return;
      }
      void commitDrop(task, {
        lane: target.id as LaneId,
        cancelZone: false,
        index: 0,
        beforeTaskId: null,
        afterTaskId: null,
      });
    },
    [commitDrop],
  );

  // The drag is tracked through refs while its window listeners live for the
  // component's lifetime: pointer events arrive faster than React can re-render
  // and re-attach them, and a drag started by `pointerdown` must not miss the
  // moves that follow in the same tick.
  const dragRef = useRef<DragState | null>(null);
  const computeRef = useRef(computeTarget);
  computeRef.current = computeTarget;
  const commitRef = useRef(commitDrop);
  commitRef.current = commitDrop;

  useEffect(() => {
    const clearDrag = () => {
      dragRef.current = null;
      setDrag(null);
      setTarget(null);
    };
    const onMove = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      setTarget(computeRef.current(event.clientX, event.clientY));
      setDrag({
        ...current,
        x: event.clientX - current.offsetX,
        y: event.clientY - current.offsetY,
      });
    };
    const onUp = (event: PointerEvent) => {
      const current = dragRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      const drop = computeRef.current(event.clientX, event.clientY);
      clearDrag();
      if (drop) void commitRef.current(current.task, drop);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") clearDrag();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  const startDrag = useCallback(
    (task: TaskSummary, event: React.PointerEvent) => {
      // `APP` and `CAN` are terminal: their cards stay where they are.
      if (task.state === "APP" || task.state === "CAN") return;
      if (event.button !== 0) return;
      setRefusal(null);
      const next: DragState = {
        task,
        pointerId: event.pointerId,
        offsetX: event.nativeEvent.offsetX,
        offsetY: event.nativeEvent.offsetY,
        x: event.clientX - event.nativeEvent.offsetX,
        y: event.clientY - event.nativeEvent.offsetY,
      };
      dragRef.current = next;
      setDrag(next);
    },
    [],
  );

  return (
    <div className="flex flex-col gap-3">
      {refusal ? <InlineAlert tone="error">{refusal}</InlineAlert> : null}

      {/* The lanes fill the viewport's remaining height and scroll inside
          themselves, so a long lane never pushes the next lanes off-screen. */}
      <div className="flex h-[calc(100dvh-19rem)] gap-3 overflow-x-auto overflow-y-hidden pb-2">
        {LANES.map((lane) => (
          <BoardLane
            key={lane.id}
            lane={lane}
            tasks={laneCards(lane.id, null)}
            hiddenCount={lane.id === "DONE" ? doneHiddenCount : 0}
            overflowCount={laneTotals[lane.id] ?? 0}
            doneWindow={doneWindow}
            onDoneWindowChange={onDoneWindowChange}
            selectedTaskId={selectedTaskId}
            draggingTaskId={drag?.task.id ?? null}
            dropIndex={
              target && !target.cancelZone && target.lane === lane.id
                ? target.index
                : null
            }
            onRegisterLane={registerLane(lane.id)}
            onCardSelect={onSelectTask}
            onCardDragStart={startDrag}
            onCardMoveTo={onCardMoveTo}
            moveTargetsFor={moveTargetsFor}
          />
        ))}
      </div>

      <div
        ref={cancelRef}
        data-testid="board-cancel-zone"
        className={[
          "flex items-center justify-center gap-2 border border-dashed px-4 py-3 text-sm text-muted-foreground",
          target?.cancelZone
            ? "border-destructive text-destructive"
            : "border-border",
        ].join(" ")}
      >
        <Trash2 className="size-4" aria-hidden />
        {t("cancelZone")}
      </div>

      {drag ? <BoardDragGhost task={drag.task} x={drag.x} y={drag.y} /> : null}
    </div>
  );
}

/**
 * Where a pointer would insert inside a lane's card list: the first card whose
 * midpoint sits below the pointer. Cards in another lane and the dragged card
 * itself do not count.
 */
function insertionIndex(
  laneElement: HTMLElement,
  pointerY: number,
  draggedId: string | null,
): number {
  const slots = Array.from(
    laneElement.querySelectorAll<HTMLElement>("[data-card-index]"),
  ).filter((slot) => {
    const id = slot
      .querySelector("[data-task-id]")
      ?.getAttribute("data-task-id");
    return Boolean(id) && id !== draggedId;
  });
  for (let i = 0; i < slots.length; i += 1) {
    const bounds = slots[i].getBoundingClientRect();
    if (pointerY < bounds.top + bounds.height / 2) return i;
  }
  return slots.length;
}
