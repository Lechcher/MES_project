# backend/graphql-api Specification

## Purpose

Provides the versioned GraphQL boundary through which authenticated clients use the MES modules and shared services. The API exposes the documented domain operations, consistent pagination, and machine-readable failures.

## Requirements

### Requirement: Versioned GraphQL transport
The system SHALL expose the MES GraphQL contract at `POST /api/v1/graphql` using JSON request and response envelopes and GraphQL partial-result semantics. Introspection SHALL be available to development and test clients and SHALL be rejected in production for every caller — authenticated or not — without affecting ordinary operations.

#### Scenario: Execute a query with variables
- **WHEN** a client posts a valid GraphQL document and variables to the endpoint
- **THEN** the response contains the requested data in the documented JSON envelope

#### Scenario: Return partial data with field errors
- **WHEN** one field in an otherwise executable operation fails
- **THEN** the response contains any successful data and a corresponding `errors` entry

#### Scenario: Production introspection is rejected
- **WHEN** any caller submits an introspection-only document to the production endpoint
- **THEN** validation rejects it before execution while non-introspection operations continue to work

#### Scenario: Authenticated production introspection is rejected
- **WHEN** a caller holding a valid session submits `__schema` or `__type` to the production endpoint
- **THEN** validation rejects the document before execution and ordinary operations by the same session continue to work

#### Scenario: Development introspection remains available
- **WHEN** a development or test client submits an introspection document to a non-production endpoint
- **THEN** the schema is returned as before, for tooling and code generation

### Requirement: Authenticated API sessions
The system SHALL provide `login`, `logout`, `viewer`, password reset, password change, and self-service email change operations — a request naming the new address and a confirmation applying it — and SHALL require a valid unexpired session for protected operations. The `login` operation SHALL accept either an email address or a user code as the identifier — exactly one of the two — and SHALL report an unknown identifier with the same `UNAUTHENTICATED` failure a wrong password produces.

#### Scenario: Login and use a session
- **WHEN** a user submits valid credentials and uses the returned session token on a later request
- **THEN** the API returns the authenticated viewer and permits authorized operations

#### Scenario: Login by user code
- **WHEN** a user submits a valid user code with their password
- **THEN** the API returns the authenticated viewer and session, exactly as an email login does

#### Scenario: Login with both identifiers
- **WHEN** a login input carries both an email and a user code
- **THEN** the API rejects the input with `VALIDATION_FAILED`

#### Scenario: Reject an expired session
- **WHEN** a protected operation is called without a valid session
- **THEN** the API returns an `UNAUTHENTICATED` error

#### Scenario: Email change requires a session
- **WHEN** a self-service email-change request is called without a valid unexpired session
- **THEN** the request is rejected and the account's email does not change

#### Scenario: Confirmation is token-bound
- **WHEN** a valid confirmation token is presented without a session
- **THEN** the change is applied only to the account that requested it

### Requirement: Documented app operations
The system SHALL expose the documented queries and mutations for Jobs, Planning, Performance, Settings & IAM, and Audit Log, including the shared ticket-state and leave-code registries. User creation SHALL accept no user code and assign one automatically, and audit log queries SHALL return readable labels — `FullName (userCode)` — wherever an entry references a user by identifier. The Jobs surface SHALL additionally expose the completion-request read and mutation operations, and a task SHALL expose its journey of completion requests and its planned stage count, and the Jobs surface SHALL expose the board-ordering mutation `moveTaskBoardPosition` and the `stateIn` filter and `BOARD_POSITION_ASC` ordering. The API SHALL additionally expose the Telegram-account operations — reading the viewer's linked accounts, linking (upserting) one with its session material and stable slot, and removing one — on the same versioned endpoint, with every operation scoped to the authenticated viewer and session material never appearing in error messages or logs.

#### Scenario: Read and mutate a task
- **WHEN** an authorized client queries tasks and accepts a task in `REQ`
- **THEN** the API returns task data and the task transitions to `ACT`

#### Scenario: Register leave
- **WHEN** an authenticated client registers a valid leave request
- **THEN** the API returns the created request in `PENDING`

