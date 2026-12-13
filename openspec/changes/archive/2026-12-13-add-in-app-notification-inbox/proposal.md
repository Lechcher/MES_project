# Proposal

## Why

The platform already records rich workflow events — a task accepted, submitted,
approved, or returned; a leave request registered, approved, or rejected; a
violation ticket submitted, confirmed, or rejected — but it only pushes them
outward to a Telegram group chat through the configured webhook and bot. There
is no place inside the app for a user to *receive* those notifications: no
inbox, no unread indicator, and no way back to the record an event refers to.
Events that concern one person (their leave approved, their report returned,
their penalty confirmed) are indistinguishable in a shared chat, and when
Telegram is disabled or unreachable nothing is received at all.

## What Changes

- **Inbox items per event.** Every documented workflow event that already
  fires `notify()` also creates one in-app inbox item per affected user —
  resolved from the event (assignee, requester, issuer, penalized employee,
  approver) — independently of whether the Telegram channel is enabled. The
  item carries the same template, payload summary, and related record
  reference, so the outbound delivery path is untouched.
- **Read state.** Each item is unread until its recipient reads it; reading is
  per item and in bulk, and is idempotent.
- **GraphQL operations.** `notifications(...)` lists the caller's own items
  with pagination and an unread filter; `unreadNotificationCount` backs the
  badge; `markNotificationRead` and `markAllNotificationsRead` update read
  state. Every operation is scoped to the caller on the server.
- **Persistence.** A new inbox table keyed to the recipient with a read
  timestamp, indexed for the unread-first listing, deterministically seeded,
  and covered by a bounded-growth rule.
- **Shell indicator.** The authenticated header gains a notifications trigger
  with an unread count that opens the inbox and links to it; below the small
  breakpoint it stays an icon-only control inside the compact header.
- **Inbox page.** A `/notifications` screen lists the viewer's items — newest
  first, unread filter, mark-read actions, relative timestamps, and a link to
  the related record — using the shared responsive table and the existing
  pagination bar, localized in both interface languages.
- **Live updates.** Creating an inbox item publishes the new `notifications`
  area on the existing change bus, so the badge count and an open inbox
  refresh in place through the same SSE mechanism the rest of the app uses.

## Capabilities

### New Capabilities
- `core/in-app-notifications`: how the system turns documented workflow
  events into per-recipient inbox items, keeps read state, scopes visibility
  to the owner, links each item to its record, and bounds stored history.
- `frontend/notification-inbox`: the receiving surface — the header's unread
  indicator and the inbox page (list, filter, mark-read, empty and loading
  states, live refresh, localization).

### Modified Capabilities
- `backend/persistence`: the inbox table, its constraints and indexes,
  deterministic seeding, and bounded growth.
- `backend/graphql-api`: the notification read and mark-read operations and
  their self-scoped authorization.
- `frontend/app-shell`: the in-app header carries the notifications trigger
  at every viewport width.

## Impact

- **Backend** — new table and migration, a `notifyUsers`-style helper beside
  the existing `notify()`, inbox writes at the existing event call sites
  (tasks, planning, violations, shoptify automation), a resolver file with the
  four operations, seed additions, and one new change-bus area.
- **Frontend** — a header bell/popover trigger, a `/notifications` route and
  page, query hooks joining the existing live-subscription pattern, `en`/`vi`
  messages, and e2e coverage of the badge, list, mark-read, and isolation.
- **Unchanged** — outbound Telegram delivery, its templates, and the existing
  audit trail; the inbox works with Telegram disabled.
- **Dependencies** — none new: reuses the GraphQL transport, the SSE change
  bus, shared UI primitives (popover, badge, table, pagination), and
  next-intl.
- **Sequencing** — intersects the in-progress `add-frontend-vietnamese-locale`
  (new surfaces are localized) and `add-playwright-sentry-testing` (e2e
  conventions); no conflicting requirement overlap.