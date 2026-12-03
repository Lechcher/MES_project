# Design

## Context

Motivation and scope are in `proposal.md`; the behavioral contract is in the two
spec deltas (`frontend/app-shell` modified, `frontend/responsive-tables` added).
This document records how the frontend is structured today and the technical
choices behind each change.

Relevant current state, verified during planning:

- The top nav (`frontend/src/components/shell/app-nav.tsx`) renders app links
  only inside a `hidden md:flex` row; nothing else in the shell provides
  navigation, so below 768px no module can be reached.
- Nav links never read the pathname — all links carry identical classes, so no
  screen is visually or programmatically current.
- `frontend/src/app/layout.tsx` hardcodes `lang="en"` while the locale provider
  keeps the active locale in a `mes_locale` cookie (en/vi).
- The theme already sets the document class before first paint via a compile-time
  pre-paint script (`lib/mes/theme/pre-paint.ts`) installed under
  `suppressHydrationWarning` — a proven pattern this change extends.
- `components/ui/` vendors 21 Base-UI-backed shadcn primitives; there is no
  Sheet/Drawer, and `@base-ui/react` itself ships no Sheet either.
- `settings/telegram-bot.tsx` renders its Telegram links in a raw `<table>`.
- The shared `components/ui/table.tsx` has an `overflow-x-auto` wrapper but no
  sticky header, no named focusable region, and no stacked layout.
- Stack: Next.js 16.4.6 App Router, React 19, Tailwind v4, shadcn style
  `base-nova` on Base UI, Biome, bun test + Playwright.
  `frontend/AGENTS.md` (managed block) warns that this Next.js version has
  breaking changes — before touching layout/cookie code, read the current guide
  in `node_modules/next/dist/docs/`.

## Goals / Non-Goals

**Goals**

- Fix the verified shell defects (no narrow-viewport navigation, no
  current-page indication, wrong document language) with shadcn primitives, not
  bespoke markup.
- Give every table the responsive-table treatment through the one shared
  primitive, so each screen inherits it without per-screen work.
- Theme native controls so no control contradicts the Carbon design.
- Keep the change dependency-free and reversible in one commit.

**Non-Goals**

- No new npm packages; no redesign of pages beyond the shell and table
  behavior; no backend/API/schema changes; no dark-mode scheme change (dark
  already exists); no per-screen bespoke tables.

## Decisions

### 1. Collapsed navigation uses a shadcn drawer

**Decision.** Add a Sheet-style drawer listing the same apps the wide layout
shows inline, triggered by a menu button with an accessible name shown below
`md`. Prefer `bunx shadcn add sheet` (resolves against the configured
`base-nova` style); if the registry's Sheet is unavailable for the Base-UI
style, vendor `src/components/ui/sheet.tsx` as a thin composition over the
repo's existing `Dialog` primitive with side classes — the same wrapper pattern
the existing primitives use (`render` composition, never nested interactive
elements).

**Why not alternatives.** A Popover menu is closer to the vanilla guidance's
`popovertarget` pattern, but the app list grows with role and the drawer is the
longer-lived app-shell pattern; more importantly Base-UI Dialog already
provides the focus trap, scroll lock, light dismiss, Esc handling and focus
restoration the guidance demands, which a bespoke popover list would have to
re-implement. A hardcoded CSS `md` breakpoint stays (the design system uses it
everywhere); the guidance's "collapse only when the row doesn't fit" measurement
is noted as a future enhancement, not adopted now.

### 2. Current-page indication is computed once, rendered semantically

**Decision.** `usePathname()` in the nav, with exact match for `/` and prefix
match for app hrefs (`/jobs`, `/planning`, `/performance`, `/settings`,
`/audit-log`). Each link sets `aria-current="page"` when active and a
`data-active` attribute; the visual treatment combines weight/underline plus a
Blue indicator so it is not color-only, and Blue on white/dark surfaces exceeds
the 3:1 contrast the spec requires.

### 3. Document language rides the existing pre-paint script

**Decision.** Extend `lib/mes/theme/pre-paint.ts` so the same compile-time
constant script also writes `documentElement.lang` from the `mes_locale`
cookie, beside the theme class it already writes.

**Why not alternatives.** Reading `cookies()` in the root layout would render
`lang` truly server-side, but it opts the entire route tree (including public
screens) into dynamic rendering — a heavier repo-wide consequence than the
problem deserves, and Next 16's docs in `node_modules/next/dist/docs/` govern
which layout reads are allowed. The script already runs before first paint and
`<html>` already carries `suppressHydrationWarning`, so no frame ever declares
the wrong language and hydration stays clean, satisfying the spec. The script
stays a compile-time constant with no request data interpolated (the cookie is
read in the browser).

### 4. One table primitive carries the responsive behavior

**Decision.** `components/ui/table.tsx`'s wrapper gains `tabindex="0"` and
`role="region"` on every table; a rendered `TableCaption` takes the id the
wrapper generated and registers itself through context, so the region and the
table are named after the caption; the wrapper carries `@container`; and a
stacked layout applies under a container query where the `thead` is removed
from layout and assistive technology and each body cell shows its column
header's text via a `data-label` attribute the primitive fills.

