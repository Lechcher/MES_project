# Spec Delta

## ADDED Requirements

### Requirement: Attachment adoption verifies uploader ownership and source state

Every mutation that adopts attachments named by the caller SHALL re-own only attachments the caller uploaded that are currently in the caller's pending slot or already owned by the same record the mutation targets. If any named attachment fails the ownership or source-state check, the whole mutation SHALL be refused with a validation error and no attachment row SHALL change owner.

#### Scenario: Task request names another user's upload
- **WHEN** a caller submits a task completion request naming an attachment uploaded by another user
- **THEN** the request is refused with a validation error and the attachment keeps its original owner

#### Scenario: Task request names an attachment owned by another record
- **WHEN** a caller names an attachment already owned by a different ticket or request
- **THEN** the request is refused and the attachment is not re-owned

#### Scenario: Caller adopts their own pending upload
- **WHEN** a caller submits a task request naming an attachment from their own pending slot
- **THEN** the attachment is re-owned to the request as documented

### Requirement: Draft violation ticket attachments remain private to their issuer

An attachment belonging to a violation ticket still in `DRAFT` state SHALL be downloadable or readable only by the ticket's issuer, regardless of another viewer's role or data scope; every other viewer SHALL receive the same not-available response as for an unknown file.

#### Scenario: Colleague requests a draft ticket attachment
- **WHEN** a viewer other than the issuer requests an attachment of a `DRAFT` violation ticket they could read after confirmation
- **THEN** the response is not-available and no object bytes are read

#### Scenario: Issuer opens their draft attachment
- **WHEN** the issuer requests their own `DRAFT` ticket's attachment
- **THEN** the attachment is served according to its safe content rules

### Requirement: Media and audio uploads verify bytes match the declared format

Every allowlisted upload type, including video, audio, and media formats, SHALL have its uploaded bytes checked against the declared extension and content type, and a file whose bytes identify a different format SHALL be rejected before storage.

#### Scenario: Media named as audio with mismatched bytes
- **WHEN** a caller uploads a file named as an allowlisted audio format whose magic bytes identify another format
- **THEN** the file is rejected and no object is written
