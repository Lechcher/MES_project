# Tasks

## 1. Browser proxy accepts documented keys

- [x] 1.1 Replace the trailing-slash prefix strings in `frontend/src/app/api/mes/files/[...key]/route.ts` with an owner-segment set (`tasks`, `violations`, `bug-reports`, `pending`) and compare `key[0]` against it; keep the per-segment rejections and wrap the decode so a malformed escape answers not-found instead of throwing. Verify: `cd frontend && bunx biome check src/app/api/mes/files` is clean and the module's doc comment states the segment allowlist.
- [x] 1.2 Reject a segment that decodes to a value containing `/` or `\`, so an encoded separator cannot ride inside one segment. Verify: a request for `/api/mes/files/tasks/a%2Fb/c.png` answers the proxy's not-found JSON rather than reaching the backend.

## 2. Backend authorizes completion evidence

- [x] 2.1 Add the `TASK_COMPLETION_REQUEST` and `TASK_COMPLETION_DECISION` cases to `mayDownload` in `backend/src/files/attachments.ts`: resolve the completion request by owner id, then apply the `TASK` branch's `authorize(ctx, "tasks")` + `requireTaskRow` check, returning `false` on any failure. Verify: `cd backend && bun test src/files/attachments.test.ts` passes.
- [x] 2.2 Add route tests covering an entitled viewer streaming completion-request evidence, the same key not-found for a viewer outside the ticket scope, and a completion-decision file streaming for an entitled viewer. Verify: the new cases fail against the pre-change `mayDownload` and pass after it.

## 3. Media evidence previews inline

- [x] 3.1 Extend `INLINE_SAFE_TYPES` with `video/*` and `audio/*` while keeping active content on forced download. Verify: a test streams a stored `video/mp4` object without the download flag and sees an `inline` disposition, and the same URL with `?download=1` sees `attachment`; the existing HTML/SVG forced-download test still passes.

## 4. Seed evidence uses the documented key layout

- [x] 4.1 Change the journey demo attachment keys in `backend/src/db/seed.ts` from `task-completion/<ticket>/stage-N/<file>` to `tasks/<taskId>/<stage>-<file>`, keeping each row's owner and the storage writes aligned with the new keys. Verify: `cd backend && bun test src/db/seed.test.ts --timeout 120000` passes and no seeded `url` starts with `task-completion/`.
- [x] 4.2 Document the reseed step for an already-seeded database (delete the demo rows whose `url` still starts with `task-completion/`, then reseed). Verify: after the delete and `bun run db:seed`, `select count(*) from attachments where url like 'task-completion/%'` returns 0.

## 5. End-to-end preview and download

- [x] 5.1 Add a Playwright case in `frontend/tests/tests/jobs/` that opens a seeded journey stage dialog, asserts the preview image's response is `200` with an image content type and the element reports a non-zero natural width, then asserts the dialog's download link answers `200` with an `attachment` disposition. Verify: `cd frontend && bunx playwright test tests/tests/jobs --project=chromium` passes, and the new case fails if the proxy fix is reverted.
- [x] 5.2 Assert the ticket attachment section's download for a runtime-uploaded completion file resolves (`200`, `attachment`). Verify: the same Playwright run covers it without a storage-dependent skip, or skips explicitly when the upload probe reports no store.

## 6. Documentation and integration checks

- [x] 6.1 Update `docs/garage-s3-clients.md` (key layout and the download path) and `docs/DEPLOYMENT.md` (the dev bucket the stack actually provisions) so an operator probing storage sees the same names the code uses. Verify: every bucket name in both files matches `docker/init-garage.sh` and the running dev bucket.
- [x] 6.2 Run the full checks: `cd backend && bun test` (baseline failures unchanged), `cd frontend && bun test src/`, `npx tsc --noEmit` in both packages, `bunx biome check --write` at the root, and `openspec validate fix-ticket-attachment-downloads --strict`. Verify: no new failure beyond the recorded environment baseline.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Confirm the done items and validation output before archiving, then sync the modified `backend/attachment-storage` spec.
