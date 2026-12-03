# Proposal

## Why

A frontend audit found real defects in the authenticated shell: below 768px there
is no navigation between app modules at all (the app links live inside a
`hidden md:flex` row with no collapsed menu), the top navigation never indicates
the current page to sighted or assistive-technology users (no pathname check, no
`aria-current`), and the document always declares `lang="en"` while the
interface supports English and Vietnamese, so screen readers pronounce
Vietnamese content with English rules. The same audit found one raw `<table>`
markup left outside the design system (`settings/telegram-bot.tsx`), and the
shared `Table` primitive lacks the responsive and keyboard affordances modern
guidance requires. This change fixes those defects and aligns the frontend with
the shadcn component set already vendored in `src/components/ui/` and with
current browser-platform best practices.

## What Changes

- **Mobile navigation**: the top navigation gains a collapsed layout for narrow
  viewports — the same semantic app list behind a shadcn drawer/popover trigger
  with an accessible name, light dismiss and Esc, focus restoration, and a
  scroll-safe long list. On wide viewports the inline row stays as today.
- **Current-page indication**: nav links read the active route and set
  `aria-current="page"` plus a visual active treatment that is not conveyed by
  color alone (contrast ≥ 3:1 against the nav surface, in both themes).
- **Document language**: the document element's `lang` follows the viewer's
  active locale cookie instead of a hardcoded `en`, written before first paint
  by the same pre-paint mechanism the theme already uses, so no frame declares
  the wrong language and hydration stays clean.
- **Compact header on small screens**: the account-menu trigger collapses to an
  icon-only control with an accessible name below `sm`, the language and theme
  selects move to the foot of the navigation drawer, and the brand truncates, so
  the header row cannot overflow on phones; a skip link to `#main` precedes the
  navigation.
- **shadcn Table everywhere**: `settings/telegram-bot.tsx` replaces its raw
  `<table>` with the repo's `Table` primitives (header, body, row, cell), and
  the shared `Table` primitive gains the responsive-table treatment: sticky
  column header, a focusable `role="region"` overflow wrapper with an
  accessible name, and a container-query stacked layout that keeps each cell
  labelled with its column header on narrow containers.
- **Native-control theming**: `globals.css` declares `color-scheme` per active
  theme and themes `accent-color` and text selection to the Carbon palette, so
  native controls (file input, native select in the schedule import dialog)
  match the design system in both themes.
- **Narrow-viewport tab rows**: the shared `TabsList` scrolls inside itself when
  its labels do not fit, instead of pushing the page wide — verified on the
  Performance screen's tab rows at 360px.
- Everything renders identically under an enlarged OS text scale; no layout
  shifts or clipping (acceptance verified at 200% text scale).

## Capabilities

### New Capabilities

- `frontend/responsive-tables`: The shared `Table` primitive's behavior —
  semantic table markup, a focusable named overflow region, sticky column
  headers, keyboard-scrollable wrapper, and a narrow-container stacked layout
  that preserves each cell's header association.

### Modified Capabilities

- `frontend/app-shell`: Top navigation gains a narrow-viewport collapsed
  layout, current-page indication (`aria-current` + visual active state), a
  skip link, and a compact account trigger; the global layout declares the
  active locale as the document language and themes native controls to the
  active theme.
- `frontend/performance`: The Performance screen's tab rows stay operable on
  narrow viewports, scrolling within the tab list rather than widening the page.

## Impact

- `frontend/src/components/shell/app-nav.tsx` (rewritten layout logic), new
  `frontend/src/components/ui/sheet.tsx` (shadcn Sheet from the base-nova
  registry — a thin composition over the repo's existing Base-UI Dialog
  primitive), `frontend/src/components/shell/skip-link.tsx`,
  `frontend/src/components/shell/language-switcher.tsx` and `theme-switcher.tsx`
  (narrow-viewport placement), `frontend/src/app/layout.tsx` (+
  `(app)/layout.tsx`), `frontend/src/components/ui/table.tsx`, and
  `frontend/src/components/ui/tabs.tsx` (narrow-viewport scrolling).
- `frontend/src/components/settings/telegram-bot.tsx` adopts the shared Table.
- `frontend/src/app/globals.css`: `color-scheme`, `accent-color`, `::selection`.
- New `frontend/messages` keys for the nav trigger's accessible name and empty
  description (en + vi).
- No new npm dependencies; the drawer is vendored shadcn source following the
  existing `components/ui/` convention.
- `frontend/tests/pages/*` page objects and e2e specs extended for the
  collapsed nav, current-page state, and the redesigned links table; unit
  tests cover the section-partitioning helpers of the table stacked layout.
- No backend, API, schema, or authorization changes.