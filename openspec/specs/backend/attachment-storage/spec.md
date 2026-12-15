# backend/attachment-storage Specification

## Purpose
Keeps the evidence attached to a ticket durable and reachable: files a viewer
may attach to a ticket are stored in object storage, reported back per file,
and streamed to viewers on demand — whatever storage implementation backs it.

## Requirements

### Requirement: Upload requires a ticket the viewer may read
The system SHALL reject an attachment upload whose ticket does not exist or
which the viewer may not read, before any file byte is written.

#### Scenario: Upload to an unknown ticket
- **WHEN** a caller posts files with a ticket id that does not exist
- **THEN** the upload is refused with a not-available error and no file is
  stored

#### Scenario: Upload to a ticket outside the viewer's scope
- **WHEN** a viewer whose data scope excludes a ticket posts files for it
- **THEN** the upload is refused and no file is stored

### Requirement: Each file is validated before the store is touched
The system SHALL validate every file against the upload rules — non-empty, at or below the configured size ceiling, a permitted format, and bytes consistent with an allowlisted extension and type — and SHALL reject only the offending file. HTML, SVG, script-bearing, and other active-content formats SHALL be rejected regardless of their declared type.

#### Scenario: One rejected file does not cost the others
- **WHEN** a request carries one valid file and one file over the size ceiling
- **THEN** the valid file is stored and the oversized file is reported as a rejected failure in the same response

#### Scenario: No files in the request
- **WHEN** a caller posts an upload request with no files
- **THEN** the request is refused with a validation error

#### Scenario: Declared type disguises different bytes
- **WHEN** a file's extension or declared type names a permitted format but its bytes identify another format
- **THEN** that file is rejected before any byte is written to the store

#### Scenario: Active content is rejected
- **WHEN** a caller uploads HTML, SVG, or a polyglot containing active browser content
- **THEN** that file is rejected even if it is named or declared as an ordinary image or document

### Requirement: Every stored file is reported with its outcome
The system SHALL report each uploaded file with its identifier, storage key,
file name, content type, and byte size, and SHALL report each rejected or
unstorable file with a stable failure code and a message naming the file.

#### Scenario: Mixed outcomes in one request
- **WHEN** a request carries two valid files and one file in a blocked format
- **THEN** the response reports the two stored records and one failure carrying
  the blocked-format code

### Requirement: A store failure is diagnosable and retryable
The system SHALL report a file the store refuses as a failure carrying a stable
storage-failure code, SHALL record the store's underlying error outside the
user-facing response so an operator can act on it, and SHALL leave the request's
other files unaffected.

#### Scenario: Store refuses a write
- **WHEN** the store rejects or cannot complete the write of one file in a
  request that also carries a valid file
- **THEN** the refused file is reported with the storage-failure code, the
  other file is stored, and the store's error is recorded for operators with
  no credential exposed

#### Scenario: Storage is not configured
- **WHEN** no object storage is configured for the deployment
- **THEN** uploads are refused with a message that names the storage settings
  to configure rather than reporting a per-file storage failure

### Requirement: Attachments stream back to authorized viewers

The system SHALL serve a stored attachment only to a viewer entitled to its owner — the ticket, violation ticket, bug report, or pending upload slot it belongs to, or the ticket behind the completion request or completion decision it was attached to. Only byte-validated passive content — images, video, audio, and PDF — SHALL be offered inline; every other object SHALL use forced download, and every response SHALL include `nosniff`.

#### Scenario: Preview an image inline

- **WHEN** an authorized viewer opens a stored passive image attachment's URL
- **THEN** the object streams with its verified content type for inline display and `nosniff`

#### Scenario: Preview recorded media inline

- **WHEN** an authorized viewer opens a stored video or audio attachment's URL without the download flag
- **THEN** the object streams with its stored content type for inline playback and `nosniff`

#### Scenario: Force a download

- **WHEN** an authorized viewer opens the same URL with the download flag
- **THEN** the object streams with a content disposition that downloads it

#### Scenario: Legacy active content is opened

- **WHEN** an authorized viewer opens a legacy HTML or SVG object
- **THEN** the object is served only as a forced download with a non-executable content type and `nosniff`, never inline

#### Scenario: Ticket is outside the viewer's scope

- **WHEN** a viewer requests an attachment belonging to a ticket or violation they may not read
- **THEN** the response is the same not-available result as for an unknown file and no object bytes are read

#### Scenario: Completion evidence of a ticket in scope

- **WHEN** a viewer entitled to a ticket requests an attachment recorded against one of that ticket's completion requests or completion decisions
- **THEN** the object streams back like any other attachment of that ticket

#### Scenario: Completion evidence of a ticket outside the viewer's scope

- **WHEN** a viewer who may not read the ticket requests an attachment recorded against one of its completion requests or completion decisions
- **THEN** the response is the same not-available result as for an unknown file and no object bytes are read

#### Scenario: Pending upload belongs to another viewer

- **WHEN** a viewer requests another viewer's pending attachment
- **THEN** the request is refused without disclosing the object

#### Scenario: Object is gone

- **WHEN** an authorized viewer opens a URL whose object no longer exists in storage
- **THEN** the request is answered not-found rather than streaming empty bytes

