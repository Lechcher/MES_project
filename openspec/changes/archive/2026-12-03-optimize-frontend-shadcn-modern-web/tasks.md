# Tasks

## 1. Setup and reference reading

- [x] 1.1 Read the current App Router guides in `frontend/node_modules/next/dist/docs/` (required by the managed `frontend/AGENTS.md` block) for cookie/layout/pre-paint-script rules on Next 16.4.6, and verify no decision in `design.md` contradicts them; record the outcome in the change's design.md if any decision needs adjusting
- [x] 1.2 Try adding the Sheet primitive with the shadcn CLI configured for the `base-nova` style (`bunx shadcn add sheet` from `frontend/`); if the registry serves it for Base UI, keep the generated `src/components/ui/sheet.tsx`, otherwise stop and continue with the vendored composition planned in design.md §1 — verify either way that `src/components/ui/sheet.tsx` exists and exports a Sheet API whose open/close still traps focus, blocks scroll, and restores focus (quick smoke in the dev server)
- [x] 1.3 Confirm the dev servers start clean (`bun run dev` in `frontend/` and `backend/`) and sign in with a seeded account; verify the shell renders so the navigation work can be checked live

## 2. Shell navigation: collapsed layout, current page, compact header

- [x] 2.1 Extract the nav's app list into one shared data structure (dashboard + visible apps) used by both the wide inline row and the new collapsed panel, and verify both renderings list exactly `visibleApps(viewer)` plus Home — check with an `EMPLOYEE` and a `SUPER_ADMIN` account that the lists match
- [x] 2.2 Add a pure `isActiveNavLink(pathname, href)` helper (exact match for `/`, prefix match for app hrefs) with unit tests covering `/`, prefix collisions (e.g. `/jobs` vs `/jobs/new`), and unrelated paths, and verify `cd frontend && bun test src/components/shell/` passes
- [x] 2.3 Rewrite `src/components/shell/app-nav.tsx`: inline links stay above `md`; below `md` a menu button with an accessible name (new `shell.nav.menuTrigger` message key in `frontend/messages/en.json` and `vi.json`) opens the Sheet with the same list; each link gets `data-active` and `aria-current="page"` from 2.2 with a weight + underline + Blue-indicator treatment that is not color-only; verify in the dev server at 375px, 768px, and 1280px widths that every permitted app is reachable at each width
- [x] 2.4 Verify the collapsed panel's dismissal contract: Esc and light dismiss both close it and focus returns to the trigger, and a long app list scrolls inside the panel rather than the page — verify by keyboard walkthrough in the dev server
- [x] 2.5 Compact the header for phones: below `sm` the account-menu trigger renders icon-only with an sr-only accessible name (name and role remain in its menu), the brand truncates with `min-w-0`, switchers stay `shrink-0`; verify at 360px width that the header row has no horizontal overflow by scrolling the page horizontally and checking `document.scrollWidth <= clientWidth`
- [x] 2.6 Add a skip link as the first focus stop of the authenticated tree pointing at the `<main>` landmark, visually hidden until focused; verify by keyboard from page load that the first Tab reaches it and activating it moves focus into `<main>`
- [x] 2.8 Give the shared `TabsList` primitive `max-w-full overflow-x-auto` so a row whose labels do not fit scrolls inside the list instead of pushing the page wide, and verify at 360px on the Performance screen (both tab rows) that `document.documentElement.scrollWidth <= clientWidth` and the selected tab stays visible — re-check the same on the violation sections tab row

- [x] 2.7 Extend `frontend/tests/pages/` with a shell page object exposing the collapsed-nav trigger, the nav links' `aria-current` state, and the skip link; add Playwright coverage that at a mobile viewport an `EMPLOYEE` opens the drawer and reaches Performance, and that the current screen's link carries `aria-current="page"`; run `cd frontend && bun run test:e2e --grep nav` where the runner bundles, otherwise record the environment limitation for the owner's full run

## 3. Document language

