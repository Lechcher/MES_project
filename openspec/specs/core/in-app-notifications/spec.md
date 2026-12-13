# core/in-app-notifications Specification

## Purpose

Turns documented workflow events into per-recipient in-app inbox items, keeps
each recipient's read state, and bounds stored history — the receiving half of
the platform's notification model, independent of any outbound channel.

## Requirements

### Requirement: Documented events create an inbox item for each affected user
When a documented workflow event fires — a task accepted, submitted, approved, returned, or cancelled; a completion requested, approved, or rejected; an extension requested; a leave registered, approved, rejected, or assigned as a penalty; a violation ticket submitted, confirmed, or rejected; or a shoptify automation outcome — the system SHALL create one inbox item for every user the event affects, whether or not any outbound notification channel is enabled.

#### Scenario: An item is created with Telegram disabled
- **WHEN** a documented event fires while outbound notifications are disabled or unconfigured
- **THEN** one inbox item is still created for each affected user

#### Scenario: One item per affected user
- **WHEN** a leave request is approved
- **THEN** exactly one inbox item is created, for the requesting employee

#### Scenario: The acting user is not a recipient
- **WHEN** a user performs an action that fires a documented event
- **THEN** no inbox item is created for that acting user unless the event also affects them

#### Scenario: Both sides of a decision are notified
- **WHEN** a violation ticket is confirmed
- **THEN** an inbox item is created for the penalized employee and for the ticket's issuer

### Requirement: An inbox item names its event and links to its record
Each inbox item SHALL carry the event's documented kind, a summary naming what happened, the time it happened, and a reference to the related record that opens the record the event concerns — a task, leave request, violation ticket, or automation outcome — for a viewer permitted to see that record.

#### Scenario: An item opens the record it concerns
- **WHEN** a viewer opens the inbox item for a returned task
- **THEN** the item names the return event and offers the task as its related record, which opens that task for a viewer permitted to see it

#### Scenario: A hidden related record is not reachable
- **WHEN** the item's related record is one the viewer may not open
- **THEN** the item still shows its event summary and the record link leads to an access-denied state, not the record's data

### Requirement: A viewer reads only their own inbox items
Every inbox listing, count, and read-state operation SHALL be evaluated against the calling viewer on the server, and an operation naming another viewer's item SHALL be refused without revealing whether that item exists.

#### Scenario: A foreign item is refused
- **WHEN** a viewer marks read an item that belongs to another viewer
- **THEN** the operation is refused and the other viewer's item is unchanged

#### Scenario: The list never leaks another viewer's items
- **WHEN** a viewer lists their inbox items
- **THEN** only that viewer's own items are returned

### Requirement: Read state is per item and idempotent
Reading an item SHALL mark it read for its recipient with a recorded read time, and repeating the read SHALL leave the item read with its original read time. Unread items SHALL be distinguishable from read ones by more than color alone.

#### Scenario: Reading an item twice
- **WHEN** a viewer reads an already-read item of theirs
- **THEN** the item stays read and its recorded read time does not change

#### Scenario: Unread items are visibly marked
- **WHEN** a viewer's inbox mixes read and unread items
- **THEN** each item's read state is conveyed by a treatment that is not color alone

### Requirement: Reading in bulk affects only the viewer's unread items
A mark-all-read operation SHALL mark exactly the calling viewer's unread items read, and SHALL leave every other viewer's items and the viewer's already-read items unchanged.

#### Scenario: Mark all read
- **WHEN** a viewer with unread items marks all their items read
- **THEN** their unread items become read, their already-read items keep their original read times, and no other viewer's items change

### Requirement: Inbox history is bounded
The system SHALL bound stored inbox history so its growth stays bounded — a per-recipient cap or a retention window, with the oldest items removed first — and the unread count SHALL be correct for the items that remain.

#### Scenario: Old items make way for new ones
- **WHEN** a recipient's stored items exceed the bound
- **THEN** the oldest items are removed first and the remaining unread count is unchanged by the removal of read items

#### Scenario: Pruned history does not break an open inbox
- **WHEN** an open inbox is refreshed after old items were pruned
- **THEN** the refreshed list and the unread count agree with what remains stored
