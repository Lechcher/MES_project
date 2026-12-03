# Design

## Context

Motivation and scope are in `proposal.md`. The facts that shape the approach:

- One bot is constructed and started in `backend/src/telegram/bot.ts`
  (`startTelegramBot`), mounted by `configureBot`, and stopped from
  `backend/src/index.ts:567`. The supervisor already retries Telegram's 409 on
  a fresh instance with a bounded backoff and returns a `BotHandle`.
- The composition is already modular: `registerLoginCommands`,
  `registerFeatureCommands`, `registerDashboardCommands`,
  `registerProfileCommands`, `registerAskCommands`, plus the auth guard in
  `guard.ts` and the terminal text fallback. Splitting is therefore mostly
  re-composition, not rewriting handlers.
- `resolveBotSettings` (`settings.ts`) resolves one token and one enable flag
  from the singleton `telegram_bot_settings` row, the environment, and the old
  webhook row. The AI endpoint/key/model live in the same row.
- `telegram/sender.ts` holds one module-level sender registered at bot start;
  the notification engine's push channel uses it.
- The guard resolves `ctx.from.id`, which Telegram also sets on
  `callback_query` updates — but the current pre-login and fallback handlers
  only match `message:text`, so keyboard callbacks need explicit treatment.
- `fix-telegram-bot-message-chain` (applied, not archived) added
  `chain.test.ts`: real grammY `Bot` + `handleUpdate` + captured
  `sendMessage`, with the `bot_command` entity that `Context.has.command`
  requires. The same harness pattern works for `callback_query` updates.

## Goals / Non-Goals

**Goals:**
- Two bots, independently enabled, tokened, supervised, and stopped.
- One shared definition of the pre-login + guard surface mounted on both.
- A role-gated inline keyboard menu whose taps behave like the slash commands.
- Free-text questions on the AI bot, with the read-only boundary enforced in
  the tool set, not the prompt.

**Non-Goals:**
- No change to the agent's tools, domain functions, authorization table, or
  the shared `telegram_links` session model.
- No per-bot link tables, no second login flow, no new dependencies.
- No redesign of the web client's MTProto module
  (`core/telegram-web-client`).
- No rewording of feature replies beyond the new menu and redirect texts.

## Decisions

### 1. Split composition, keep one pre-login definition

`bot.ts` exports `configureMenuBot` and `configureAiBot`, both built from a
shared `configurePreLogin(bot, deps)` that mounts `registerLoginCommands` then
`authMiddleware`. The menu bot then mounts the feature, dashboard and profile
surfaces, the menu callbacks, the AI redirects and the text fallback; the AI
bot mounts `registerAskCommands`, the feature-command pointer and the
free-text question handler.

- *Alternative — copy the login/guard registration into each bot*: rejected;
  the shared-link requirement makes one definition the only safe option.
- *Alternative — keep one `configureBot` with a flag*: rejected; a flag-driven
  mega-function hides exactly the surface differences this change exists to
  make explicit.

### 2. Generalize the supervisor instead of duplicating it

`startTelegramBot` becomes a thin wrapper over
`startPollingBot({ token, enabled, configure, label }, deps, options)` that
keeps the existing retry/backoff/stop semantics and labels its log lines with
the bot's role. `startTelegramBots(deps)` resolves both bots' settings and
starts them independently, returning `{ menu, ai }`; `index.ts` stops both on
`beforeExit`. The menu bot's instance is the one that registers
`setTelegramSender`; the AI bot never registers a sender, so push delivery is
unaffected by the AI bot's lifecycle.

- *Alternative — two copies of the retry loop*: rejected; the 409 semantics are
  subtle (fresh instance per attempt, sender re-registration) and belong in one
  place.

### 3. Settings: one row, two token/enable pairs

`telegram_bot_settings` gains `ai_bot_token` (text, nullable) and
`ai_bot_enabled` (boolean, default false). Resolution splits into
`resolveMenuBotSettings` (existing token ladder: row → `TELEGRAM_BOT_TOKEN` →
old webhook token) and `resolveAiBotSettings` (row → `TELEGRAM_AI_BOT_TOKEN`),
both sharing the AI endpoint/key/model/quota resolution. The AI bot is
**disabled by default**: being enabled on the menu side does not enable it, so
an upgrade never starts polling a token the operator did not choose.

