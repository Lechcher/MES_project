# backend/persistence Specification

## Purpose

Keeps the MES's identity, organization, operational records, settings, and history available across requests and application restarts. It defines durable system behavior independent of the storage implementation.

## Requirements

### Requirement: Durable MES records
The system SHALL persist users, organization units, roles, permissions, projects, tasks, task completion requests and their attachments, workflow history, attendance, leave, overtime, KPI records, settings, notifications, and audit events. The system SHALL also persist each viewer's linked Telegram accounts — one record per viewer and Telegram identity — with the Telegram profile information, the masked phone number, the stable embedded-client slot, and the encrypted session material, cascading from the owning viewer.

#### Scenario: Records survive restart
- **WHEN** a user creates a task and the service restarts successfully
- **THEN** the task and its recorded state remain available afterward

#### Scenario: Read committed leave balance
- **WHEN** a leave request or approved overtime changes a tracked balance
- **THEN** subsequent balance reads reflect the committed ledger entries

#### Scenario: Completion requests survive restart
- **WHEN** an assignee submits a completion request and the service restarts successfully
- **THEN** the request, its state, and its attachments remain available afterward

#### Scenario: Linked Telegram account survives restart
- **WHEN** a viewer links a Telegram account and the service restarts successfully
- **THEN** the viewer's account record remains available — its stable slot and encrypted session restorable to that viewer only — with no second record for the same viewer and Telegram identity permitted

#### Scenario: Deleting the owner removes the record's meaning
- **WHEN** a viewer whose Telegram accounts are linked is removed
- **THEN** their Telegram account records go with them and no orphaned session material remains restorable

### Requirement: Consistent workflow updates
The system SHALL commit each state-changing operation and its required related records together, or leave all affected records unchanged if the operation fails.

#### Scenario: Record task transition history
- **WHEN** an authorized user accepts a `REQ` task
- **THEN** the task becomes `ACT` and its actor-attributed transition is persisted as one consistent change

#### Scenario: Roll back invalid business mutation
- **WHEN** a leave or task mutation fails validation or violates a business rule
- **THEN** no partial domain or history records are committed

### Requirement: Repeatable development seed data
The system SHALL provide deterministic local development and test data covering each ticket state, task type, and role, a populated multi-user organization spread across departments and divisions, current-month calendar attendance coverage, and documented leave, overtime, performance, workflow-history and audit examples without replacing production records.

#### Scenario: Seed a local test database
- **WHEN** the development seed is applied to a clean database
- **THEN** the documented role and workflow scenarios can be exercised consistently

#### Scenario: Each department holds multiple staff
- **WHEN** the development seed is applied
- **THEN** every seeded department and division contains multiple active staff accounts so department-scoped calendar, task, leave and performance views are populated rather than single-row

#### Scenario: Current-month calendar coverage
- **WHEN** a manager reads the matrix calendar for the current month
- **THEN** each seeded user's row shows attendance for the month's working days, including present days, occasional late and early-leave badges, approved leave days, and at least one penalty (`UAL`/`USL`) case

#### Scenario: Multi-week task coverage
- **WHEN** the development seed is applied
- **THEN** seeded tickets span days before, on, and after today across every ticket state, task type, and priority, including multi-day bars that cross week boundaries, and each ticket carries its state-transition history

#### Scenario: Seeded workflow records accompany tickets
- **WHEN** a seeded ticket with reported progress is read
- **THEN** its progress logs, state transitions, `EXTENSION` and `LATE_EXPLANATION` requests, and completion requests in each decision state (`PEN`, `APP`, `REJ`) are available

#### Scenario: Leave and overtime ledgers are populated
- **WHEN** leave balances, leave requests, or overtime records are read after seeding
- **THEN** accrual, usage, and adjustment ledger entries exist alongside leave requests in each status (approved, pending, rejected) and both pending and approved overtime records

#### Scenario: Performance dashboards are populated
- **WHEN** a KPI dashboard, leaderboard, or monthly summary is read after seeding
- **THEN** KPI score events exist for multiple users spanning more than one month, with both bonus and penalty events, and each user's monthly summary reflects the recomputed totals

#### Scenario: Audit rows are populated
- **WHEN** the audit log module is read after seeding
- **THEN** system audit events exist covering more than one module and resource type

### Requirement: Consistent migration set

The system SHALL apply its PostgreSQL schema through a versioned migration set whose journal and files agree: every journal entry names an existing migration file, every migration file is named by exactly one journal entry, entry tags are unique, and journal timestamps strictly increase in entry order. Applying the set to a database that has already applied it SHALL execute no statement and SHALL NOT fail.

