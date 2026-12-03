# Spec Delta

## ADDED Requirements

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