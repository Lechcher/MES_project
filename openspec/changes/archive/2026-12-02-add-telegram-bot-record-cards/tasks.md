# Tasks

## 1. The card renderer

- [x] 1.1 Replace `renderTable` in `backend/src/telegram/render.ts` with `renderCards(lang, cards)` over a `RecordCard` shape (`primary`, optional `secondary`, `fields`), HTML-escaping every value itself, rendering a null field as the dash placeholder and a blank line between cards, and update the module's header comment; verify with unit tests in `render.test.ts` covering the card structure, escaping of a crafted title, the dash placeholder, a Vietnamese card, and clipping through the four surfaces' call sites.
- [x] 1.2 Remove the now-dead catalog keys `table.noRecords` and every `th.*` header from `backend/src/telegram/language/en.ts` and `vi.ts`; verify the catalog parity test passes with the reduced key set and that no module still references the removed ids (`bun run typecheck` plus a grep for `th.` / `table.noRecords`).

## 2. The four surfaces render cards

- [x] 2.1 Convert `/tickets` and `/projects` in `backend/src/telegram/commands/features.ts` to the design's card mapping (code/project code bold, title/name after an em dash, state · priority · progress and status fields, dash for absent progress), keeping the title line with the total and the empty-list replies unchanged, and wrapping the reply in `clipToLimit`; verify with unit tests in `features.test.ts` that a listed record shows every field the table showed and the empty reply is untouched.
- [x] 2.2 Convert `/notifications` and `/audit` in the same file to cards (template/action bold, channel · status · when and module · when fields, dash for an absent module code); verify with `features.test.ts` cases for the manager and technical-role paths, including the refusal-before-read cases that must not surface any record.
- [x] 2.3 Add chain tests in `chain.test.ts` that list one surface per language: an English chat's `/tickets` reply contains the ticket code and its fields as cards with no `<pre>` block, and a Vietnamese chat's reply contains the Vietnamese labels in the same card structure.

## 3. Documentation

- [x] 3.1 Update `TELEGRAM_BOT_ARCHITECTURE.md` — the render module's description (`<pre>` tables → record cards) and the feature-surface row of the command-group table — and add a short "How the bot shows lists" note to `docs/DEVELOPMENT.md`; verify the documented shape matches `renderCards` and the per-surface mapping in `features.ts` exactly.

## 4. Integration verification

- [x] 4.1 Run `cd backend && bun test src/telegram` and `bun run typecheck`, and `bunx biome check backend/src/telegram` from the repository root; verify every Telegram test passes with no typecheck or lint errors.
- [x] 4.2 Verify `openspec validate "add-telegram-bot-record-cards" --strict` passes and the delta specs' scenarios all have covered tests.
- [x] 4.3 Run `graphify update .` from the repository root after the code and documentation changes; verify the knowledge graph updates successfully without changing application behavior.
- [x] 4.4 Restart the backend from the new code and smoke-test live: list tickets, projects, notifications, and audit on the menu bot in English, switch the chat to Tiếng Việt with `/language` and list one surface, and confirm each reply renders as readable cards on the phone-width web client; record results without exposing credentials or tokens.

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.