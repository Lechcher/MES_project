/**
 * The work-approval queue's decision routing: which ticket a completion
 * request is waiting on, and whether one awaits review at all.
 *
 * A `PEN` ticket reached the queue one of two ways — through the
 * completion-request flow (its journey holds an entry in `PEN`, decided
 * through `reviewTaskCompletionRequest`) or directly (a legacy ticket with
 * no such entry, decided through the approve/return operations). The board
 * routes by that distinction, so both paths produce the same outcome.
 */

import type { CompletionScope, TicketStateCode } from "@/lib/mes/queries/types";

/** The journey projection the work queue reads per ticket. */
export interface PendingCompletionEntry {
  id: string;
  state: TicketStateCode;
  scope: CompletionScope;
  title: string;
  task: { id: string; taskCode: string };
}

/**
 * The completion request awaiting review, or `null` when the ticket holds
 * none (a legacy `PEN` ticket). A ticket has at most one open entry, so the
 * first `PEN` entry is the pending one — the same rule the ticket detail
 * page applies to its journey list.
 */
export function pendingCompletionRequest(
  entries: readonly PendingCompletionEntry[],
): PendingCompletionEntry | null {
  return entries.find((entry) => entry.state === "PEN") ?? null;
}
