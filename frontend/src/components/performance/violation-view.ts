/**
 * Violation-ticket view-model helpers.
 *
 * Pure decisions the violation surface renders from: which employees the
 * filing form offers, whether a filing is complete, and which role of a
 * ticket's issuer the review actions compare against. The server enforces the
 * same rules on every read and write; these helpers decide what the screen
 * offers, never what the API allows.
 */

import { canDecideViolation, violationRankOf } from "@/lib/mes/queries/access";
import type { RoleCode, ViolationTicket } from "@/lib/mes/queries/types";

/** One employee the filing form offers. */
export interface ViolationEmployeeOption {
  id: string;
  userCode: string;
  fullName: string;
}

/**
 * The filing form's employee options.
 *
 * The read is the Level-3 audit operation, which every filing role may call and
 * which the server scopes — a Department Head's options are their own
 * department, HR and Super Admin read company-wide — so this only de-duplicates
 * and orders the rows the API already authorized. The department a heading
 * names arrives with the rows, so no second narrowing happens here.
 */
export function violationEmployeeOptions(
  rows: readonly { user: ViolationEmployeeOption }[],
): ViolationEmployeeOption[] {
  const unique = new Map<string, ViolationEmployeeOption>();
  for (const row of rows) unique.set(row.user.id, row.user);
  return [...unique.values()].sort((a, b) =>
    a.fullName.localeCompare(b.fullName),
  );
}

/**
 * The highest violation rank a ticket's issuer holds, as a role code.
 *
 * An issuer may hold several roles; the decision compares against the highest,
 * matching the server's rank check.
 */
export function violationIssuerRole(ticket: ViolationTicket): RoleCode | null {
  let best: RoleCode | null = null;
  let bestRank = 0;
  for (const role of ticket.issuedBy.roles ?? []) {
    const rank = violationRankOf([role.code]);
    if (rank > bestRank) {
      bestRank = rank;
      best = role.code;
    }
  }
  return best;
}

/**
 * Whether the viewer may decide this ticket.
 *
 * Only a strictly-higher role decides, so nobody decides their own ticket and a
 * Department Head decides nothing at all — exactly the server's rule.
 */
export function canDecideTicket(
  viewerRole: RoleCode | null,
  ticket: ViolationTicket,
): boolean {
  return canDecideViolation(viewerRole, violationIssuerRole(ticket));
}

/** The violation surface's three sections. */
export type ViolationSection = "create" | "review" | "history";

/** The tickets each of the three sections lists, newest first. */
export interface ViolationSections {
  /** Drafts awaiting their signed document and their submission. */
  drafts: ViolationTicket[];
  /** Submitted requests awaiting a higher role's decision. */
  pending: ViolationTicket[];
  /** Tickets that reached a final state. */
  history: ViolationTicket[];
}

/**
 * Partition the tickets the API authorized into the three sections.
 *
 * The state decides the section — `DRAFT` drafts, `REQ` requests, everything
 * decided is history — so one read feeds all three lists and a ticket moves
 * between sections as its state changes.
 */
export function partitionViolationTickets(
  tickets: readonly ViolationTicket[],
): ViolationSections {
  const byNewest = (a: ViolationTicket, b: ViolationTicket) =>
    b.createdAt.localeCompare(a.createdAt);
  return {
    drafts: tickets.filter((ticket) => ticket.state === "DRAFT").sort(byNewest),
    pending: tickets.filter((ticket) => ticket.state === "REQ").sort(byNewest),
    history: tickets
      .filter(
        (ticket) =>
          ticket.state === "APP" ||
          ticket.state === "REJ" ||
          ticket.state === "CAN",
      )
      .sort(byNewest),
  };
}

/**
 * Whether a draft's penalty request may be submitted.
 *
 * The signed penalty document is the evidence the decision is made on, so the
 * request cannot be sent without it — the same rule the server enforces.
 */
export function violationDraftSubmittable(ticket: ViolationTicket): boolean {
  return ticket.state === "DRAFT" && ticket.attachments.length > 0;
}

/** The tabs the Performance app offers a role. */
export function performanceTabsFor(options: {
  role: RoleCode | null;
  mayFile: boolean;
  mayReview: boolean;
}): ("personal" | "audit" | "violations")[] {
  const tabs: ("personal" | "audit" | "violations")[] = ["personal", "audit"];
  if (options.mayFile || options.mayReview) tabs.push("violations");
  return tabs;
}
