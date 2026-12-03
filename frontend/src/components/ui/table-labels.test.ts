/**
 * Column-label derivation tests.
 *
 * The stacked layout's labels come from the rendered header row; these pin the
 * rules for when that derivation applies and when the table must instead stay
 * in its scrollable multi-column layout.
 */

import { describe, expect, test } from "bun:test";
import { deriveColumnLabels, type TableStructure } from "./table-labels";

function structure(
  header: string[],
  rowCount = 2,
  options: { headerSpans?: number[]; rowSpans?: number[] } = {},
): TableStructure {
  return {
    header: header.map((text, index) => ({
      text,
      spans: (options.headerSpans ?? []).includes(index),
    })),
    rows: Array.from({ length: rowCount }, (_, index) => ({
      spans: (options.rowSpans ?? []).includes(index),
    })),
  };
}

describe("deriveColumnLabels", () => {
  test("labels come from the header texts, in column order", () => {
    expect(deriveColumnLabels(structure(["Event", "Points", "Note"]))).toEqual([
      "Event",
      "Points",
      "Note",
    ]);
  });

  test("a header cell with no text contributes no label", () => {
    // An empty header cell labels its column with nothing, so the label is
    // dropped rather than rendering an empty prefix on the stacked cell.
    expect(deriveColumnLabels(structure(["Event", "", "Note"]))).toEqual([
      "Event",
      "Note",
    ]);
  });

  test("a spanning header cell leaves the table in scroll mode", () => {
    expect(
      deriveColumnLabels(
        structure(["Event", "Points"], 2, { headerSpans: [1] }),
      ),
    ).toBeNull();
  });

  test("a spanning body cell leaves the table in scroll mode", () => {
    expect(
      deriveColumnLabels(structure(["Event", "Points"], 3, { rowSpans: [2] })),
    ).toBeNull();
  });

  test("an empty header row leaves the table in scroll mode", () => {
    expect(deriveColumnLabels(structure(["", ""]))).toBeNull();
  });

  test("a table with no rows still derives its labels", () => {
    // The labels come from the header, so an empty table has nothing to write
    // them onto but must not be rejected.
    expect(deriveColumnLabels(structure(["Event", "Points"], 0))).toEqual([
      "Event",
      "Points",
    ]);
  });
});
