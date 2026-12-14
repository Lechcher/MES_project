# Spec Delta

## MODIFIED Requirements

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
