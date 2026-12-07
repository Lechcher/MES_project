/**
 * Jobs board model: lanes, lane grouping, done window, and drop resolution.
 *
 * Pure functions — the board UI stays dumb and the rules stay testable. The
 * board never writes a state directly: every drop resolves to one of the
 * guarded lifecycle actions (accept, completion dialog, review, cancel) or to a
 * same-lane reorder, and the server remains the authority on each transition.
 */

import type { TicketStateCode } from "@/lib/mes/queries/types";

export type LaneId = "REQ" | "ACTIVE" | "REVIEW" | "RETURNED" | "DONE";

export interface LaneDefinition {
  readonly id: LaneId;
  /** i18n key for the lane header, under the `jobs.board` namespace. */
  readonly labelKey: string;
  /** Ticket states rendered in this lane. */
  readonly states: readonly TicketStateCode[];
  /** Done lanes are bounded by the selectable done window. */
  readonly windowed: boolean;
}

/** Board lanes, left to right. `CAN` is deliberately not a lane. */
export const LANES: readonly LaneDefinition[] = [
  {
    id: "REQ",
    labelKey: "lane.req",
    states: ["REQ"],
    windowed: false,
  },
  {
    id: "ACTIVE",
    labelKey: "lane.active",
    states: ["ACT", "OVERDUE"],
    windowed: false,
  },
  {
    id: "REVIEW",
    labelKey: "lane.review",
    states: ["PEN"],
    windowed: false,
  },
  {
    id: "RETURNED",
    labelKey: "lane.returned",
    states: ["REJ"],
    windowed: false,
  },
  {
    id: "DONE",
    labelKey: "lane.done",
    states: ["APP"],
    windowed: true,
  },
];

/** The lane a ticket state renders in, or `null` for `CAN`. */
export function laneForState(state: TicketStateCode): LaneId | null {
  for (const lane of LANES) {
    if (lane.states.includes(state)) return lane.id;
  }
  return null;
}

export function laneById(id: LaneId): LaneDefinition {
  const lane = LANES.find((candidate) => candidate.id === id);
  if (!lane) throw new Error(`Unknown board lane: ${id}`);
  return lane;
}

/** State a card must carry for the lane's rules (e.g. review needs `PEN`). */
export function primaryStateOf(lane: LaneId): TicketStateCode {
  return laneById(lane).states[0] as TicketStateCode;
}

/**
 * Group already board-ordered tickets per lane. Cards in a lane keep the given
 * order (`BOARD_POSITION_ASC` from the API); the ACTIVE lane merges `ACT` and
 * `OVERDUE` while keeping their relative order. `CAN` tickets are dropped:
 * the board never renders a cancelled lane.
 */
export function groupTasksByLane<T extends { state: TicketStateCode }>(
  tasks: readonly T[],
): Map<LaneId, T[]> {
  const grouped = new Map<LaneId, T[]>(LANES.map((lane) => [lane.id, []]));
  for (const task of tasks) {
    const lane = laneForState(task.state);
    if (!lane) continue;
    grouped.get(lane)?.push(task);
  }
  return grouped;
}

/* ─────────────────────────── Done window ─────────────────────────── */

export const DONE_WINDOWS = [
  { id: "7d", days: 7 },
  { id: "30d", days: 30 },
  { id: "all", days: null },
] as const;

export type DoneWindowValue = (typeof DONE_WINDOWS)[number]["id"];

export const DEFAULT_DONE_WINDOW: DoneWindowValue = "7d";

/** Cutoff instant for a done window, or `null` for "all". */
export function doneWindowStart(
  window: DoneWindowValue,
  now: Date = new Date(),
): Date | null {
  const option = DONE_WINDOWS.find((candidate) => candidate.id === window);
  if (!option) throw new Error(`Unknown done window: ${window}`);
  if (option.days === null) return null;
  return new Date(now.getTime() - option.days * 24 * 60 * 60 * 1000);
}

