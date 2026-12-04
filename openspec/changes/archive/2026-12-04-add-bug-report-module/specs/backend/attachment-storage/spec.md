# Spec Delta

## ADDED Requirements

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