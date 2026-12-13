# Spec Delta

## MODIFIED Requirements

### Requirement: 1-Click Day Navigation Bar
The Jobs header SHALL show, on both the Board and the List layout, the quick-jump bar `[ Yesterday ] [ Today ] [ Tomorrow ]`, and selecting a day SHALL set the ticket day context for whichever layout is shown.

#### Scenario: Jump to tomorrow
- **WHEN** the reviewer clicks `[ Tomorrow ]`
- **THEN** both layouts show tickets whose day context is tomorrow

### Requirement: Ticket list is scoped by role
The Jobs app (Board and List layouts) SHALL show: for `EMPLOYEE`, only their own tickets; for `DEPT_HEAD`, their department's tickets; for `TECH_LEAD`, `HR_MANAGER`, and `SUPER_ADMIN`, company tickets. Both layouts SHALL offer filters (state, priority, task type, overdue, urgent, project, department, search) alongside the day context. The Board layout SHALL additionally omit the `CAN` lane (cancelled tickets are reachable through the List layout's state filter) and SHALL cap the `APP` lane by a selectable done window.

#### Scenario: Employee sees own tickets only
- **WHEN** an `EMPLOYEE` opens the Jobs app
- **THEN** only tickets assigned to that employee are shown, on the board and in the list

#### Scenario: Filter by state
- **WHEN** the reviewer filters by state `PEN`
- **THEN** the current layout shows only `PEN` tickets

#### Scenario: Cancelled tickets bypass the board
- **WHEN** a `CAN` ticket exists and the reviewer is on the Board layout
- **THEN** it is not shown in any lane, and switching to the List layout with the `CAN` state filter shows it

### Requirement: Ticket rows show state badges and lifecycle flags
Ticket rows (List) and ticket cards (Board) SHALL show the state badge in the documented color (`REQ` White, `ACT` Yellow, `PEN` Blue, `APP` Green, `REJ` Orange, `CAN` Red, `OVERDUE` Red (Warning)), priority, task type, progress percentage, assignee, department, project, and deadline, plus the applicable `ACT` secondary badge (`ACT - Urgent Processing`, `ACT - Progress Update (X%)`, `ACT - Awaiting Extension Approval`, `ACT - Awaiting Progress Verification`). No task-code column SHALL be rendered (record identifiers are not displayed; see `frontend/display-labels`). State badges SHALL show the English state name and the secondary badges SHALL read "Active — Urgent Processing", "Active — Progress Update (X%)", "Active — Awaiting Extension Approval", and "Active — Awaiting Progress Verification", with the color mapping unchanged. Board cards SHALL additionally show the assignee and a deadline chip (red when overdue) and SHALL NOT show the department column.

#### Scenario: Overdue row
- **WHEN** a ticket past its deadline with progress under 100% is listed
- **THEN** its badge shows "Overdue" in Red (Warning)

#### Scenario: Secondary badge
- **WHEN** an active ticket awaits an extension decision
- **THEN** its row shows the "Active — Awaiting Extension Approval" badge

#### Scenario: Card shows the essentials without a record identifier
- **WHEN** a ticket renders as a board card
- **THEN** the card shows title, state badge, priority, type icon, progress, assignee and deadline, and no task code

### Requirement: Ticket detail renders the lifecycle
Ticket detail SHALL show full ticket information, progress log, state-transition history, requests, and attachments, and SHALL offer the actions valid for the ticket's current state and the viewer's role: Accept Task (`REQ`→`ACT`), Log Progress (percentage + comment, on `ACT`), Complete/Submit Report (`ACT`→`PEN`), Approve (`PEN`→`APP`), Return (`PEN`→`REJ`), Report Late Submission/Explanation (`OVERDUE`→`PEN`), and Cancel Ticket (reason mandatory). On wide viewports the detail SHALL render in a docked right-side inspector panel; on narrow viewports and deep links it SHALL render as the full page. Both presentations expose the same actions and content.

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

#### Scenario: Card opens the inspector
- **WHEN** a reviewer activates a card on the Board or a row on the List on a wide viewport
- **THEN** the ticket detail opens in the inspector panel without a page navigation, and the route `/jobs/tasks/<id>` continues to render the same detail as a full page

## ADDED Requirements

