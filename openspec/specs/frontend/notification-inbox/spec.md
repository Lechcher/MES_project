# frontend/notification-inbox Specification

## Purpose

The receiving surface of the inbox: the header's unread indicator and the
inbox page itself — listing, filtering, and marking read — refreshed live and
localized like every other authenticated screen.

## Requirements

### Requirement: The header shows an unread indicator
The authenticated header SHALL render a notifications trigger carrying the viewer's unread count beside the account controls, reachable at every viewport width: an icon-only control with an accessible name below the small breakpoint, and a named control with its badge elsewhere. The indicator SHALL be hidden or show no badge when the viewer has no unread items, and the badge SHALL remain legible in both themes.

#### Scenario: Unread items are badged
- **WHEN** a viewer with unread items opens any authenticated screen
- **THEN** the header's notifications trigger shows the unread count

#### Scenario: No unread items
- **WHEN** a viewer whose items are all read opens any authenticated screen
- **THEN** the notifications trigger shows no unread badge

#### Scenario: The trigger fits a phone-width header
- **WHEN** the authenticated shell renders on a phone-width viewport
- **THEN** the notifications trigger is an icon-only control with an accessible name and the header shows no horizontal overflow

### Requirement: The inbox page lists the viewer's items
A notifications screen SHALL list the calling viewer's inbox items newest first, each row showing the event summary, when it happened, its read state, and its related-record link, SHALL offer an unread-only filter, and SHALL show an explicit empty state when the viewer has no items.

#### Scenario: Newest first with summaries
- **WHEN** a viewer opens the notifications screen
- **THEN** their items are listed newest first, each with its summary, its time, its read state, and its related-record link

#### Scenario: Unread-only filter
- **WHEN** a viewer filters the notifications screen to unread items
- **THEN** only their unread items are listed

#### Scenario: Empty inbox
- **WHEN** a viewer with no items opens the notifications screen
- **THEN** an empty state explains there is nothing to show and no stale rows from another viewer remain

### Requirement: Reading from the inbox updates the indicator
Opening the notifications screen SHALL offer a way to mark the listed unread items read, and after reading, the header's unread count SHALL decrease accordingly without a full page reload. The badge count and the open screen SHALL follow the live change channel, so an event raised elsewhere refreshes them without a manual reload.

#### Scenario: Reading clears the badge
- **WHEN** a viewer with unread items opens the notifications screen and marks all read
- **THEN** the listed items show as read and the header's unread badge clears

#### Scenario: A new event refreshes an open inbox
- **WHEN** a documented event creates a new inbox item for the viewer while their notifications screen is open
- **THEN** the screen and the header's unread count refresh through the live channel without a manual reload

### Requirement: The inbox follows the active locale and theme
Every label, filter, empty state, and relative time on the notifications surface SHALL follow the viewer's active interface language in both languages the platform ships, and the surface SHALL use the shared theme's surfaces, ink, and badging in both themes.

#### Scenario: Vietnamese viewer
- **WHEN** a viewer whose interface language is Vietnamese opens the notifications screen and the header trigger
- **THEN** the trigger's accessible name, the screen's labels, and its empty state are in Vietnamese

#### Scenario: Dark theme stays readable
- **WHEN** the notifications surface renders under the dark theme
- **THEN** its unread badge and list rows keep the active theme's surfaces and ink with unchanged legibility
