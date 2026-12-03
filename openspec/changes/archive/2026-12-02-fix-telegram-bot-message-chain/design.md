# Design

## Context

Motivation and scope are in `proposal.md` (see "Why"). The facts that constrain
the approach:

- The bot mounts one grammY `Bot<BotContext>` in `configureBot`
  (`backend/src/telegram/bot.ts`) in this fixed order: login commands → auth
  guard → feature commands → AI commands → text fallback → `bot.catch`.
- `registerLoginCommands` (`commands/login.ts`) registers `/start`, `/help`,
  `/link`, then `composer.on("message:text")` for `/login`, then `/logout`.
  That text handler returns without `next()` for every non-`/login` text, so
  everything registered after it (guard, features, AI, fallback) never runs for
  text messages.
- `commands/dashboard.ts` (`registerDashboardCommands`, `showDashboard`) and
  `commands/profile.ts` (`registerProfileCommands`) exist, are unit-tested and
  are named by `/help` (`render.ts` `renderHelp`), but are not mounted.
- Every existing command test stubs the composer
  (`commands/ask.test.ts`: `command: (name, handler) => handlers.set(name, handler)`,
  `on: () => {}`), so chain ordering — the actual defect — is invisible to the
  suite. Backend dependencies are not installed in this checkout, so the change
  is verified by reading the registration sites plus the new chain test, run in
  CI where `node_modules` exists.

## Goals / Non-Goals

**Goals:**
- Every message reaches exactly one terminal handler — no silent drops.
- `/ask` and every other already-implemented command answer again.
- `/dashboard` and `/profile` exist at runtime, behind the guard.
- A regression test that fails if the chain is ever broken again.

**Non-Goals:**
- Not re-designing the command surface, the auth model, or the AI agent.
- Not changing per-command handler bodies (they are already correct and
  unit-tested), GraphQL shapes, DB schema, or settings precedence.
- Not adding the vendored Telegram Web client's flows (that is the separate
  `core/telegram-web-client` capability).
- Not converting the test suite away from stubbed composers wholesale — the
  chain test is additive.

## Decisions

### 1. Scope the login handler instead of moving it

The login handler keeps its position (the pre-login surface must stay ahead of
the guard) but stops being a chain terminator: it matches only `/login …` text
and calls `next()` for everything else.

- *Alternative A — move the handler after the guard*: rejected. The `/login`
  credentials fallback exists precisely for unlinked chats; behind the guard it
  would be unreachable and the spec's credential-fallback scenario would break.
- *Alternative B — register `/login` as a `bot.command`*: rejected. `/login
  email password` needs the whole text, and `command()` matching plus the
  guard's own pre-login carve-outs would be a second, subtler ordering rule.
  Keeping one explicit `on("message:text")` that always yields is the smallest
  true fix.
- *Chosen* — keep position, add the yield. The handler signature gains `next`
  and every early return becomes `return next()`.

### 2. Mount the missing surfaces in one place, in spec order

`configureBot` gains `registerDashboardCommands` and `registerProfileCommands`
between the feature surface and the AI surface (any position after the guard
works; this keeps the file's existing "feature → AI" narrative intact and puts
both behind the guard, so `ctx.viewerContext` is always present).

- *Alternative — register them inside `registerFeatureCommands`*: rejected.
  They are separate modules with their own registration functions and tests;
  `bot.ts` is the single mount point and stays that way.

### 3. Wire the post-login dashboard through the existing shared function

`commands/login.ts` already has everything it needs except the render: both
`/link` and the `/login` credentials path call `loadViewer` after linking.
Their confirmation replies become `showDashboard({ reply: ctx.reply.bind(ctx), viewer, viewerCtx })`
(the viewer context is built there exactly as the guard builds it), matching
the dashboard module's documented "shared by the post-login path" contract.

- *Alternative — leave the bare confirmation line*: rejected. The spec's
  "Dashboard after login" scenario already requires the summary; this closes a
  gap the restored-render commit left behind.

### 4. Test the chain, not the handlers

New file `backend/src/telegram/chain.test.ts` drives the real composer: a
`new Composer<BotContext>()` fed through `configureBot`, updates constructed as
plain objects (`{ message: { text, chat: { id }, from: { id } } }`) passed to
`bot.handleUpdate(...)` with `ctx.reply` recorded on a stub. Cases:

1. linked chat + `/ask question` → the AI handler's recorded reply (agent call
   stubbed at the module seam);
2. unlinked chat + `/ask question` → login prompt, and no AI/feature reply;
3. linked chat + `/dashboard`, `/profile` → recorded replies;
4. linked chat + `/start` after a non-login text → proof the chain still runs;
5. any chat + unknown text → the fallback reply, exactly once;
6. an update whose text handler throws → `bot.catch` reply, chain alive.

Case 4 and 5 are the regression pins for the original defect: they fail on the
current code (no reply at all) and pass once the login handler yields.

- *Alternative — integration test against a live Telegram token*: rejected for
  unit scope (secrets, network, flaky); the documented manual smoke test stays
  the final check before release.

### 5. Audit the whole module for the same defect

One read-through of every `composer.on(...)` / `bot.on(...)` registration in
`backend/src/telegram/` (currently: `login.ts` `/login`, `features.ts` draft
continuation — already correct, `bot.ts` fallback — terminal by design). No
code change expected beyond `login.ts`; the audit is recorded in `tasks.md` so
it is not silently skipped.

## Risks / Trade-offs

- **A handler behind the guard now runs for unlinked chats' text** → the guard
  itself refuses before any handler runs, so no data exposure; covered by
  chain-test case 2.
- **Mounting new commands changes `/help`'s truthfulness** → `/help` already
  advertises them; mounting makes it accurate rather than changing it.
- **Post-login dashboard adds three domain reads per login** (department, tickets
  count, notifications count) → each is already viewer-scoped and wrapped in
  the dashboard module's `count()` helper, which swallows authorization failures
  into a dash; worst case is one extra refused read, no new failure mode.
- **The chain test is sensitive to registration order** → that is the point;
  any future reordering in `bot.ts` must keep the pre-login surface ahead of the
  guard, which the test states explicitly.

## Migration Plan

- Backend-only change; no schema or API migration.
- Deploy with the backend; a running instance picks the chain up on restart
  (`startTelegramBot` builds a fresh instance each start).
- Rollback: revert the two touched source files — the chain returns to its
  current (broken) state; nothing persists what the new chain did.

## Open Questions

None. The symptom, root cause, and fix scope were confirmed with the user
before this change was created.