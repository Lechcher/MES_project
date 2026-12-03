# Proposal

## Why

Today the Telegram integration is one all-in-one bot: `configureBot`
(`backend/src/telegram/bot.ts`) mounts pre-login commands, the feature
surface, `/dashboard`, `/profile`, and the AI surface (`/ask`, `/model`) on a
single grammY `Bot` with a single token. The deployment wants two **specialized
bots** instead: an **AI chat bot** that does nothing but answer questions
through the read-only agent, and a **menu bot** that serves the role-gated
feature surface through a button menu. Separating them lets each bot have its
own identity, its own enable switch and token, and its own failure domain — a
dead AI endpoint must not make the menu surface look dead too, and vice versa.

Both bots must require a linked MES account before anything beyond the
pre-login surface works, and both must run under exactly the same
`authorize()` enforcement the web surface uses. The AI bot stays strictly
read-only: it answers only by calling the fixed tool set
(`backend/src/telegram/ai/tools.ts`) — no free-text database query, no create,
update, or delete. The menu bot's menu is an inline keyboard whose buttons are
the features the linked viewer's roles unlock, and its slash commands keep
working beside it.

This change builds on `fix-telegram-bot-message-chain` (the middleware chain
repair and the mounted dashboard/profile), which is applied but not yet
archived.

## What Changes

- **Two independently started bots.** The menu bot keeps the existing
  `TELEGRAM_BOT_TOKEN`; the AI chat bot gets a new `TELEGRAM_AI_BOT_TOKEN`.
  Each has its own enable flag and token resolution, its own long-polling
  supervisor (the existing 409-retry logic), and its own lifecycle handle in
  `backend/src/index.ts`. A bot that is disabled or has no token logs one line
  and stays inert, and one bot's failure never takes the other (or the API)
  down.
- **Menu bot surface.** Pre-login commands, the guard, the feature surface,
  `/dashboard`, `/profile`, plus a new **inline keyboard menu**: the welcome
  and the signed-in menu are rendered with buttons for exactly the features
  the viewer's roles unlock (the same role gates the slash commands already
  enforce), answered through `callback_query` handlers. Every slash command
  keeps working. Plain text that is not part of a flow still gets a single
  helpful reply instead of silence. Notification push is delivered by the menu
  bot.
- **AI chat bot surface.** Pre-login commands, the guard, then `/ask`,
  `/model`, and **free-text chat**: any text message that is not a command is
  treated as a question for the read-only agent. The AI bot exposes no feature
  commands, no dashboard, no ticket creation — answering questions is all it
  does.
- **Read-only is a hard boundary, not a prompt promise.** The agent's tool set
  stays the fixed zod-schema'd wrappers over the domain query functions — no
  text-to-SQL, no generic query tool, no write tool. The existing budget,
  model catalog, per-user model preference, and graceful "unavailable" replies
  carry over unchanged.
- **One shared login.** `telegram_links` keeps its current shape (keyed by
  Telegram user id): a link made through either bot authorizes that Telegram
  identity on both. No new link table or migration for the session model.
- **Configuration surface.** `telegram_bot_settings` gains the AI bot's token
  and enable flag (migration), the GraphQL settings type/mutation exposes them
  (masked, with presence flags like the existing `botTokenSet`), the Settings →
  Telegram editor gets the second token field and switch, and `.env.example`
  documents `TELEGRAM_AI_BOT_TOKEN`.
- **BREAKING: `/ask` and `/model` leave the menu bot.** The menu bot no longer
  registers the AI surface; users ask the AI bot instead. Everything else on
  the menu bot keeps its behavior.

## Capabilities

### New Capabilities

None. The two surfaces already exist as capabilities of the Telegram bot; this
change reshapes how they are deployed and presented.

### Modified Capabilities

- `core/telegram-bot`: configuration requirement now covers two bots with
  independent tokens and enable flags; the authentication requirement now
  covers both bots with one shared link; the AI-answer requirement now covers
  free-text chat and states the hard read-only boundary; the menu/help
  requirement gains the inline-keyboard menu with role-gated buttons and
  callback answers; the dashboard, profile, feature, lookup, audit/status,
  ticket-creation and push requirements are explicitly scoped to the menu bot;
  and the AI surface is removed from the menu bot's command surface.

## Impact

- **Backend**: `telegram/bot.ts` (split composition and supervision),
  `telegram/settings.ts` (two token/enable resolutions), new `telegram/menu.ts`
  (keyboard rendering and callbacks), `telegram/ai/*` (reused unchanged),
  `telegram/sender.ts` (push sender = menu bot), `db/schema.ts` + one Drizzle
  migration, `graphql/schema.ts` + `resolvers/settings.ts` (new settings
  fields), `config.ts` (`TELEGRAM_AI_BOT_TOKEN`), `index.ts` (two handles).
- **Frontend**: `components/settings/telegram-bot.tsx` and its queries/types
  for the second token and switch.
- **Docs/config**: `.env.example`, `docs/DEVELOPMENT.md` bot section.
- **Tests**: chain tests per bot (the real-composer pattern from
  `chain.test.ts`), keyboard/callback tests, settings resolution tests for the
  two-token ladder, and the existing per-command suites.
- **No new dependencies**; grammY already supports inline keyboards and
  `callback_query` handling.
- **Data**: only additive schema changes (new columns); the shared
  `telegram_links` table is untouched, so existing links keep working on both
  bots.