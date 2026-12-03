# Spec Delta

## ADDED Requirements

### Requirement: Violation ticket surface is role-gated and split in three parts
The Performance app SHALL offer a "Violation tickets" tab beside the existing Personal and Audit tabs. The tab SHALL be offered only to a role holding a violation-ticket permission (filing or approval) and SHALL be absent for `EMPLOYEE`. The tab SHALL present exactly three sections: creating a penalty document and submitting the penalty request, reviewing the penalty requests, and reading the penalty history.

#### Scenario: Manager sees the tab
- **WHEN** a `DEPT_HEAD`, `HR_MANAGER` or `SUPER_ADMIN` opens the Performance app
- **THEN** the "Violation tickets" tab is offered

#### Scenario: Employee does not see the tab
- **WHEN** an `EMPLOYEE` opens the Performance app
- **THEN** no violation-ticket tab is offered

#### Scenario: Three sections in order
- **WHEN** the "Violation tickets" tab renders
- **THEN** it offers "Create penalty document and submit the request", "Review penalty requests" and "Penalty history" as its three sections, the create section first

### Requirement: Filing names only the penalized employee
The filing form SHALL offer only the penalized employee — a `DEPT_HEAD`'s own department, the company-wide roles' whole directory — and SHALL create the ticket as a draft. The province/city, the reason, the consequences and the commitment SHALL NOT be collected by the system: they belong to the penalty document, which the penalized employee writes on by hand.

#### Scenario: Department Head's employee list
- **WHEN** a `DEPT_HEAD` opens the filing form
- **THEN** the employee selector lists only that department's employees

#### Scenario: Company-wide filer's employee list
- **WHEN** an `HR_MANAGER` or `SUPER_ADMIN` opens the filing form
- **THEN** the employee selector lists employees across the company

#### Scenario: The employee selector searches
- **WHEN** the filer types in the employee selector
- **THEN** the listed employees narrow to those whose name or employee code contains the typed text, and a search matching nothing says so

#### Scenario: No violation fields are collected
- **WHEN** the filing form renders
- **THEN** it offers no province, reason, consequences or commitment field, and filing needs nothing but the employee

#### Scenario: The draft is created from the employee alone
- **WHEN** the filer picks an employee and files the draft
- **THEN** the draft is created and listed, and its penalty document is ready to print

#### Scenario: Department Head's employee list
- **WHEN** a `DEPT_HEAD` opens the filing form
- **THEN** the employee selector lists only that department's employees

#### Scenario: Company-wide filer's employee list
- **WHEN** an `HR_MANAGER` or `SUPER_ADMIN` opens the filing form
- **THEN** the employee selector lists employees across the company

#### Scenario: Incomplete form
- **WHEN** the filer submits with the reason, the consequences or the commitment empty
- **THEN** the submission is refused and the missing fields are marked

#### Scenario: Submission waits for the written document's image
- **WHEN** a draft has no image of the completed penalty document attached
- **THEN** the submission of its penalty request is not offered, and the section says an image of the completed document must be attached first

#### Scenario: Submission opens once the image is attached
- **WHEN** an image of the completed penalty document has been uploaded to the draft
- **THEN** the submission of its penalty request becomes available, and the list offers a preview of the image

### Requirement: Review actions follow the approval order
On the violation list, a ticket awaiting confirmation SHALL offer Approve and Reject only to a role strictly above the issuer's role, and SHALL offer neither to the issuer. Approving SHALL ask for no further input; rejecting SHALL require a reason. After the action the list SHALL show the ticket's new state, and an approved ticket SHALL state that the performance deduction and the bonus-forfeited month were applied.

#### Scenario: HR approves a Department Head's ticket
- **WHEN** an `HR_MANAGER` approves a pending ticket filed by a `DEPT_HEAD`
- **THEN** the ticket shows as confirmed and lists its applied performance effect

#### Scenario: Issuer cannot approve their own ticket
- **WHEN** the issuer of a pending ticket opens the list
- **THEN** no Approve or Reject action is offered on that ticket

#### Scenario: Rejection requires a reason
- **WHEN** an eligible approver rejects a ticket without a reason
- **THEN** the rejection is refused until a reason is given

### Requirement: Penalty history lists the decided tickets
The history section SHALL list the tickets that reached a final state, newest first, with each ticket's state, employee, reason, dates, decision and decision reason. The history SHALL be read-only: no review action SHALL be offered there, and the print of the ticket's penalty document SHALL remain available.

#### Scenario: Decided tickets are listed
- **WHEN** the history section renders for a viewer whose scope contains confirmed and rejected tickets
- **THEN** both are listed newest first, each with its decision and, for a rejection, its reason

#### Scenario: History offers no decision
- **WHEN** a ticket in the history is shown to a role that could decide it were it pending
- **THEN** no Approve or Reject action is offered on that ticket

#### Scenario: Printing stays available
- **WHEN** a viewer with access to a decided ticket opens it in the history
- **THEN** the print action for its penalty document is available

### Requirement: Penalty document print and hand-written upload
A violation ticket SHALL offer a print action that downloads the A4 penalty document in English, headed by the Socialist Republic of Vietnam and its national motto, naming the ticket's number and creation date and both parties with their codes, and leaving the written fields blank with a signature line per party. The ticket SHALL accept an upload of an image of the completed document and SHALL show its preview.

#### Scenario: Print the penalty document
- **WHEN** a viewer with access to the ticket prints it
- **THEN** the downloaded A4 document names the state, its motto, the ticket number, the creation date, both parties' names and codes, and prints a blank line each for the province/city, the reason, the consequences, the commitment and the two signatures

#### Scenario: Upload the written document's image
- **WHEN** the issuer uploads an image of the completed penalty document to the ticket
- **THEN** the ticket records the attachment and the list offers its preview

#### Scenario: Preview the written document
- **WHEN** a viewer opens the preview of a ticket's attached image
- **THEN** the image is shown at a readable size inside a dialog, with its download action beside it

#### Scenario: Print is offered where the ticket is visible
- **WHEN** a `DEPT_HEAD` opens a ticket they filed
- **THEN** the print action is available on that ticket