#### Scenario: Submit a completion request
- **WHEN** an authenticated assignee submits a `FULL_JOB` completion request for an `ACT` ticket
- **THEN** the API returns the created request in `PEN` and the ticket in `PEN`

#### Scenario: Create a user without a code
- **WHEN** an authorized admin creates a user without supplying a user code
- **THEN** the user is created with the next free code in the `V0000000`–`V9999999` range

#### Scenario: Read the audit stream
- **WHEN** an authorized technical role queries audit events
- **THEN** the API returns the filtered activity data with user references rendered as readable labels

#### Scenario: Exhausted code range fails explicitly
- **WHEN** every code in the `V0000000`–`V9999999` range is already taken and a user is created
- **THEN** the API reports a `CONFLICT` failure and creates no user

#### Scenario: Read the viewer's Telegram accounts
- **WHEN** an authenticated viewer queries their linked Telegram accounts
- **THEN** the API returns exactly that viewer's accounts — profile information, the stable slot, and the session material needed to restore them — and no other viewer's accounts

#### Scenario: Link a Telegram account twice
- **WHEN** a viewer links a Telegram account they already have linked
- **THEN** the API updates the viewer's existing record for that Telegram identity — including its session material and slot — instead of creating a second one

#### Scenario: Remove a Telegram account
- **WHEN** a viewer removes one of their linked Telegram accounts
- **THEN** the API deletes that viewer's record for that Telegram identity and leaves the viewer's other accounts unchanged

#### Scenario: Telegram account operations stay viewer-scoped
- **WHEN** one authenticated viewer attempts to read or remove another viewer's Telegram account
- **THEN** the API refuses with the same failure shape an out-of-scope resource produces, revealing nothing about the other viewer's accounts

### Requirement: Performance period selection inputs
The Performance operations SHALL take a period selection expressed as a list of months rather than a single month, and the audit levels' filter SHALL name the months it selects. The personal dashboard SHALL report the selected months, the total for each of them, and one aggregate over them.

#### Scenario: Audit filter names several months
- **WHEN** an authorized client queries an audit level with a filter naming three months
- **THEN** the response carries the authorized rows of those three months

#### Scenario: Audit filter names one month
- **WHEN** an authorized client queries an audit level with a filter naming a single month
- **THEN** the response carries that month's authorized rows

#### Scenario: Personal dashboard reports the selected period
- **WHEN** a client requests the personal dashboard for three months
- **THEN** the response reports the three selected months, each month's total KPI score, and one aggregate over them

#### Scenario: Aggregate totals sum the selected months
- **WHEN** the personal dashboard aggregates several months
- **THEN** its total KPI score and its task, on-time, overdue, returned, extension, unapproved-leave, and perfect-attendance counters are the sums of the months that reported a summary

#### Scenario: Aggregate rate averages the reporting months
- **WHEN** the personal dashboard aggregates several months and only some of them report an attendance rate
- **THEN** the reported attendance rate is the mean of the months that reported one

#### Scenario: Empty selection is rejected
- **WHEN** a client requests a Performance operation with an empty month list
- **THEN** the operation fails with a validation error and returns no data

### Requirement: List pagination and filtering
The system SHALL return list results as `nodes` and `pageInfo` connections with offset, limit, total count, and next-page state, SHALL apply supplied filter fields together, and SHALL bound every list read: a default page size applies when no limit is supplied and a maximum page size caps any client-requested limit rather than returning an unbounded row set.

#### Scenario: Paginate a task list
- **WHEN** a paginated list query runs with an offset and limit
- **THEN** the response carries the requested page of `nodes`, the total count, and the next-page state

#### Scenario: Unbounded limit is capped
- **WHEN** a list query requests no limit, or a limit above the maximum
- **THEN** the read uses the default or the maximum page size rather than returning every matching row in one response

### Requirement: Stable API errors
The system SHALL return stable machine-readable error codes for authentication, authorization, missing or out-of-scope resources, validation, conflicts, invalid state transitions, business-rule violations, rate limits, and unexpected failures. Expected domain failures MAY expose their safe message; unexpected failures SHALL expose only a static message and correlation identifier.