#### Scenario: Fresh database receives the whole set
- **WHEN** migrations are applied to a database with no recorded migrations
- **THEN** every journal entry's statements execute in journal order and each applied migration is recorded in the migrations table

#### Scenario: Re-applying the set is a no-op
- **WHEN** the same migration set is applied again to a database that already recorded it
- **THEN** no statement executes, no error is raised, and the resulting schema is unchanged

#### Scenario: A journal entry without its file fails fast
- **WHEN** a journal entry names a migration file that does not exist in the migrations folder
- **THEN** application fails with an actionable error before any statement of the set executes

#### Scenario: A migration file without its journal entry is detected
- **WHEN** a migration file exists in the migrations folder that no journal entry names
- **THEN** the set is inconsistent — the file is never applied — and the parity check reports it

#### Scenario: Out-of-order journal timestamps are detected
- **WHEN** a later journal entry carries a timestamp older than an earlier entry's
- **THEN** the parity check reports it, because the apply decision compares recorded timestamps against journal timestamps and a stale timestamp would replay an already-applied migration

### Requirement: Documented demo accounts are preserved
The system SHALL keep exactly one documented demo account per role code with unchanged email, user code and development password, and additional seeded staff accounts SHALL hold the `EMPLOYEE` role only.

#### Scenario: Role accounts unchanged
- **WHEN** the development seed is applied to an existing database
- **THEN** the five documented demo accounts keep their email, user code, role and password, so existing sign-in flows and permission walkthroughs continue to work

#### Scenario: Added staff are employees
- **WHEN** the additional seeded accounts are listed
- **THEN** every one of them holds the `EMPLOYEE` role and no second `SUPER_ADMIN`, `TECH_LEAD`, `HR_MANAGER`, or `DEPT_HEAD` account is introduced

#### Scenario: Deactivated account for scoping checks
- **WHEN** the seeded users are listed in an identity management view
- **THEN** at least one seeded account is inactive so activation-state filtering and scoping behavior can be exercised

### Requirement: Seeded KPI summaries are recomputed, not authored
The system SHALL derive each user's monthly KPI summary from the seeded score events and attendance data through the same computation the application uses, rather than inserting hand-written summary rows.

#### Scenario: Summaries match the ledger
- **WHEN** a seeded user's monthly summary is read
- **THEN** its counters equal what the application's own monthly-summary computation produces from the seeded events and attendance rows for that period

### Requirement: Seeding is idempotent
The system SHALL assign every seeded row a stable identity and insert without duplicating or replacing existing rows, so repeated seed runs leave the database unchanged.

#### Scenario: Second run changes nothing
- **WHEN** the development seed runs twice against the same database
- **THEN** row counts and seeded row ids are identical after the second run and no duplicate records are created

### Requirement: Development fixtures stay out of production
The system SHALL refuse to run the development seed against a production configuration and SHALL NOT modify or delete any existing records when it runs.

#### Scenario: Production refused
- **WHEN** the development seed runs with a production configuration
- **THEN** it refuses to seed, reports the reason, and writes no records

### Requirement: Persist task completion requests
The system SHALL store each completion request with its ticket, requester, scope, title, description, declared progress, planned stage count, state, reviewer, decision reason and decision time, cascading from its ticket.

#### Scenario: Cascade with the ticket
- **WHEN** a ticket and its journey entries are deleted
- **THEN** the ticket's completion requests are removed with it

### Requirement: Constrain stored completion-request values
The system SHALL reject a stored completion request whose scope is outside `MILESTONE`/`FULL_JOB`, whose state is outside `PEN`/`APP`/`REJ`, whose declared progress is outside 0–100, or whose planned stage count is not greater than zero.

#### Scenario: Out-of-range values
- **WHEN** a completion request is stored with an out-of-range scope, state, declared progress, or non-positive planned stage count
- **THEN** the write is rejected

### Requirement: Record the planned stage count for multi-day plans
The system SHALL store the ticket's expected number of stages when a request carries one, so later progress recomputations can use it.

#### Scenario: Plan is stored on the ticket
- **WHEN** a request carries an expected-number-of-stages value
- **THEN** the ticket's planned stage count is stored and readable on later requests

### Requirement: Keep one pending completion request per ticket
The system SHALL permit at most one `PEN` completion request per ticket, and SHALL leave a rejected entry intact while the ticket moves back to `PEN` for resubmission.

#### Scenario: Second pending request is refused
- **WHEN** an assignee submits a completion request while the ticket already has a `PEN` request
- **THEN** the write is refused and the pending request is unchanged

