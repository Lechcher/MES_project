import { describe, expect, test } from "bun:test";
import { resolveTabFromSearch, withTabParam } from "./tab-navigation";

const ALLOWED = ["calendar", "leave"] as const;

describe("resolveTabFromSearch", () => {
  test("restores an allowed direct tab", () => {
    expect(resolveTabFromSearch("tab=leave", ALLOWED, "calendar")).toBe(
      "leave",
    );
  });

  test("falls back for missing, unknown, and unauthorized values", () => {
    for (const search of ["", "tab=unknown", "tab=board", "tab="]) {
      expect(resolveTabFromSearch(search, ALLOWED, "calendar")).toBe(
        "calendar",
      );
    }
  });
});

describe("withTabParam", () => {
  test("adds a tab to an empty query", () => {
    expect(withTabParam("", "calendar")).toBe("tab=calendar");
  });

  test("replaces only the existing tab and preserves unrelated parameters", () => {
    const result = new URLSearchParams(
      withTabParam(
        "scale=WEEK&from=2026-12-07&dept=dept%201&tab=calendar",
        "leave",
      ),
    );
    expect(result.get("tab")).toBe("leave");
    expect(result.get("scale")).toBe("WEEK");
    expect(result.get("from")).toBe("2026-12-07");
    expect(result.get("dept")).toBe("dept 1");
  });

  test("preserves repeated parameters and encodes the selected tab", () => {
    const result = new URLSearchParams(
      withTabParam("project=a&project=b", "leave requests"),
    );
    expect(result.getAll("project")).toEqual(["a", "b"]);
    expect(result.get("tab")).toBe("leave requests");
  });
});
