# Tasks

## 1. Language catalogs, resolution, and persistence

- [x] 1.1 Inventory every inlined user-facing string in `backend/src/telegram/` (via grep over `render.ts`, `menu.ts`, `ai-chat.ts`, `guard.ts`, `commands/*`) and create `backend/src/telegram/language/en.ts` (base catalog + `MessageId` union), `vi.ts` (`Record<MessageId, string>`), and `t()` with `{placeholder}` substitution and English fallback for a missing entry; verify with a unit test asserting key parity between catalogs and that an unknown id/missing entry returns English.
- [x] 1.2 Add a `telegram_language_prefs` table (`telegram_user_id` primary key, `language`, `updated_at`) to `backend/src/db/schema.ts` and a drizzle migration `0005_*.sql` with its journal entry; verify the migration applies cleanly against the dev/test database and existing migration tests still pass.
- [x] 1.3 Implement `getStoredLanguage` / `setStoredLanguage` / `resolveChatLanguage(stored, clientLanguageCode)` following the design's resolution order (stored wins, `vi*` → Vietnamese, else English); verify with unit tests covering each precedence step and `vi-VN`-style regional codes.

## 2. Language middleware and the `/language` command

- [x] 2.1 Extend `BotContext` with the resolved language, add `languageMiddleware` (seeded `en`), and mount it first in `configurePreLogin` ahead of `/clear`, `/login`, and the guard; verify the existing Telegram test suite still passes and a chain test shows an unlinked Vietnamese-client chat receiving the Vietnamese login prompt.
- [x] 2.2 Add `commands/language.ts` — an inline-keyboard picker (`lang:en` / `lang:vi`), a `/language en|vi` text form that re-shows the picker on unknown input, persistence on choice, and a confirmation in the chosen language — mounted pre-login on both bots; verify with unit tests plus chain tests that an unlinked chat can set the language, that re-picking replaces the stored choice, and that the login instructions afterwards are in the chosen language.
- [x] 2.3 Document `/language` in `docs/DEVELOPMENT.md` and update the pre-login surface list in `TELEGRAM_BOT_ARCHITECTURE.md`; verify the documented command names and picker behavior match `commands/language.ts` exactly.

## 3. Localize the shared surfaces

- [x] 3.1 Parameterize `render.ts` (login prompt, signed-in command menu, dashboard, profile, page footer) by language and update every call site (`guard.ts`, `menu.ts`, `commands/dashboard.ts`, `commands/profile.ts`); verify with new Vietnamese cases in `render.test.ts` and that all existing render tests still pass.
- [x] 3.2 Convert the `MENU_ACTIONS` / `MENU_COMMANDS` label tables to catalog ids resolved at render time so keyboard labels, submenu panels, and confirmations are localized together; verify `menu.test.ts` covers the Vietnamese main menu and one submenu.

## 4. Localize command replies, refusals, and push wrappers

- [x] 4.1 Route every user-facing reply in `commands/` (`features.ts`, `newticket.ts`, `login.ts`, `logout.ts`, `clear.ts`, `ask.ts`, `dashboard.ts`) through the catalogs; verify the command unit tests and a chain test that runs one command per surface in Vietnamese.
- [x] 4.2 Localize the guard refusal, the unknown-command and stray-text fallbacks in `bot.ts`, the callback-query refusal, and the error-containment reply; verify with chain tests sending each surface from a Vietnamese-language chat.
- [x] 4.3 Localize the notification engine's Telegram push wrapper per recipient from the stored language preference, falling back to English on any read failure; verify existing notification delivery tests still pass and a new test covers the Vietnamese wrapper.

## 5. Integration verification

- [x] 5.1 Run `cd backend && bun test src/telegram` and `bun run typecheck`, and `bunx biome check backend/src/telegram` from the repository root; verify every Telegram test passes with no typecheck or lint errors.
- [x] 5.2 Update `TELEGRAM_BOT_ARCHITECTURE.md` with the language module (catalogs, middleware, resolution precedence, fallback) and confirm every documented string, command, and guarantee matches the catalogs and middleware; verify `openspec validate "add-telegram-bot-language-support" --strict` passes.
- [x] 5.3 Run `graphify update .` from the repository root after the code and documentation changes; verify the knowledge graph updates successfully without changing application behavior.
- [x] 5.4 Restart the backend from the new code and smoke-test both bots live: pick Tiếng Việt with `/language` from an unlinked private chat, confirm the login prompt and every later reply on both bots are Vietnamese, sign in, confirm the signed-in menus and a command reply are Vietnamese, and confirm the choice survives a `/logout` and re-link; record results without exposing credentials or tokens.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.