#### Scenario: Resubmission keeps history
- **WHEN** an assignee resubmits after a rejection
- **THEN** the rejected entry stays `REJ`, the new entry is `PEN`, and both are on the ticket's journey

### Requirement: Record attachment file size
The system SHALL store the byte size of each uploaded attachment so the UI can report a file's size without reading its bytes.

#### Scenario: Size is reported after upload
- **WHEN** a file is uploaded and stored
- **THEN** its attachment row records the uploaded byte size

### Requirement: Keep multi-day progress monotonic
The system SHALL never lower a ticket's recorded progress percentage, whether progress is set from a logged percentage or recomputed from the approved stage ledger.

#### Scenario: Recompute cannot regress
- **WHEN** an approved milestone computes a percentage below the ticket's current one
- **THEN** the ticket keeps its current percentage

### Requirement: PostgreSQL persistence engine

The system SHALL persist its records to a PostgreSQL database reached through a connection URL supplied as configuration, replacing the SQLite database file path. Record durability and the atomicity of state-changing operations SHALL be unchanged by the engine switch.

#### Scenario: Configured connection is used
- **WHEN** the service starts with a PostgreSQL connection URL
- **THEN** it applies its migration set and serves every read and write against that database

#### Scenario: Records survive restart
- **WHEN** a record is committed and the service restarts
- **THEN** the record is still available afterward

#### Scenario: Missing or malformed connection is rejected at startup
- **WHEN** the service starts without a usable connection URL
- **THEN** it exits with an actionable message naming the missing configuration before serving any request

### Requirement: Referential integrity is enforced by the database

Foreign keys, uniqueness, and value constraints SHALL be enforced by the PostgreSQL database itself rather than only by application validation, so a rejected write is a constraint violation that commits no partial record and that the application maps to its domain error.

#### Scenario: A cascading delete removes dependent records
- **WHEN** a parent record is deleted and its dependents declare a cascade
- **THEN** the dependent records are removed in the same change

#### Scenario: An invalid stored value is rejected
- **WHEN** a write carries a value outside a declared constraint
- **THEN** the database rejects the write and no partial record is committed

### Requirement: Bounded storage growth and index-backed reads
The system SHALL prevent unbounded growth in high-churn tables — including authentication sessions — so per-request reads over them stay fast as the application runs, and SHALL keep the indexes that its hot read paths depend on in place and effective. A hot read path's query plan SHALL use an appropriate index rather than a full table scan, verified through the database's own query-plan tooling rather than assumed.

#### Scenario: Expired sessions are pruned
- **WHEN** the maintenance/pruning path runs
- **THEN** expired or superseded session rows are removed so the session table does not grow without bound across sign-ins, while active sessions are retained

#### Scenario: Hot reads use their indexes
- **WHEN** a hot read path (for example task lists by assignee, attendance by user and date, KPI events by user and period, session lookup by token) is run through the database's query-plan tooling
- **THEN** the plan shows an index seek or range scan on the relevant index rather than a full table scan of the table

#### Scenario: Loss of an index is a regression
- **WHEN** an index that a hot read path relies on is missing or unused (a scan appears where a seek is expected)
- **THEN** the query-cost guard reports it so the index or the query is corrected before the change is archived

### Requirement: Violation tickets persist with their approval trail
The system SHALL persist each violation ticket with a unique code, the penalized employee, their department, the issuing user, its state, and the approval trail. A ticket SHALL start as `DRAFT` and SHALL then walk the shared ticket codes `REQ`, `APP`, `REJ` and `CAN`. Removing the issuing user or the penalized employee SHALL NOT delete the ticket's record of the decision.

#### Scenario: Ticket survives restart
- **WHEN** a confirmed violation ticket exists and the service restarts
- **THEN** the ticket, its state and its approval trail remain available afterward

#### Scenario: State is constrained
- **WHEN** a violation ticket row is written
- **THEN** its state is one of `DRAFT`, `REQ`, `APP`, `REJ` or `CAN`, and no other value is accepted

### Requirement: A signed penalty document attaches to its ticket
An attachment uploaded for a violation ticket SHALL be stored as the ticket's document with its file name, MIME type and size, and SHALL be listed whenever the ticket is read. The upload SHALL be authorized against the ticket's own read scope, so a caller who may not read the ticket may not attach to it.

#### Scenario: Signed document is listed with the ticket
- **WHEN** a signed penalty document has been uploaded for a violation ticket
- **THEN** reading the ticket lists that attachment with its file name, MIME type and size

