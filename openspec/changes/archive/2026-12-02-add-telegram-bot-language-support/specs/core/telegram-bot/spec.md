# Spec Delta

## ADDED Requirements

### Requirement: Let an unlinked chat pick its language

The pre-login surface shared by both bots SHALL include the `/language`
command, so a chat with no active link can still choose the language it reads
before signing in. The language command SHALL NOT link the chat, revoke a link,
or grant any access by itself — it only decides which language the bot speaks.

#### Scenario: `/language` before login
- **WHEN** an unlinked private chat sends `/language` to either bot
- **THEN** the bot offers the language choices instead of refusing the command as unknown or out of surface

#### Scenario: The language command grants no access
- **WHEN** an unlinked chat that has set its language then sends a command outside the pre-login surface
- **THEN** the chat is still refused with the login instructions, in the language it chose

### Requirement: Answer every surface in the chat's language

Every reply the bots send — the login instructions, the signed-in menus and
inline keyboards, command results and confirmations, refusals, fallbacks, and
notification push wrappers — SHALL be rendered in the language resolved for the
chat's Telegram identity, using the catalogs and resolution defined by the
`telegram-bot-language` capability.

#### Scenario: The login prompt follows the chat's language
- **WHEN** an unlinked chat whose resolved language is Vietnamese triggers the authentication guard
- **THEN** the bot replies with the login instructions in Vietnamese and executes nothing

#### Scenario: Menus and results follow the chat's language
- **WHEN** a linked viewer whose resolved language is Vietnamese opens the menu keyboard or runs any signed-in command
- **THEN** the keyboard labels and the command reply are in Vietnamese

#### Scenario: Push wrappers follow the chat's language
- **WHEN** an authenticated user with an active link whose language preference is Vietnamese receives a Telegram notification push
- **THEN** the wrapper text the bot generates around the notification content is in Vietnamese

### Requirement: Reach cleanup and language from the signed-in menu keyboard

The menu bot's signed-in keyboard SHALL carry a direct button for the `/clear`
cleanup and a direct button for the `/language` picker, each running the same
body as its slash command, and every keyboard the bot renders SHALL lay its
entries out at most two per row.

#### Scenario: The menu carries the cleanup and language buttons
- **WHEN** a linked viewer opens the signed-in menu keyboard on the menu bot
- **THEN** the keyboard carries a Clear chat button that runs the private-chat cleanup and a Language button that opens the language picker, neither of which signs the viewer out

#### Scenario: The keyboard stays compact
- **WHEN** the signed-in menu keyboard or any submenu is rendered for any role
- **THEN** no row carries more than two buttons