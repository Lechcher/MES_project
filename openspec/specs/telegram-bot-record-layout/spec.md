# telegram-bot-record-layout Specification

## Purpose

Defines how the bots present record lists: one card per record in the chat's
language, readable on a narrow phone screen without depending on monospace
alignment the client may not preserve.

## Requirements

### Requirement: Present each record as a card

A record list SHALL render one card per record: the record's primary value in
bold, followed by a single line of its remaining fields separated by a
language-neutral separator, and cards SHALL be separated by a blank line. The
reply SHALL NOT rely on monospace alignment, hand-padded columns, or divider
rules for its structure.

#### Scenario: A ticket list renders as cards
- **WHEN** a viewer lists tickets
- **THEN** each ticket is one card: its code in bold with the title, then a line of state, priority, and progress — and no monospace block or column padding appears

#### Scenario: Records are scannable on a narrow screen
- **WHEN** the card reply is read on a narrow phone screen
- **THEN** each card wraps as a short paragraph that keeps its fields together, instead of a wrapped table whose columns drift apart

### Requirement: Keep every field a record's surface showed before

Cards SHALL carry the same fields the corresponding table carried — the same
values, in the same per-record grouping — and the reply SHALL keep its title
with the total count. A value that is absent SHALL render as the shared dash
placeholder, never as a blank or an error.

#### Scenario: The notifications card keeps the log's fields
- **WHEN** a manager lists notification records
- **THEN** each card shows the template in bold with the channel, status, and timestamp, and the title still states the total

#### Scenario: A missing value shows the dash
- **WHEN** a record has no module code, department, or progress value
- **THEN** that field renders as the dash placeholder and the rest of the card is unchanged

### Requirement: Escape values and respect the message limit

Every record value interpolated into a card SHALL be HTML-escaped, so a title
or name containing markup characters cannot break the message, and the
assembled reply SHALL be clipped to Telegram's per-message limit with the
existing visible marker when it would exceed it.

#### Scenario: A crafted title cannot inject markup
- **WHEN** a record's title contains `<` or `&`
- **THEN** the card shows the escaped text and no injected markup is rendered

#### Scenario: An oversized reply is clipped, not rejected
- **WHEN** the cards for a page would exceed the per-message limit
- **THEN** the reply is clipped with the visible truncation marker and the command still answers
