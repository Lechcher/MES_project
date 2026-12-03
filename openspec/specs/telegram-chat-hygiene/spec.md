# telegram-chat-hygiene Specification

## Purpose

Lets users clean the private chat with each inbound Telegram bot by deleting the recent messages the bot is permitted to delete, without touching the MES session or domain data.

## Requirements

### Requirement: Offer private chat cleanup on both bots

Both the menu bot and the AI chat bot SHALL provide a `/clear` command in a private chat, reachable whether or not the Telegram identity is linked to an MES account. The command SHALL operate only in a private chat and SHALL refuse non-private chats without deleting messages.

#### Scenario: An unlinked private chat clears the surface
- **WHEN** an unlinked private chat sends `/clear` to either bot
- **THEN** the bot deletes the permitted tracked messages for that chat and does not ask the user to sign in first

#### Scenario: Cleanup is private-only
- **WHEN** `/clear` is sent in a group, channel, or forum topic
- **THEN** the bot replies that cleanup is available only in a private chat and deletes nothing

### Requirement: Delete only tracked messages Telegram permits

A `/clear` request SHALL delete the tracked private-chat messages that Telegram permits the bot to delete, including the request itself and tracked bot replies. Deletion SHALL happen in bounded batches, and one failed message or batch SHALL NOT silence the command or stop the bot.

#### Scenario: Tracked replies are removed
- **WHEN** a private chat has sent or received messages while the bot was running and then sends `/clear`
- **THEN** the bot deletes the tracked message IDs Telegram accepts, including the `/clear` message

#### Scenario: A failed deletion does not break the chat
- **WHEN** Telegram refuses one or more tracked deletions
- **THEN** the bot acknowledges the callback or message normally, sends a plain result message, and keeps answering further messages

### Requirement: Report cleanup honestly and keep the session intact

The bot SHALL send exactly one result message that states how many tracked messages were removed and that undeletable or untracked messages can remain. `/clear` SHALL NOT revoke the Telegram link, end a session, call the AI agent, or read/write MES domain data.

#### Scenario: Cleanup never signs the user out
- **WHEN** a linked private chat sends `/clear` on either bot
- **THEN** the Telegram link remains active on both bots, and no sign-out confirmation is sent

#### Scenario: The result is honest about limits
- **WHEN** some tracked messages cannot be deleted or were never tracked in this process
- **THEN** the result message says those messages may remain and does not claim a full history wipe