### Requirement: Board layout is the default Jobs layout
The Jobs app SHALL default to a Board layout, with a persisted Board/List toggle. It SHALL render lanes for `REQ`, `ACT` (including `OVERDUE`), `PEN`, `REJ`, and `APP` in that order; the `APP` lane SHALL be bounded by a selectable 7/30/all-day done window, defaulting to 7. Lanes SHALL show an item count, scroll independently, and render empty, loading, error, and empty-filter states distinctly from an empty tracker.

#### Scenario: Toggle persists
- **WHEN** the reviewer switches to List and reloads the app
- **THEN** the List layout is shown again

#### Scenario: Done window bounds the APP lane
- **WHEN** the reviewer sets the done window to 7 days
- **THEN** the APP lane shows tickets completed within the last 7 days and a control note stating how many older done tickets are hidden

#### Scenario: Dropping filter to empty
- **WHEN** the active filters match no tickets on the Board
- **THEN** the board shows an empty-filter state with a clear-filters action

### Requirement: Drag and drop performs the guarded lifecycle action
Dropping a card onto another lane SHALL invoke the same guarded action as the matching button, with the same role rules; invalid drops snap back with an explanation and change no ticket state. Mapping: `REQ`→`ACT` accepts; `ACT`/`REJ`→`PEN` opens the completion dialog; `PEN`→`APP` approves (approvers only); `PEN`→`REJ` opens the reject dialog (comment mandatory); lane→`CAN` opens the cancel dialog (reason mandatory); `APP`/`CAN` cards are not draggable out.

#### Scenario: Assignee drags own REQ card to Active
- **WHEN** an assignee drags their own `REQ` card onto the `ACT` lane
- **THEN** the ticket is accepted and moves to `ACT`

#### Scenario: Complete opens instead of transitioning blindly
- **WHEN** an assignee drags an `ACT` card onto the `PEN` lane
- **THEN** the completion dialog opens and the ticket stays in `ACT` until the dialog is submitted

#### Scenario: Employee cannot approve by dragging
- **WHEN** an `EMPLOYEE` drops a `PEN` card onto the `APP` lane
- **THEN** the drop is refused with an explanation and the ticket stays in `PEN`

#### Scenario: Cancel requires a reason
- **WHEN** a `DEPT_HEAD` drags an `ACT` card onto the cancel zone
- **THEN** the cancel dialog opens and the ticket moves to `CAN` only if a reason is entered

### Requirement: In-lane order persists and is shared
Dropping a card within its own lane SHALL reorder it, and the new order SHALL persist server-side and be shared by every viewer of that lane. Cards entering a lane through a lifecycle transition SHALL be appended at the end of that lane. A viewer who cannot see a card SHALL NOT be able to move it.

#### Scenario: Reorder persists across reloads
- **WHEN** a reviewer drags a card to the top of the `ACT` lane and reloads the page
- **THEN** the card renders at the top of the `ACT` lane for that reviewer and for other viewers of the lane

#### Scenario: Approved ticket lands at the bottom of Done
- **WHEN** a `PEN` ticket is approved
- **THEN** it appears at the end of the `APP` lane

### Requirement: Inspector panel mirrors the full detail page
On wide viewports the selected ticket SHALL open in an inspector panel (right-hand side) with two tabs — Details and History — carrying the same actions, sections, and content as the full detail page. `Escape` or the close control SHALL dismiss the panel. The panel SHALL deep-link to `/jobs/tasks/<id>` and deep links SHALL open the full page on narrow viewports.

#### Scenario: History tab shows the ledger
- **WHEN** the reviewer opens the History tab for a ticket with one approved and one rejected request
- **THEN** the panel lists both entries oldest first, with the requester, decider, decision reason, and attachments grouped as evidence and required-fix files

#### Scenario: Deep link still works
- **WHEN** a reviewer opens `/jobs/tasks/<id>` while on a wide screen
- **THEN** the full ticket detail page is rendered

## REMOVED Requirements

### Requirement: Daily Quick-add before the 08:30 cutoff
**Reason**: The Quick-add route and screen were removed from the app; creation happens in the full create form and (after this change) directly from the Board context.
**Migration**: Use `+ Create New Ticket` (or the board's create affordance) to create tickets; the 08:30 quick-accept flow no longer exists.
