# backend/bug-reports Specification

## Purpose

Lets any signed-in user file an error report with the evidence needed to reproduce it, moves each report through its lifecycle states, and decides who may see and act on which report — the domain half of the bug-report module, shared by the app and the MCP service.

## Requirements

### Requirement: Any signed-in user may file a bug report
Every authenticated user SHALL be able to file a bug report carrying a title, the place the error occurred, and at least one evidence image or video, recorded with its reporter and filing time, starting in the `OPEN` state. Filing SHALL be governed by the `bug-reports.report.create` permission code, adjustable in the RBAC matrix.

#### Scenario: A user files a complete report
- **WHEN** a signed-in user files a report with a title, a location, and one or more evidence images or videos
- **THEN** the report is created in `OPEN`, attributed to that user, with the filing time recorded

#### Scenario: A report without evidence is refused
- **WHEN** a user files a report with a title and a location but no evidence image or video
- **THEN** the filing is refused with a validation error and no report is stored

#### Scenario: A report missing a required field is refused
- **WHEN** a user files a report missing its title or its location
- **THEN** the filing is refused with a validation error naming the missing field, and no report is stored

### Requirement: A report carries the images taken where the error occurred
Each evidence image or video SHALL be stored through the platform's attachment storage under the bug-report owner and SHALL be readable only by the report's reporter and by bug-report reviewers.

#### Scenario: The reporter re-reads their evidence
- **WHEN** a report's reporter reads back their report's evidence images or videos
- **THEN** each is available with its stored file name and content type, and previews in place — an image full-size, a video playable

#### Scenario: A stranger cannot reach the evidence
- **WHEN** a user who is neither the report's reporter nor a reviewer requests an evidence image or video of that report
- **THEN** the request is refused with the same response as for an unknown file, and the file is not disclosed

### Requirement: A report moves through its lifecycle in order
A report SHALL start `OPEN`, move to `IN_PROGRESS` when a reviewer claims it with the claimant recorded, and move to `FIXED` when a reviewer resolves it with the fixed title, the fixed content, at least one after-fix image, the resolver, and the resolution time recorded. A report already `FIXED` SHALL NOT transition again, and a transition the report's state does not allow SHALL be refused with an invalid-state-transition error that leaves the report unchanged.

#### Scenario: A reviewer claims an open report
- **WHEN** a reviewer claims an `OPEN` report
- **THEN** the report moves to `IN_PROGRESS` and the reviewer is recorded as its claimant

#### Scenario: A reviewer resolves with the full fix record
- **WHEN** a reviewer resolves a report with the fixed title, the fixed content, and an after-fix image
- **THEN** the report moves to `FIXED` with the resolver and the resolution time recorded alongside the fix record

#### Scenario: Resolving an already-fixed report is refused
- **WHEN** a reviewer attempts to resolve a report already `FIXED`
- **THEN** the operation is refused with an invalid-state-transition error and the report's recorded resolution is unchanged

### Requirement: A reporter sees only their own reports; reviewers see every report
Report listing and detail reads SHALL be evaluated against the calling viewer: a reporter's list SHALL return only that reporter's own reports, a reviewer's list SHALL return every report, and a read naming a report outside the viewer's scope SHALL be refused without revealing whether the report exists.

#### Scenario: A reporter's list is scoped
- **WHEN** a reporter lists their own reports
- **THEN** only that reporter's own reports are returned, and no other reporter's report appears

#### Scenario: Foreign report is not disclosed
- **WHEN** a caller reads a report they may not see by its identifier
- **THEN** the read is refused with a not-found error and the report's data is not returned

#### Scenario: A reviewer reads every report
- **WHEN** a reviewer with review permissions lists reports
- **THEN** every stored report is available to that listing, subject to pagination

### Requirement: Reports are listed newest first with pagination
A bug-report listing SHALL order reports newest first — by filing time — and SHALL paginate under the platform's shared list convention, so no listing returns an unbounded row set.

#### Scenario: The newest report leads
- **WHEN** a listing renders its first page after several reports were filed over time
- **THEN** the most recently filed report leads the page

#### Scenario: A larger history paginates
- **WHEN** a listing is requested for a history larger than one page
- **THEN** the response carries one page with the total count and the next-page state, not every row at once

### Requirement: Resolution data is immutable once recorded
A `FIXED` report SHALL keep its resolution — fixed title, fixed content, after-fix images, resolver, and resolution time — unchanged by any later operation, and no operation SHALL alter a fixed report's resolution or move it to another state.

#### Scenario: A later read shows the original resolution
- **WHEN** a `FIXED` report is read after other reports around it changed
- **THEN** its fixed title, fixed content, after-fix images, resolver, and resolution time are the ones recorded at resolution time