#### Scenario: Reject an invalid transition
- **WHEN** a client requests a transition that is not valid for the task's current state
- **THEN** the mutation fails with `STATE_TRANSITION_INVALID` and does not report a successful transition

#### Scenario: Deny a forbidden operation
- **WHEN** an authenticated caller lacks the required role or data scope
- **THEN** the API returns `FORBIDDEN` without disclosing out-of-scope records

#### Scenario: Unexpected database failure
- **WHEN** a resolver raises an unexpected database, filesystem, or driver error
- **THEN** the API returns `INTERNAL` with a static message and correlation identifier, while SQL, paths, secrets, and driver detail appear only in access-controlled server logs

### Requirement: Completion request contract shape
The API SHALL expose completion requests as `TaskCompletionRequest` values carrying the ticket, requester, scope (`MILESTONE` or `FULL_JOB`), title, description, declared progress, planned stage count, state in `PEN`/`APP`/`REJ`, reviewer, review comment, review time, employee evidence attachments, and decision attachments.

#### Scenario: Read a journey with evidence
- **WHEN** an authorized client queries a task's journey
- **THEN** each entry returns its state, requester, reviewer and its evidence and decision attachments

#### Scenario: Rejected entry carries its decision
- **WHEN** a client reads a rejected completion request
- **THEN** the entry reports the reviewer, the review comment, and the decision attachments

### Requirement: Completion request operations
The API SHALL expose `submitTaskCompletionRequest` to every in-scope role and `reviewTaskCompletionRequest` to `SUPER_ADMIN`, `TECH_LEAD`, `HR_MANAGER`, and `DEPT_HEAD`, using the documented input shapes. Submitting an empty title SHALL fail with `VALIDATION_FAILED`, submitting from an invalid state SHALL fail with `STATE_TRANSITION_INVALID`, reviewing by a non-approver SHALL fail with `FORBIDDEN`, and rejecting without a review comment SHALL fail.

#### Scenario: Deny a second pending request
- **WHEN** an assignee submits a completion request while a prior request for the same ticket is still `PEN`
- **THEN** the mutation fails with `STATE_TRANSITION_INVALID` and the prior request is unchanged

#### Scenario: Reject requires a comment
- **WHEN** an approver rejects a completion request without a review comment
- **THEN** the mutation fails and the entry stays `PEN`

#### Scenario: Employee cannot review
- **WHEN** an `EMPLOYEE` calls `reviewTaskCompletionRequest`
- **THEN** the API returns `FORBIDDEN` and no decision is recorded

### Requirement: Multi-day progress is reported from the stage ledger
The documented Jobs contract SHALL describe multi-day progress as derived from the approved stage ledger — the ratio of approved `MILESTONE` entries to the ticket's planned stage count, or the entry's declared progress when no plan is set — and SHALL document that approving a `MILESTONE` request does not complete the ticket and that no completion requires 100% progress.

#### Scenario: Milestone approval leaves the ticket open
- **WHEN** an approver approves a milestone request
- **THEN** the returned ticket is still `PEN` and its reported percentage follows the stage ledger

#### Scenario: Full job approval completes any ticket
- **WHEN** an approver approves a `FULL_JOB` request for a ticket below 100% progress
- **THEN** the returned ticket is `APP`

### Requirement: Bounded and batched query execution
The system SHALL resolve an object's nested relation collections with a bounded number of queries per response rather than one query per parent row, and SHALL NOT re-query data already loaded for the same request. A list page that includes nested collections SHALL issue a query count that stays proportional to the number of relations on the page, not to the product of rows and relations.

#### Scenario: A task page loads its collections once per relation
- **WHEN** a paginated task list is read with its progress logs, state transitions, requests, completion journey and attachments
- **THEN** each relation is loaded for the whole page in a bounded batch (for example one `IN (…)` query per relation) instead of one query per task, so the query count does not multiply by the page size