#### Scenario: Out-of-scope upload is refused
- **WHEN** a caller who may not read a violation ticket attempts to upload a document to it
- **THEN** the upload is refused and nothing is stored

### Requirement: Violation seeding is deterministic
The development seed SHALL register the violation KPI rule, the two violation permission codes with their role grants, and violation tickets spanning the lifecycle and the three filing roles, and SHALL recompute the affected monthly summaries through the application's own engine. Seeding SHALL remain idempotent and SHALL be refused in production.

#### Scenario: Seed covers every filing role
- **WHEN** the development seed runs
- **THEN** a `DEPT_HEAD` draft with no signed document, an `HR_MANAGER` request in `REQ` carrying its signed document, and a `SUPER_ADMIN` ticket confirmed at creation all exist, and the affected employee's monthly summary reflects the violation effect

### Requirement: Bug reports persist with their lifecycle and evidence
Bug reports SHALL be stored durably with their reporter, title, location, state, claimant, resolution (fixed title, fixed content, resolver, and resolution time), and filing time, referencing their reporter and claimant as users with referential integrity enforced by the database, and indexed for the newest-first listing that a reporter's own-history read and a reviewer's all-reports read each perform.

#### Scenario: A resolved report keeps its trail
- **WHEN** a bug report is resolved and later read back
- **THEN** its fixed title, fixed content, resolver, and resolution time are stored with it and survive the later read

#### Scenario: Referential integrity is enforced
- **WHEN** a bug report row is written naming a reporter that does not exist
- **THEN** the database refuses the write

#### Scenario: The newest-first listing is index-backed
- **WHEN** a reviewer lists reports newest first over a large history
- **THEN** the read walks an index on filing time rather than sorting the whole table per request

### Requirement: Bug report seeding is deterministic
Development seed data SHALL include bug reports whose identifiers, ordering, and lifecycle states are deterministic across re-seeds, covering each lifecycle state, with their evidence images stored through the same attachment storage the ticket documents use.

#### Scenario: Re-seeding keeps the same reports
- **WHEN** the development seed runs twice
- **THEN** the bug reports present after the second run are the same as after the first, in the same states, with the same evidence images

#### Scenario: Every lifecycle state is seeded
- **WHEN** the development seed completes
- **THEN** at least one seeded bug report stands in each of `OPEN`, `IN_PROGRESS`, and `FIXED`, with resolutions recorded for the fixed ones

### Requirement: Per-user permission overrides are durable and unique
The system SHALL persist each viewer's per-user permission overrides — one grant or deny record per viewer and permission code, recording the effect, the administrator who set it, and the time — such that an override survives a restart, a second override for the same viewer and permission replaces the stored one rather than duplicating it, and removing a viewer removes their overrides with them.

#### Scenario: An override survives restart
- **WHEN** an administrator denies a viewer a permission and the service restarts successfully
- **THEN** the deny still applies to that viewer afterward

#### Scenario: One record per viewer and permission
- **WHEN** an administrator sets a second override for a viewer and permission that already has one
- **THEN** the stored record for that pair reflects the latest effect and no duplicate row exists

#### Scenario: Deleting the viewer removes their overrides
- **WHEN** a viewer who holds per-user overrides is removed
- **THEN** their override records go with them and no orphaned grant or deny remains

### Requirement: Custom roles are durable and distinguished from system roles
The system SHALL persist custom roles beside the five system roles with a marker distinguishing them, SHALL keep system roles undeletable, and SHALL remove a deleted custom role's permission rows with it while leaving its former members' accounts and their other roles intact.

#### Scenario: A custom role survives restart
- **WHEN** an administrator creates a custom role, grants it permissions, and the service restarts successfully
- **THEN** the role and its permission grants are still available afterward

#### Scenario: Deleting a custom role cleans its matrix rows
- **WHEN** an administrator deletes a custom role that no user holds as a sole role
- **THEN** the role and its permission rows are removed and its former members keep their other roles and overrides

### Requirement: Inbox items persist with their recipient, event, and read state
The system SHALL store each inbox item with its recipient, the documented event kind it carries, the structured event data its summary is composed from, its related record reference, and its read timestamp — null until read — SHALL constrain the stored event kind to the documented set, SHALL enforce referential integrity between an item and its recipient's account, and SHALL index the items for the recipient's newest-first and unread-first listings.

#### Scenario: An item reads back complete
- **WHEN** an inbox item is stored for a recipient
- **THEN** it reads back with its recipient, event kind, the event data its summary is composed from, related record reference, creation time, and a null read timestamp

#### Scenario: An undocumented event kind is refused
- **WHEN** an item is stored with an event kind outside the documented set
- **THEN** the write is refused by the database constraint and no partial row remains

