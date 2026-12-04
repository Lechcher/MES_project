# frontend/bug-reports Specification

## Purpose

The three surfaces of the bug-report module — filing a report, reading back one's own reports, and reviewing every report — with their dialogs, image preview, pagination, and lifecycle affordances.

## Requirements

### Requirement: The report form requires a title, a location, and evidence
The report form SHALL require a title, the place the error occurred, and at least one evidence image or video before it may be submitted, SHALL attach the chosen files through the platform's upload surface, and SHALL report a refused filing with its server message without discarding the filled-in fields.

#### Scenario: The form blocks an incomplete report
- **WHEN** a user opens the report form with no title, no location, or no evidence image
- **THEN** the submit control is unavailable and each missing required field is named

#### Scenario: A complete report files and confirms
- **WHEN** a user submits a title, a location, and one or more evidence images or videos
- **THEN** the report is filed, the form confirms it, and the report appears in the user's own list

### Requirement: A reporter reads back their own reports with their state
The reporter's own list SHALL show the caller's own reports, newest first, each with its state shown as a text label rather than color alone, and SHALL offer no action reserved to reviewers.

#### Scenario: The own list is scoped and labeled
- **WHEN** a reporter opens their own reports
- **THEN** only their own reports appear, each labeled with its state in words

#### Scenario: No reviewer actions for a reporter
- **WHEN** a reporter views their own report
- **THEN** no claim or resolve control is offered

### Requirement: Reviewers read every report, newest first, paginated
The review history SHALL list every report for a reviewer, newest first, through the shared pagination bar, with each row carrying its reporter, title, location, state, and filing time.

#### Scenario: Paginate the history
- **WHEN** a reviewer opens the review history with more reports than one page holds
- **THEN** the first page renders and the pagination bar offers the remaining pages

#### Scenario: Rows carry the identifying fields
- **WHEN** a review history page renders
- **THEN** each row names the report's reporter, title, location, state, and filing time

### Requirement: A report's detail opens in a dialog with its evidence
Each row SHALL open a detail dialog carrying the report's fields and its evidence files, and each evidence file SHALL open a full-size preview when activated — an image at full size, a video playable in place.

#### Scenario: Open the detail dialog
- **WHEN** a reviewer activates a report's row
- **THEN** a dialog opens carrying the report's title, location, reporter, state, and evidence images

#### Scenario: Preview an evidence image
- **WHEN** the reviewer activates an evidence image in the detail dialog
- **THEN** the image opens at full size and can be dismissed, returning to the dialog

#### Scenario: Preview an evidence video
- **WHEN** the reviewer activates an evidence video in the detail dialog
- **THEN** the video opens playable in place and can be dismissed, returning to the dialog

### Requirement: Claim and resolve are offered where they apply
An `OPEN` report SHALL offer a claim action to reviewers, and an `OPEN` or `IN_PROGRESS` report SHALL offer a resolve action that opens a dialog requiring the fixed title, the fixed content, and at least one after-fix image or video before it can be submitted; a `FIXED` report SHALL offer neither and SHALL display its recorded resolution.

#### Scenario: Claim from the history
- **WHEN** a reviewer claims an `OPEN` report
- **THEN** the report moves to `IN_PROGRESS` with the reviewer recorded, and the row reflects the new state

#### Scenario: Resolve through the dialog
- **WHEN** a reviewer submits the resolve dialog with the fixed title, the fixed content, and an after-fix image or video
- **THEN** the report moves to `FIXED`, and the row and the detail dialog show the recorded resolution

#### Scenario: The resolve dialog blocks an incomplete record
- **WHEN** a reviewer opens the resolve dialog without the fixed title, the fixed content, or an after-fix image or video
- **THEN** the dialog's submit control is unavailable and the missing required field is named

#### Scenario: A fixed report offers no transitions
- **WHEN** a reviewer opens a `FIXED` report
- **THEN** no claim or resolve control is offered, and the resolution is displayed