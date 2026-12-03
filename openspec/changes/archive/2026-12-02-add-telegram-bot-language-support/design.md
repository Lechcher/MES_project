# Design

## Context

Both bots currently generate every user-facing string as inline English
literals spread across `render.ts`, `menu.ts` (the `MENU_ACTIONS` /
`MENU_COMMANDS` label tables), `ai-chat.ts`, `guard.ts`, and `commands/*`, and
`bot.ts` mounts the pre-login surface as one shared `configurePreLogin` chain.
The backend has no localization layer at all (unlike the frontend's
`messages/en.json` + `messages/vi.json`). The guard already performs one
per-update identity lookup (`resolveLinkedViewer`), and grammY gives every
update `ctx.from.language_code` — the client's language — for free. See
proposal.md for motivation; the `telegram-bot-language` spec is the behavior
contract this design implements.

## Goals / Non-Goals

**Goals:**

- One language concern — resolution, persistence, catalogs, formatting — in a
  single module pair, so no handler improvises its own strings.
- Compile-time completeness: every catalog key exists in both languages, so a
  new user-facing string fails the typecheck, not production.
- Zero behavior change for English users and for every existing test's
  expectations: English stays the base language and the default.
- `/language` reachable before login, mirroring how `/clear` was mounted.

**Non-Goals:**

- Localizing domain data (names, codes, template bodies) — the spec forbids it.
- Localizing operator-facing log lines — they are not bot replies.
- Any website change, GraphQL change, or AI-agent prompt change.

## Decisions

### 1. A two-file catalog: `en` typed first, `vi` checked against it

`backend/src/telegram/language/messages/en.ts` exports the base catalog as a
frozen const; its keys form a `MessageId` union. `vi.ts` is typed
`Record<MessageId, string>`, so a missing Vietnamese entry is a compile error.
A small unit test additionally asserts runtime key parity, covering any future
catalog added outside the type (e.g. a dynamic namespace).

- *Alternative — single JSON per language loaded at runtime:* rejected; the
  backend serves strings from code, and JSON files would lose the compile-time
  guarantee this project's TypeScript style expects.

### 2. One middleware resolves the language per update, like the guard

`languageMiddleware` mounts first inside `configurePreLogin` (before `/clear`,
`/login`, and the guard). It sets `ctx.lang` (`"en" | "vi"`) with an `"en"`
seed so the error-containment reply still has a language if anything throws
earlier. Resolution: stored preference for `ctx.from.id` → normalized
`ctx.from.language_code` (`vi`, `vi-VN`, … → `vi`; anything else → `en`) →
`en`. Stored-wins means a Vietnamese-client user who picked English keeps
English.

- *Alternative — resolve lazily inside each handler:* rejected; it would put a
  DB read in every render path and let two surfaces disagree.
- *Alternative — cache prefs in process memory:* rejected for now; the guard
  already performs a keyed lookup per update, so one more is the same cost
  profile. A cache can be added later without changing the seam.

### 3. Per-Telegram-identity preference, not per-MES-user

A new table `telegram_language_prefs` (`telegram_user_id` primary key,
`language` text, `updated_at`) plus a drizzle migration (`0005_*.sql`). It is
deliberately separate from `telegram_user_prefs` (keyed by MES user id) so an
unlinked chat — the exact case `/language` exists for — can hold a preference
that survives link, logout, and relink.

- *Alternative — a column on `telegram_user_prefs`:* rejected; that table is
  keyed by the MES user, so an unlinked chat has no row.

### 4. `/language`: inline keyboard plus text form

`/language` with no argument replies with a keyboard of two buttons
(`lang:en`, `lang:vi` — static ASCII, far below Telegram's 64-byte callback
limit). `/language en` / `/language vi` accepts the choice textually for
clients that cannot show keyboards, and unknown values re-show the picker. A
choice persists the row, answers the callback query, and edits the picker
message into a confirmation in the chosen language. The handler declares its
own text through the catalogs — the pre-login surface is self-localizing from
day one, which also keeps the login instructions localized for an unlinked
Vietnamese chat.

### 5. Render functions take the language as a parameter

Pure renderers gain a first-class parameter: `renderLoginPrompt(lang)`,
`renderHelp(lang, roleCodes)`, `pageFooter(lang, …)`, and the same for
dashboard/profile. The static `MENU_ACTIONS` / `MENU_COMMANDS` label tables
keep their ids and gates, but their `label` / `title` / `description` fields
become `MessageId`s resolved through the catalog at render time
(`menuLabel(id, lang)`), so the keyboard and its confirmation text cannot
drift apart.

### 6. Tiny `{placeholder}` formatter, no ICU

Strings carry values as `t(lang, "clear.removed", { count })` with `{count}`
substitution and HTML-escaping of interpolated values. Vietnamese needs no
plural rules for any string in scope; adding a formatter dependency for that
would be unjustified.

### 7. Push wrappers localize per recipient, best-effort

The notification engine resolves the recipient's stored language when
building the Telegram wrapper and falls back to English on any read failure —
delivery stays best-effort and failure-isolated, exactly as today.

## Risks / Trade-offs

- **String sprawl across two catalogs** → compile-time `Record<MessageId, string>`
  typing plus the parity unit test; the typecheck fails before a missing
  translation can ship.
- **One more per-update keyed lookup** → same shape as the existing guard
  lookup; measured acceptable for a polling bot. If latency ever matters, an
  in-memory TTL cache drops in behind the same function signature.
- **Overlapping deltas with the in-flight `/clear` change** (both touch the
  pre-login surface) → this change only ADDS requirements under
  `core/telegram-bot` and never rewrites the pre-login requirement's text;
  reconcile once when both are archived, `/clear` first.
- **Vietnamese length differs from English** → no fixed-width assumption is
  introduced; `clipToLimit` still bounds every message to Telegram's 4096.
- **A process running old code keeps answering English** → expected until the
  bot restarts; live verification covers both bots.

## Migration Plan

1. Add `backend/drizzle/0005_*.sql` creating `telegram_language_prefs` and its
   journal entry; run migrations against the dev/test database.
2. Deploy the backend; the bots restart and pick up the middleware — English
   remains the default until a chat picks or reports Vietnamese.
3. **Rollback:** drop the table (or leave it — nothing reads it) and restart;
   every chat falls back to client-language detection, then English. No data
   loss: the table holds nothing but a language code.