#### Scenario: Redundant selects are removed
- **WHEN** a task's derived badges are read
- **THEN** the resolver reuses the task row and request data already loaded for the request rather than issuing a fresh task select and a fresh request select

#### Scenario: Performance reads stay cheap
- **WHEN** a personal KPI dashboard or monthly summary set is read for the selected months
- **THEN** the read does not recompute or re-query the same derived rows more than once per request, and repeated derivations reuse the per-request cache

### Requirement: Schedule read operation
The API SHALL expose `scheduledTasks(input: { departmentId, fromDate, toDate, state })` returning, in the caller's scope, every non-deleted task whose start-to-end interval overlaps the range, with its assignee and department.

#### Scenario: Overlapping tasks returned
- **WHEN** a task runs 30 Oct to 3 Nov and the range is 1 to 7 Nov
- **THEN** the task is returned

#### Scenario: Deleted tasks excluded
- **WHEN** a task was deleted
- **THEN** `scheduledTasks` does not return it

### Requirement: Edit, delete, and duplicate tasks
The API SHALL expose `updateTask` (title, description, taskType, priority, assignee, department, start, end, isUrgentHourly), `deleteTask` (soft delete), and `duplicateTask` (new `REQ` copy, optional new assignee and start). Each SHALL record a state transition or audit event and publish a `tickets` live change.

#### Scenario: Update dates
- **WHEN** an authorized caller updates a task's start and end
- **THEN** the task returns with the new dates and other fields unchanged

#### Scenario: End before start rejected
- **WHEN** `updateTask` receives an end earlier than the start
- **THEN** the API returns a `BAD_USER_INPUT` error and the task is unchanged

#### Scenario: Duplicate
- **WHEN** an authorized caller duplicates a task
- **THEN** a new task with a new `taskCode`, state `REQ`, and 0% progress is returned

### Requirement: Task import operations
The API SHALL expose `previewTaskImport(file)` that parses CSV or XLSX and returns each row with its parsed values and validation errors without writing, and `commitTaskImport(file)` that creates all rows in one transaction only if every row is valid.

#### Scenario: Invalid row blocks commit
- **WHEN** `commitTaskImport` receives a file with one invalid row
- **THEN** no task is created and the API returns `BAD_USER_INPUT` with the row errors

#### Scenario: Unsupported file
- **WHEN** a file that is neither CSV nor XLSX is uploaded
- **THEN** the API returns `BAD_USER_INPUT`

### Requirement: Violation ticket operations
The versioned endpoint SHALL expose the violation-ticket operations — reading the caller's authorized tickets, filing one, confirming one, rejecting one, and printing its penalty document — beside the existing Performance operations. Reads SHALL be scoped by the caller's role, writes SHALL report the documented failure codes, and the print operation SHALL return the generated A4 document as a downloadable artifact like the other print operations.

#### Scenario: File a violation ticket
- **WHEN** an authorized caller files a violation ticket with the employee, province/city, reason, consequences and commitment
- **THEN** the API returns the created ticket in `REQ`, attributed to the caller — or in `APP` when the caller is a `SUPER_ADMIN`

#### Scenario: Confirm a ticket from a lower role
- **WHEN** an `HR_MANAGER` confirms a `DEPT_HEAD`'s ticket in `REQ`
- **THEN** the API returns the ticket in `APP` with the confirming user and time recorded

#### Scenario: Confirm a ticket from an equal or higher role
- **WHEN** a `DEPT_HEAD` attempts to confirm a ticket filed by an `HR_MANAGER`
- **THEN** the operation is denied with `FORBIDDEN` and the ticket stays in `REQ`

#### Scenario: Print the penalty document
- **WHEN** an authorized caller prints a violation ticket
- **THEN** the API returns the generated A4 penalty document as a downloadable artifact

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

### Requirement: RBAC management operations
The Settings & IAM surface SHALL expose — on the same versioned endpoint — operations to list roles with their permissions and member counts, create a custom role, update its name, description, data scope, and permissions, delete a custom role, and read and set a user's per-user grants and denies. Every one of these operations SHALL be denied with `FORBIDDEN` for callers without the RBAC-manage permission.

