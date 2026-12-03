# Spec Delta

## ADDED Requirements

### Requirement: List records as cards on the four list surfaces

The bot's four list replies — `/tickets` (with or without a search),
`/projects`, `/notifications`, and `/audit` — SHALL present their records as
cards in the chat's resolved language, following the `telegram-bot-record-layout`
capability, instead of monospace tables. Authorization, empty-list replies,
search behavior, and the newest-first ordering SHALL be unchanged.

#### Scenario: Tickets and projects render cards
- **WHEN** an authorized viewer lists tickets or projects
- **THEN** the reply is the same records with the same fields, rendered as cards in the chat's language

#### Scenario: Notifications and audit render cards
- **WHEN** an authorized manager lists notifications, or an authorized technical role lists audit entries
- **THEN** the reply is the same records with the same fields, rendered as cards in the chat's language

#### Scenario: Empty lists are unaffected
- **WHEN** a list has no records to show
- **THEN** the plain "no records" reply is sent exactly as before, with no card and no header

#### Scenario: Search still filters before rendering
- **WHEN** a viewer searches tickets or projects by text
- **THEN** the same filtered records that the table would have shown are rendered as cards