- [x] 3.1 Extend `lib/mes/theme/pre-paint.ts` so the same compile-time constant script writes `documentElement.lang` from the `mes_locale` cookie (defaulting to `en`), without interpolating any request data; verify with a unit test on the generated script body that it stays a compile-time constant, declares the dark class and the lang write, and cannot be escaped out of the script tag
- [x] 3.2 Install the extended script in `src/app/layout.tsx` beside the existing pre-paint script and switch the `lang` binding to read from the cookie-driven value the script writes; verify in the dev server that a Vietnamese session loads with `lang="vi"` on `<html>`, an English session with `lang="en"`, no React hydration-mismatch appears in either, and the Next dev console shows no script-placement warning

## 4. Shared table primitive and its first consumer

- [x] 4.1 Give `src/components/ui/table.tsx`'s wrapper `tabindex="0"`, `role="region"`, and an accessible name derived from the table's caption (`useId` + `aria-labelledby`, caption rendered when provided); verify with axe/keyboard that the region takes focus and arrow keys scroll a wide table in a live screen
- [x] 4.2 Make the column header row sticky with an opaque themed background above body rows in both themes; verify by scrolling a tall table in light and dark that no row content shows through the header
- [x] 4.3 Add the stacked layout to the primitive: `@container` on the wrapper, a container-query stacked mode that removes the `thead` from layout and assistive technology, and `data-label`-driven cell labels (`content: attr(data-label)`) with labels derived after mount from the primitive's own header cells; extract the derivation and the colspan/rowspan span detection into a pure helper with unit tests (labels match column order, spanning tables skip stacked mode), and verify `cd frontend && bun test src/components/ui/` passes
- [x] 4.4 Gate the stacked CSS on a `data-labels="ready"` flag written only after derivation, so without script the table stays horizontally scrollable; verify with JavaScript disabled in the dev server that no table renders unlabelled stacked cells
- [x] 4.5 Replace the raw `<table>` in `src/components/settings/telegram-bot.tsx` with the Table primitives (header, body, row, head, cell) and an accessible caption naming the linked-accounts table; verify the Telegram settings screen renders the same user, Telegram id, status, and revoke action as before, in both desktop and a narrow container
- [x] 4.6 Add Playwright coverage for the links table's stacked layout at a mobile viewport (each row shows its column header's text as a label) and for the region's focusability; run `bun run test:e2e --grep telegram` where the runner bundles, otherwise record the limitation for the owner's full run

## 5. Native-control theming

- [x] 5.1 Declare `color-scheme` per active theme and theme `accent-color` and `::selection` from the Carbon palette in `src/app/globals.css`; verify in the dev server, in both themes, that the schedule import dialog's file input, checkbox/switch controls, scrollbars, and text selection follow the active theme
- [x] 5.2 Verify at the OS text scale of 200% that the shell, the Telegram settings screen, and one dense screen (Jobs or Planning) show no clipped content and no control pushed out of its container; fix any layout that fails by adding container-relative sizing rather than fixed pixel widths

## 6. Integration verification

- [x] 6.1 Run the full gates from the repo root: `bunx biome check .`, `cd frontend && bunx tsc --noEmit`, `bun test src/` (423 tests must stay green), and verify the change passes `openspec validate optimize-frontend-shadcn-modern-web --strict`
- [x] 6.2 Walk the two spec deltas end to end in the dev server and confirm every scenario: narrow-viewport navigation, panel dismissal, current-page indication, compact header, skip link, document language in both locales, native-control theming, and the table behaviors (focusable region, sticky header, stacked layout, scripts-off fallback) — in light and dark themes
- [x] 6.3 Run the frontend build (`cd frontend && bun run build`) and re-check the built shell for hydration or script-placement warnings; record the outcome in the change folder as a short verification note

## Workflow follow-up

- Commit on `main` per `AGENTS_GIT.md` (conventional message + `Co-authored-by: AI Agent <agent@local>`) only after the user asks.
- The Playwright runner cannot bundle in this environment (pre-existing `playwright-core` chromium-bidi gap); the owner re-runs `cd frontend && bun run test:e2e` in a complete environment before archiving.
- Archive the change with `openspec-archive-change` after the user approves the implemented result.