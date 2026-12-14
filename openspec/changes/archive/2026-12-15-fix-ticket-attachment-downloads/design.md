# Design

## Context

The ticket detail page renders evidence through `/api/mes/files/<storage key>`: the stage dialogs, the attachment section, and the download buttons all use that one same-origin path. In the running development stack every one of those requests answers `404`, so an image preview is blank, a video plays nothing, and **Download** saves no file.

Diagnosis against the running stack (`mes-dev`, Garage `v2.4.1`, node healthy):

| Check | Result |
| --- | --- |
| Garage bucket used by the backend (`mes-dev-s3-bucket`) | 134 objects, 9.1 MB |
| Object for the reported `.docx` (`tasks/task-rej-daily/…`) | present, 9,109,511 bytes |
| Objects for the four seeded journey demos (`task-completion/…`) | present, 70 bytes each |
| `GET localhost:3000/api/mes/files/tasks/…` | `404` from the **frontend proxy's own** validation branch |
| `GET localhost:3000/api/mes/files/<same key as one segment>` | reaches the backend → `401` without a session, `404` with one |
| `GET localhost:3001/api/v1/files/tasks/…` with a valid bearer token | `404 {"error":"Attachment not found."}` although the row and the bytes exist |

Three code defects produce those results:

1. `frontend/src/app/api/mes/files/[...key]/route.ts:52-55` reads `key[0]` — a single path segment such as `tasks` — and compares it with `prefix` values that carry a trailing slash (`"tasks/"`). `"tasks".startsWith("tasks/")` is false, so **no key can pass** and the request never leaves the frontend. The allowlist also omits `task-completion`, the prefix the journey seed invents.
2. `backend/src/files/attachments.ts:752-804` (`mayDownload`) covers `PENDING`, `BUG_REPORT`, `TASK` and `VIOLATION_TICKET`. Every attachment produced by a completion submission is re-owned by `linkAttachments` to `TASK_COMPLETION_REQUEST`, and every reviewer file to `TASK_COMPLETION_DECISION` (`backend/src/domain/tasks.ts:2022-2031, 2204-2212`), so those rows fall through to `return false` — a `404` even for the ticket's own assignee.
3. `INLINE_SAFE_TYPES` (`attachments.ts:224-235`) holds images and PDF only. Video and audio are accepted for upload and previewed by the UI, but served with `content-disposition: attachment`, which a media element will not render.

The seed's evidence keys (`task-completion/t-0151/stage-1/teardown-checklist.png`) are a fourth problem: they do not follow the documented `tasks/<taskId>/<uuid>-<name>` layout (`docs/garage-s3-clients.md:190`), so they would still fail the proxy after the prefix check is fixed unless the allowlist grows a shape no upload writes.

## Goals / Non-Goals

**Goals:**

- An entitled viewer can preview (image, video, audio, PDF) and download any attachment listed on a ticket, including completion-request evidence and completion-decision files.
- A caller outside the ticket's scope gets the same not-found answer as for an unknown key, with no object read.
- The proxy accepts exactly the documented owner prefixes and keeps rejecting traversal, empty segments, encoded separators, and unknown prefixes.
- The seeded journey evidence resolves through the same prefix a runtime upload uses.
- Regression coverage that fails on each of the three defects independently.

**Non-Goals:**

- No change to upload validation, storage layout, GraphQL attachment shapes, or the UI components.
- No range-request handling: the route still returns the whole object and advertises `accept-ranges` without honouring `Range`; seeking in a large video re-fetches it. Recorded as a follow-up, not part of this fix.
- No bucket migration. The empty `ticket-jobs-attachment-files` bucket in the dev Garage is a leftover of the manual doc procedure and is not read by the running backend.

## Decisions

### D1 — The proxy checks the owner segment, not a prefix string

