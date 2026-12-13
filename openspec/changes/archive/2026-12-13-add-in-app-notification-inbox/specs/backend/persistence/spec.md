# Spec Delta

## ADDED Requirements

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