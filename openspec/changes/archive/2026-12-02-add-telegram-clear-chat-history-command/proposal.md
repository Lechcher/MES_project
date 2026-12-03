# Proposal

## Why

Telegram chats with the menu bot and AI chat bot accumulate login prompts, feature replies, keyboards, questions, and answers until the user deletes messages manually. Neither bot currently offers a cleanup command, so users cannot quickly clear the bot chat before switching accounts, sharing a screen, or simply reducing clutter.

## What Changes

- Add a shared `/clear` command to both the menu bot and the AI chat bot. It is registered before the authentication guard, so a chat can clean the bot surface even while it is unlinked.
- Restrict the command to private chats with the bot. It never deletes messages from a group, channel, or forum topic on a user's behalf.
- Delete only the messages Telegram permits the bot to delete and whose IDs are tracked in this running process, in bounded batches. These include the `/clear` command message and bot replies that were sent while the tracker was active.
- Make the command a cleanup-only surface: it never revokes the Telegram link, signs the user out, calls the AI agent, or reads/writes MES domain data.
- Surface the Bot API limitation clearly: messages older than Telegram allows a bot to delete, and messages from before this process tracked them, may remain. The confirmation says what was removed instead of promising a full history wipe.
- Keep the feature usable without persistence by bounding the in-memory tracker and exposing a reset seam for tests.
- Document `/clear` in the login prompt, signed-in menu help, AI bot help, architecture documentation, and the Telegram development section.

This change builds on `split-telegram-bot-ai-and-menu` and `add-telegram-menu-submenus`, whose implementations exist but have not been archived yet.

## Capabilities

### New Capabilities

- `telegram-chat-hygiene`: private-chat cleanup for the inbound Telegram bots — tracking deletable bot-chat message IDs, deleting them through Telegram's batched deletion API, acknowledging failures, and keeping the linked session intact.

### Modified Capabilities

- `core/telegram-bot`: the authentication requirement now permits `/clear` before a Telegram identity is linked, and the signed-in help surfaces now list the new cleanup command.

## Impact

- **Backend**: `backend/src/telegram/commands/clear.ts` for the command/body, `backend/src/telegram/chat-history.ts` for the process-local tracker and batch planning, `bot.ts` for shared pre-login registration and outgoing tracking, `render.ts` for command/help text, and the menu AI help text.
- **Tests**: unit coverage for tracking deduplication, bounded retention, and batch chunking; real chain tests for both bots covering unlinked `/clear`, private-only safety, session preservation, failure-safe replies, and help visibility.
- **Documentation**: `TELEGRAM_BOT_ARCHITECTURE.md`, `docs/DEVELOPMENT.md`, and menu/AI command lists.
- **Compatibility**: no database, GraphQL, frontend, link/session-model, notification, or dependency changes. Existing commands keep working; `/clear` is additive.