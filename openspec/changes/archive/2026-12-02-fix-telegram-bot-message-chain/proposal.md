# Proposal

## Why

The MES Telegram bot's AI chat is broken at the middleware-chain level: a
linked viewer who sends `/ask <question>` gets **no reply at all** — not an
answer, not a refusal, silence. Only `/start`, `/help` and `/link` still
answer, because those are the only commands registered *before* the handler
that breaks the chain.

`registerLoginCommands` mounts its `/login` text handling as a
`message:text` middleware. In `configureBot` it is registered before the
authentication guard and before the feature, dashboard, profile and AI command
surfaces. The handler inspects the text, finds it is not `/login`, and
**returns without calling `next()`** — and in grammY a middleware that does not
call `next()` terminates the chain. Every text message that is not `/login`
therefore never reaches the guard, the commands, or the fallback: `/ask`,
`/tickets`, `/projects`, `/notifications`, `/newticket`, `/audit`, `/status`,
`/model`, `/logout`, `/dashboard`, `/profile` and plain chat text are all
silently dropped, and an unlinked chat never even receives the login
instructions it should get. The `/help` menu advertises a surface the bot
cannot actually serve.

A second gap sits in the same chain: `/dashboard` and `/profile` are
implemented and tested, are required by the `core/telegram-bot` spec, and are
listed by `/help`, but they were never mounted in `configureBot` — so they are
unreachable even after the chain is fixed, and the post-login dashboard that
the spec requires after a successful `/link` or `/login` was never wired
either.

No existing test caught this because every command test stubs the composer
(`command: (name, handler) => handlers.set(...)`, `on: () => {}`): the handlers
are unit-tested in isolation and the real registration order — the one thing
that decides whether a command runs at all — is never exercised.

## What Changes

- **Make the login text handler yield the chain.** It handles `/login …` and
  nothing else; for every other message it calls `next()` so the guard and the
  rest of the chain run. An unlinked chat is then refused with the login
  instructions by the guard instead of being ignored.
- **Mount the missing command surfaces** in `configureBot`, behind the guard:
  `/dashboard` and `/profile`.
- **Wire the post-login dashboard**: a successful `/link` or `/login` confirms
  with the shared dashboard summary the spec already requires, instead of a
  bare confirmation line.
- **Add chain-level regression tests** that drive the real grammY composer
  with a fake update (no stubbed composer): `/ask` reaches the AI handler for a
  linked chat; an unlinked chat receives the login prompt (never silence);
  `/dashboard` and `/profile` answer; unknown text receives the fallback reply.
- **Audit every handler registration** in the telegram module for the same
  defect (a handler that neither handles the message nor calls `next()`), so no
  other surface can swallow the chain.

## Capabilities

### New Capabilities

None. This change repairs existing capabilities; no new capability is
introduced.

### Modified Capabilities

- `core/telegram-bot`: the authentication requirement is extended to cover
  every incoming message (not just commands) — an unlinked chat must be
  refused, never ignored; a new requirement pins that no handler may silently
  drop a message; the AI-answer requirement gains an "always answers" scenario
  (answered, unavailable, or budget-refused — never silent); the dashboard and
  profile requirements gain "reachable as a mounted command" scenarios; and
  the "dashboard after login" requirement gains a post-link/post-login
  confirmation scenario.

## Impact

- Affected code: `backend/src/telegram/bot.ts` (mount order),
  `backend/src/telegram/commands/login.ts` (chain yield, post-login
  dashboard), a new chain-level test file under `backend/src/telegram/`.
- No API contract, GraphQL schema, database schema, or dependency changes.
- No breaking changes: commands that previously worked keep their behavior;
  commands that were silently dropped start answering.
- Existing per-command unit tests stay as they are; the new chain test covers
  the ordering they cannot see.