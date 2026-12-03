# Proposal

## Why

The four list surfaces of the menu bot — `/tickets`, `/projects`,
`/notifications`, `/audit` — render their records as monospace ASCII tables
inside a `<pre>` block (`renderTable` in `backend/src/telegram/render.ts`).
Telegram has no table support, so that block is padded by hand, and on the
clients people actually use it is unreadable: on a narrow phone screen the
`<pre>` wraps mid-column, emoji and wide characters pad as one cell but display
as two so columns drift apart, long values are clipped at 40 characters with an
ellipsis, and the long `───` divider lines add noise rather than structure.

## What Changes

- Replace the table renderer with a **record-card layout**: each record becomes
  one short HTML block — its primary value in bold, then a single line of its
  remaining fields separated by ` · ` — and records are separated by a blank
  line. The command's title line keeps its total count.
- Apply the card layout to all four surfaces (`/tickets`, `/projects`,
  `/notifications`, `/audit`); `/status`, the dashboard, and the profile keep
  their current line-based rendering, which is not tabular.
- Remove the monospace renderer and the catalog keys that only served tables
  (`table.noRecords`, the `th.*` column headers). Every value interpolated into
  a card is HTML-escaped, and replies still respect Telegram's 4096-character
  limit.
- Card text is served from the same English/Vietnamese catalogs as every other
  surface; the layout is language-neutral, so no new translations are needed
  beyond removing the dead keys.

Out of scope: rendering tables as images (a dependency-heavy alternative), the
AI chat bot's free-text answers, and the website.

## Capabilities

### New Capabilities

- `telegram-bot-record-layout`: how the bots present record lists — the card
  structure per record, the field line, separators, titles with totals, and
  the escaping/limit guarantees that apply to them.

### Modified Capabilities

- `core/telegram-bot`: the four list surfaces' replies (`/tickets`,
  `/projects`, `/notifications`, `/audit`) present their records as cards
  instead of monospace tables, keeping the same fields and the same
  authorization behavior.

## Impact

- `backend/src/telegram/render.ts` — the table renderer is replaced by the
  card renderer; `render.test.ts` follows.
- `backend/src/telegram/commands/features.ts` — the four surfaces build cards
  instead of tables; `features.test.ts` and `chain.test.ts` follow.
- `backend/src/telegram/language/en.ts` + `vi.ts` — the table-only keys are
  removed; the parity test keeps both catalogs aligned.
- Docs — `TELEGRAM_BOT_ARCHITECTURE.md` (render module description) and
  `docs/DEVELOPMENT.md` (how the bot shows lists).
- No change to the GraphQL contract, authorization, domain functions, the
  database, or dependencies.