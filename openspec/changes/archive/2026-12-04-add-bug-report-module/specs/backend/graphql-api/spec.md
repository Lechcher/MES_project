# Spec Delta

## ADDED Requirements

### Requirement: Bug report operations
The versioned endpoint SHALL expose the bug-report operations — filing a report, reading the caller's own reports, reading every report for reviewers, reading one report's detail, claiming one, and resolving one — beside the existing operations, with listings following the shared connection and pagination convention and writes reporting the documented failure codes.

#### Scenario: File a bug report
- **WHEN** an authorized caller files a report with a title, a location, and evidence images
- **THEN** the API returns the created report in `OPEN`, attributed to the caller

#### Scenario: A reviewer reads every report
- **WHEN** a reviewer lists all reports with a limit
- **THEN** the response carries the requested page of reports, newest first, with the total count and the next-page state

### Requirement: Bug report reads are scoped to the caller
Own-report reads SHALL return only the calling viewer's reports, and a read naming a report outside the caller's scope SHALL fail with a not-found error that does not disclose the report.

#### Scenario: Own reports are scoped to the caller
- **WHEN** a caller lists their own reports
- **THEN** only that caller's reports are returned, and another caller's reports never appear

#### Scenario: A foreign report is not disclosed
- **WHEN** a caller reads a report they may not see by its identifier
- **THEN** the read fails with a not-found error and the report's data is not returned

### Requirement: Bug report review operations are reviewer-only
The all-reports read and the claim and resolve mutations SHALL be denied with `FORBIDDEN` for callers without review permissions.

#### Scenario: An employee reads all reports
- **WHEN** an `EMPLOYEE` calls the all-reports operation directly
- **THEN** the operation is denied with `FORBIDDEN` and no report data is returned

#### Scenario: An employee resolves a report
- **WHEN** an `EMPLOYEE` calls the resolve mutation directly
- **THEN** the mutation is denied with `FORBIDDEN` and the report is unchanged

### Requirement: Bug report write failures report stable codes
The claim and resolve mutations SHALL report `STATE_TRANSITION_INVALID` for a transition the report's state does not allow and a validation error when the fix record is incomplete.

#### Scenario: Resolve without a complete fix record
- **WHEN** a reviewer resolves a report without the fixed title, the fixed content, or an after-fix image
- **THEN** the mutation fails with a validation error and the report keeps its state

#### Scenario: Claim an already-claimed report
- **WHEN** a reviewer claims a report already `IN_PROGRESS` or `FIXED`
- **THEN** the mutation fails with `STATE_TRANSITION_INVALID` and the report is unchanged