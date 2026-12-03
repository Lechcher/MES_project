# Tasks

## 1. Panel model and role-aware keyboards

- [x] 1.1 In `backend/src/telegram/menu.ts`, introduce the command/action registry and bounded `menu:open:*`, `menu:run:*`, and `menu:main` callback parsing with explicit legacy mappings; add focused assertions in `menu.test.ts` and verify them with `cd backend && bun test src/telegram/menu.test.ts`.
- [x] 1.2 Implement main-menu and submenu text/keyboard builders for Dashboard, Profile, Tickets, Projects, Notifications, Audit log, Server status, New ticket, Help, and Sign out, including slash-command guidance and Main menu actions; extend the role-matrix tests to verify hidden entries, ticket-creator gating in both Tickets and New ticket, callback prefixes, and every panel with `cd backend && bun test src/telegram/menu.test.ts`.

## 2. Navigation, execution, and authorization

- [x] 2.1 Extend `chain.test.ts` traffic capture for `editMessageText`, then implement in-place submenu/Main menu navigation, harmless not-modified handling, exactly-once acknowledgement, and safe unknown-callback responses; verify main → submenu → Main menu, repeated navigation, invalid callbacks, and absence of feature execution with `cd backend && bun test src/telegram/chain.test.ts`.
- [x] 2.2 Route `menu:run:*` leaf actions through the existing dashboard, profile, ticket, project, notification, audit, status, and ticket-creation helpers without changing slash-command registrations; update immediate-execution tests to use leaf callbacks and verify action/slash parity and single replies with `cd backend && bun test src/telegram/chain.test.ts src/telegram/commands`.
- [x] 2.3 Enforce the shared registry gates again on panel opening and action dispatch, including legacy and manually crafted callbacks; add real-chain cases for forbidden panels/actions, changed roles, revoked links, and unlinked taps, and verify one refusal/acknowledgement with no protected reply using `cd backend && bun test src/telegram/chain.test.ts`.
- [x] 2.4 Confirm that submenu registration does not consume ticket-draft text, `/cancel`, `/tickets [search]`, `/projects [search]`, unknown commands, or ordinary text; add regression coverage where missing and verify the menu and feature suites with `cd backend && bun test src/telegram/chain.test.ts src/telegram/commands`.

## 3. Safe sign-out and documentation

- [x] 3.1 Implement keyboard Sign out as confirmation-only, with Main menu cancellation and `menu:run:logout` as the sole keyboard revocation action while `/logout` stays immediate; test legacy Sign out, cancel, confirm, shared-link revocation, and post-logout callback refusal with `cd backend && bun test src/telegram/chain.test.ts src/telegram/commands/logout.test.ts`.
- [x] 3.2 Update `TELEGRAM_BOT_ARCHITECTURE.md` and the Telegram section of `docs/DEVELOPMENT.md` with the panel hierarchy, action/helper reuse, current-permission checks, legacy callback behavior, Sign out confirmation, and `/help` rollback refresh; verify the documented callback values and commands match `menu.ts` and the design matrix.

## 4. Integration verification

- [x] 4.1 Run `cd backend && bun test src/telegram/menu.test.ts src/telegram/chain.test.ts src/telegram/commands`, `bun run typecheck`, and `bun run lint`, and verify all Telegram tests, typechecking, and Biome checks pass.
- [x] 4.2 Run the complete `cd backend && bun test` suite and verify no new failures; distinguish any unrelated pre-existing flakes in the implementation summary rather than suppressing them.
- [x] 4.3 Smoke-test the configured Telegram menu bot with both a technical role and a restricted role: open every authorized submenu, return to Main menu, run each leaf action, check search guidance and ticket creation, try legacy/unknown callbacks where reproducible, cancel and confirm Sign out, and verify the AI bot's shared-session behavior; record the observed results without exposing credentials or tokens.
- [x] 4.4 After the code and documentation changes, run `graphify update .` from the repository root and verify the knowledge graph updates successfully without changing application behavior.

## Workflow follow-up

- After review, archive `fix-telegram-bot-message-chain` and `split-telegram-bot-ai-and-menu` in dependency order if they are still unarchived, then archive this change.
- Verify the archived `core/telegram-bot` specification describes top-level buttons as navigation and leaf buttons as feature actions, with no remaining flat-keyboard contradiction.