#### Scenario: An authorized administrator manages roles
- **WHEN** a `SUPER_ADMIN` creates a custom role, grants it permissions, and reads a user's effective permissions
- **THEN** the operations succeed, the changes take effect for the affected accounts without a deployment, and audit entries are recorded

#### Scenario: An unauthorized caller is denied
- **WHEN** an `HR_MANAGER` calls a role-management or user-override operation
- **THEN** the operation is denied with `FORBIDDEN` and no change is made

### Requirement: Role and override changes are validated, audited, and published
A role or override change SHALL fail with `VALIDATION_FAILED` for an unknown permission code, SHALL refuse deleting a system role or a custom role that is a user's sole role, and SHALL record a system audit entry and publish a live change on every applied change.

#### Scenario: An unknown permission code is rejected
- **WHEN** a role update names a permission code that does not exist in the catalog
- **THEN** the operation fails with `VALIDATION_FAILED` and the role's permissions are unchanged

#### Scenario: A protected role deletion is refused
- **WHEN** an administrator attempts to delete a system role, or a custom role that is a user's sole role
- **THEN** the operation is refused and the role and its members' access are unchanged

### Requirement: The viewer exposes effective permissions
The viewer read SHALL return the caller's effective permission codes alongside their roles, computed by the same rule the server enforces — role grants plus per-user grants minus per-user denies — so clients gate rendering by the same data the server decides with.

#### Scenario: The viewer's set matches enforcement
- **WHEN** a viewer whose set was changed by a matrix edit or an override reads their own viewer record
- **THEN** the returned permission codes are exactly the set the server enforces for that viewer's next request

### Requirement: Notification read operations
The versioned API SHALL expose an operation listing the calling viewer's inbox items with pagination and an unread-only filter, and an operation returning the calling viewer's unread count, both authorized for any authenticated viewer and scoped to that viewer on the server, with the API's standard stable errors.

#### Scenario: A viewer lists their items
- **WHEN** an authenticated viewer requests their inbox items with the unread-only filter and a page size
- **THEN** exactly that viewer's unread items are returned in newest-first order, page by page, with no other viewer's items

#### Scenario: The count is the viewer's own
- **WHEN** an authenticated viewer requests their unread count
- **THEN** the returned number counts that viewer's unread items only

#### Scenario: An unauthenticated caller is refused
- **WHEN** a caller without a session requests the inbox listing or the unread count
- **THEN** the operation is refused with the API's standard authentication error and no notification data is returned

### Requirement: Notification read-state operations
The API SHALL expose operations marking one of the calling viewer's items read and marking all of the calling viewer's unread items read, both idempotent. An operation naming an item that does not exist or belongs to another viewer SHALL fail with the API's standard not-found error without revealing whether the item exists.

#### Scenario: Marking one item read
- **WHEN** a viewer marks one of their unread items read
- **THEN** that item becomes read and the viewer's unread count decreases by one

#### Scenario: Marking all read
- **WHEN** a viewer marks all their items read
- **THEN** the viewer's unread items become read and their unread count becomes zero

#### Scenario: A foreign or unknown item fails neutrally
- **WHEN** a viewer marks read an item that is unknown or belongs to another viewer
- **THEN** the operation fails with the standard not-found error, no item changes, and the response does not reveal the item's existence

### Requirement: Multi-assignee task creation fans out atomically
`createTask` SHALL accept `assignedToIds: [ID!]!` and create one `REQ` ticket per listed assignee in a single transaction, copying title, description, project, department, type, priority and dates. Any invalid assignee fails the whole call; nothing is persisted. Single-assignee calls behave as before. The response carries the first-created ticket.

#### Scenario: Create for several assignees
- **WHEN** a `TECH_LEAD` submits `createTask` with three assignee ids in their department
- **THEN** three `REQ` tickets are created, one per assignee, sharing the submitted title, description, project, department, type, priority and dates, and the response carries the first-created ticket

#### Scenario: One invalid assignee fails the batch
- **WHEN** a `createTask` call lists one valid assignee and one assignee outside the actor's department scope
- **THEN** the call fails with a `FORBIDDEN` error and no ticket is created

