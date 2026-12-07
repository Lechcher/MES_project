import { describe, expect, test } from "bun:test";
import type {
  TaskCompletionRequest,
  TaskProgressLog,
  TaskRequest,
  TaskStateTransition,
} from "@/lib/mes/queries/types";
import {
  groupHistoryByEntry,
  stageWindow,
  windowLabel,
} from "./journey-window";

const at = (iso: string) => new Date(iso).toISOString();

function entry(id: string, createdAt: string): TaskCompletionRequest {
  return {
    id,
    task: { id: "task-1", taskCode: "T-1" },
    user: { id: "u-1", userCode: "V1", fullName: "Mina Park", email: null },
    scope: "FULL_JOB",
    title: `stage ${id}`,
    description: null,
    declaredProgress: null,
    plannedStageCount: null,
    state: "PEN",
    reviewedBy: null,
    reviewComment: null,
    reviewedAt: null,
    attachments: [],
    decisionAttachments: [],
    createdAt: at(createdAt),
    updatedAt: at(createdAt),
  } as TaskCompletionRequest;
}

function transition(id: string, createdAt: string): TaskStateTransition {
  return {
    id,
    fromState: "ACT",
    toState: "PEN",
    actor: { id: "u-1", userCode: "V1", fullName: "Mina Park", email: null },
    reason: null,
    createdAt: at(createdAt),
  } as TaskStateTransition;
}

function log(id: string, createdAt: string): TaskProgressLog {
  return {
    id,
    user: { id: "u-1", userCode: "V1", fullName: "Mina Park", email: null },
    previousPercentage: 0,
    newPercentage: 25,
    logComment: null,
    isVerifiedByManager: false,
    createdAt: at(createdAt),
  } as TaskProgressLog;
}

function request(id: string, createdAt: string): TaskRequest {
  return {
    id,
    user: { id: "u-1", userCode: "V1", fullName: "Mina Park", email: null },
    requestType: "EXTENSION",
    requestedDeadline: at(createdAt),
    reason: "need more time",
    status: "APPROVED",
    reviewedBy: null,
    reviewComment: null,
    reviewedAt: null,
    createdAt: at(createdAt),
    updatedAt: at(createdAt),
  } as TaskRequest;
}

describe("stageWindow", () => {
  const entries = [
    entry("e1", "2026-12-01T08:00:00Z"),
    entry("e2", "2026-12-05T09:00:00Z"),
  ];

  test("the first window starts open", () => {
    const window = stageWindow(entries, 0);
    expect(window.from).toBe(Number.NEGATIVE_INFINITY);
    expect(new Date(window.to).toISOString()).toBe(at("2026-12-01T08:00:00Z"));
  });

  test("later windows follow the previous submission", () => {
    const window = stageWindow(entries, 1);
    expect(new Date(window.from).toISOString()).toBe(
      at("2026-12-01T08:00:00Z"),
    );
    expect(new Date(window.to).toISOString()).toBe(at("2026-12-05T09:00:00Z"));
  });

  test("windowLabel exposes display bounds", () => {
    const first = windowLabel(entries, 0);
    expect(first.from).toBeNull();
    expect(first.to.toISOString()).toBe(at("2026-12-01T08:00:00Z"));
    const second = windowLabel(entries, 1);
    expect(second.from?.toISOString()).toBe(at("2026-12-01T08:00:00Z"));
  });
});

describe("groupHistoryByEntry", () => {
  const entries = [
    entry("e1", "2026-12-01T08:00:00Z"),
    entry("e2", "2026-12-05T09:00:00Z"),
    entry("e3", "2026-12-09T17:30:00Z"),
  ];

  test("a row between two submissions lands in the later stage", () => {
    const rows = groupHistoryByEntry(entries, {
      stateTransitions: [transition("t1", "2026-12-03T12:00:00Z")],
      progressLogs: [log("l1", "2026-11-28T12:00:00Z")],
      requests: [request("r1", "2026-12-06T12:00:00Z")],
    });
    expect(rows[0].progressLogs.map((row) => row.id)).toEqual(["l1"]);
    expect(rows[1].stateTransitions.map((row) => row.id)).toEqual(["t1"]);
    expect(rows[2].requests.map((row) => row.id)).toEqual(["r1"]);
  });

  test("a row exactly at a submission starts the next window", () => {
    const rows = groupHistoryByEntry(entries, {
      stateTransitions: [
        transition("at-boundary", "2026-12-05T09:00:00Z"),
        transition("just-before", "2026-12-05T08:59:59Z"),
        transition("just-after", "2026-12-05T09:00:01Z"),
      ],
      progressLogs: [],
      requests: [],
    });
    // e2's window ends (exclusive) at its own submission time, so the row
    // created at that instant opens e3's window.
    expect(rows[1].stateTransitions.map((row) => row.id)).toEqual([
      "just-before",
    ]);
    expect(rows[2].stateTransitions.map((row) => row.id)).toEqual([
      "at-boundary",
      "just-after",
    ]);
  });

  test("no row is counted twice", () => {
    const rows = groupHistoryByEntry(entries, {
      stateTransitions: [
        transition("a", "2026-12-01T08:00:00Z"),
        transition("b", "2026-12-02T08:00:00Z"),
        transition("c", "2026-12-09T17:30:00Z"),
        transition("d", "2026-12-10T08:00:00Z"),
      ],
      progressLogs: [],
      requests: [],
    });
    const all = rows.flatMap((row) => row.stateTransitions.map((t) => t.id));
    expect(all.sort()).toEqual(["a", "b", "c", "d"]);
    // The post-last row folds into the final entry.
    expect(rows[2].stateTransitions.map((row) => row.id)).toEqual(["c", "d"]);
  });

  test("a single entry owns every row", () => {
    const single = [entry("only", "2026-12-05T09:00:00Z")];
    const rows = groupHistoryByEntry(single, {
      stateTransitions: [
        transition("before", "2026-11-01T09:00:00Z"),
        transition("at", "2026-12-05T09:00:00Z"),
        transition("after", "2026-12-20T09:00:00Z"),
      ],
      progressLogs: [],
      requests: [],
    });
    expect(rows[0].stateTransitions.map((row) => row.id)).toEqual([
      "before",
      "at",
      "after",
    ]);
  });

  test("an empty window carries empty buckets", () => {
    const rows = groupHistoryByEntry(entries, {
      stateTransitions: [],
      progressLogs: [],
      requests: [],
    });
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.stateTransitions).toEqual([]);
      expect(row.progressLogs).toEqual([]);
      expect(row.requests).toEqual([]);
    }
  });

  test("a ticket with no journey keeps rows unassigned but does not crash", () => {
    const rows = groupHistoryByEntry([], {
      stateTransitions: [transition("orphan", "2026-12-05T09:00:00Z")],
      progressLogs: [],
      requests: [],
    });
    expect(rows).toEqual([]);
  });
});
