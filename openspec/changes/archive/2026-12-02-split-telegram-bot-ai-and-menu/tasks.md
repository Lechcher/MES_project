# Tasks

## 1. Two-token settings resolution

- [x] 1.1 Add `ai_bot_token` (nullable text) and `ai_bot_enabled` (boolean, default false) to `telegram_bot_settings` in `backend/src/db/schema.ts` and generate the Drizzle migration (`cd backend && bun run db:generate`); verify the migration is additive only (new columns, no drops) and applies with `bun run db:migrate`.
- [x] 1.2 In `backend/src/config.ts`, read `TELEGRAM_AI_BOT_TOKEN` and `TELEGRAM_AI_BOT_ENABLED` (the AI bot defaults to disabled), and document both in `backend/.env.example`; verify with `cd backend && bunx tsc --noEmit` that the config type compiles.
- [x] 1.3 In `backend/src/telegram/settings.ts`, split resolution into `resolveMenuBotSettings` (existing token ladder: row → `TELEGRAM_BOT_TOKEN` → old webhook token) and `resolveAiBotSettings` (row → `TELEGRAM_AI_BOT_TOKEN`), both sharing the AI endpoint/key/model/quota resolution and keeping secrets masked; verify with `cd backend && bun test src/telegram/settings.test.ts` that existing resolution tests still pass.
- [x] 1.4 Add settings tests covering: only one bot enabled with a token starts and the other stays inert; the AI bot is disabled by default even when the menu bot is enabled; the AI bot token's presence flag mirrors `botTokenSet`; verify with `cd backend && bun test src/telegram/settings.test.ts` that the new cases fail before 1.3 and pass after.

## 2. Split composition and supervision

- [x] 2.1 In `backend/src/telegram/bot.ts`, extract `configurePreLogin` (login commands + auth guard) and compose `configureMenuBot` (pre-login → features → dashboard → profile → text fallback) and `configureAiBot` (pre-login → `/ask`, `/model` → free-text question handler), keeping every handler's body and order otherwise unchanged; verify with `cd backend && bun test src/telegram/` that existing command suites still pass.
- [x] 2.2 Generalize `startTelegramBot` into `startPollingBot({ token, enabled, configure, label }, deps, options)` preserving the 409-retry/backoff/stop semantics, and add `startTelegramBots(deps)` returning `{ menu, ai }`; register the push sender only from the menu bot's instance; verify with `cd backend && bun test src/telegram/bot.test.ts` that the supervision tests still pass.
- [x] 2.3 In `backend/src/index.ts`, start both bots and stop both on `beforeExit`, keeping the API service independent of either bot's lifecycle; verify with `cd backend && bunx tsc --noEmit` and by reading the startup path that a disabled or token-less bot only logs one line.
- [x] 2.4 Extend the chain-test pattern into per-bot chain tests: menu bot feature replies unchanged and AI bot free text reaching the agent; verify the new cases fail before 2.1 and pass after with `cd backend && bun test src/telegram/`.

## 3. Menu bot inline keyboard and callbacks

- [x] 3.1 Extract each feature command's reply-producing body into an exported helper the slash command and the callback can both call, without changing any reply text; verify with `cd backend && bun test src/telegram/commands/` that the feature, dashboard and profile suites still pass.
- [x] 3.2 Create `backend/src/telegram/menu.ts` rendering the inline keyboard from the same role gates `renderHelp`/`commandMenu` use (buttons only for features the viewer's roles unlock), with namespaced `callback_data` (`menu:<action>`), and mount the menu on `/start` and `/help` for linked viewers; verify with `cd backend && bun test src/telegram/menu.test.ts` that role-gated buttons appear and others do not.
- [x] 3.3 Add `callback_query` handlers that call the shared feature helpers and answer every callback exactly once with `answerCallbackQuery`, and make the guard refuse an unlinked callback with `answerCallbackQuery({ show_alert: true })` and the login hint; verify with `cd backend && bun test src/telegram/chain.test.ts` that a button tap equals the slash reply, an unlinked tap is refused, and no callback goes unanswered.
- [x] 3.4 Point `/ask` and `/model` on the menu bot at the AI chat bot (no agent call, no budget spent) and make the AI bot answer feature commands with a pointer to the menu bot; verify with `cd backend && bun test src/telegram/chain.test.ts` that both redirects reply exactly once.

## 4. AI chat bot free text

- [x] 4.1 Add the AI bot's `message:text` handler: trim the text, reply with the usage hint for empty input without an agent call, and otherwise run the same `askAgent` path as `/ask` (same budget, model resolution, unavailable/budget replies); verify with `cd backend && bun test src/telegram/chain.test.ts` that a free-text question produces exactly one reply.
- [x] 4.2 Add cases for free text when the endpoint is unconfigured (plain unavailability notice), for an unlinked chat (login prompt, no agent call), and for an empty message (usage hint, no budget spent); verify with `cd backend && bun test src/telegram/chain.test.ts` that they fail before 4.1 and pass after.

## 5. Settings API and website editor

- [x] 5.1 Extend the GraphQL bot settings type and save input with `aiBotToken` (masked), `aiBotTokenSet` (non-null boolean) and `aiBotEnabled`, and wire them through `backend/src/graphql/resolvers/settings.ts`; verify with `cd backend && bun test src/graphql/` that settings schema and resolver tests pass.
- [x] 5.2 Update the frontend queries/types and `frontend/src/components/settings/telegram-bot.tsx` to edit the AI bot token and switch, keeping the write-only-secret behavior in `buildBotSaveInput` (an untouched secret is omitted); verify with `cd frontend && bun test src/components/settings/telegram-bot.test.ts` and `cd frontend && bunx tsc --noEmit`.

## 6. Documentation and full verification

- [x] 6.1 Update `docs/DEVELOPMENT.md` and `backend/.env.example` for the two bots (creating the second token with @BotFather, independent enable flags, `/ask` moving to the AI bot); verify the documented commands run as written.
- [x] 6.2 Run the full backend suite (`cd backend && bun test`), the frontend unit tests for the touched files, and both typechecks; verify no new failures beyond the pre-existing shoptify hook-timeout flakes.
- [x] 6.3 Run Biome on the touched files (`bunx biome check --write` at the root) and confirm no lint errors remain; verify with `bunx biome check backend/src/telegram frontend/src/components/settings`.

## Workflow follow-up

- Archive the change with `openspec archive change split-telegram-bot-ai-and-menu` after review, then verify `openspec list` shows it archived.
- Before release, smoke test both bots with real tokens: link once on the menu bot, confirm the AI bot accepts the same identity, tap each menu button, ask a free-text question, and sign out on one bot to confirm the other refuses the next message.