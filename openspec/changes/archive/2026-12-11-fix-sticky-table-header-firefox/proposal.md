# Proposal

## Why

In Firefox, the shared table's sticky column header covers the first table
row's content — reproduced on every screen that renders a table (notification
inbox, bug-report history, user directory, performance audit, planning board,
Shoptify stores): the header paints 37 of the first row's 45 pixels at page
load, so the row's information is unreadable until the viewer scrolls. The
cause is CSS `position: sticky` on the `<thead>`: Firefox applies the `top`
offset as an immediate shift instead of a scroll constraint and never parks
the header, while Chromium behaves correctly — which is why the defect stayed
invisible through Chromium-verified runs. The `frontend/responsive-tables`
spec already requires the header to stay visible while scrolling and *without
covering row content*, so the shipped behavior violates that spec in one of
the two browsers the project tests.

## What Changes

- Replace the CSS sticky header in the shared table primitive with a
  scroll-driven parking controller: a `requestAnimationFrame`-throttled
  scroll handler translates the real header row into its parked position
  (below the shell navigation) and releases it at the table's end, so the
  header behaves identically in Chromium, Firefox, and WebKit.
- Extract the park arithmetic (park offset, remaining-rows clamp) into a pure
  function covered by unit tests, so the geometry rules are testable without
  a browser.
- Add a cross-browser e2e spec for the shared table primitive pinning: the
  header parks below the navigation on scroll, never covers the first row,
  causes no layout shift, and stays opaque in the active theme — run in both
  Chromium and Firefox projects.
- Keep the primitive's public API and every screen's markup unchanged: all
  table screens (~20) inherit the fix with no edit of their own. No screen
  behavior, filter, or record page changes.

## Capabilities

### New Capabilities

<!-- None. The fix restores an existing guarantee instead of introducing a
     new capability boundary. -->

### Modified Capabilities

- `frontend/responsive-tables`: add a requirement that the sticky column
  header parks identically in every supported browser — Chromium, Firefox,
  and WebKit — always below the shell navigation, never covering the first
  row, and without shifting the table's layout.

## Impact

- `frontend/src/components/ui/table.tsx` (the shared primitive: the only
  changed component), plus one new pure helper module beside it and its unit
  test; one new e2e spec under `frontend/tests/tests/`.
- No backend, GraphQL, database, environment, or dependency changes. No
  public API or contract changes.
- Performance: one passive scroll listener per table, rAF-coalesced, with
  the header's transform as the only write per frame.
- Operators and screens: no migration, no configuration; the fix ships with
  the frontend build.