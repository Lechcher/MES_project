# Tasks

## 1. Persistence: bugReports table and migration

- [x] 1.1 Add the `bugReports` table to `backend/src/db/schema.ts` — id, `reporter_id` FK to user with cascade, constrained `state` (`OPEN`/`IN_PROGRESS`/`FIXED`), nullable `claimed_by`/`claimed_at`, nullable `fixed_title`/`fixed_content`/`resolved_by`/`resolved_at`, `created_at`, with indexes on `created_at` and `(reporter_id, created_at)` — and generate the drizzle migration as `0010_bug_reports.sql`; verify the migration applies cleanly on a dev database and `openspec validate add-bug-report-module --strict` stays green for the persistence delta
- [x] 1.2 Add persistence unit tests for the table: read-back completeness of the resolution columns, the state check constraint refusing an undocumented code, and referential integrity refusing an unknown reporter; verify the new tests pass under `cd backend && bun test`

## 2. Seed data and permissions

- [x] 2.1 Register the `bug-reports` module code with the four permission codes — `bug-reports.report.create` granted to every role, `bug-reports.review.read`/`.claim`/`.resolve` granted to `TECH_LEAD` and `SUPER_ADMIN` — in the seeded RBAC matrix, adjustable in Settings; verify a unit test asserts the seeded grants and that revoking a code denies the corresponding operation
- [x] 2.2 Extend the development seed with deterministic bug reports covering each lifecycle state, evidence images stored through the attachment store, and a recorded resolution on the fixed ones; verify repeated seed runs leave the same rows (idempotence) under `cd backend && bun test`

## 3. Domain service: filing, lifecycle, visibility