- *Alternative — a second settings table*: rejected; the settings editor edits
  one Telegram panel and one row keeps the read-or-create singleton simple.
- *Alternative — reuse `TELEGRAM_BOT_TOKEN` for both*: rejected; two bots need
  two distinct tokens, and silently polling the same token twice would produce
  permanent 409 conflicts.

### 4. Keyboard callbacks reuse the feature bodies, not copies

New `telegram/menu.ts` owns the keyboard layout and the `callback_query`
handlers. Each feature command's reply-producing body is extracted into an
exported helper (for example `replyTickets(ctx)`), which the slash command and
the callback both call; `callback_data` is namespaced `menu:<action>` and the
keyboard is built from the same role gates `renderHelp`/`commandMenu` already
use, so a role never sees a button it cannot run. Every callback is answered
with `answerCallbackQuery` exactly once.

- *Alternative — re-implement each feature inside the callback*: rejected;
  duplicated feature bodies drift and double the authorization review.
- *Guard behavior for callbacks*: an unlinked `callback_query` is answered
  with `answerCallbackQuery({ text: <login hint>, show_alert: true })` and
  nothing runs — `ctx.reply` on a callback is not a reliable refusal surface.

### 5. AI bot free text is a thin adapter over the existing `/ask` path

After the guard and `registerAskCommands`, the AI bot's `message:text` handler
trims the text: empty → the usage hint with no agent call; a `/`-prefixed
unknown command → the "I only answer questions" pointer; otherwise the same
`askAgent` call `/ask` makes, with the same budget, model resolution and
unavailable/budget replies.

- *Alternative — a separate free-text agent*: rejected; one agent, one system
  prompt, one budget, one read-only boundary.

### 6. Settings API and editor grow additively

The GraphQL settings type gains `aiBotToken` (masked), `aiBotTokenSet`
(non-null boolean) and `aiBotEnabled`, and the save input accepts them; the
editor (`frontend/src/components/settings/telegram-bot.tsx`) adds the second
token field and switch following the existing write-only-secret pattern
(`buildBotSaveInput` omits an untouched secret). `.env.example` documents
`TELEGRAM_AI_BOT_TOKEN` and `TELEGRAM_AI_BOT_ENABLED`.

- *Alternative — a separate GraphQL type for the AI bot*: rejected; one panel,
  one settings query, less client churn.

### 7. Testing follows the chain-test pattern, per bot

New chain tests drive each real composed bot: menu bot (keyboard tap equals
slash reply, role hides buttons, unlinked callback refused, `/ask` redirects,
feature replies unchanged) and AI bot (free text reaches the agent, empty text
costs no budget, feature command points at the menu bot, unlinked text gets
the login prompt). Settings resolution tests cover the two-token ladder and
the independent enable flags.

## Risks / Trade-offs

- **Documented break: `/ask` and `/model` leave the menu bot.** → The menu bot
  redirects to the AI bot, and the change's spec records the removal; users
  with one bot token keep every menu feature and lose nothing else.
- **Two polling loops double `getUpdates` traffic.** → Different tokens, so no
  cross-bot 409; each bot keeps its own bounded backoff, and a disabled AI bot
  costs nothing.
- **Callback updates bypass `message:text` handlers.** → The guard and the
  menu callbacks are registered for `callback_query` explicitly, with a test
  for the unlinked-callback refusal; otherwise the keyboard would be an
  unauthenticated backdoor.
- **Extracting feature bodies could change replies.** → Extraction is
  mechanical, and the chain tests assert the feature replies are unchanged.
- **Operators must create a second bot with @BotFather.** → `.env.example` and
  `docs/DEVELOPMENT.md` document it, and the AI bot simply stays inert until
  they do.

## Migration Plan

1. Apply the additive Drizzle migration (`ai_bot_token`, `ai_bot_enabled`).
2. Deploy the backend: the menu bot behaves as before except `/ask` and
   `/model` redirect; the AI bot stays inert until enabled with a token.
3. Operator creates the AI bot token in @BotFather, sets
   `TELEGRAM_AI_BOT_TOKEN` (or saves it in Settings → Telegram) and enables
   the AI bot; no restart needed for the website path.
4. Rollback: revert the backend deploy — the AI bot stops and the single bot
   serves both surfaces again; the added columns are harmless to the old code.

## Open Questions

None. Token layout, interaction model, AI input style and the shared session
were confirmed with the user before this change was created.