# Tasks

## 1. Persistence: inbox table and seed

- [x] 1.1 Add the `user_notifications` table to `backend/src/db/schema.ts` — id, `user_id` FK with `on delete cascade`, constrained `template`, `payload`, `related_type`, `related_id`, nullable `read_at`, `created_at`, with indexes on `(user_id, created_at)` and `(user_id, read_at)` — and generate the drizzle migration; verify the migration applies cleanly on a dev database and `openspec validate add-in-app-notification-inbox --strict` stays green for the persistence delta
- [x] 1.2 Extend the development seed with deterministic inbox items for the demo accounts — both read and unread states, at least one whose related record is a documented workflow record — and extend the seed unit tests; verify repeated seed runs leave the same rows (idempotence test passes under `cd backend && bun test`)
- [x] 1.3 Add persistence unit tests for the new table: read-back completeness (recipient, kind, event data, related reference, null `read_at` before read), the template check constraint refusing an undocumented kind, and cascade removal of a deleted account's items; verify the new tests pass under `cd backend && bun test`

## 2. Backend domain: inbox writes on the notify path

- [x] 2.1 Add `recipientUserIds` to `NotificationInput` and insert one `user_notifications` row per id inside `dispatchNotification`, before the delivery attempt and inside the same best-effort wrapper as `notify()`; verify with a unit test that an item is written when outbound delivery is disabled and fails (event: "An item is created with Telegram disabled")
- [x] 2.2 Enforce the per-recipient cap after insert (proposed 100, oldest-first deletion) in the domain write path; verify with a unit test that inserting beyond the cap removes the recipient's oldest rows first, never touches another recipient's rows, and leaves the unread count consistent (core spec: "Inbox history is bounded")
- [x] 2.3 Publish the new `notifications` area on the change bus when inbox items are written, adding `"notifications"` to the backend `ChangeArea` union; verify with a unit test that an inbox write publishes the area and that an unknown area is still ignored safely by the stream

## 3. Backend domain: recipient resolution at the event call sites

- [x] 3.1 Resolve recipients server-side at every `notify()` call site per the design's mapping table — tasks (`createdBy` ↔ `assignedTo` by which side acted), leave (requester; approval-authority holders for registration, resolved by reading the planning approval authorization rules), violations (higher-role approvers on submit; penalized employee plus issuer on confirm; issuer on reject), shoptify automation (the rule's named recipients) — excluding the acting user unless the event also affects them; verify each event's resolved recipients with unit tests in the corresponding domain test files
- [x] 3.2 Confirm every documented `NOTIFICATION_TEMPLATES` entry either resolves recipients at its call site or is documented in the design's table as intentionally recipient-less; verify by a test asserting no template writes an item without resolved recipients

## 4. GraphQL operations

- [x] 4.1 Add `backend/src/graphql/resolvers/notifications.ts` and wire it into the resolver index: `inboxItems(unreadOnly, first, after)` returning only the caller's items newest-first through the shared page-size guard, and `unreadInboxCount`; verify with resolver tests over a seeded database that each returns the caller's own data only
- [x] 4.2 Add `markInboxItemRead(id)` and `markAllInboxItemsRead()` — idempotent, caller-scoped, returning the standard not-found error for an unknown or foreign id without revealing existence; verify with resolver tests covering read-once, read-twice, foreign id, and unknown id
- [x] 4.3 Register the `InboxItem` type and the four operations in the GraphQL schema and document them in `API_CONTACT_SPECIFICATION.md` (types, inputs, per-operation authorization — any authenticated viewer, caller only), keeping the existing `notifications` delivery-log query untouched; verify `bun run` schema tests pass and the documented signatures match the executable schema

## 5. Frontend plumbing

- [x] 5.1 Add `"notifications"` to the frontend `LiveArea` union in `frontend/src/lib/mes/live.tsx` and its tests; verify the live-area mirror test passes under `cd frontend && bun test src/`
- [x] 5.2 Add `frontend/src/lib/mes/queries/notifications.ts` with `useInboxItems`, `useUnreadInboxCount`, and the mark-read mutation hooks, each joining the existing `subscribeLiveQuery` on the `notifications` area; verify with unit tests that the count and list subscribe to the area, refetch on change and on reconnect, and unsubscribe on unmount

## 6. Receiving surface: header trigger and inbox page

- [x] 6.1 Add `frontend/src/components/shell/notification-bell.tsx` — a header button carrying the unread count via the Badge primitive (theme-aware in both themes), opening a Popover with the newest items and a "view all" link, icon-only with an accessible name below the small breakpoint — and mount it in `app-nav.tsx` beside the account controls; verify with a component test that the badge renders the count, hides when zero, and the trigger has an accessible name
- [x] 6.2 Add the `frontend/src/app/(app)/notifications/page.tsx` route (with `export const instant = false`, the authenticated-route convention) listing the viewer's items through the shared responsive Table and pagination bar — newest first, unread-only filter, per-row and mark-all read actions, relative timestamps, related-record links, empty and loading states; verify a rendered-screen test covers the empty state, the unread filter, and the read action updating the rows
- [x] 6.3 Add en/vi message keys for every new surface string (trigger accessible name, inbox labels, filter, empty state, relative-time framing) under the existing `frontend/messages/` convention; verify with a test that every `InboxItem.template` value has a message key in both locales and a Vietnamese viewer sees Vietnamese labels
- [x] 6.4 Confirm the header still fits phone widths with the trigger present — no horizontal overflow, icon-only trigger — and the bell is reachable at every viewport width; verify in a real browser at phone width (Playwright MCP or the shell e2e spec) with zero console errors

## 7. Integration verification

- [x] 7.1 Extend the shell e2e spec with the inbox journeys: unread badge appears and clears on mark-all, the list paginates and filters unread, a live-created item refreshes an open inbox without reload, and a second account's items never appear (authorization observable in the UI); verify `cd frontend && bun run test:e2e` passes the new spec on chromium and firefox
- [x] 7.2 Run the full gates — `bunx biome check --write` at the root, `cd backend && bun test`, `cd frontend && bun test src/`, both `tsc` projects, and `openspec validate add-in-app-notification-inbox --strict`; verify all green with no new failures against the pre-change baseline
- [x] 7.3 Smoke the flow against the dev servers end to end: a leave approval and a task return each create the recipient's item with Telegram disabled, the badge updates live, and mark-all-read clears it; verify the seeded demo accounts' inboxes match the seed expectations and the outbound delivery log is unchanged