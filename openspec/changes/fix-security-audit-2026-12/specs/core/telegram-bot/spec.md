# Spec Delta

## ADDED Requirements

### Requirement: Telegram link commands and pushes are private-chat only

The pre-login and linking commands that can bind a chat or disclose linked identity SHALL refuse to run in non-private chats before creating or changing any link, and push delivery SHALL send to linked chats only when the recorded chat is private.

#### Scenario: Link command used in a group
- **WHEN** a member sends `/link` with a valid code in a group chat
- **THEN** the bot refuses the command, does not change the link's chat id, and does not confirm identity in the group

#### Scenario: Login or logout used in a group
- **WHEN** a user sends `/login` or `/logout` in a group chat
- **THEN** no account is linked or signed out and no name or user code is disclosed in the group

#### Scenario: Push skips a non-private linked chat
- **WHEN** a linked record points at a group chat and a recipient-specific push is triggered
- **THEN** the push is not delivered to the group and the refusal is recorded

### Requirement: Telegram secret writes fail closed without encryption

Saving a Telegram bot token, AI API key, AI bot token, or legacy webhook bot token SHALL require the configured encryption key and SHALL fail with a configuration error when it is missing rather than storing plaintext. Legacy plaintext token rows SHALL be encrypted before application code reads them, and no plaintext fallback SHALL be used.

#### Scenario: Save without encryption key
- **WHEN** an administrator saves Telegram bot settings while the encryption key is not configured
- **THEN** the save is refused with a configuration error and no plaintext secret is stored

#### Scenario: Legacy token row is encrypted before use
- **WHEN** a legacy plaintext webhook bot token exists while encryption is configured
- **THEN** it is migrated to ciphertext before use and the plaintext fallback is not read
