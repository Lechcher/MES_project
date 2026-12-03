# Design

## Context

`backend/src/telegram/render.ts` renders the four list surfaces with
`renderTable`: a hand-padded monospace block inside `<pre>`, columns clipped
at 40 characters, a `───` divider under the header. Telegram offers no table
primitive, so the alignment only survives where the client keeps `<pre>`
unwrapped and every glyph is one cell wide — which a narrow phone screen and
emoji-heavy titles break, producing the wrapped, drifting output users see
today. The proposal covers the motivation; this document covers how the card
layout replaces it.

## Goals / Non-Goals

**Goals:**

- One record-list renderer whose output reads top-to-bottom on any client,
  independent of font, width, or monospace support.
- Same fields, same ordering, same totals as the tables it replaces — a
  rendering change only.
- Same guarantees as the rest of the module: HTML-escaped values, catalog-driven
  strings, 4096-character clipping, no new dependency.

**Non-Goals:**

- Images/PNG tables, inline-keyboard pagination, and interactive filters.
- The AI chat bot's answers, `/status`, the dashboard, and the profile — none
  of them are tabular.

## Decisions

### 1. A `RecordCard` shape: primary, optional secondary, field line

```ts
interface RecordCard {
	primary: string;              // the record's identifier, rendered bold
	secondary?: string | null;    // a human title, after an em dash
	fields: readonly (string | null)[]; // the remaining fields, one line
}
```

`renderCards(lang, cards)` renders `primary` as `<b>…</b>` (plus ` — secondary`
when present), then a second line of the non-null fields joined by `" · "`,
then a blank line between cards. A null field becomes the shared dash
placeholder, so callers pass raw values and never format placeholders
themselves.

- *Alternative — keep tables and fix the padding (emoji-aware widths):*
  rejected: it still depends on the client keeping a wide `<pre>` unwrapped,
  which is exactly what fails on phones.
- *Alternative — one card per message with inline-keyboard pagination:*
  rejected as scope: it changes the reply count per command and the existing
  tests' expectations for no readability gain.

### 2. Escaping moves into the renderer for record values

Catalog strings are escaped by `t()`; record values (a title, a template name)
are not catalog strings, so `renderCards` escapes `primary`, `secondary`, and
every field itself with the module's existing `escapeHtml`. The rule stays one
sentence: nothing raw enters a card.

### 3. Per-surface mapping in `features.ts`

| Surface | primary | secondary | fields |
| --- | --- | --- | --- |
| `/tickets` | `taskCode` | `title` | state, priority, progress (`50%` or dash) |
| `/projects` | `code` | `name` | status |
| `/notifications` | `template` | — | channel, status, when |
| `/audit` | `action` | — | module code (dash when absent), when |

The title line above the cards (`<b>Tickets</b> (61 total)`) is unchanged, so
the totals and the empty-list replies stay exactly as they are.

### 4. The separator is formatting, not a translated string

`" · "` is a symbol, correct in both English and Vietnamese, so it is a module
constant rather than a catalog key — the same treatment `EM_DASH` had. Removing
the tables makes `th.*` and `table.noRecords` dead keys; they are removed from
both catalogs, and the parity unit test keeps the two in step.

### 5. Clipping stays at the reply site

The four commands wrap their assembled text with the existing
`clipToLimit(lang, …)` before sending, so a page of cards that would exceed
Telegram's limit still answers with the visible truncation marker.

## Risks / Trade-offs

- **Columns are gone; field order now carries the meaning** → every card prints
  the same fields in the same order for a surface, and the field line is the
  last line of the card so it never separates from its record on wrap.
- **Long titles** now wrap instead of being clipped at 40 characters → more
  readable, slightly longer messages; the limit clip bounds the total.
- **A pure rendering change can still break assertions** → the replaceable test
  surface is the render unit tests plus the four feature replies; both are
  rewritten in the tasks, and no domain behavior is touched.

## Migration Plan

No schema or data migration. Deploy is the usual backend restart; rollback is
reverting `render.ts` + `features.ts`. The old table code has no persisted
artifact to migrate.