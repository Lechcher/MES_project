/**
 * Stage-window grouping for the ticket history dialogs.
 *
 * The journey's entries are the only stage-level records; the ticket's state
 * transitions, progress logs and requests are flat, ticket-level rows. These
 * helpers associate each flat row with the journey entry whose stage window it
 * falls in, so the entry dialog shows the activity that led to that stage.
 *
 * Pure functions — no React, no data fetching — so the rule is unit-tested
 * directly (design D3 of the jobs-journey-dialogs change).
 */

import type {
  TaskCompletionRequest,
  TaskProgressLog,
  TaskRequest,
  TaskStateTransition,
} from "@/lib/mes/queries/types";

/** Any ticket-level row that carries a creation time. */
interface TimedRow {
  createdAt: string;
}

/** One journey entry's stage window: `[from, to)` in epoch milliseconds. */
export interface StageWindow {
  /** Inclusive lower bound — the previous entry's submission time. */
  from: number;
  /** Exclusive upper bound — this entry's submission time. */
  to: number;
}

/** The grouped history one journey entry's dialog renders. */
export interface StageHistory {
  stateTransitions: TaskStateTransition[];
  progressLogs: TaskProgressLog[];
  requests: TaskRequest[];
}

const toMillis = (value: string): number => new Date(value).getTime();

/**
 * The stage window an entry owns. Entries are read oldest→newest, as the
 * journey renders them; `index` is the entry's position in that order.
 *
 * - the first entry's window starts at the beginning of time, so rows created
 *   before any stage fold into it;
 * - every later window starts at the previous entry's submission time;
 * - every window ends (exclusive) at this entry's submission time, so the row
 *   created exactly at a submission belongs to the earlier stage, never both.
 */
export function stageWindow(
  entries: readonly TaskCompletionRequest[],
  index: number,
): StageWindow {
  const entry = entries[index];
  if (!entry) throw new Error(`No journey entry at index ${index}`);
  const previous = entries[index - 1];
  return {
    from: previous ? toMillis(previous.createdAt) : Number.NEGATIVE_INFINITY,
    to: toMillis(entry.createdAt),
  };
}

/**
 * Rows that happened after the last stage's submission (the approval
 * transitions of the final entry, late logs, requests opened while the ticket
 * awaits nothing) fold into the last entry, since the list has no later stage
 * to answer for them.
 */
function lastEntryWindow(
  entries: readonly TaskCompletionRequest[],
): StageWindow {
  const last = entries[entries.length - 1];
  if (!last) {
    return { from: Number.NEGATIVE_INFINITY, to: Number.POSITIVE_INFINITY };
  }
  return { from: toMillis(last.createdAt), to: Number.POSITIVE_INFINITY };
}

/**
 * Group the ticket's flat history rows per journey entry index.
 *
 * Returns one `StageHistory` per entry; entries with no rows in their window
 * carry empty arrays, so callers render their sections' empty states.
 */
export function groupHistoryByEntry(
  entries: readonly TaskCompletionRequest[],
  history: {
    stateTransitions: readonly TaskStateTransition[];
    progressLogs: readonly TaskProgressLog[];
    requests: readonly TaskRequest[];
  },
): StageHistory[] {
  const windows = entries.map((_, index) => stageWindow(entries, index));
  const lastWindow = lastEntryWindow(entries);

  const inWindow = (row: TimedRow, index: number): boolean => {
    const at = toMillis(row.createdAt);
    if (at < windows[index]?.from || at >= windows[index]?.to) return false;
    return true;
  };
  // Rows after the last submission belong to the last entry.
  const afterLast = (row: TimedRow): boolean => {
    if (entries.length === 0) return false;
    const at = toMillis(row.createdAt);
    return at >= lastWindow.from && at < lastWindow.to;
  };

  const bucket = <T extends TimedRow>(rows: readonly T[]): T[][] => {
    const buckets: T[][] = entries.map(() => []);
    for (const row of rows) {
      for (let index = 0; index < entries.length; index += 1) {
        if (inWindow(row, index)) {
          buckets[index].push(row);
          break;
        }
      }
      if (!buckets.some((bucket) => bucket.includes(row))) {
        if (afterLast(row)) buckets[entries.length - 1]?.push(row);
      }
    }
    return buckets;
  };

  const transitions = bucket(history.stateTransitions);
  const logs = bucket(history.progressLogs);
  const requests = bucket(history.requests);

  return entries.map((_, index) => ({
    stateTransitions: transitions[index] ?? [],
    progressLogs: logs[index] ?? [],
    requests: requests[index] ?? [],
  }));
}

/** The window's bounds as an inclusive/exclusive pair, for display. */
export function windowLabel(
  entries: readonly TaskCompletionRequest[],
  index: number,
): { from: Date | null; to: Date } {
  const window = stageWindow(entries, index);
  return {
    from: Number.isFinite(window.from) ? new Date(window.from) : null,
    to: new Date(window.to),
  };
}
