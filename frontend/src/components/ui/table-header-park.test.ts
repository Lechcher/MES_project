/**
 * Header-parking arithmetic tests.
 *
 * These pin the geometry the parked column header must follow — the offset it
 * rests at, the release at the table's end, and the cases that must not move
 * at all — so the driver in `table.tsx` only supplies measurements.
 */

import { describe, expect, test } from "bun:test";
import { computeHeaderShift, parseTranslateY } from "./table-header-park";

const NAV = { parkOffsetPx: 48 };

describe("computeHeaderShift", () => {
  test("a header below the park line does not move", () => {
    expect(
      computeHeaderShift({
        ...NAV,
        headerTop: 232,
        headerHeight: 40,
        tableBottom: 1200,
        scrollY: 0,
      }),
    ).toBe(0);
  });

  test("a scrolled header parks exactly at the park offset", () => {
    // Natural top on screen is 232 - 400 = -168, so the header sinks
    // 48 - (-168) = 216px and rests at 48.
    expect(
      computeHeaderShift({
        ...NAV,
        headerTop: 232,
        headerHeight: 40,
        tableBottom: 1200,
        scrollY: 400,
      }),
    ).toBe(216);
  });

  test("the parked position keeps the header below the navigation", () => {
    const shift = computeHeaderShift({
      ...NAV,
      headerTop: 300,
      headerHeight: 40,
      tableBottom: 2000,
      scrollY: 900,
    });
    expect(300 - 900 + shift).toBe(48);
  });

  test("the header releases instead of floating past the last row", () => {
    // Parked (park = 98); only 20px of rows remain below the header, so
    // the shift is clamped to that and the header's bottom rests on the
    // table's bottom instead of floating past the last row.
    expect(
      computeHeaderShift({
        ...NAV,
        headerTop: 1000,
        headerHeight: 40,
        tableBottom: 1060,
        scrollY: 1050,
      }),
    ).toBe(20);
  });

  test("a table in view never parks", () => {
    expect(
      computeHeaderShift({
        ...NAV,
        headerTop: 100,
        headerHeight: 40,
        tableBottom: 500,
        scrollY: 0,
      }),
    ).toBe(0);
  });

  test("a table scrolled fully past keeps its header at the table's end", () => {
    // The table is far above the viewport; the shift still pins the
    // header's bottom to the table's bottom so it never floats past the
    // last row (the element itself is off-screen either way, and the
    // driver skips writing for an off-screen header).
    expect(
      computeHeaderShift({
        ...NAV,
        headerTop: 200,
        headerHeight: 40,
        tableBottom: 400,
        scrollY: 2000,
      }),
    ).toBe(160);
  });

  test("the park boundary is exact", () => {
    // Natural top exactly at the park line: the shift is zero.
    expect(
      computeHeaderShift({
        ...NAV,
        headerTop: 348,
        headerHeight: 40,
        tableBottom: 900,
        scrollY: 300,
      }),
    ).toBe(0);
    // One pixel further and the header parks.
    expect(
      computeHeaderShift({
        ...NAV,
        headerTop: 347,
        headerHeight: 40,
        tableBottom: 900,
        scrollY: 300,
      }),
    ).toBe(1);
  });

  test("the release boundary is exact", () => {
    const base = { ...NAV, headerTop: 500, headerHeight: 40, scrollY: 900 };
    // Parked (park = 448); one 40px row remains below the header, so the
    // shift is clamped to it and the header's bottom rests on the table's.
    expect(computeHeaderShift({ ...base, tableBottom: 580 })).toBe(40);
    // Nothing left: no shift at all, the header scrolls off with the table.
    expect(computeHeaderShift({ ...base, tableBottom: 540 })).toBe(0);
  });
});

describe("parseTranslateY", () => {
  test("reads back the shift the driver wrote", () => {
    expect(parseTranslateY("translateY(216px)")).toBe(216);
    expect(parseTranslateY("translateY(-12px)")).toBe(-12);
  });

  test("treats an empty or unrelated transform as no shift", () => {
    expect(parseTranslateY("")).toBe(0);
    expect(parseTranslateY("none")).toBe(0);
  });
});
