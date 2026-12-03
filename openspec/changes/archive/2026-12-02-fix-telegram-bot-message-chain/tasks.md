# Tasks

## 1. Fix the broken middleware chain

- [x] 1.1 In `backend/src/telegram/commands/login.ts`, change the `/login` `composer.on("message:text")` handler to accept `next` and call it for every message whose text does not start with `/login` (every early return that previously dropped the message now yields the chain); verify by reading the handler that no code path returns without either replying or calling `next()`.
- [x] 1.2 Audit every other `composer.on(...)` / `bot.on(...)` registration under `backend/src/telegram/` (login text handler, the `/newticket` draft continuation in `commands/features.ts`, the terminal fallback and `bot.catch` in `bot.ts`) and confirm each either handles the message or calls `next()`; verify by listing each registration site and its outcome, expecting no change outside `login.ts`.
- [x] 1.3 Add a failing-first chain test in `backend/src/telegram/chain.test.ts` that builds a real grammY `Composer` through `configureBot`, feeds a fake update for plain text, and asserts the reply is the help fallback; verify the test fails on the current code with no reply recorded (confirming the defect) before 1.1 is credited.
- [x] 1.4 Re-run the chain test from 1.3 after 1.1 and confirm it now passes, plus a case where a linked chat sends `/ask <question>` and the AI surface is reached (agent call stubbed at its module seam); verify with `cd backend && bun test src/telegram/chain.test.ts`.

## 2. Mount the missing command surfaces

- [x] 2.1 In `backend/src/telegram/bot.ts`, import and mount `registerDashboardCommands` and `registerProfileCommands` in `configureBot` after `registerFeatureCommands` and before `registerAskCommands` (both behind the guard); verify with `cd backend && bun test src/telegram/` that existing dashboard/profile command tests still pass.
- [x] 2.2 Extend the chain test with cases for a linked chat sending `/dashboard` and `/profile`: each produces exactly one reply built from the linked viewer's data; verify both cases fail before 2.1 and pass after, run with `cd backend && bun test src/telegram/chain.test.ts`.

## 3. Wire the post-login dashboard

- [x] 3.1 In `backend/src/telegram/commands/login.ts`, replace the bare confirmation replies after a successful `/link` and after a successful `/login` credentials sign-in with the shared `showDashboard` call (building the viewer context the same way the guard does, passing `reply: (text, options) => ctx.reply(text, options)`); verify with `cd backend && bun test src/telegram/commands/login.test.ts` that the login tests still pass.
- [x] 3.2 Add a login-test case asserting that after a successful link code or credential sign-in the reply is the dashboard summary (identity, command menu, counts) rather than a bare confirmation line; verify it fails before 3.1 and passes after, run with `cd backend && bun test src/telegram/commands/login.test.ts`.

## 4. Full verification

- [x] 4.1 Run the full backend suite (`cd backend && bun test`) and the typecheck (`cd backend && bun run typecheck` or the project's equivalent script from `docs/DEVELOPMENT.md`); verify zero failures.
- [x] 4.2 Run Biome on the touched files (`bunx biome check --write` at the root) and confirm no lint errors remain; verify with `bun run lint` from the root or the backend package script.
- [x] 4.3 Update `openspec/specs/core/telegram-bot/spec.md` documentation touchpoints if the archive step is deferred — otherwise leave for archive; verify no stale claim remains that `/dashboard` or `/profile` are unavailable (search the docs and specs for those command names).

## Workflow follow-up

- Archive the change with `openspec archive change fix-telegram-bot-message-chain` after review, then verify `openspec list` shows it under the archive and `openspec status` reports a complete tree.
- Before release, run the documented manual smoke test against a real bot token: `/start`, `/link`, `/ask`, `/dashboard`, `/profile`, `/help`, `/logout`, and an unknown command — expecting exactly one reply each.