#### Scenario: A removed account takes its items
- **WHEN** a recipient's account is removed
- **THEN** that recipient's inbox items are removed with it and no other recipient's items are affected

#### Scenario: Listings are index-backed
- **WHEN** a recipient lists their items newest first or filtered to unread
- **THEN** the database serves the listing through indexes on the recipient's items rather than a full scan

### Requirement: Inbox seeding is deterministic
Development seeding SHALL create a fixed, deterministic set of inbox items for the documented demo accounts — covering both read and unread states and at least one item whose related record is a documented workflow record — SHALL be idempotent across repeated runs, and SHALL leave production seeds untouched.

#### Scenario: Repeated seeding keeps one set
- **WHEN** the development seed runs twice
- **THEN** the demo accounts carry the same inbox items after the second run as after the first

### Requirement: Tasks persist a board position
The `tasks` table SHALL carry a board position used for ordering within a lane (lane = ticket state). The position SHALL be a fractional (real-valued) ordering key; new tickets SHALL be appended at the end of their initial lane; every lifecycle transition that moves a ticket to a different state SHALL append it at the end of the target lane; and the migration SHALL backfill positions for existing rows per lane, ordered by creation time. Positions SHALL survive a service restart unchanged.

#### Scenario: Migration backfills existing tickets
- **WHEN** the board-position migration runs against a populated database
- **THEN** every existing ticket receives a position ordered by creation time within its state lane, and no existing data is altered

#### Scenario: Position survives restart
- **WHEN** a ticket is repositioned on the board and the service restarts
- **THEN** the ticket's persisted position is the one stored before the restart

#### Scenario: Transition appends to the target lane
- **WHEN** a ticket is approved from `PEN` to `APP`
- **THEN** it carries a board position greater than every pre-existing `APP` position

### Requirement: Every user row carries a department
The user table SHALL require a department on every row through a `NOT NULL` foreign key to the departments table, and that foreign key SHALL NOT null the column when a referenced department is deleted — deleting a department that still holds member accounts SHALL fail as a constraint violation instead, so no account can lose its department silently.

#### Scenario: A stored row without a department is rejected
- **WHEN** a write attempts to store a user row with no department
- **THEN** the database rejects the write and no partial user row is committed

#### Scenario: Deleting a department with members is refused
- **WHEN** a delete targets a department that still has member accounts
- **THEN** the delete fails with a foreign-key violation and the department and its members remain

### Requirement: The migration backfills departmentless accounts
The migration that introduces the `NOT NULL` constraint SHALL assign every existing departmentless account to a documented default department — the earliest-created department, or a placeholder department created for the purpose when the database holds none — before adding the constraint, SHALL be a no-op when no account lacks a department, and SHALL list the affected accounts so an operator can review the backfill.

#### Scenario: Accounts are backfilled before the constraint lands
- **WHEN** the migration runs against a database holding accounts with no department
- **THEN** each such account is assigned to the default department and the `NOT NULL` constraint is then added successfully

#### Scenario: A conforming database is unchanged
- **WHEN** the migration runs against a database where every account already carries a department
- **THEN** no account is rewritten and the migration applies idempotently

### Requirement: Seeded multi-stage work journeys

The development seed SHALL include four `MULTI_DAY` tickets whose work journeys cover a pending resubmission, a fully approved completion, a stage returned and awaiting rework, and a stage returned then recovered. Each journey SHALL hold at least two stages in submission order, with its ticket-level transitions, progress logs, and requests timed into the stage windows of those rows.

#### Scenario: Pending resubmission

- **WHEN** the seeded pending journey ticket is opened
- **THEN** its journey lists an approved stage, a returned stage, and the pending resubmission, with the ticket awaiting review

#### Scenario: Fully approved journey

- **WHEN** the seeded completed journey ticket is opened
- **THEN** every stage is approved, the final entry is a whole-job completion, and the ticket reads as approved at full progress

#### Scenario: Returned and awaiting rework

- **WHEN** the seeded returned journey ticket is opened
- **THEN** its last stage is rejected with a decision reason and a required-fix file, and no resubmission is pending

#### Scenario: Recovered after a rejection

- **WHEN** the seeded recovered journey ticket is opened
- **THEN** its first stage is rejected, its resubmitted stage is approved, and the progress card counts one of two planned stages approved

#### Scenario: Each stage window carries its own history

- **WHEN** each journey entry's stage dialog is opened
- **THEN** every transition, progress log, and request appears in exactly one stage window, and a window with no progress log shows that section's empty state
