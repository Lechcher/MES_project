# Spec Delta

## ADDED Requirements

### Requirement: Board preview is a minimum-information dialog
Selecting a ticket on the Jobs board SHALL open a dialog (not a docked panel)
showing only the ticket's minimum information: title, state badge, priority,
progress percentage, assignee and deadline. The dialog SHALL offer a link to the
ticket's full detail page, and SHALL NOT render the lifecycle actions, the
summary cards, or any history table. Closing the dialog clears the selection;
the `?task=` selection parameter continues to address the same ticket.

#### Scenario: Card selection opens the dialog
- **WHEN** a reviewer activates a card on the board on a wide viewport
- **THEN** a dialog opens showing the ticket's title, state badge, priority, progress, assignee and deadline, and no lifecycle action or history table is rendered

#### Scenario: The dialog links to the full detail
- **WHEN** the reviewer follows the dialog's full-detail link
- **THEN** the ticket's full detail page is opened, where the lifecycle actions are available

#### Scenario: Actions are not offered in the dialog
- **WHEN** a `PEN` ticket's preview dialog is open and the viewer is an approver
- **THEN** no Approve or Return action is rendered in the dialog

### Requirement: Journey entry dialogs carry that stage's history
Each journey row SHALL open a dialog laid out as a bento grid of cards. The
dialog SHALL contain the entry's decision information (state, scope, title,
requester, decider, decision reason) plus the ticket's state-transition history,
requests (extension / late submission), progress log, and attachments that
belong to that entry's stage window. Evidence and required-fix attachments SHALL
be shown separately. Images, video, audio and PDF SHALL preview inline in a
popup; every other format SHALL show a lucide icon by extension, the file name
and size, and a download action, through the authenticated same-origin file
route.

#### Scenario: Open an entry's dialog
- **WHEN** a reviewer opens the dialog of a journey entry that has one approved transition, one extension request, one progress log and two attachments in its stage window
- **THEN** the dialog shows the decision block, the transition, the request, the progress log and both attachments, each in its own bento cell

#### Scenario: Attachments preview inside the dialog
- **WHEN** the reviewer clicks an image attachment inside the entry dialog
- **THEN** the image previews inline in a popup with a download fallback, and every other format shows as a file card with icon, name, size and a download action

#### Scenario: Evidence and required-fix files stay separate
- **WHEN** an approver rejected a request with a reason and a required-fix file
- **THEN** the entry dialog shows the employee's evidence files and the required-fix file separately

### Requirement: Stage windows group ticket-level history into entries
The system SHALL associate each ticket-level state transition, progress log and
request with a journey entry by stage window: rows created from the previous
entry's submission time up to this entry's submission time belong to this entry;
a window is inclusive at its start and exclusive at its end, so a row created
exactly at a submission opens the next stage's window. Rows before the first
entry's submission belong to the first entry; rows at or after the last entry's
submission belong to the last entry. Submission time is the entry's creation
time. An entry with no rows in its window SHALL show the empty state of that
section inside its dialog.

#### Scenario: A transition falls into the next stage's window
- **WHEN** a ticket has two journey entries and a state transition created between the two submissions
- **THEN** the transition appears in the second entry's dialog, not the first's

#### Scenario: Early rows fold into the first entry
- **WHEN** a progress log predates the ticket's first journey entry
- **THEN** the progress log appears in the first entry's dialog

#### Scenario: An empty window shows the section's empty state
- **WHEN** a journey entry's stage window holds no progress log
- **THEN** its dialog shows the progress-log section with its empty state

## MODIFIED Requirements

### Requirement: Ticket detail renders the lifecycle
Ticket detail SHALL show the ticket's identity: the state, priority, progress and
deadline cards, the facts row (assignee, department, project, created), the
description, and the actions valid for the ticket's current state and the
viewer's role: Accept Task (`REQ`→`ACT`), Log Progress (percentage + comment, on
`ACT`), Complete/Submit Report (`ACT`→`PEN`), Approve (`PEN`→`APP`), Return
(`PEN`→`REJ`), Report Late Submission/Explanation (`OVERDUE`→`PEN`, tagged Late
Submission), and Cancel Ticket (reason mandatory). The ticket's history — state
transitions, requests, progress log and attachments — SHALL NOT be rendered as
page sections; it SHALL be reachable through the journey list's entry dialogs
(see "Journey entry dialogs carry that stage's history").

#### Scenario: Submit report
- **WHEN** an assignee presses Complete on an `ACT` ticket
- **THEN** the ticket moves to `PEN`

#### Scenario: Approve
- **WHEN** an approver approves a `PEN` ticket
- **THEN** the ticket moves to `APP`

#### Scenario: Actions invalid for the state are hidden
- **WHEN** a `REQ` ticket is viewed
- **THEN** no Complete or Approve action is offered

#### Scenario: Complete is locked on overdue
- **WHEN** an `OVERDUE` ticket is viewed by its assignee
- **THEN** Complete is unavailable and Report Late Submission/Explanation is offered

#### Scenario: History is not stacked on the page
- **WHEN** a ticket with two journey entries is opened
- **THEN** the page shows the summary, description and lifecycle action sections, and no progress log, transition, request or attachment section appears as a page section

### Requirement: Journey list of work stages
Ticket detail SHALL render the ticket's completion requests as a journey list,
oldest to newest, as the page's single history surface. Each row SHALL show its
state badge, title, scope, requester, decider and decision reason, with that
entry's evidence and required-fix attachments, and SHALL open the entry's
bento dialog carrying the stage's state transitions, requests, progress log and
attachments.

#### Scenario: Journey order and states
- **WHEN** a reviewer opens a ticket that has one approved and one rejected request
- **THEN** the journey shows the approved entry first, each with its own state badge, and each row opens its dialog

#### Scenario: Required-fix files are grouped
- **WHEN** an approver rejected a request with a reason and a required-fix file
- **THEN** the rejected journey entry shows the employee's evidence and the required-fix file separately

### Requirement: Attachment preview and download
Attachments reachable from the ticket — the journey entry dialogs' evidence and
decision files — SHALL preview inline through the authenticated file route:
images, video, audio and PDF inline in a dialog popup, and every other format as
a file card with a lucide icon by extension, its name and size, and a download
action. Attachment URLs SHALL be same-origin `/api/mes/files/...` paths so
authorization applies to previews.

#### Scenario: Preview a video
- **WHEN** a reviewer clicks a video attachment
- **THEN** it opens in a popup with player controls and its own download fallback

#### Scenario: Preview a video inside an entry dialog
- **WHEN** a reviewer clicks a video attachment inside a journey entry dialog
- **THEN** it opens in a popup with player controls and its own download fallback

#### Scenario: Download an archive
- **WHEN** a reviewer clicks a `.zip` attachment
- **THEN** a file card is shown with its name and size and a download action