#### Scenario: Empty assignee list is rejected
- **WHEN** a `createTask` call carries an empty `assignedToIds` list
- **THEN** the call fails with `VALIDATION_FAILED` and no ticket is created

### Requirement: Tasks can be queried by lane and in board order
The `TaskFilter` input SHALL accept `stateIn: [TicketStateCode!]` restricting results to the given states (in addition to the existing single `state` filter), and the `TaskOrderBy` enum SHALL include `BOARD_POSITION_ASC`, which orders by the persisted board position, breaking ties by `createdAt` and then `id`. The `tasks` query combining `stateIn` with `BOARD_POSITION_ASC` SHALL return each lane's cards in their shared persisted order.

#### Scenario: Fetch board lanes
- **WHEN** a client queries `tasks` with `stateIn: [REQ, ACT, PEN, REJ, APP]` and `orderBy: BOARD_POSITION_ASC`
- **THEN** the response contains exactly those states, ordered by board position

#### Scenario: Reordering is reflected in the next read
- **WHEN** a card is moved within the `ACT` lane via `moveTaskBoardPosition` and a client re-queries with `stateIn` and `BOARD_POSITION_ASC`
- **THEN** the returned order reflects the new position

### Requirement: Board position can be set within a lane
The API SHALL expose `moveTaskBoardPosition(taskId: ID!, beforeTaskId: ID, afterTaskId: ID): Task!`. It SHALL place the task between the two neighbours (or at the start or end when a neighbour is omitted) within the task's own lane, rejecting neighbours from a different state, rejecting non-existent ids, and applying the same read-scope rules as the task query. The position SHALL persist and be returned on subsequent reads. No lifecycle transition is performed by this mutation.

#### Scenario: Reorder between two neighbours
- **WHEN** a viewer moves a card between two cards already in the lane
- **THEN** the task's board position is recomputed to lie between the neighbours and the new order is returned on the next query

#### Scenario: Cross-lane neighbour is rejected
- **WHEN** a caller passes a `beforeTaskId` that belongs to a different lane than the task
- **THEN** the mutation fails with `VALIDATION_FAILED` and no position changes

#### Scenario: Reorder does not transition the ticket
- **WHEN** `moveTaskBoardPosition` is called on an `ACT` ticket
- **THEN** the ticket remains in `ACT` and no transition is recorded

### Requirement: GraphQL documents have bounded execution cost
The system SHALL reject documents exceeding configured depth, node, alias, or complexity budgets before resolver execution and SHALL apply the shared maximum page size to every list operation.

#### Scenario: Excessively deep operation
- **WHEN** a document nests relations beyond the configured depth budget
- **THEN** validation rejects it and no domain resolver executes

#### Scenario: Alias-amplified operation
- **WHEN** a document uses aliases or repeated fields to exceed the complexity budget
- **THEN** validation rejects it before the corresponding database work occurs

#### Scenario: Previously unbounded list is capped
- **WHEN** a users, audit-log, or notifications list omits its limit or requests more than the maximum
- **THEN** the default or maximum page size is applied as it is for other connections

### Requirement: Error telemetry redacts authentication material
Backend and frontend error reporting SHALL exclude raw request headers, cookies, authorization values, session tokens, and credential fields from event payloads, contexts, scopes, breadcrumbs, and extras, including nested request contexts.

#### Scenario: Request with bearer token fails
- **WHEN** an error event is captured for a request carrying an authorization header and session cookie
- **THEN** the outgoing event contains only approved request metadata and no header or token value in any event location

#### Scenario: Existing scrubber misses a nested location
- **WHEN** request metadata is attached through scope context rather than the top-level request object
- **THEN** the same redaction policy is applied before the event leaves the process

### Requirement: User creation requires a department
The create-user operation SHALL require a department identifier and SHALL fail with `VALIDATION_FAILED` when it is missing, null, or names a department that does not exist, creating no account, no credential, and no audit entry in that case.

