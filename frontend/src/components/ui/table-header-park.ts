/**
 * The sticky column header's parking arithmetic.
 *
 * The parked position is driven in JavaScript because CSS `position: sticky`
 * on a `<thead>` behaves differently across the supported browsers: Chromium
 * and WebKit park a sticky header row, while Firefox applies the sticky offset
 * as an immediate shift — the header lands on top of the first data row and
 * never parks. Computing the shift explicitly gives every browser the same
 * result: the header rests at the shell navigation's parking offset while the
 * page scrolls through a long table, and releases at the table's end.
 *
 * Pure on purpose — the geometry rules (parking, the rows-remaining clamp,
 * and the short-table and hidden-header cases) are unit-tested without a
 * browser, and the component's effect only supplies measurements.
 */

export interface HeaderParkInput {
  /** Where the navigation ends, in viewport pixels — the header's parked top. */
  parkOffsetPx: number;
  /** The header row's top in document coordinates (no shift applied). */
  headerTop: number;
  /** The header row's height in pixels. */
  headerHeight: number;
  /** The table's bottom edge in document coordinates. */
  tableBottom: number;
  /** The page's current scroll offset in pixels. */
  scrollY: number;
}

/**
 * The vertical shift to apply to the header row, in pixels.
 *
 * Two candidates are clamped together:
 *
 * - `park` rests the header at the parking offset once the page has scrolled
 *   its natural top past that offset — zero while the header naturally sits
 *   below it, so a table in view never moves;
 * - `remaining` lets the header sink only as far as the rows left below it,
 *   so it releases instead of floating past the table's last row.
 *
 * The result is zero for a table that fits the viewport (nothing to park
 * above) and zero once the header has scrolled off the top.
 */
export function computeHeaderShift({
  parkOffsetPx,
  headerTop,
  headerHeight,
  tableBottom,
  scrollY,
}: HeaderParkInput): number {
  const park = parkOffsetPx - (headerTop - scrollY);
  const remaining = tableBottom - (headerTop + headerHeight);
  return Math.max(0, Math.min(park, remaining));
}

/**
 * The shift a `translateY(<n>px)` transform currently applies.
 *
 * The driver recovers the header's natural position each frame by
 * subtracting the shift already written into the element, so the transform
 * string is parsed back rather than tracked in closure state that a re-render
 * would reset while the DOM kept the old value.
 */
export function parseTranslateY(transform: string): number {
  const match = /translateY\((-?\d+(?:\.\d+)?)px\)/.exec(transform);
  return match ? Number(match[1]) : 0;
}
