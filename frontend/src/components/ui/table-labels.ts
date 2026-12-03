/**
 * Column-label derivation for the shared table's stacked layout.
 *
 * A narrow container stacks each row into a card, and every cell needs its
 * column header's text as a visible label. The labels are read off the
 * rendered header row so screens keep writing plain cells and cannot drift
 * from their own headers — the only thing this module decides is when the
 * derivation is safe to apply.
 *
 * A table whose cells span has no single column for a spanning cell to be
 * labelled with, so it is left in scroll mode: a wrong label is worse than a
 * horizontal scroll.
 */

/** One header cell, as read off the rendered `<thead>`. */
export interface TableHeaderCell {
  /** The header's own text, the label a cell in that column shows. */
  text: string;
  /** Whether the cell spans rows or columns. */
  spans: boolean;
}

/** One body row, reduced to what the derivation needs from it. */
export interface TableBodyRow {
  /** Whether any cell in the row spans rows or columns. */
  spans: boolean;
}

/** The table structure the derivation reads. */
export interface TableStructure {
  header: TableHeaderCell[];
  rows: TableBodyRow[];
}

/**
 * The column labels for the stacked layout, in column order, or `null` when the
 * table must stay in scroll mode — a spanning cell anywhere, or a header row
 * with no text to label from.
 */
export function deriveColumnLabels(structure: TableStructure): string[] | null {
  if (structure.header.some((cell) => cell.spans)) return null;
  if (structure.rows.some((row) => row.spans)) return null;

  const labels = structure.header
    .map((cell) => cell.text.trim())
    .filter((text) => text.length > 0);
  if (labels.length === 0) return null;

  return labels;
}