`ALLOWED_OWNERS` becomes a set of first segments — `tasks`, `violations`, `bug-reports`, `pending` — and the key is rejected when `key[0]` is not in it. Every remaining rule stays per segment: empty, `.`, `..`, a segment that decodes to something containing `/` or `\` (an encoded separator inside one segment), and the unsafe-character set. `decodeURIComponent` is wrapped so a malformed escape is a not-found rather than a thrown 500.

The storage key forwarded upstream is still `key.map(encodeURIComponent).join("/")`, so the separators the backend route needs survive while a segment containing a space stays carryable.

Alternatives: deriving a prefix from `key.join("/")` and keeping the trailing-slash strings works but makes one string do two jobs (segment identity and path shape) and was how this broke. Widening the allowlist with `task-completion` is rejected under D4: it legitimises a key shape no upload produces.

### D2 — Completion owners authorize through their ticket

`mayDownload` gains a branch for `TASK_COMPLETION_REQUEST` and `TASK_COMPLETION_DECISION`. Both owner ids are the completion request id (`linkAttachments(input.attachmentIds, request.id, …)`), so the branch reads that request's `task_id` and then applies the same `authorize(ctx, "tasks")` + `requireTaskRow` check the `TASK` branch already uses. Anything that fails — missing request, missing ticket, scope refusal — returns `false`, which the route already renders as the not-found answer, so a stranger cannot tell a wrong key from a forbidden one.

Alternatives: storing the ticket id on the attachment row (a schema change, out of scope), or authorizing on `uploadedBy` alone (wrong: the reviewer who attaches a required-fix file is not always able to read every ticket, and the assignee must be able to read the reviewer's file).

`TASK_REQUEST` and `LEAVE_REQUEST` are declared in `ATTACHMENT_OWNER_TYPES` but no code path writes them (verified: the dev database holds only `PENDING`, `BUG_REPORT`, `TASK_COMPLETION_REQUEST`, `TASK_COMPLETION_DECISION`, `VIOLATION_TICKET`). They stay unhandled, and a future writer must add a branch.

### D3 — Passive media are inline-safe; active content stays forced

`INLINE_SAFE_TYPES` gains `video/*` and `audio/*`. Upload already validates bytes against the declared family (magic bytes plus extension family, `ACTIVE_CONTENT_EXTENSIONS` rejects HTML/SVG), so an object served inline is a passive media file the deployment itself accepted. `nosniff` stays on every response, and the `?download=1` path still forces `attachment`, so the download button is unchanged.

Alternatives: leaving media as forced download forces the UI to drop its `<video>`/`<audio>` players — a UI regression the spec's preview promise would then have to retract.

### D4 — Seeded evidence moves to the documented key layout

The journey seed writes evidence as `tasks/<taskId>/<stage>-<name>` instead of `task-completion/<ticket>/stage-N/<name>`. The seed already writes those objects into the store inside its optional storage block, so only the key strings change; the attachment rows keep their owner (`tcr-t-01xx-stage-N`) and the decision files keep their `TASK_COMPLETION_DECISION` owner.

An already-seeded development database keeps the old rows (`ON CONFLICT DO NOTHING` never rewrites `url`), so the migration plan deletes them explicitly. Old objects stay in the bucket as orphans; they are unreadable by key because `downloadAttachment` requires a persisted row, and they cost 70 bytes each.

### D5 — Tests pin each defect separately

- **Backend** (`backend/src/files/attachments.test.ts`): a `TASK_COMPLETION_REQUEST` attachment streams for the ticket's assignee; the same key is not-found for a viewer outside the ticket scope; a `TASK_COMPLETION_DECISION` attachment streams for an entitled viewer; a video object streams inline without the download flag and forced with it.
- **Frontend** (`frontend/tests/tests/jobs/`): the seeded journey stage dialog's preview image actually loads (the response is `200` with an image content type, and the `<img>` reports a non-zero natural width), and the dialog's download link answers `200` with an `attachment` disposition. This is the assertion the suite lacked: the existing journey specs only assert the rendered file name, which a `404` satisfies.
- **Proxy unit**: the existing browser-level test covers the multi-segment key path end to end; no separate unit test is added for the route module, because its handler depends on `next/headers` and the same facts are cheaper to assert through Playwright.

## Risks / Trade-offs

- **Inline video/audio widens what the browser renders** → Only formats the upload validation already accepted can reach the route, `nosniff` prevents type confusion, and active content still forces a download. The residual risk is a browser media-parser bug, which forced download does not avoid either (the file is downloadable either way).
- **A seeded database keeps stale keys** → The migration plan deletes the four demo tickets' attachments before reseeding; CI and fresh databases are unaffected.
- **Completion authorization reads one extra row per download** → One indexed primary-key lookup on a request path that already reads `attachments` and the object; measured cost is negligible against the S3 round trip.
- **`accept-ranges` is advertised but ignored** → Pre-existing; a large video seeks by refetching. Left out of scope deliberately so the fix stays reviewable; noted for a follow-up change.
- **Docs name two buckets** → `docs/garage-s3-clients.md` and `docs/DEPLOYMENT.md` describe `ticket-jobs-attachment-files`, while the dev stack's backend writes to `mes-dev-s3-bucket`. The change records the dev bucket the stack actually provisions so an operator probing the wrong bucket does not conclude uploads are broken.

## Migration Plan

1. Apply the code change.
2. On an already-seeded development database, delete the journey attachments and their objects' rows, then reseed:
   `delete from attachments where owner_id like 'tcr-t-01%' and url like 'task-completion/%';` followed by `cd backend && bun run db:seed`.
3. Verify: the seeded stage dialogs preview and download their evidence, and a freshly uploaded completion file downloads for its owner.
4. Rollback: revert the commit; no schema, data, or storage migration is involved.
