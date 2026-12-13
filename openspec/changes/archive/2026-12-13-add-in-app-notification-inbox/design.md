# Design

## Context

Motivation is in `proposal.md` - Why. The current state that shapes this
design:

- `backend/src/domain/notifications.ts` owns the outbound path: `notify()`
  writes a `notifications` row (channel `TELEGRAM`, template, recipient =
  alert group chat, delivery status `PENDING`/`SENT`/`FAILED`) and attempts
  webhook + bot push. Templates cover task, leave, penalty, and violation
  events; call sites in `tasks.ts`, `planning.ts`, `violations.ts`, and
  `shoptify/automation.ts` pass `template`, `relatedType`, `relatedId`, and a
  JSON `payload` (record id, code, actor id, …) but **no per-user recipient** —
  the destination is the shared alert group.
- Live updates ride the process-local change bus (`backend/src/events/`):
  mutations publish a `ChangeArea`; `stream.ts` frames them over SSE; the
  frontend's `live.tsx` mirrors the same area union and refetches subscribed
  queries (`live-subscription.ts`).
- The authenticated shell's header (`components/shell/app-nav.tsx`) carries
  the app list, account dropdown, theme and language switchers, and — below
  the medium breakpoint — a collapsed nav drawer. UI primitives available:
  popover, badge, button, table (responsive, sticky header), pagination bar,
  sheet.
- Tasks carry `createdBy` / `assignedTo`; leave and violation records carry
  their requester / issuer / subject ids. Event recipients are therefore
  always derivable server-side from the record.

## Goals / Non-Goals

**Goals:**
- One inbox item per affected user per documented event, written whether or
  not Telegram is enabled, without touching the outbound delivery path.
- Recipient resolution that cannot be influenced by the client.
- The receiving surface reuses existing machinery: SSE bus, GraphQL
  transport, shared UI primitives, live-subscription hooks, en/vi messages.
- Deterministic seed and bounded storage so the table behaves like every
  other MES table.

**Non-Goals:**
- Per-user channel preferences (in-app / email / Telegram) — a separate
  concern; this change only adds the in-app channel.
- Read receipts on the outbound Telegram path, and any change to templates
  or delivery status semantics.
- A notifications entry in the app switcher list (the header trigger is the
  entry point; the inbox is not a module).
- Email digest or web push.

## Decisions

### 1. Separate `user_notifications` table — not columns on `notifications`
The existing `notifications` table is a delivery outbox: `recipient` is a
Telegram chat id and `status` is a delivery outcome. Read state belongs to a
different lifecycle (per-user, opened in the app). Adding
`recipient_user_id`/`read_at` would make one row mean two things and collide
with the outbox meaning of `recipient`.
**Alternative rejected:** extending `notifications` — rejected for the
semantic collision above and because inbox items must be written even when
delivery is disabled (a row would need to exist with no delivery semantics).

### 2. Extend `notify()` with recipient ids — not a second notification API
`NotificationInput` gains `recipientUserIds?: string[]`.
`dispatchNotification` inserts one inbox row per id **before** attempting
delivery, in the same best-effort wrapper, so inbox creation never depends on
network outcome. All existing call sites add the ids resolved from their
record.
**Alternative rejected:** a separate `notifyUsers()` — two engines to keep in
sync at every future call site; a missed call site is silent.

### 3. Recipients resolved server-side from the record
Per-event mapping (resolved at the call site, never from client input):

