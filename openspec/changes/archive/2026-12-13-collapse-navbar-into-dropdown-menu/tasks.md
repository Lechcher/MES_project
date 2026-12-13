# Tasks

## 1. Navigation catalog and menu primitive

- [x] 1.1 Extend `frontend/src/lib/mes/navigation.ts` with ordered module destinations, existing role/action gates, default tabs, and active-destination resolvers; add unit cases for every module, role-hidden destinations, tabless defaults, invalid tabs, and exact child routes, then verify `cd frontend && bun test src/lib/mes/navigation.test.ts src/lib/mes/shoptify-navigation.test.ts` passes.
- [x] 1.2 Add a semantic `DropdownMenuLinkItem` to `frontend/src/components/ui/dropdown-menu.tsx` using the installed Base UI `LinkItem`, with navigation-friendly close behavior and existing item styling; verify a focused Biome check and the frontend TypeScript check pass without changing the account-menu composition.

## 2. URL-backed first-level module tabs

- [x] 2.1 Implement the shared URL-backed tab hook and pure fallback/query helpers from design decision 4, including preservation of unrelated query parameters and Back/Forward-compatible pushes; add focused unit coverage and verify it passes before converting module views.
- [x] 2.2 Convert Planning's first-level tabs to the shared URL helper with a narrow Suspense boundary and role-safe Approval Board fallback, preserving Schedule parameters and Create Leave Request; add or update Planning browser coverage and verify direct URLs, missing/invalid values, tab clicks, and Back/Forward pass.
- [x] 2.3 Convert Performance's first-level tabs without disturbing its remaining selection state or permission-gated Violation tickets content; add or update Performance browser coverage and verify direct URLs, unauthorized fallback, tab clicks, and Back/Forward pass.
- [x] 2.4 Convert Settings tabs using `settingsMenusFor` as both the allowed-tab source and existing default source; add or update Settings browser coverage and verify technical, HR, department-head, and employee deep links render only authorized menus.
- [x] 2.5 Convert Bug Reports tabs, including navigation to My reports after a successful filing and reviewer-only Review history; add or update Bug Reports browser coverage and verify direct URLs, reviewer fallback, filing flow, and Back/Forward pass.

## 3. Single nested dropdown app switcher

- [x] 3.1 Replace `AppNav`'s inline list and Sheet with one shadcn dropdown built from the shared catalog, using direct items and nested submenus as specified; reuse/add English and Vietnamese labels and verify navigation unit tests plus a focused Biome check pass.
- [x] 3.2 Implement exact destination and parent-module current styling, semantic Next links, and the narrow search-param Suspense boundary; update `frontend/tests/pages/shell.ts` and shell navigation tests, then verify current links, direct child/tab navigation, role-hidden entries, pointer submenu opening, keyboard navigation, and Escape focus restoration pass in Playwright.
- [x] 3.3 Keep language and theme controls reachable with their existing icon-only phone presentation after removing the drawer; extend shell browser coverage and verify the app switcher, notifications, preferences, account menu, skip link, and long technical-role submenu work without horizontal overflow or hydration errors at desktop, tablet, and 360px phone widths in both themes.

## 4. Integration verification

- [x] 4.1 Run `cd frontend && bun test src/` and `cd frontend && bun run lint`; resolve regressions and verify both complete successfully.
- [x] 4.2 Run the relevant shell and module Playwright suites followed by the full `cd frontend && bun run test:e2e` regression suite with the required dev servers; verify all tests pass, direct role-forbidden tab URLs expose no unauthorized content, and the browser reports no hydration or nested-interactive-element errors.
- [x] 4.3 Inspect the resulting navigation at 200% text scale and both themes for clipping, obscured focus, and submenu collision problems, correct any issues found, and verify the final desktop/tablet/phone behavior against the delta scenarios.
- [x] 4.4 Run `graphify update .` after the implementation changes and verify the incremental knowledge-graph update completes successfully.
