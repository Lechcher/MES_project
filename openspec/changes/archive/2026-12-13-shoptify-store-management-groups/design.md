# Design

## Context

See `proposal.md` — Why. The module's current state that shapes this design:

- `shoptify_stores` (`backend/src/db/schema.ts`) stores one row per connection with
  `access_token`/`webhook_secret` encrypted, `scopes`, `isActive`, and
  `last_sync_at`. Every store is implicitly trusted for every domain.
- Listings filter only by `storeId` (`listOrders`, `listProducts`) or not at all
  (`listCustomers`, which aggregates across orders). `listPayouts` filters by
  store; `listRules` filters by store but allows `null` for global rules.
- Store lifecycle is connect (`connectManualToken`, `completeOAuth`) plus
  `shoptifyDeactivateStore`, which flips `isActive` to false. There is no
  restore and no delete. Deleting a store by hand would already cascade from the
  FKs (`orders`, `products`, `payouts`, `order_expenses`, `automation_rules`),
  but nothing prunes `shoptify_customers` or `shoptify_sessions`.
- `SHOPIFY_SCOPES` is only used to build the OAuth authorize URL and is
  recorded from the token exchange; nothing validates granted scopes.
- The Stores screen is one inline form (shop domain + token / OAuth) above a
  single table with a deactivate action.

## Goals / Non-Goals

**Goals:**

- Give each store an explicit, editable management-group set and make every
  read surface honor it without touching ingestion.
- Provide a complete, auditable store lifecycle: connect (add), edit groups,
  archive, restore, permanently delete with typed confirmation.
- Keep the existing OAuth/manual-token contracts, credential encryption, and
  webhook verification untouched.
- Align the documented `SHOPIFY_SCOPES` with the groups the module manages.

**Non-Goals:**

- Per-user or per-department group permissions. Groups are store-level, shared
  by every viewer with commerce access.
- Syncing new Shopify resources (customers, payouts, analytics) that the module
  does not read today; scope documentation is forward-looking only.
- Retention/trash for deleted stores. Archive is the recoverable state; delete
  is final.
- Changing webhook topics, HMAC handling, or token encryption.

## Decisions

### 1. Fixed group enum stored as a `text[]` column

`managed_groups text[] not null default '{ORDERS,CATALOG,CUSTOMERS,FINANCE,AUTOMATION}'`
on `shoptify_stores`, surfaced as `ShoptifyStoreGroup` in GraphQL.

- A fixed five-value domain is small and has no per-group attributes, so a join
  table (`shoptify_store_groups`) buys nothing and adds a second write path.
- A `text[]` lets one SQL predicate (`'ORDERS' = any(managed_groups)`) scope a
  query without loading group rows.
- The migration default backfills every existing row with all five groups, so
  upgrading changes no visible data until someone edits a store.
- Validation lives in the domain (reject empty, unknown, duplicates) and is
  mirrored in a DB check constraint, matching the codebase's existing
  `check(...)` style.
- Alternative rejected: storing a JSON string like `scopes` does — unreadable
  by SQL predicates and needs parsing on every filter.

### 2. Group filtering is applied at read time; ingestion never stops

Each domain read gets a store-scope predicate:

| Surface | Predicate |
| --- | --- |
| `listOrders`, `getOrder`, `updateOrderFlags`, `bulkFulfill`, order exports | order's store is active and manages `ORDERS` |
| `listProducts`, `updateVariant`, `variantsByMasterSku`, product exports | product's store is active and manages `CATALOG` |
| `listCustomers` and customer aggregates | only orders whose store manages `CUSTOMERS` contribute; a profile without any contributing order is not listed |
| `listPayouts`, `financeSummary`, `setOrderExpenses`, `recordPayout`, order `netProfit` | store is active and manages `FINANCE`; `netProfit` resolves `null` for other stores |
| `listRules`, `saveRule`, `evaluateRules` (store-scoped rules) | store is active and manages `AUTOMATION`; global rules keep working |

- One shared helper builds the predicate (`select id from shoptify_stores where
  is_active and <group> = any(managed_groups)`) and a second helper asserts a
  single store's membership before a write, so the rule is stated once.
- Ingestion keeps storing every active store's webhooks regardless of groups.
  Removing a group is a visibility decision, not a data-loss decision; adding it
  back restores history with no re-import.
- Single-resource reads (`getOrder`) resolve `null` rather than raising
  "forbidden", so a hidden store's identifiers do not leak existence.
- Alternative rejected: deleting data when a group is removed — irreversible
  and surprising.

### 3. Restore validates credentials before flipping the flag

`shoptifyRestoreStore` decrypts the stored token and runs the existing
`ProbeShop` query. Success sets `isActive = true`; a Shopify rejection raises a
validation error and leaves the store archived. This mirrors
`connectManualToken` and avoids "restored but broken" rows.

### 4. Permanent delete: confirmation, best-effort cleanup, then cascade

`shoptifyDeleteStore(input: { storeId, confirmShopDomain })`:

