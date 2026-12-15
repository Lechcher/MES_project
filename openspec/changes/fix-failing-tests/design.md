# Design

## Context

The red tests fall into four buckets, each with a distinct cause:

1. **The e2e harness cannot cold-start.** `frontend/playwright.config.ts` is the
   config, but its `webServer` entries use `cwd: "./frontend"` and
   `cwd: "./backend"`. Playwright resolves `cwd` against the config's directory,
   so both point at `frontend/frontend` and `frontend/backend`, neither of which
   exists; the first cold run dies with `spawn /bin/sh ENOENT`. Every recorded
   green run reused an already-running dev server
   (`reuseExistingServer: !process.env.CI`), which also means the backend's
   `MES_SMTP_URL` (mail-sink) env was never applied — the reason the account
   email-change spec finds no confirmation link.
2. **Stale upload fixtures.** `validateUpload` validates bytes: size, allowlisted
   extension, declared type family, and magic-byte prefixes. Several suites
   still fabricate plain text under `.png`/`.pdf`/`.zip` names, or build
   zero-filled files, so the server answers `TYPE_MISMATCH` and the assertions
   that count stored files fail. `attachments.test.ts` already carries the
   correct helper (`magicBytesOf`) and passes; the other suites never got it.
3. **Stale assumptions in unit tests.** `validateUpload` is async but two tests
   call it synchronously; two production-config tests use a 13-character
   `BETTER_AUTH_SECRET` that the hardened loader rejects below 32.
4. **One production defect and stale e2e expectations.** The export download
   route passes `{ roleCodes }` (cast to a viewer context) into `hasRole`, which
   reads `ctx.viewer` and throws `UNAUTHENTICATED` — every download answers 500.
   On the e2e side, the mocked Shopify store predates the webhook fields the
   panel dereferences (crashing the page), the products workspace is titled
   "Products" but two specs still expect "Catalog", the analytics assertion
   matches three `Revenue` nodes in strict mode, and the audit-log filter
   assumes a seeded `system.migrate` row that a long-lived dev database does
   not have.

## Goals / Non-Goals

**Goals**

- `bun test` in `backend/` and `bun run test:e2e` (Chromium) pass on a clean
  checkout with no dev server already running.
- The fixes are local: fixtures, expectations, harness config, and one
  role-check in the export route.
- The upload fixture rules live in one place, so the next validation change
  moves one helper instead of four suites.

**Non-Goals**

- No new production features, schema, or API shape.
- No change to the upload rules or the export authorization policy; the specs
  already require both.
- No cross-browser (Firefox/WebKit) investigation beyond re-running the fixed
  specs there; the same fixtures and expectations apply.
- The two manual tasks left open in older changes (Sentry event verification
  with a configured DSN, Vietnamese catalogue review with a human reader) stay
  open — they are not test failures.

## Decisions

### D1 — The e2e run owns its servers, explicitly

Set `cwd: "."` for the frontend (the config lives in `frontend/`) and
`cwd: "../backend"` for the backend. Make reuse opt-in:
`reuseExistingServer: process.env.PW_REUSE_SERVER === "1"`. A default run is
therefore reproducible: it starts the backend with the mail-sink SMTP URL and
the frontend from the current source, matching what `docs/testing.md` already
promises. Developers who deliberately want to drive an already-running stack
can export `PW_REUSE_SERVER=1`, and the docs say the mail-dependent account spec
needs the Playwright-started backend (or a backend pointed at the sink).

Alternative considered: keep reuse and fall back to Mailpit's API when the sink
is empty. Rejected — it hides the wrong-environment case and couples the suite
to Mailpit's dev-only port mapping.

### D2 — One upload fixture helper

Extract the existing `magicBytesOf`/file-builder pair from
`backend/src/files/attachments.test.ts` into
`backend/src/files/upload-fixtures.ts` (test-support module beside the domain,
like `src/db/test-db.ts`) and import it from `attachments.test.ts`,
`bug-report-files.test.ts`, `index.test.ts`, `completion-flow.test.ts`, and
`s3.test.ts`. The helper builds a file whose declared type family matches its
extension, whose first bytes are that extension's real magic prefix, and which
pads to the requested size. Rejected files keep their own explicit fixtures
(an `.exe` name, an over-limit size) so the rejection tests stay readable.