**The header sticks to the page, not to a box.** `TableHeader` is
`position: sticky` parked below the shell navigation (`top-12`), with opaque
header cells. One discovery from implementation: `overflow-x-auto` alone makes
the used value of `overflow-y` `auto`, which turns the wrapper into a
scrollport and traps the sticky header inside it — the wrapper therefore also
sets `overflow-y-clip`, so only horizontal scrolling lives there.

**Labels are derived, not authored.** After mount the wrapper reads its own
header cells' text and writes each body cell's `data-label` by column index —
screens keep using the primitive unchanged and still get correct labels. Two
safeguards: the stacked CSS applies only once labels are written
(`data-labels="ready"`), so without script the table stays horizontally
scrollable; and when any cell spans (`colspan`/`rowspan` > 1) the derivation is
skipped for that table, leaving scroll mode. The derivation rules live in a
pure helper (`table-labels.ts`) with unit tests.

**Why not alternatives.** A per-screen `data-label` API would leak a new prop
through every table call site and guarantee drift; the DOM-derived approach is
self-contained. A dedicated Data Table (TanStack) is a dependency and a much
larger change — out of scope. Per-cell truncation with a tooltip reveal was
rejected: action cells hold buttons, which a truncating cell would clip — long
values instead stay legible on one line and reveal through the region's
scroll.

### 5. Native-control theming lives in globals.css

**Decision.** `:root { color-scheme: light }` and `.dark { color-scheme: dark }`,
plus `accent-color` bound to the primary token and `::selection` colors from the
Carbon palette, covering the native file input in the schedule import dialog and
any native control the browser renders.

### 6. Header compaction

**Decision.** Below `sm`, the account-menu trigger renders icon-only with an
accessible name (the name stays in its menu) and the language and theme selects
move to the foot of the navigation drawer — each control keeps its `aria-label`,
so nothing is lost — leaving the brand, the live-status dot, the menu button and
the account button in the row. The left group takes `flex-1 min-w-0` with the
brand truncating, and the right group is `shrink-0`, so the row cannot overflow.
A visually-hidden-until-focused skip link to `#main-content` becomes the first
focus stop of the authenticated tree.

**Why not alternatives.** Icon-only selects at every width measured too wide at
345px (brand crushed to 53px). Relocating the two preference selects into the
drawer below `sm` is the standard app-shell pattern and keeps their full labels
from the small breakpoint up. Duplicate DOM instances are avoided by giving the
drawer copies distinct ids and gating each copy's visibility (`hidden sm:flex`
in the header, `sm:hidden` in the drawer).

### 7. Long tab rows scroll inside the list

**Decision.** The shared `TabsList` primitive gains `max-w-full overflow-x-auto`
(its base is `inline-flex w-fit`), so a row whose labels do not fit scrolls
inside the list instead of pushing the page wide — verified on the Performance
screen's two tab rows (the screen tabs and the violation sections) at 360px.

**Why not alternatives.** Per-screen `overflow-x-auto` wrappers would have to be
repeated everywhere a tab row appears and drift over time; the primitive fix
lands once for every screen. Scrollbar styling is left to the browser (the
theme's `color-scheme` change in §5 themes it).

## Risks / Trade-offs

- **Sheet registry availability for base-nova style** → The design accepts the
  vendored `sheet.tsx` composition as the fallback; both paths keep the same
  API surface, so the tasks are unaffected by which one lands.
- **Stacked layout degrades table semantics** (guidance-sanctioned: the `thead`
  is hidden and cells are labelled by injected text) → Accepted; the multi-
  column table remains the default above the threshold, and scripts-off keeps
  scroll mode.
- **DOM-derived labels mismatch on spanning cells** → Detection skips stacked
  mode for tables containing spans.
- **Sticky header shows scrolled rows through a transparent header** → The
  header cells get an opaque themed background (`bg-background`), verified in
  both themes.
- **Reading Next 16 docs mid-change** → The managed `frontend/AGENTS.md` block
  requires it; tasks budget the reading before layout edits.
- **e2e runner cannot bundle in this dev environment** (pre-existing:
  `playwright-core` chromium-bidi missing) → Unit tests plus a live dev-server
  smoke verify behavior here; the full `bun run test:e2e` run is explicitly
  re-run by the owner in a complete environment.
- **Language pre-paint writes a third attribute on `<html>`** → Same
  compile-time-constant, same `suppressHydrationWarning` element as the theme
  class; covered by a unit test on the script body and a hydration-visible
  smoke check.

## Migration Plan

Frontend-only change; no data or API migration. Deploy is the normal frontend
rebuild. Rollback is a revert of the single commit — nothing persists that the
change depends on (no schema, no env, no new dependency).

## Open Questions

None. The remaining choices (drawer side, breakpoint reuse, exact stacked
threshold) are cosmetic and specified in `tasks.md`.