- [x] 3.1 Add `backend/src/domain/bugReports.ts`: `fileBugReport` (validate title and location, adopt the named attachments from the caller's pending slot — refusing an empty list, a foreign upload, or an already-owned attachment), `myBugReports`, `bugReports` (reviewer-scoped, newest first, paginated), `bugReport` detail (caller-scoped, neutral not-found for foreign ids), `claimBugReport` (conditional `OPEN` → `IN_PROGRESS`), and `resolveBugReport` (adopt after-fix images, `OPEN`/`IN_PROGRESS` → `FIXED`, `STATE_TRANSITION_INVALID` from `FIXED`, validation error on an incomplete fix record); verify with unit tests covering every scenario of the `backend/bug-reports` and `core/authorization` deltas
- [x] 3.2 Enforce the claim transition as a conditional update on `state = 'OPEN'` so two simultaneous claims cannot both succeed; verify with a unit test that the losing claim reports `STATE_TRANSITION_INVALID` and leaves the first claimant recorded
- [x] 3.3 Enforce resolution immutability: once `FIXED`, no transition and no column of the recorded resolution may change; verify with a unit test that a second resolve attempt is refused and the stored resolution is unchanged

## 4. Files route: pending-upload slot and bug-report owner

- [x] 4.1 Extend the owner resolution in `backend/src/files/attachments.ts` with the caller's pending-upload slot (`PENDING` owner, owner id = the caller) and the bug-report owner (`BUG_REPORT`), authorizing upload and download against the reporter-or-reviewer read scope before any byte moves; verify with unit tests covering the delta's upload scenarios — unknown owner, foreign report, own pending slot, reviewer's after-fix upload
- [x] 4.2 Wire the adoption step inside `fileBugReport` and `resolveBugReport` (re-own the named `PENDING` attachments to the bug report) and refuse a foreign or already-owned attachment; verify adoption and refusal with unit tests, and that an abandoned pending upload remains readable only by its uploader

## 5. GraphQL operations

- [x] 5.1 Add `backend/src/graphql/resolvers/bugReports.ts` and wire it into the resolver index: `fileBugReport`, `myBugReports`, `bugReports` (connection with the shared page-size guard), `bugReport`, `claimBugReport`, and `resolveBugReport`, returning the stable error codes for forbidden, not-found, validation, and invalid transitions; verify with resolver tests over a seeded database that each operation honors its scope and error contract
- [x] 5.2 Register the `BugReport` type and the six operations in the executable schema and document them in `API_CONTACT_SPECIFICATION.md` — types, inputs, pagination, per-operation authorization — beside the violation-ticket and inbox sections; verify the documented signatures match the executable schema and the schema tests pass
- [x] 5.3 Add resolver tests for the reviewer/employee asymmetry: an `EMPLOYEE` calling `bugReports`, `claimBugReport`, or `resolveBugReport` receives `FORBIDDEN`, and reading another user's report by id returns the neutral not-found; verify under `cd backend && bun test`

## 6. Frontend plumbing

- [x] 6.1 Add `"bug-reports"` to `MES_MODULE_CODES`, `MES_APPS` (`/bug-reports`, "Bug Reports" / "Báo cáo lỗi"), and `MES_APP_ACCESS` in `frontend/src/lib/mes/navigation.ts` — every role app-visible, review history permission-gated inside the app — following the telegram/shopify entry shape; verify the navigation unit tests cover every role's visibility and the active-link rule
- [x] 6.2 Add `frontend/src/lib/mes/queries/bugReports.ts` with the file/list/detail/claim/resolve hooks following the existing query-hook conventions; verify with unit tests that the hooks build the documented operations and surface the stable error codes
- [x] 6.3 Add `en`/`vi` message keys for every new surface string (form labels and validation, state labels, review history, dialogs, pagination framing, empty and loading states) under the existing `frontend/messages/` convention; verify with a test that every new key exists in both locales

## 7. Report form and the reporter's own list

- [x] 7.1 Add the report form — required title, required location, evidence images uploaded to the caller's pending slot through the files route, submit unavailable until all three are present, a server-refusal message that keeps the filled-in fields — and mount it on the `/bug-reports` route; verify with a rendered-component test that an incomplete form blocks submission and a complete one files the report
- [x] 7.2 Add the reporter's own list on the same route — newest first, state as a text label (not color alone), no claim or resolve affordances, empty state; verify with a rendered-component test that only the caller's reports appear and the labels read in the active locale

## 8. Review history: pagination, detail dialog, claim, resolve

- [x] 8.1 Add the review history for permission holders — every report, newest first, through the shared pagination bar, each row carrying reporter, title, location, state, and filing time; verify with a rendered-component test that the first page renders with the pagination bar offering the next page
- [x] 8.2 Add the detail dialog carrying the report's fields and its evidence images through the existing `AttachmentPreview` (click opens the full-size preview, dismiss returns to the dialog); verify with a rendered-component test that the dialog opens from a row and the preview opens from an image
- [x] 8.3 Add the claim action for `OPEN` reports and the resolve dialog — required fixed title, fixed content, and at least one after-fix image uploaded to the reviewer's pending slot, submit unavailable while any is missing, resolution displayed on `FIXED` reports with no further transitions offered; verify with rendered-component tests covering claim, resolve, the incomplete-record block, and the fixed state
- [x] 8.4 Confirm the three surfaces in a real browser in the dark theme with the Vietnamese locale — form, own list, review history, detail and preview dialogs — with zero console errors, at phone and desktop widths

## 9. MCP service

- [x] 9.1 Scaffold the `mcp/` Bun package with `@modelcontextprotocol/sdk` (the change's one new dependency), stdio transport, and environment-based configuration for the API endpoint and the agent's bearer credential; verify the server starts, lists its tools, and shuts down cleanly
- [x] 9.2 Implement the five tools — `list_open_bug_reports`, `get_bug_report`, `get_bug_report_image` (base64), `claim_bug_report`, `resolve_bug_report` — each calling the permission-checked API and mapping failures to the stable codes (not-found, forbidden, validation, invalid-state-transition, backend-unavailable); verify with tests against a seeded backend that each tool returns the documented shape
- [x] 9.3 Verify the authorization boundary end to end: a principal without review permissions is refused by the API on claim and resolve, a connection without valid credentials is refused on every tool, and a `FIXED` report's claim fails with the invalid-state-transition code

## 10. Documentation

- [x] 10.1 Write the MCP documentation (`mcp/README.md`, linked from the repo docs) covering installation with the project's package manager, client configuration with the credential in the environment, the tool reference with each tool's inputs and required permission, and security guidance (dedicated least-privilege agent account, rotation, never committing the credential); verify a fresh install from the documentation connects and lists the tools
- [x] 10.2 Record the new module in the system documents — the app list and permission codes — wherever the existing modules are enumerated; verify the documents match the seeded matrix

## 11. Integration verification

- [x] 11.1 Extend the e2e suite with the module journeys: an employee files a report and sees it in their own list; another account's reports never appear for them; a `TECH_LEAD` reviews the paginated history, opens the detail dialog, previews an evidence image, claims a report, and resolves it with an after-fix image; verify `cd frontend && bun run test:e2e` passes the new spec on chromium and firefox
- [x] 11.2 Run the full gates — `bunx biome check --write` at the root, `cd backend && bun test`, `cd frontend && bun test src/`, both `tsc` projects, and `openspec validate add-bug-report-module --strict`; verify all green with no new failures against the pre-change baseline
- [x] 11.3 Smoke the flow against the dev servers: a filed report with its evidence is readable by its reporter and reviewers only, the claim and resolve transitions persist, and a stdio MCP client with a reviewer credential lists, claims, and resolves through the service; verify the seeded reports and the demo accounts' inboxes match the seed expectations
## 12. Preview fix (reported after the first verification pass)

- [x] 12.1 Seed real bytes for the module's evidence images — each seeded evidence and after-fix attachment carries a tiny real PNG written to the configured object store (best-effort: an unreachable store keeps the rows preview-less instead of failing the seed), so the review dialog's preview and the reporter's evidence show the image rather than a 404 frame; verify the seed stays repeatable and the rows' file names, mime types, and sizes match the stored objects
- [x] 12.2 Widen the evidence picker to videos beside images (`accept="image/*,video/*"`), label it as images-or-video in both locales, and align the spec deltas, the API contract, and the messages so evidence may be an image or a video; verify the shared attachment preview opens an image full-size and a video playable, and the picker's labels read in both locales
- [x] 12.3 Fix the evidence-field bug the container-stack test exposed: the pending-slot upload collected the stored attachment ids inside the React state updater, which runs after the handler — so the caller adopted none and the form's submit stayed disabled. The ids now come from the route's own response; verify through the pod that a filed report carries its image and the resolve dialog adopts its after-fix image
- [x] 12.4 Make the filing's confirmation survive the tab switch (the form unmounts with its tab): the confirmation now renders above the tabs, and the store-dependent journeys are verified end to end against the container stack — the full spec passes 9/9 on chromium and on firefox, with the preview showing the real seeded and uploaded images
