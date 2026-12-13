# Spec Delta

## MODIFIED Requirements

### Requirement: Deliver generated artifacts to the browser
The system SHALL hand every generated artifact to its owning authorized viewer through a browser-openable frontend-origin URL. Download SHALL re-authenticate the viewer and match the artifact's recorded owner; every other viewer SHALL receive not-found. A viewer without a valid session SHALL be rejected.

#### Scenario: Download a generated export
- **WHEN** the owning authorized viewer triggers an export or print and opens the returned URL
- **THEN** the artifact downloads with the correct file name, bytes, and content type instead of an error page

#### Scenario: Download the import template
- **WHEN** an authorized viewer downloads the task-import template
- **THEN** the template file downloads through the same working download path as every other generated artifact

#### Scenario: Unauthenticated download attempt
- **WHEN** a download URL is requested without a valid session
- **THEN** the system rejects the request and does not serve the artifact

#### Scenario: Another viewer presents an artifact identifier
- **WHEN** a different authenticated viewer, including an administrator who did not create it, requests the artifact
- **THEN** the response is not-found and no artifact bytes are read or returned

#### Scenario: URL stays valid across restarts of the browser tab
- **WHEN** the owning viewer opens the returned URL in a new tab on the same origin
- **THEN** the download succeeds without re-running the generating operation

## ADDED Requirements

### Requirement: CSV cells cannot become spreadsheet formulas
CSV exports SHALL neutralize every text cell whose first non-whitespace character could introduce a spreadsheet formula while preserving the underlying exported text for non-spreadsheet consumers.

#### Scenario: Task title starts with a formula marker
- **WHEN** an exported text value starts with `=`, `+`, `-`, `@`, a tab, or a carriage return
- **THEN** the CSV representation prevents spreadsheet evaluation and preserves a visible apostrophe-prefixed value when opened

#### Scenario: Quoted formula remains inert
- **WHEN** a dangerous value also contains commas, quotes, or newlines
- **THEN** formula neutralization is applied before CSV quoting and the resulting cell remains inert

#### Scenario: XLSX strings retain their type
- **WHEN** the same value is exported as XLSX
- **THEN** it is written as a string cell rather than a formula and no CSV-only prefix is added
