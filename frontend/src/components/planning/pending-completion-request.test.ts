import { describe, expect, test } from "bun:test";
import type { CompletionScope, TicketStateCode } from "@/lib/mes/queries/types";
import {
  type PendingCompletionEntry,
  pendingCompletionRequest,
} from "./pending-completion-request";

function entry(
  id: string,
  state: TicketStateCode,
  scope: CompletionScope = "FULL_JOB",
): PendingCompletionEntry {
  return {
    id,
    state,
    scope,
    title: `stage ${id}`,
    task: { id: "task-1", taskCode: "T-1" },
  };
}

describe("pendingCompletionRequest", () => {
  test("no journey entries means nothing awaits review", () => {
    expect(pendingCompletionRequest([])).toBeNull();
  });

  test("no entry in PEN means a legacy ticket", () => {
    expect(
      pendingCompletionRequest([entry("a", "APP"), entry("b", "REJ")]),
    ).toBeNull();
  });

  test("the entry in PEN is the one awaiting review", () => {
    const pending = entry("c", "PEN", "MILESTONE");
    expect(
      pendingCompletionRequest([entry("a", "APP"), pending, entry("b", "REJ")]),
    ).toBe(pending);
  });
});
