# Tasks

## 1. Private-chat message tracker

- [x] 1.1 Create `backend/src/telegram/chat-history.ts` with a per-private-chat bounded tracker for incoming and tracked outgoing Telegram message IDs plus a batch-planning helper that chunks IDs to at most 100; add `chat-history.test.ts` covering dedupe, bounded FIFO retention, batch chunking, and reset, then verify with `cd backend && bun test src/telegram/chat-history.test.ts`.
- [x] 1.2 Wire incoming private-message tracking and outgoing bot-API result tracking into a shared pre-login installation used by both bots; verify the wiring with `cd backend && bun test src/telegram/chat-history.test.ts`.

## 2. `/clear` command on both bots

- [x] 2.1 Implement `backend/src/telegram/commands/clear.ts`: private-chat-only guard, drain tracked IDs, batch `deleteMessages` with per-message `deleteMessage` fallback, and exactly one honest result reply; verify behavior with `cd backend && bun test src/telegram/chat-history.test.ts`.
- [x] 2.2 Register `/clear` in `configurePreLogin` before the guard so both the menu bot and AI chat bot serve it; add real-chain cases for menu and AI bots covering unlinked cleanup, tracked `/clear` message deletion, no feature execution, and confirmation content, then verify with `cd backend && bun test src/telegram/chain.test.ts`.
- [x] 2.3 Add chain coverage that `/clear` in a non-private chat replies that it is private-only without calling deletion and that a linked chat stays linked after cleanup; verify with `cd backend && bun test src/telegram/chain.test.ts`.

## 3. Help text and developer documentation

- [x] 3.1 Show `/clear` as a shared pre-login-safe cleanup command in the login prompt, signed-in menu help, and AI bot help; extend `render.test.ts` and the menu help expectations, then verify with `cd backend && bun test src/telegram/render.test.ts src/telegram/menu.test.ts`.
- [x] 3.2 Document the `/clear` command, its private-only scope, tracked-message limitation, no-logout/no-MES-data guarantee, and batch-delete failure behavior in `TELEGRAM_BOT_ARCHITECTURE.md` and `docs/DEVELOPMENT.md`; verify the documented command, limits, and guarantee match `commandMenu`, `replyAiHelp`, and `commands/clear.ts`.

## 4. Integration verification

- [x] 4.1 Run `cd backend && bun test src/telegram/chat-history.test.ts src/telegram/chain.test.ts src/telegram/menu.test.ts src/telegram/render.test.ts src/telegram/commands`, `bun run typecheck`, and `bun run lint`, and verify all Telegram tests, typechecking, and Biome checks pass.
- [x] 4.2 Smoke-test the configured menu bot and AI chat bot: send `/clear` as an unlinked private chat, confirm the reply and tracked deletion behavior without signing in, send `/clear` as a linked account, confirm the link is still active on both bots, and try `/clear` outside a private chat when reproducible; record results without exposing credentials or tokens.
- [x] 4.3 Run `graphify update .` from the repository root after the code and documentation changes, verifying the knowledge graph updates successfully without changing application behavior.

## Workflow follow-up

- Archive `fix-telegram-bot-message-chain`, `split-telegram-bot-ai-and-menu`, `add-telegram-menu-submenus`, and this change in dependency order after review.
- Verify the archived `core/telegram-bot` and `telegram-chat-hygiene` specs contain no flat-history or full-wipe promise that conflicts with Telegram's message-ID deletion constraints.