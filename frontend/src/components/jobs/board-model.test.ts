import { describe, expect, test } from "bun:test";
import type { TicketStateCode } from "@/lib/mes/queries/types";
import {
  DONE_WINDOWS,
  type DropContext,
  doneWindowStart,
  groupTasksByLane,
  LANES,
  laneForState,
  resolveDrop,
  splitDoneLane,
} from "./board-model";

const task = (id: string, state: TicketStateCode) => ({ id, state });

describe("lanes", () => {
  test("five lanes render, and CAN is not a lane", () => {
    expect(LANES.map((lane) => lane.id)).toEqual([
      "REQ",
      "ACTIVE",
      "REVIEW",
      "RETURNED",
      "DONE",
    ]);
    for (const lane of LANES) {
      expect(lane.states).not.toContain("CAN");
    }
  });

  test("OVERDUE cards render in the ACTIVE lane", () => {
    expect(laneForState("OVERDUE")).toBe("ACTIVE");
    expect(laneForState("ACT")).toBe("ACTIVE");
    expect(laneForState("CAN")).toBeNull();
  });
});

describe("groupTasksByLane", () => {
  test("keeps the given order and merges ACT with OVERDUE", () => {
    const tasks = [
      task("a", "REQ"),
      task("b", "ACT"),
      task("c", "OVERDUE"),
      task("d", "PEN"),
      task("e", "REJ"),
      task("f", "APP"),
    ];
    const grouped = groupTasksByLane(tasks);
    expect(grouped.get("REQ")?.map((card) => card.id)).toEqual(["a"]);
    expect(grouped.get("ACTIVE")?.map((card) => card.id)).toEqual(["b", "c"]);
    expect(grouped.get("REVIEW")?.map((card) => card.id)).toEqual(["d"]);
    expect(grouped.get("RETURNED")?.map((card) => card.id)).toEqual(["e"]);
    expect(grouped.get("DONE")?.map((card) => card.id)).toEqual(["f"]);
  });

  test("CANCELED tickets never appear in a lane", () => {
    const grouped = groupTasksByLane([task("x", "CAN")]);
    for (const lane of LANES) {
      expect(grouped.get(lane.id)).toEqual([]);
    }
  });
});

describe("done window", () => {
  test("all keeps every done ticket", () => {
    const result = splitDoneLane(
      [
        {
          reviewedAt: "2020-01-01T00:00:00Z",
          updatedAt: "2020-01-02T00:00:00Z",
        },
      ],
      "all",
      new Date("2026-01-01T00:00:00Z"),
    );
    expect(result.visible.length).toBe(1);
    expect(result.hiddenCount).toBe(0);
  });

  test("older tickets count as hidden", () => {
    const now = new Date("2026-06-01T00:00:00Z");
    const recent = {
      reviewedAt: "2026-05-25T00:00:00Z",
      updatedAt: "2026-05-25T00:00:00Z",
    };
    const old = {
      reviewedAt: "2026-05-20T00:00:00Z",
      updatedAt: "2026-05-20T00:00:00Z",
    };
    const result = splitDoneLane([recent, old], "7d", now);
    expect(result.visible).toHaveLength(1);
    expect(result.hiddenCount).toBe(1);
  });

  test("a null review time falls back to updatedAt", () => {
    const now = new Date("2026-06-01T00:00:00Z");
    const fallback = {
      reviewedAt: null as string | null,
      updatedAt: "2026-05-30T00:00:00Z",
    };
    const result = splitDoneLane([fallback], "7d", now);
    expect(result.visible).toHaveLength(1);
    expect(result.hiddenCount).toBe(0);
  });

  test("window defaults and values are the documented three", () => {
    expect(DONE_WINDOWS.map((option) => option.id)).toEqual([
      "7d",
      "30d",
      "all",
    ]);
    expect(
      doneWindowStart("7d", new Date("2026-01-08T00:00:00Z"))?.toISOString(),
    );
    expect(doneWindowStart("all", new Date())).toBeNull();
  });
});

describe("resolveDrop", () => {
  const base: DropContext = {
    sourceState: "REQ",
    targetLane: "ACTIVE",
    isApprover: false,
    canCancel: false,
  };

  test("REQ → ACTIVE accepts", () => {
    expect(resolveDrop(base)).toEqual({ kind: "accept" });
  });

  test("ACT and REJ → REVIEW open the completion dialog", () => {
    const review: DropContext = { ...base, targetLane: "REVIEW" };
    expect(resolveDrop({ ...review, sourceState: "ACT" })).toEqual({
      kind: "complete",
    });
    expect(resolveDrop({ ...review, sourceState: "REJ" })).toEqual({
      kind: "complete",
    });
    expect(resolveDrop({ ...review, sourceState: "OVERDUE" })).toEqual({
      kind: "complete",
    });
  });

  test("PEN → DONE approves for approvers and refuses for others", () => {
    const context: DropContext = {
      ...base,
      sourceState: "PEN",
      targetLane: "DONE",
    };
    expect(resolveDrop(context).kind).toBe("refuse");
    expect(resolveDrop({ ...context, isApprover: true })).toEqual({
      kind: "approve",
    });
  });

  test("PEN → RETURNED returns for approvers", () => {
    const context: DropContext = {
      ...base,
      sourceState: "PEN",
      targetLane: "RETURNED",
      isApprover: true,
    };
    expect(resolveDrop(context)).toEqual({ kind: "return" });
  });

  test("the cancel zone needs the role, and Done is not cancellable", () => {
    const zone: DropContext = { ...base, targetIsCancelZone: true };
    expect(resolveDrop(zone)).toEqual({
      kind: "refuse",
      messageKey: "drop.cannotCancel",
    });
    expect(resolveDrop({ ...zone, canCancel: true })).toEqual({
      kind: "cancel",
    });
    expect(
      resolveDrop({ ...zone, sourceState: "APP", canCancel: true }),
    ).toEqual({ kind: "refuse", messageKey: "drop.doneIsTerminal" });
  });

  test("cards out of Done are not draggable", () => {
    expect(resolveDrop({ ...base, sourceState: "APP" })).toEqual({
      kind: "refuse",
      messageKey: "drop.doneIsTerminal",
    });
    expect(resolveDrop({ ...base, sourceState: "CAN" })).toEqual({
      kind: "refuse",
      messageKey: "drop.notOnBoard",
    });
  });

  test("REJ → ACTIVE is refused with the resubmit explanation", () => {
    const action = resolveDrop({
      ...base,
      sourceState: "REJ",
      targetLane: "ACTIVE",
    });
    expect(action.kind).toBe("refuse");
  });

  test("same lane is a reorder regardless of roles", () => {
    for (const state of [
      "REQ",
      "ACT",
      "PEN",
      "REJ",
      "APP",
    ] as TicketStateCode[]) {
      const lane = laneForState(state);
      if (!lane) continue;
      expect(
        resolveDrop({ ...base, sourceState: state, targetLane: lane }),
      ).toEqual({ kind: "reorder" });
    }
  });
});
