# Spec Delta

## MODIFIED Requirements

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

### Requirement: Attachments stream back to authorized viewers
The system SHALL serve a stored attachment only to a viewer entitled to its ticket, violation, bug report, or pending owner. Only byte-validated passive images and PDFs SHALL be offered inline; every other object SHALL use forced download, and every response SHALL include `nosniff`.

#### Scenario: Preview an image inline
- **WHEN** an authorized viewer opens a stored passive image attachment's URL
- **THEN** the object streams with its verified content type for inline display and `nosniff`

#### Scenario: Force a download
- **WHEN** an authorized viewer opens the same URL with the download flag
- **THEN** the object streams with a content disposition that downloads it

#### Scenario: Legacy active content is opened
- **WHEN** an authorized viewer opens a legacy HTML or SVG object
- **THEN** the object is served only as a forced download with a non-executable content type and `nosniff`, never inline

#### Scenario: Ticket is outside the viewer's scope
- **WHEN** a viewer requests an attachment belonging to a ticket or violation they may not read
- **THEN** the response is the same not-available result as for an unknown file and no object bytes are read

#### Scenario: Pending upload belongs to another viewer
- **WHEN** a viewer requests another viewer's pending attachment
- **THEN** the request is refused without disclosing the object

#### Scenario: Object is gone
- **WHEN** an authorized viewer opens a URL whose object no longer exists in storage
- **THEN** the request is answered not-found rather than streaming empty bytes

### Requirement: Attachment URLs are reachable from the browser
The system SHALL expose stored attachments at URLs a browser can request, including keys whose names themselves contain path separators, so every attachment is reachable from the screen that lists it. Dot segments, encoded separators, empty segments, and keys outside documented owner prefixes SHALL be rejected.

#### Scenario: A key whose name contains slashes
- **WHEN** a viewer requests the attachment URL for a stored object whose key contains slashes (`tasks/<taskId>/<key>`)
- **THEN** the request reaches the attachment service and streams the object

#### Scenario: Attachment listed on a ticket
- **WHEN** a ticket's attachments are listed to a viewer
- **THEN** the URLs the list renders each resolve to the object they name

#### Scenario: Proxy path contains traversal segments
- **WHEN** a caller requests a file URL containing literal or encoded `.` or `..` segments
- **THEN** the frontend proxy rejects the path before constructing a backend request

## ADDED Requirements

### Requirement: Downloads require a persisted attachment record
The system SHALL resolve attachment metadata and authorize its owner before reading object storage. A storage key without a matching persisted attachment record SHALL be treated as not found.

#### Scenario: Orphan object key is requested
- **WHEN** an authenticated caller requests a syntactically valid storage key with no attachment record
- **THEN** the response is not-found and no object-storage read is attempted

#### Scenario: Record and key disagree
- **WHEN** the requested key does not exactly match the persisted record's storage key
- **THEN** the request is refused rather than using caller-controlled key material for a storage read