| Event | Recipients |
| --- | --- |
| Task accepted / submitted / completion requested / extension requested | the task's `createdBy` (the reviewing side) |
| Task approved / returned / cancelled / completion decided | the task's `assignedTo` |
| Leave registered | the users holding leave-approval authority over that request's scope, by the same authorization rules the approval board uses |
| Leave approved / rejected / penalty leave assigned | the requesting employee / the assigned employee |
| Violation ticket submitted | the roles permitted to confirm it, per the approval order (a `DEPT_HEAD`'s ticket → `HR_MANAGER` and `SUPER_ADMIN` holders) |
| Violation ticket confirmed | the penalized employee and the issuer |
| Violation ticket rejected | the issuer |
| Shoptify automation outcome | the recipient user ids the fired rule names, when it names any |

The acting user is excluded unless the event also affects them.
`SHOPTIFY_LOW_STOCK` — the one template outside `NOTIFICATION_TEMPLATES` —
is intentionally recipient-less: it is an operations alert about a variant,
not an event about a user, and it keeps going to the alert group only. The
guard is the inbox table's template check: a template with no recipients
writes nothing, and a template the check does not know is refused loudly
rather than written unaddressable.
**Alternative rejected:** client-supplied recipients — spoofable and would
leak existence of other users' inboxes.

### 4. Store kind + payload; compose the localized summary at read time
The inbox row stores the documented `template` kind and the existing
`payload` JSON. The UI composes the reader-language summary (en/vi) from
`template` + `payload` through next-intl message keys, mirroring how
`NOTIFICATION_TEMPLATES` keys already name events. The backend ships no
localization layer, so a server-composed `summary` column would be
English-only and duplicate the payload.
**Alternative rejected:** a stored English summary — breaks the vi locale
requirement and duplicates data.

### 5. New `notifications` area on the existing change bus
`ChangeArea` (backend) and `LiveArea` (frontend `live.tsx`) each gain
`"notifications"`; the inbox writes publish it. The bell's count query and
the open inbox page subscribe via the existing `subscribeLiveQuery`, getting
reconnect catch-up for free.
**Alternative rejected:** polling the count — inconsistent with the
platform's live model. Forward compatibility: an old client receiving an
unknown area simply has no listener for it (`subscribeArea` keys off its
map), so the additive area is safe during a rolling deploy.

### 6. GraphQL surface follows house patterns
New `backend/src/graphql/resolvers/notifications.ts`, wired into the
resolver index, exposing — named `inbox*` to avoid the existing
`notifications` query, which is the outbound delivery log for `SUPER_ADMIN`
/`TECH_LEAD`/`HR_MANAGER` and must keep its meaning:
- `inboxItems(unreadOnly: Boolean, first: Int, after: String)`: the caller's
  items, newest first, paginated with the shared page-size guard.
- `unreadInboxCount`: the caller's unread count.
- `markInboxItemRead(id)` and `markAllInboxItemsRead()` (returning the number
  marked), backed by a new `InboxItem` type carrying the template kind,
  payload, related record reference, read timestamp, and creation time.
Authorization is the caller-only rule from the specs, enforced in the
resolver (not only by data scoping), with the standard not-found error for
unknown or foreign ids so existence is not leaked.

### 7. Receiving surface
- `components/shell/notification-bell.tsx`: a header button with the unread
  badge (Badge primitive, theme-aware) opening a Popover with the newest few
  items and a "view all" link to the inbox; icon-only with an accessible
  name below the small breakpoint, per the app-shell delta.
- Route `frontend/src/app/(app)/notifications/page.tsx` (with
  `export const instant = false`, the authenticated-route convention): list
  via the shared responsive Table + pagination bar, unread filter, mark-all
  and per-row read actions, relative timestamps, empty/loading states,
  related-record links, following the page layout of existing list screens.
- `lib/mes/queries/notifications.ts`: `useInboxItems`, `useUnreadInboxCount`,
  and mutation hooks, joining the existing live subscription on the
  `notifications` area.
- en/vi message keys under the existing `frontend/messages/` convention.

### 8. Bounded growth: per-recipient cap enforced at write time
After each insert, rows beyond the recipient's cap (proposed: 100, see Open
Questions) are deleted oldest-first. A hard cap keeps the newest-first and
unread listings O(cap) and predictable.
**Alternative rejected:** time-based retention — unbounded for heavy
recipients, and the badge count would then depend on a sweep.

## Risks / Trade-offs

- **Item loss on write failure** → the inbox insert rides the same
  best-effort wrapper as delivery: a failed insert is swallowed so the domain
  change still commits, exactly like today's outbound path. Mitigation:
  insert before delivery attempt, and unit-test the ordering.
- **Duplicate items** → items are written after the domain change commits,
  once per committed mutation; retries of an uncommitted request never reach
  the write. Accepted, matching the existing notify contract.
- **Client-composed summaries drift from backend payloads** → payloads and
  message keys change together; a resolver test asserts every template has a
  message key in both locales.
- **Badge query on every page** → one indexed count per viewer per page
  load; accepted at current scale, and the live channel replaces polling.
- **Access revocation after an item is written** → an item's related record
  may later be beyond the viewer's scope; the spec's access-denied scenario
  covers the link, and the item itself carries no restricted data beyond the
  payload already visible to that recipient at write time.
- **Interaction with in-flight changes** → `add-frontend-vietnamese-locale`
  (new surfaces localized in both message files) and
  `add-playwright-sentry-testing` (e2e conventions); overlapping edits are
  confined to `frontend/messages/*` and the e2e tree.

## Migration Plan

1. Drizzle migration: create `user_notifications` (template check
   constraint, `user_id` FK `on delete cascade`, indexes on
   `(user_id, created_at)` and `(user_id, read_at)`); rollback = drop table.
2. Backend: `NotificationInput.recipientUserIds`, inbox insert in
   `dispatchNotification`, cap enforcement, area publication; call sites add
   the mapping table's ids; resolver file wired in.
3. Seed: deterministic inbox items for the demo accounts (read + unread).
4. Frontend: `LiveArea` addition, bell, route, query hooks, en/vi keys.
5. Deploy is one repo: backend and frontend ship together; the area is
   additive and backward-compatible with an older client.
6. Rollback: revert the commit (table drop in the reverse migration); no
   data outside the new table is touched.

## Open Questions

- Exact cap value (proposed 100 per recipient) — an operational knob, not a
  behavior change; confirm during implementation.
- Whether leave-approval recipients are all holders of the approval
  permission over the scope, or the single approver the approval flow
  designates — resolved during implementation by reading the planning
  approval authorization; either resolution satisfies the specs' mapping
  table entry.