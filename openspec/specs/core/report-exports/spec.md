# core/report-exports Specification

## Purpose

Produces usable print and spreadsheet reports for the MES modules rather than mock result descriptors. Every report uses the caller's authorized scope and the format defined by the system contract.

## Requirements

### Requirement: Generate Jobs reports
The system SHALL generate a PDF assignment or acceptance slip with the task time log and comments, and SHALL export filtered task lists as XLSX or CSV.

#### Scenario: Export employee task list
- **WHEN** an `EMPLOYEE` exports tasks
- **THEN** the generated file contains only that employee's authorized task records

### Requirement: Generate Planning reports
The system SHALL generate A4 leave-request PDFs, A4 landscape attendance-calendar PDFs, and XLSX attendance and leave-balance reports.

#### Scenario: Print monthly calendar
- **WHEN** an authorized user prints an attendance calendar
- **THEN** a readable A4 landscape PDF is produced with rows and days from the requested scope

### Requirement: Generate Performance reports
The system SHALL generate A4 personal KPI reports and an XLSX workbook with the documented audit levels and performance ranking, and both SHALL cover every month of the period the request selects.

#### Scenario: Export department performance
- **WHEN** a `DEPT_HEAD` exports performance data
- **THEN** the workbook contains only the Head's authorized department-level employee data

#### Scenario: Export several months
- **WHEN** an authorized viewer exports the audit workbook for three selected months
- **THEN** the workbook's audit tables and performance ranking cover all three months

#### Scenario: Print several months
- **WHEN** a viewer prints their personal KPI report for three selected months
- **THEN** the PDF reports the totals, the counters, and the score events of all three months

### Requirement: Generate Audit Log exports
The system SHALL export the currently filtered Audit Log events as XLSX or CSV for authorized technical roles.

#### Scenario: Export filtered audit events
- **WHEN** a `TECH_LEAD` exports filtered audit events as CSV
- **THEN** the file contains exactly the matching events within the caller's authorized scope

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

### Requirement: Generate Schedule reports
The system SHALL export scheduled tasks as PDF (A4 landscape table), CSV, or XLSX, filtered by department, date range, and optional state, limited to the caller's scope. Each row SHALL include task code, title, category, priority, state, assignee, department, start, end, and progress.

#### Scenario: Scoped CSV export
- **WHEN** a `DEPT_HEAD` exports the schedule as CSV for one week
- **THEN** the file contains only their department's tasks overlapping that week

### Requirement: Provide the task import template
The system SHALL provide downloadable CSV and XLSX import templates whose header row is `title, category, priority, assigneeEmail, startDate, endDate, hourSlot, description`, with one example row and dates in `DD/MM/YYYY`.

#### Scenario: Template round-trip
- **WHEN** a user fills the downloaded template with valid rows and uploads it
- **THEN** the import preview reports no errors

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
