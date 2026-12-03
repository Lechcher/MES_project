# telegram-bot-language Specification

## Purpose

Lets each Telegram identity choose the language the two MES bots speak —
English or Tiếng Việt — persist that choice per Telegram identity, and render
every bot reply in the language resolved for the chat.

## Requirements

### Requirement: Choose the bot language with `/language`

Both the menu bot and the AI chat bot SHALL provide a `/language` command that
offers English and Tiếng Việt and confirms the choice. Picking a language SHALL
persist it for that Telegram identity and apply to every subsequent reply from
both bots, and the command SHALL be reachable whether or not the identity is
linked to an MES account.

#### Scenario: A linked chat picks Vietnamese
- **WHEN** a linked private chat runs `/language` and chooses Tiếng Việt
- **THEN** the confirmation reply is in Vietnamese and later replies from both bots are in Vietnamese

#### Scenario: An unlinked chat sets the language before signing in
- **WHEN** an unlinked private chat runs `/language` and chooses a language
- **THEN** the command still works, the choice is stored, and the login instructions that follow are in the chosen language

#### Scenario: Re-picking a language replaces the previous choice
- **WHEN** a chat that previously chose English runs `/language` and chooses Tiếng Việt
- **THEN** the stored preference becomes Vietnamese, the confirmation is in Vietnamese, and no copy of the old choice remains active

### Requirement: Resolve the chat's language without asking

Each chat SHALL have exactly one resolved language at any moment. Resolution
SHALL prefer the stored preference, then the Telegram client's language code
(`vi` and its regional variants → Vietnamese, anything else → English), and
finally English. A stored preference SHALL survive bot restarts, relinking, and
sign-out, because it belongs to the Telegram identity, not to the MES session.

#### Scenario: Preference beats the client language
- **WHEN** a chat whose Telegram client reports Vietnamese has a stored English preference
- **THEN** replies are in English

#### Scenario: Client language is the default
- **WHEN** a chat with no stored preference whose Telegram client reports a Vietnamese language code sends a command
- **THEN** replies are in Vietnamese without the user being asked

#### Scenario: Unknown client language falls back to English
- **WHEN** a chat with no stored preference whose Telegram client reports a language other than Vietnamese sends a command
- **THEN** replies are in English

#### Scenario: The preference survives sign-out and relink
- **WHEN** a chat that chose Tiếng Việt signs out, restarts the bots, and signs back in
- **THEN** replies are in Vietnamese again without re-picking the language

### Requirement: Translate every bot-generated surface

Every string the bots generate for the user SHALL come from the language
catalogs in the chat's resolved language — prompts, menus and inline keyboards,
command results and confirmations, refusals, fallbacks, and push wrapper text.
Stored data shown inside a reply SHALL be rendered exactly as stored, never
machine-translated.

#### Scenario: The unlinked surface is localized
- **WHEN** an unlinked chat whose resolved language is Vietnamese sends `/help` or triggers the guard
- **THEN** the login instructions and every line of the pre-login surface are in Vietnamese

#### Scenario: The signed-in surface is localized
- **WHEN** a linked viewer whose resolved language is Vietnamese opens `/help`, the dashboard, a submenu keyboard, or runs a command
- **THEN** every label, heading, and reply the bot generates is in Vietnamese

#### Scenario: A non-private `/clear` refusal is localized
- **WHEN** a chat whose resolved language is Vietnamese sends `/clear` in a group
- **THEN** the private-chat-only explanation is in Vietnamese and no deletion is attempted

#### Scenario: Record values are not translated
- **WHEN** a reply lists a viewer's name, user code, department, or a ticket title
- **THEN** those stored values appear unchanged inside the Vietnamese reply

### Requirement: Fall back to English, never to a raw key

When a string has no entry in the active catalog — including a catalog entry
added after the Vietnamese translation was written — the bot SHALL show the
English text for that string. A language SHALL never render a placeholder, a
key, an empty line, or a partially translated sentence.

#### Scenario: A missing Vietnamese entry shows English
- **WHEN** the Vietnamese catalog has no entry for a string the English catalog defines
- **THEN** the bot shows the English text for that string and the rest of the message stays Vietnamese

#### Scenario: No catalog at all behaves as English
- **WHEN** a chat resolves to a language for which no catalog exists
- **THEN** every reply is in English