1. Load the store; require `confirmShopDomain` to equal `shopDomain`
   (trimmed, lowercased) — otherwise `VALIDATION_FAILED`, nothing deleted.
2. Best-effort Shopify cleanup: read `webhookSubscriptions(first: 100)`, delete
   the ones whose callback URL is this module's webhook endpoint, with a short
   per-call timeout. Failures are collected, never thrown.
3. Count dependent rows (orders, fulfillments, refunds, products, variants,
   payouts, order expenses, rules) for the audit event.
4. Delete `shoptify_sessions` rows for the shop, then the store row, letting the
   existing FKs cascade.
5. Delete customer profiles with no remaining order (matched on email or
   phone), because profiles are derived data with no store FK.
6. Append `shoptify.store.delete` with the shop domain and counts; include a
   `webhookCleanupFailed` flag but no credentials.
7. Return the counts and the cleanup flag so the UI can report precisely.

- Alternatives rejected: blocking deletion when Shopify is unreachable (the
  store row must be removable regardless; leftover subscriptions can be removed
  in Shopify admin), and keeping a deleted-store tombstone (Archive covers it).

### 5. Keep the deactivation mutation, add explicit lifecycle operations

`shoptifyDeactivateStore` keeps its name and permission for compatibility and
becomes the archive action. New mutations: `shoptifySetStoreGroups`,
`shoptifyRestoreStore`, `shoptifyDeleteStore`. All reuse the existing
`shoptify.store.manage` permission, so no permission seed changes are needed.

### 6. Stores screen becomes a lifecycle surface

`StoresPanel` is reorganized into:

- Header action **Add store** → dialog with two methods (OAuth / manual token).
  Group selection is not part of the dialog: the OAuth round trip cannot carry
  dialog state, so every new store starts with all groups and is narrowed in the
  group editor. The dialog states this.
- Active table: store, domain, status, group chips, last sync, row actions
  (edit groups, archive, delete).
- Archived section: store, group chips, last sync, restore and delete actions.
- Group editor dialog: five checkboxes; save disabled when none selected.
- Delete dialog: explains what is removed, requires typing the exact shop
  domain, and stays disabled until it matches.
- A shared `StoreGroupGate`/empty-state component: each section's store selector
  lists only group stores, and a section with no eligible store explains which
  group is missing instead of showing an empty table.

### 7. Contract and documentation stay generated-source-of-truth aligned

`backend/contract-diff.ts` and `backend/src/graphql/schema.test.ts` enumerate
every operation, so the new queries/mutations/types/enums must be added there
and in `API_CONTACT_SPECIFICATION.md` §6.7 in the same change. `access.ts` and
`change-areas.ts` gain the new mutation keys (live-refresh area `shoptify`).

### 8. `SHOPIFY_SCOPES` documents the full per-group set

`backend/.env.example` and `docs/DEVELOPMENT.md` switch to:

```
read_orders,read_all_orders,write_products,read_inventory,write_merchant_managed_fulfillment_orders,read_locations,read_customers,read_shopify_payments_payouts,read_shopify_payments_accounts
```

The comment records which group each scope serves and that the list must be a
subset of the app version's declared scopes. `read_all_orders` is only needed
for history older than 60 days; protected customer data approval remains a
separate gate for non-development stores.

## Risks / Trade-offs

- **Hidden data still grows** (webhooks keep ingesting for group-less stores) →
  documented behavior; archive/delete remain the way to stop it.
- **Users may think a removed group deleted data** → group editor copy says
  data is kept and returns when re-enabled; empty states name the group.
- **Delete is irreversible and races with in-flight webhooks** → typed
  confirmation, audit with counts, best-effort webhook cleanup first; a late
  webhook for a deleted shop is rejected like any unknown shop.
- **`read_all_orders` / customer / payout scopes may not be grantable** on a
  store outside the app's org → the docs call out the approval paths; the
  module still works with the reduced set the store grants, and connect records
  exactly what was granted.
- **Group predicate added to hot listings** → `managed_groups` lives on the
  small stores table and the predicate is an `IN (subquery)` on an indexed PK,
  so plan cost stays flat; verify with `EXPLAIN` on seeded data.
- **Frontend churn in one screen** → keep the existing query/live-refresh hooks
  and only split components; e2e specs are extended rather than rewritten.

## Migration Plan

1. `cd backend && bun run db:generate` to add the `managed_groups` column with
   the all-groups default; review the generated SQL (default + NOT NULL, no
   table rewrite beyond metadata on PostgreSQL 11+).
2. `bun run db:migrate` on development; existing stores read all five groups.
3. Deploy backend before frontend; old clients ignore the new field and keep
   working (no signature changes to existing operations).
4. Rollback: drop the column (code tolerates it being absent only after a
   revert; revert code first, then drop) — group filtering disappears with the
   reverted code, and no data was deleted by the group feature.
5. Permanent delete has no rollback by design; archive is the reversibility
   boundary.