/**
 * Split done tickets by the window. A ticket's completion time is its review
 * time, falling back to its last update. Tickets outside the window count
 * toward the "N older done tickets hidden" note.
 */
export function splitDoneLane<T extends TaskCompletionStamp>(
  tasks: readonly T[],
  window: DoneWindowValue,
  now: Date = new Date(),
): { visible: T[]; hiddenCount: number } {
  const cutoff = doneWindowStart(window, now);
  if (!cutoff) return { visible: [...tasks], hiddenCount: 0 };
  const visible: T[] = [];
  let hiddenCount = 0;
  for (const task of tasks) {
    const completedAt = new Date(task.reviewedAt ?? task.updatedAt);
    if (completedAt.getTime() >= cutoff.getTime()) {
      visible.push(task);
    } else {
      hiddenCount += 1;
    }
  }
  return { visible, hiddenCount };
}

/* ─────────────────────────── Drop rules ─────────────────────────── */

export type DropAction =
  | { kind: "reorder" }
  | { kind: "accept" }
  | { kind: "complete" }
  | { kind: "approve" }
  | { kind: "return" }
  | { kind: "cancel" }
  | { kind: "refuse"; messageKey: string };

export interface DropContext {
  sourceState: TicketStateCode;
  targetLane: LaneId;
  /** The drop landed on the board's cancel affordance, not a lane. */
  targetIsCancelZone?: boolean;
  /** The viewer may approve or return (an approver role). */
  isApprover: boolean;
  /** The viewer may cancel this ticket. */
  canCancel: boolean;
}

/**
 * What a drop means, mirroring the guarded lifecycle actions:
 *
 * | from    | target          | action              |
 * | REQ     | ACTIVE          | accept              |
 * | ACT/REJ | REVIEW          | completion dialog   |
 * | PEN     | DONE            | approve (approvers) |
 * | PEN     | RETURNED        | reject dialog       |
 * | other   | cancel zone     | cancel dialog       |
 * | REST    | anywhere        | refused             |
 */
export function resolveDrop(context: DropContext): DropAction {
  const source = laneForState(context.sourceState);
  if (!source) {
    return {
      kind: "refuse",
      messageKey: "drop.notOnBoard",
    };
  }
  if (context.targetIsCancelZone) {
    if (source === "DONE") {
      return { kind: "refuse", messageKey: "drop.doneIsTerminal" };
    }
    return context.canCancel
      ? { kind: "cancel" }
      : { kind: "refuse", messageKey: "drop.cannotCancel" };
  }
  if (source === context.targetLane) return { kind: "reorder" };
  if (source === "DONE") {
    return { kind: "refuse", messageKey: "drop.doneIsTerminal" };
  }
  if (context.targetLane === "DONE") {
    if (source !== "REVIEW") {
      return {
        kind: "refuse",
        messageKey: "drop.onlyReviewCompletes",
      };
    }
    return context.isApprover
      ? { kind: "approve" }
      : { kind: "refuse", messageKey: "drop.approverOnly" };
  }
  if (context.targetLane === "REVIEW") {
    if (source === "ACTIVE" || source === "RETURNED")
      return { kind: "complete" };
    return { kind: "refuse", messageKey: "drop.requestReviewOnly" };
  }
  if (context.targetLane === "ACTIVE") {
    if (source === "REQ") return { kind: "accept" };
    return { kind: "refuse", messageKey: "drop.acceptFromReq" };
  }
  if (context.targetLane === "RETURNED") {
    if (source === "REVIEW") {
      return context.isApprover
        ? { kind: "return" }
        : { kind: "refuse", messageKey: "drop.approverOnly" };
    }
    return { kind: "refuse", messageKey: "drop.reviewersReturn" };
  }
  return { kind: "refuse", messageKey: "drop.unknown" };
}

interface TaskCompletionStamp {
  reviewedAt: string | null;
  updatedAt: string;
}