#### Scenario: A create without a department is rejected
- **WHEN** a caller invokes the create-user operation without a department identifier
- **THEN** the operation fails with `VALIDATION_FAILED` and no user row, credential, or audit entry is written

#### Scenario: An unknown department is rejected
- **WHEN** a caller invokes the create-user operation naming a department that does not exist
- **THEN** the operation fails with `VALIDATION_FAILED` and no account is created

#### Scenario: A valid department creates the account
- **WHEN** a caller creates a user naming an existing department
- **THEN** the account is created carrying that department and an audit entry records the creation

### Requirement: User edits cannot strip an account's department
The update-user operation SHALL reject an explicit null department and SHALL reject an unknown department with `VALIDATION_FAILED`, leaving the account unchanged in both cases; an update that omits the department field SHALL keep the account's current department.

#### Scenario: Clearing the department is refused
- **WHEN** a caller invokes the update-user operation with the department field explicitly null
- **THEN** the operation fails with `VALIDATION_FAILED` and the account's department is unchanged

#### Scenario: An unknown department is refused on update
- **WHEN** a caller invokes the update-user operation naming a department that does not exist
- **THEN** the operation fails with `VALIDATION_FAILED` and the account's department is unchanged

#### Scenario: An omitted department field leaves it unchanged
- **WHEN** an update changes only the account's name and carries no department field
- **THEN** the update succeeds and the account keeps its existing department

### Requirement: Declared operations execute from their declared root

The versioned endpoint SHALL execute every operation declared in the contract from the root type that declares it, and SHALL return each declared connection with its `pageInfo` and any aggregate (such as `totalCount`) that the underlying read provides.

#### Scenario: Customer board query returns its page

- **WHEN** a permitted viewer reads the store customer board from a connected store
- **THEN** the response returns the customer nodes and a `pageInfo` object instead of a null root or an internal error

#### Scenario: Customer profile read is answered

- **WHEN** a permitted viewer reads one store customer by id
- **THEN** the declared profile record is returned rather than `null`

#### Scenario: Segment member total is preserved

- **WHEN** a permitted viewer reads a segment's members and the store reports a member total
- **THEN** the connection returns that `totalCount` alongside its `nodes` and `pageInfo`

#### Scenario: Every declared operation is wired to its root

- **WHEN** the executable schema is assembled
- **THEN** every query field resolves under the query root and every mutation field resolves under the mutation root, and no field is answered only by the opposite root

### Requirement: Specification validation runs with the endpoint's own rules

The endpoint SHALL validate every document against the GraphQL specification's rules as well as its own extra rules before resolving any field, SHALL report a rejected document as a `VALIDATION_FAILED` error, and SHALL still deny introspection when running in production. In production, validation errors SHALL NOT suggest field, type, or argument names.

#### Scenario: Unknown field is rejected before execution

- **WHEN** a request selects a field the schema does not declare
- **THEN** the response carries a `VALIDATION_FAILED` error and no data, and no resolver runs

#### Scenario: Unknown argument is rejected before execution

- **WHEN** a request passes an argument the selected field does not declare
- **THEN** the response carries a `VALIDATION_FAILED` error and no data

#### Scenario: Production still denies introspection

- **WHEN** a production deployment receives an introspection field
- **THEN** the document is rejected with `VALIDATION_FAILED`

#### Scenario: Production validation errors name no candidates

- **WHEN** a production request selects a misspelled field name
- **THEN** the `VALIDATION_FAILED` error does not suggest the correct field name, while a development request may include the suggestion

### Requirement: Direct backend responses resist content sniffing
Every response served directly by the backend SHALL include `X-Content-Type-Options: nosniff`, so a backend port exposed without the frontend proxy or reverse proxy still prevents MIME sniffing beyond the declared content type.

#### Scenario: Direct backend JSON response
- **WHEN** a client requests a JSON response directly from the backend port
- **THEN** the response includes `X-Content-Type-Options: nosniff`

#### Scenario: No framework banner from the backend
- **WHEN** a client requests any backend response directly
- **THEN** the response carries no `X-Powered-By` header identifying the framework