### Requirement: Attachment URLs are reachable from the browser

The system SHALL expose stored attachments at URLs a browser can request, including keys whose names themselves contain path separators, so every attachment is reachable from the screen that lists it. The proxy SHALL forward a key whose first segment names a documented owner prefix (`tasks`, `violations`, `bug-reports`, `pending`) and SHALL reject any other key before contacting the backend.

#### Scenario: A key whose name contains slashes

- **WHEN** a viewer requests the attachment URL for a stored object whose key contains slashes (`tasks/<taskId>/<key>`)
- **THEN** the request reaches the attachment service and streams the object

#### Scenario: Attachment listed on a ticket

- **WHEN** a ticket's attachments are listed to a viewer
- **THEN** the URLs the list renders each resolve to the object they name

#### Scenario: Seeded journey evidence

- **WHEN** a viewer opens the evidence of a seeded journey stage
- **THEN** the request reaches the attachment service under the same owner prefix a runtime upload uses

#### Scenario: Proxy path contains traversal segments

- **WHEN** a caller requests a file URL containing literal or encoded `.` or `..` segments
- **THEN** the frontend proxy rejects the path before constructing a backend request

#### Scenario: Key outside the owner prefixes

- **WHEN** a caller requests a file URL whose first segment is not a documented owner prefix
- **THEN** the frontend proxy answers not-found without contacting the backend

### Requirement: Upload requires an owner the viewer may read
The system SHALL reject an attachment upload whose owner — a ticket, a bug report, or the caller's own pending-upload slot — does not exist or which the viewer may not read, before any file byte is written. A bug report's read scope SHALL cover its reporter and bug-report reviewers.

#### Scenario: Upload to an unknown owner
- **WHEN** a caller posts files naming an owner that does not exist
- **THEN** the upload is refused with a not-available error and no file is stored

#### Scenario: Upload to another user's bug report
- **WHEN** a viewer who is neither the report's reporter nor a bug-report reviewer posts files for that report
- **THEN** the upload is refused and no file is stored

#### Scenario: Upload to the caller's own pending slot
- **WHEN** a caller posts files naming their own pending-upload slot
- **THEN** the files are stored and reported like any other accepted upload, owned by the caller until a mutation adopts them

### Requirement: Pending uploads are adopted by the mutation that names them
A bug report mutation that takes evidence — filing a report, resolving one — SHALL re-own the attachments it names from the caller's pending slot to the bug report, SHALL refuse naming an attachment the caller did not upload or that is already owned elsewhere, and SHALL refuse a filing or resolution that names no evidence, leaving no report or resolution stored in that case.

#### Scenario: Filing adopts its evidence
- **WHEN** a caller files a report naming attachments from their own pending slot
- **THEN** the named attachments are re-owned to the created report, and the report is stored with them as its evidence

#### Scenario: Filing names another user's upload
- **WHEN** a caller files a report naming an attachment uploaded by another user
- **THEN** the filing is refused with a validation error and no report is stored

#### Scenario: Filing names no evidence
- **WHEN** a caller files a report naming no attachments
- **THEN** the filing is refused with a validation error and no report is stored

### Requirement: A bug report's images stream to its reporter and its reviewers
Downloads SHALL stream a bug report's stored images only to the report's reporter and to bug-report reviewers; every other caller SHALL receive the same not-available response as for an unknown file.

#### Scenario: The reporter downloads their evidence
- **WHEN** a report's reporter downloads an evidence image of that report
- **THEN** the image streams back with its stored content type

#### Scenario: A stranger requests the evidence
- **WHEN** a caller who is neither the reporter nor a reviewer requests an evidence image of a report
- **THEN** the download is refused with the same not-available response as for an unknown file

### Requirement: Downloads require a persisted attachment record
The system SHALL resolve attachment metadata and authorize its owner before reading object storage. A storage key without a matching persisted attachment record SHALL be treated as not found.

#### Scenario: Orphan object key is requested
- **WHEN** an authenticated caller requests a syntactically valid storage key with no attachment record
- **THEN** the response is not-found and no object-storage read is attempted

#### Scenario: Record and key disagree
- **WHEN** the requested key does not exactly match the persisted record's storage key
- **THEN** the request is refused rather than using caller-controlled key material for a storage read

### Requirement: Upload requests have a hard total ceiling
A single upload request's total declared size SHALL NOT exceed a hard ceiling at the frontend proxy — 130MB by default, configurable via `MES_UPLOAD_MAX_TOTAL_BYTES` — regardless of the per-file size and per-request file-count settings; a request declaring more is refused with `413` before any file is parsed or stored.

#### Scenario: Request within the total ceiling
- **WHEN** a caller uploads files whose combined declared size is at or below the total ceiling and each file respects the per-file ceiling
- **THEN** the request proceeds to the backend's per-file validation unchanged

#### Scenario: Request over the total ceiling
- **WHEN** a caller declares a request body larger than the total ceiling, even though every individual file would respect the per-file ceiling
- **THEN** the proxy refuses the request with `413` before contacting the backend

#### Scenario: Invalid ceiling configuration
- **WHEN** `MES_UPLOAD_MAX_TOTAL_BYTES` is unset, non-numeric, or not positive
- **THEN** the proxy applies the 130MB default ceiling
