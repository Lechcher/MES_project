# Design

## Context

See proposal.md — Why. The measured defect: with the committed
`sticky top-12` on `<thead>`, Firefox renders the header 48px below its
natural position at page load (its natural top 232px becomes 280px) and never
parks it on scroll — the header covers 37 of the first row's 45 pixels on
every table. Chromium handles the same CSS correctly.

Verified browser facts (this repo's pages, Playwright measurements):

| Attempt | Chromium | Firefox |
| --- | --- | --- |
| `position: sticky` on `<thead>` (current) | parks at 48px, no overlap | no park; first row pulled up 8px, header covers 37/45px |
| `<thead>` static | correct layout | correct layout |
| `position: sticky` on `<th>` cells, wrapper `overflow-x: auto` | parks at 48px | no park (cells scroll away) |
| `position: sticky` on `<th>` cells, wrapper overflow `visible` | parks | parks |

So Firefox honors sticky only when its containing chain is not a scroll
container, and the wrapper must stay a horizontal scroll container (the
`responsive-tables` spec requires the focusable, named, independently
scrollable overflow region). No CSS-only variant satisfies both requirements
in Firefox; the choice confirmed with the user is to keep the sticky header
and implement the parking explicitly in JS, which is mechanism-identical in
all three browsers.

## Goals / Non-Goals

**Goals:**

- One parking behavior, byte-identical across Chromium, Firefox, and WebKit.
- Zero API change to the table primitive: every screen keeps its markup.
- Geometry rules unit-testable without a browser.

**Non-Goals:**

- No sticky behavior inside dialogs, sheets, or inner scroll regions (those
  do not page-scroll today; the spec scopes the guarantee to page scroll).
- No redesign of the stacked (narrow-container) layout, the overflow region,
  or the label derivation.
- No new dependency; no change to the shell navigation's height or stacking.

## Decisions

### Park the real header with a scroll-driven translate

The controller keeps the real `<thead>` in flow and, while the page scroll
past the parking line, translates it down so its top rests at the navigation's
parking offset (48px — the current `top-12`, a hair under the navigation's
49px border). Because the header stays in flow, its space is never removed:
no placeholder element, no layout shift, and the wrapper's horizontal scroll
carries the header with the table, so columns stay aligned with no width
measurement or cloning.

Rejected alternatives:

- *Sticky `<th>` cells with `border-collapse: separate`*: Chromium parks, but
  Firefox still does not park inside the overflow wrapper (measured), and
  the border model of every table would change.
- *Cloning the header into an overlay*: correct but requires column-width
  synchronization on resize, filter, and data changes — standing up a whole
  sync mechanism where the real header needs none.
- *`position: fixed` on the real `<thead>`*: relies on undefined
  positioning of table-internal boxes — the exact class of cross-browser
  divergence this change removes.

### Pure park arithmetic, one imperative driver

The shift for a frame is a function of five numbers — parking offset, the
header's document top and height, the table's document bottom, and the
current scroll — extracted as a pure function
(`computeHeaderShift({ parkOffsetPx, headerTop, headerHeight, tableBottom, scrollY })`
returning the clamp of two candidates):

- `park = parkOffsetPx - (headerTop - scrollY)` — the shift that rests the
  header at the parking line, zero while the header naturally sits below it;
- `remaining = tableBottom - (headerTop + headerHeight)` — how far the header
  may sink before it would float past the table's last row;
- the shift is `max(0, min(park, remaining))`, so the header releases at the
  table's end and never moves while the whole table is in view.

The driver (`useEffect` in the `Table` primitive, next to the existing
label-derivation effect that already queries the header) listens to window
scroll with `{ passive: true }`, coalesces work into
`requestAnimationFrame`, and recovers the header's natural position each
frame by subtracting the shift it applied last (a rect read plus a transform
write per frame; the transform invalidates no layout, so there is no
thrashing). The header's `z-1` and the cells' opaque `bg-background` — the
parts of the current styling that make rows scroll *under* the header — are
kept; only `sticky top-12` is replaced by the driver.

### Mobile and short tables fall out for free

The stacked layout hides the header (`display: none` at the container
threshold), and a table shorter than the viewport has `remaining <= 0`; the
controller writes no transform in either case, so the new behavior is
identical to a plain static header there.

### Verification

- Unit tests for `computeHeaderShift`: below the park line, parked mid-table,
  releasing at the end, short table, exact boundaries.
- A new cross-browser e2e spec: for the notification inbox (a real long
  table), Chromium and Firefox each assert the header rests below the
  navigation on scroll, that the first row is never covered at any scroll
  position probed, that the first row's position does not shift between
  parked and released states, and that the header's background is opaque.

## Risks / Trade-offs

- **A scroll handler per table on long pages** → one passive listener and a
  rAF gate; the work is two rect reads and one transform write, only when the
  value changes. Mitigation: guards skip work entirely when the header is
  hidden or the table is shorter than the viewport.
- **Parking offset drifting from the navigation's height** → the offset is a
  named constant read by both the driver and the tests; the e2e spec measures
  the navigation's own bottom border and fails if the header parks above it.
- **WebKit cannot run on this host** (missing system libraries) → the
  mechanism is plain CSS transform and scroll APIs supported identically in
  WebKit; the e2e matrix covers Chromium and Firefox as it does today, and
  the driver adds no WebKit-specific code path.
- **Tables inside inner scroll regions** do not park (as today with sticky
  there) → documented as out of scope in the spec scenarios; no screen parks
  a table inside a scroll region today.

## Migration Plan

None. The change is a drop-in fix inside one component; no data, schema,
configuration, or API migration. Rollback is a revert of the change commit;
the previous CSS-sticky behavior returns unchanged.