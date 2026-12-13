# Tasks

## 1. Park arithmetic (pure, unit-tested)

- [x] 1.1 Add the pure park-arithmetic helper beside the table primitive (shift clamped between the park offset and the rows remaining below the header); verify `bun test src/` covers: header below the park line, parked mid-table, release at the table's end, table shorter than the viewport, and both boundaries exactly.

## 2. Driver in the shared primitive

- [x] 2.1 Replace the `<thead>` `sticky top-12` classes in `table.tsx` with the scroll-driven driver: a passive window scroll listener coalesced with `requestAnimationFrame`, the natural position recovered by subtracting the last applied shift, the header's `z-1` and cells' opaque background kept, and no transform written while the header is hidden or the table is shorter than the viewport; verify with the dev servers that `curl` of any table screen still serves and `bunx tsc --noEmit` passes.
- [x] 2.2 Guard the driver's lifecycle: the listener is removed on unmount and re-armed when the table's rows change, so a re-rendered table (filter, pagination) parks correctly; verify by re-running the driver's unit path and checking no listener leak in a quick Playwright page-evaluation count of registered listeners.

## 3. Cross-browser verification

- [x] 3.1 Add the e2e spec for the shared table (a long real table, e.g. the notification inbox): in Chromium and Firefox assert the header parks below the navigation on scroll, no probed scroll position covers any part of the first row, the first row does not shift between parked and released states, and the header's background is opaque; verify `./node_modules/.bin/playwright test <the new spec> --project=chromium --project=firefox` passes.
- [x] 3.2 Measure the regression guards: run the full Playwright suite (`--project=chromium --project=firefox`) plus `bun run lint`, `bun test src/`, and `bunx tsc --noEmit` in `frontend/` and `openspec validate fix-sticky-table-header-firefox --strict`; verify all pass with no table or navigation regressions.
- [x] 3.3 Run `graphify update .` after the code and test changes; verify the graph rebuild reports the changed files.

## Workflow follow-up

- Archive the change after review, and verify the archived spec merged into `frontend/responsive-tables`.