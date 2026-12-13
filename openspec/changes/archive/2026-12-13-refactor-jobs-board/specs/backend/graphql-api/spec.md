# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
