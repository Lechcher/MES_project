# Proposal

## Why

Ticket evidence cannot be opened. Every `/api/mes/files/<key>` request answers `404`, so an image preview in a journey stage dialog stays blank, the dialog's **Download** button saves nothing, and a video evidence file never plays — for uploaded files and for the seeded journey demos alike.

Three independent defects stack up, all confirmed against the running development stack (Garage reports a healthy node; the bucket holds 134 objects / 9.1 MB, and the exact keys users are clicking exist in it):

1. **The browser proxy rejects every key.** `frontend/src/app/api/mes/files/[...key]/route.ts` checks the first *path segment* (`"tasks"`) against prefixes that carry a trailing slash (`"tasks/"`), so no key can ever pass and the request never reaches the backend.
2. **The backend authorizer has no case for completion owners.** `mayDownload` handles `PENDING`, `BUG_REPORT`, `TASK` and `VIOLATION_TICKET`; the two owner types a completion submission actually writes — `TASK_COMPLETION_REQUEST` and `TASK_COMPLETION_DECISION` — fall through to `false`, so evidence is refused even when the row and the bytes exist.
3. **Media evidence is never offered inline.** The inline allowlist covers images and PDF only, so a `.mp4`/`.mp3` is served as a forced download and the preview player cannot load it.

A fourth, smaller defect hides the seeded demos: the journey seed writes evidence keys under `task-completion/<ticket>/stage-N/<file>`, a layout no upload produces and the proxy does not (and should not) allow.

## What Changes

- Fix the proxy's owner-prefix check so it compares the first segment against segment names (`tasks`, `violations`, `bug-reports`, `pending`), keeping the existing dot-segment, empty-segment, encoded-separator and unsafe-character rejections.
- Teach the backend download authorizer about `TASK_COMPLETION_REQUEST` and `TASK_COMPLETION_DECISION` owners: resolve the completion request, then apply the same ticket read scope as a `TASK` attachment, answering the identical not-found result to a caller outside that scope.
- Offer byte-validated passive video and audio inline alongside images and PDF, so media evidence previews; active content stays a forced download.
- Re-key the seeded journey evidence to the documented `tasks/<taskId>/<name>` layout so the demo files resolve through the same path as a real upload.
- Cover the regressions: backend route tests for completion evidence (owner, reviewer, stranger, decision file), a Playwright assertion that a seeded image preview actually renders and its download returns the object, and a frontend check that a multi-segment key reaches the backend.
- Update `docs/garage-s3-clients.md` where it states the download path, and the dev notes that name the attachment bucket.

No GraphQL shape, schema, or migration change.

## Capabilities

### New Capabilities

- (none)

### Modified Capabilities

- `backend/attachment-storage`: the download requirement widens from "ticket, violation, bug report, or pending owner" to include completion-request and completion-decision owners of the ticket; the inline requirement widens from passive images and PDF to passive media; and the browser-reachability requirement gains an explicit scenario for a key whose first segment names a documented owner prefix.

## Impact

- `frontend/src/app/api/mes/files/[...key]/route.ts` — prefix check and its documented allowlist.
- `backend/src/files/attachments.ts` — `mayDownload` owner coverage and the inline type set.
- `backend/src/files/attachments.test.ts` — completion-owner download cases.
- `frontend/tests/tests/jobs/*` — a preview/download assertion against the seeded journey evidence.
- `backend/src/db/seed.ts` — journey attachment keys.
- `docs/garage-s3-clients.md` — states the download path and key layout; the dev bucket name in `docs/DEPLOYMENT.md` already disagrees with the running stack (the store holds the objects in `mes-dev-s3-bucket`, while the doc names `ticket-jobs-attachment-files`), and the change records the correct one.
- No API shape, dependency, schema, or production-data change.
