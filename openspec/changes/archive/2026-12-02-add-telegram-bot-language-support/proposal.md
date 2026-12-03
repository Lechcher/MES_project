# Proposal

## Why

Both Telegram bots reply only in English, while the web app already ships an
English/Vietnamese locale pair (`frontend/messages/en.json` + `vi.json`).
Vietnamese-speaking staff who use the bots daily must read every menu, login
prompt, and reply in a second language, and a user whose Telegram client is set
to Vietnamese has no way to make the bots match it.

## What Changes

- Add a shared language module for both bots with a **English + Vietnamese
  message catalog** covering every bot-generated, user-facing string: login
  prompt, `/help` menus, inline-keyboard labels, command replies and
  confirmations, guard refusals, fallback/error replies.
- Add a `/language` command on **both bots** that lets the user pick
  English or Tiếng Việt, persisted **per Telegram user id** so the choice works
  **before login** (like `/clear`) and survives restarts and relinking.
- Default the language from the Telegram client's `language_code`
  (`vi*` → Vietnamese, anything else → English) until the user picks one;
  a missing translation falls back to English, never to a raw key.
- Render every bot reply, inline keyboard, and notification push wrapper in the
  chat's resolved language.
- Small DB addition: a `telegram_language_prefs` table keyed by Telegram user
  id (plus a drizzle migration), deliberately separate from the MES-user-keyed
  `telegram_user_prefs` so an unlinked chat can hold a preference.
- Update `TELEGRAM_BOT_ARCHITECTURE.md` and `docs/DEVELOPMENT.md`.

Out of scope: the website's locale handling (already shipped), the AI agent's
system prompt and tool descriptions (the agent's free-text answers already
follow the language of the question), and the *content* of domain notification
templates (stored data, not bot chrome).

## Capabilities

### New Capabilities

- `telegram-bot-language`: language selection and resolution for the two bots —
  the `/language` command, per-Telegram-identity persistence, the
  client-language default, the English/Vietnamese catalogs, the fallback rule,
  and localized rendering of every bot reply on both bots.

### Modified Capabilities

- `core/telegram-bot`: every reply the bot sends (menus, prompts, command
  results, push wrappers) is delivered in the chat's resolved language, and the
  shared pre-login surface gains the `/language` command.

## Impact

- `backend/src/telegram/` — new `language.ts` (resolution + catalogs),
  `commands/language.ts`; localization applied in `render.ts`, `menu.ts`,
  `ai-chat.ts`, `guard.ts`, `commands/*`, `bot.ts`.
- `backend/src/db/schema.ts` — new `telegram_language_prefs` table plus a
  drizzle migration; no change to existing tables or rows.
- Tests — new unit tests for the catalogs and resolution; existing chain and
  unit tests run against a locale-parameterized send seam.
- Docs — `TELEGRAM_BOT_ARCHITECTURE.md`, `docs/DEVELOPMENT.md`.
- No change to the GraphQL contract, authorization, or domain functions.