Alternative considered: copy the helper into each suite. Rejected — the current
drift is exactly that, four copies and three of them stale.

### D3 — The export route checks the resolved viewer

Add `hasViewerRole(viewer: Pick<Viewer, "roleCodes">, ...roles)` to
`backend/src/graphql/access.ts` and make `hasRole(ctx, ...)` delegate to it.
The export route then calls `hasViewerRole(viewer, "SUPER_ADMIN")` with the
viewer `resolveSession` returned, instead of fabricating a context. This keeps
one role-membership definition and removes the cast that caused the 500. The
existing owner-download test already pins the outcome; a second case covers the
admin branch (an artifact owned by `null`/another user served to a super admin).

### D4 — E2E mocks mirror the contract

Complete the `STORE` fixture in `connection-development.spec.ts` with the full
store shape the screen reads: `ianaTimezone`, `countryCode`, `primaryDomain`,
`contactEmail`, `planName`, `profileSyncedAt`, `webhookCheckedAt`,
`webhookCallbackUrl`, `webhookMissingTopics: []`, and `webhookStaleCount: 0`,
plus `createdAt`/`updatedAt` already present. `webhookCheckedAt: null` is the
honest "never inspected" state, which the panel renders as `unknown`.

Alternative considered: harden `storeWebhookState` with `?? []`. Rejected as the
primary fix — the GraphQL contract is non-null, and masking a contract breach in
the UI would let a real server regression pass silently. If the panel is ever
fed by another source, that is a separate decision.

The same spec's "groups can be narrowed from the store row" case mocked a
`shoptifySetStoreGroups` mutation that no longer exists in the schema (the
stores overview deliberately drops per-store feature groups, which the
multi-store spec pins). That case is deleted rather than repaired: it asserts a
removed feature.

### D5 — Expectations follow the shipped screen

The products workspace title is `shoptify.products.title` = "Products"; the
`Catalog` label is the tab inside it. The two multi-store specs assert the page
heading (level 1), so they expect "Products". The analytics assertion scopes to
the summary card's `Revenue` paragraph
(`getByRole("paragraph", { name: /^Revenue$/ })`) rather than the ambiguous
`getByText`, which also matches two table headers once a store is connected.

### D6 — The audit filter test creates its own event

Replace the `system.migrate` assumption. The test performs an audited settings
write first (an `updateAppSetting` call through the page's authenticated GraphQL
proxy for a dedicated `e2e.audit.filter` key), then filters the Audit Log by
`app_setting.update` and asserts every remaining row carries that action. The
test no longer depends on a seed row that a long-lived database may have
overwritten at the same id.

Alternative considered: re-seed before the run. Rejected — the seed inserts with
`ON CONFLICT DO NOTHING`, so an existing id never receives the new action, and
wiping the dev database is not the test suite's job.

### D7 — Production config fixtures use a realistic secret

Both production-config tests use a 32+ character secret (a fixed, obviously
test-only string) so they exercise the loader's acceptance path. The rejection
path already has its own test.

## Risks / Trade-offs

- **Reuse-off surprises a developer with a running dev server** → Playwright
  reports the occupied port, and `docs/testing.md` explains the ownership rule
  and the `PW_REUSE_SERVER=1` escape hatch.
- **The shared fixture helper encodes magic bytes** → If production prefixes
  change, the helper must follow. The helper stays small and the validation
  suite itself still asserts rejection of mismatched bytes, so drift surfaces
  as a failing upload test rather than a silent pass.
- **An e2e test now writes an app setting** → The key is namespaced
  (`e2e.audit.filter`), non-secret, and overwritten on every run; it affects no
  screen.
- **The export-route fix touches production code** → One predicate changes,
  covered by owner and admin download tests; no policy or URL changes.

## Migration Plan

No data migration. The code change is the export route's role check. Rollback
is a revert of that predicate plus the test/tooling edits; nothing persists
differently.

## Open Questions

None blocking. Whether Firefox or WebKit expose additional stale expectations is
answered by re-running the fixed specs on those projects after the Chromium pass.
