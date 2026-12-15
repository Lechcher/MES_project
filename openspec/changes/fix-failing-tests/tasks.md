# Tasks

## 1. Backend unit failures

- [x] 1.1 Extract the magic-byte upload fixture from `backend/src/files/attachments.test.ts` into `backend/src/files/upload-fixtures.ts` (a file builder whose declared type family matches its extension, whose bytes start with that extension's real magic prefix, and which pads to the requested size); keep `attachments.test.ts` green while importing the extracted helper. Verify: `cd backend && bun test --timeout 30000 src/files/attachments.test.ts` still reports 34 pass.
- [x] 1.2 Fix `backend/src/storage/s3.test.ts`: `await validateUpload(...)` in both rejection tests, and build accepted-format files with the shared helper so the bytes match their extensions. Verify: `cd backend && bun test src/storage/s3.test.ts` reports 10 pass.
- [x] 1.3 Fix the production-config fixtures in `backend/src/config.test.ts`: the "accepts a fully configured environment" and "attachment storage configuration > refuses to start in production without storage" cases use a 32+ character test-only secret. Verify: `cd backend && bun test src/config.test.ts` reports 50 pass.
- [x] 1.4 Switch the upload fixtures in `backend/src/files/bug-report-files.test.ts`, `backend/src/graphql/completion-flow.test.ts`, and `backend/src/index.test.ts` to the shared helper (keep the deliberate rejection cases explicit). Verify: each file passes with `bun test --timeout 30000 <file>`.

## 2. Export download route

- [x] 2.1 Add `hasViewerRole(viewer, ...roles)` to `backend/src/graphql/access.ts` and make `hasRole(ctx, ...roles)` delegate to it; replace the fabricated-context cast in the export route in `backend/src/index.ts` with the resolved viewer. Verify: `cd backend && bun test --timeout 30000 src/index.test.ts -t "serves a recorded artifact"` returns 200 with the file's bytes and disposition.
- [x] 2.2 Cover the admin branch: a super-admin session downloads an artifact it does not own, while an unrelated non-admin viewer still receives 404. Verify: the new case fails if the role predicate is removed and `bun test --timeout 30000 src/index.test.ts` passes.

## 3. Playwright harness

- [x] 3.1 Fix `frontend/playwright.config.ts`: `cwd: "."` for the frontend server and `cwd: "../backend"` for the backend server, and make reuse opt-in with `reuseExistingServer: process.env.PW_REUSE_SERVER === "1"`. Verify: with ports 3000/3001 free, `cd frontend && bunx playwright test tests/tests/settings/account.spec.ts --project=chromium --reporter=line` starts both servers and passes all three tests (including the email-change link read from the sink).
- [x] 3.2 Update `docs/testing.md`: the suite owns ports 3000/3001 by default, `PW_REUSE_SERVER=1` drives an already-running stack, and the mail-sink dependency means the account flows need the Playwright-started backend. Verify: the documented commands run as written.

## 4. Stale e2e expectations and mocks

- [x] 4.1 Complete the `STORE` fixture in `frontend/tests/tests/shoptify/connection-development.spec.ts` with the full store shape (`ianaTimezone`, `countryCode`, `primaryDomain`, `contactEmail`, `planName`, `profileSyncedAt`, `webhookCheckedAt`, `webhookCallbackUrl`, `webhookMissingTopics`, `webhookStaleCount`). Verify: `bunx playwright test tests/tests/shoptify/connection-development.spec.ts --project=chromium` passes 6/6 (the removed groups-editing case asserted a feature the schema no longer has).
- [x] 4.2 Correct the products-route expectation in both `frontend/tests/tests/shoptify/multi-store.spec.ts` cases to the shipped level-1 heading "Products", and scope the analytics assertion to the summary card's `Revenue` paragraph. Verify: `bunx playwright test tests/tests/shoptify/multi-store.spec.ts --project=chromium` passes 12/12.
- [x] 4.3 Make `frontend/tests/tests/audit-log/audit-log.spec.ts` self-contained: perform an audited `updateAppSetting` for an `e2e.audit.filter` key through the authenticated page request, then filter by `app_setting.update` and assert every row carries it. Verify: the spec passes against the long-lived dev database and after a fresh seed.

## 5. Full verification

- [x] 5.1 Run the backend suite with `cd backend && bun test --timeout 30000`; every file passes, or only the environment-dependent suites whose preconditions are documented as missing remain — record the exact outcome.
- [x] 5.2 Run the Chromium e2e suite from a cold start (`cd frontend && bun run test:e2e -- --project=chromium`), then the fixed specs on Firefox and WebKit; record any project-specific failure and fix it in this change. Verify: no failure remains in the three touched specs. — Result: Chromium 154 passed / 0 failed / 3 skipped cold; Firefox 20/20 on the touched specs; WebKit cannot launch on this host (missing `libicu74`, `libjpeg-turbo8` — `npx playwright install-deps` needs sudo), a host precondition rather than a test failure.
- [x] 5.3 Run `bun test src/` and `bunx tsc --noEmit` in `frontend/`, `bun run lint`/`bunx biome check` at the root, and `openspec validate fix-failing-tests --strict`. Verify: all pass.

## Workflow follow-up

- Report the before/after failure counts in the change summary.
- Optionally mark done the older change's task 5.7/6.6/7.2 only if a Sentry DSN is configured; otherwise leave them and note the precondition.
- Archive this change once its checks pass and the project's review requirements are satisfied.
