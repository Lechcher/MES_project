# Proposal: Fix the failing test suite

## Why

The suite does not pass at `HEAD`. A full backend run reports 16 failures and a
Chromium e2e run reports 10, and the e2e harness cannot start its own servers on
a cold machine. Most failures are stale fixtures and stale expectations left by
earlier changes (upload hardening, the products workspace rename, the store
webhook fields), but one is a real defect: the export download route returns
`500` for every request because it calls `hasRole` with a hand-built object
instead of a viewer.

Left alone, the red suite hides new regressions: a real breakage looks the same
as the known noise, and the documented `bun run test:e2e` path fails before it
runs a single test when no dev server is already up.

## What Changes

- **The Playwright harness starts its own stack correctly.** The `webServer`
  commands point at `./frontend` and `./backend` relative to a config that
  already lives in `frontend/`, so a cold run fails with
  `spawn /bin/sh ENOENT`. The paths are corrected, and server reuse becomes an
  explicit opt-in so a reused dev backend cannot silently run without the test
  mail sink the account flow needs.
- **The export download route answers its owner.** The route builds
  `{ roleCodes }` and casts it to a viewer context; `hasRole` asks the context
  for `viewer` and throws `UNAUTHENTICATED`, which surfaces as `500`. The route
  checks the resolved viewer's roles instead, restoring the documented
  owner-or-admin download.
- **Upload test fixtures carry real bytes.** Since upload validation sniffs
  magic bytes, fixtures that fabricate plain text under `.png`, `.pdf`, or
  `.zip` names are rejected as `TYPE_MISMATCH`, and every assertion built on
  them fails. The suites share one magic-byte fixture helper instead of each
  inventing bytes.
- **The async validator is awaited.** `validateUpload` became async; two tests
  still call it synchronously and read `undefined` off a promise.
- **The production-config fixtures meet the hardened secret rule.** Two tests
  feed a 13-character `BETTER_AUTH_SECRET` to a production config that now
  requires at least 32 characters.
- **Stale e2e expectations and mocks are corrected.** The mocked store is
  completed with the webhook/timezone/profile fields the panel dereferences
  (its absence crashes the screen), the products route is expected to be titled
  "Products" rather than "Catalog", the analytics assertion stops matching
  three nodes in strict mode, and the audit-log filter test creates the event
  it filters on instead of assuming one seeded row in a long-lived database.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

None. Every fix either corrects a test fixture/expectation, repairs the test
harness, or restores behaviour the existing specs already require (upload
validation in `backend/attachment-storage`, owner-matched delivery in
`core/report-exports`). No requirement changes, so `.openspec.yaml` declares
`skip_specs: true`.

## Impact

- **Backend tests:** `src/storage/s3.test.ts`, `src/config.test.ts`,
  `src/index.test.ts`, `src/files/bug-report-files.test.ts`,
  `src/graphql/completion-flow.test.ts`, and a shared upload-fixture helper.
- **Backend code:** `src/index.ts` (export download role check only).
- **Frontend harness:** `playwright.config.ts`, `tests/fixtures/mail-sink.ts`
  or `tests/global-setup.ts` if the reuse guard lives there, and
  `docs/testing.md` for the server-ownership note.
- **E2E specs:** `tests/tests/shoptify/connection-development.spec.ts`,
  `tests/tests/shoptify/multi-store.spec.ts`,
  `tests/tests/audit-log/audit-log.spec.ts`.
- **Out of scope:** the two manual tasks still open in older changes (Sentry
  event verification, which needs a configured DSN, and the Vietnamese
  catalogue review, which needs a human reader); no production behaviour other
  than the export route is changed. A missing `jobs.board.drop.cancelZone`
  message (a `MISSING_MESSAGE` warning in the dev log, not a failing test) and
  the nested-button hydration warning are reported separately and not fixed
  here.
