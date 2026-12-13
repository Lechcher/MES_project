# Proposal

## Why

Every connected Shopify store is currently treated as if it manages the whole
commerce surface: its orders, catalog, customers, payouts, and automation all
appear together, with no way to say that a store only participates in some of
them. A development store, a seasonal store, or a store a colleague runs only
for catalog data therefore pollutes every board. The store lifecycle is also
incomplete: a store can be connected and deactivated, but not permanently
removed, so test connections and ended partnerships stay in the data forever.
Finally, `backend/.env.example` documents a scope list that no longer matches
what the module calls, which misleads whoever sets up a real store.

## What Changes

- Add **management groups** to each connected store: `ORDERS`, `CATALOG`,
  `CUSTOMERS`, `FINANCE`, `AUTOMATION`. A store manages any non-empty subset;
  new connections start with all five and existing stores keep all five, so no
  data disappears on upgrade.
- Make every read surface group-aware: order board/detail, catalog, customer
  profiles, payouts, automation rules, and exports only include stores that
  manage the matching group. Webhook ingestion is unchanged, so re-enabling a
  group restores full history instead of backfilling.
- Let a permitted user edit a store's groups, archive it (existing
  deactivation semantics), restore an archived store, and **permanently delete**
  a store.
- Reorganize the Stores screen around that lifecycle: an explicit **Add store**
  dialog, one row per store with status and group chips, a group editor, an
  archive/restore action, and a delete dialog that requires typing the shop
  domain.
- Permanent deletion removes the store row and everything that cascades from
  it (orders, fulfillments, refunds, products, variants, payouts, order
  expenses, store-scoped automation rules), prunes customer profiles left with
  no orders, clears the store's OAuth session rows, best-effort unregisters its
  Shopify webhook subscriptions, and records an audit event with row counts but
  no credentials.
- Set `SHOPIFY_SCOPES` in `backend/.env.example` to the full per-group scope
  set and align the development docs with it.
- **BREAKING** (module-internal behavior): data from a store whose group is
  removed stops appearing in that group's listings and detail lookups. The
  GraphQL deactivation mutation keeps its name for compatibility; the UI calls
  the same state "Archive".

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `backend/shoptify-commerce`: store connections gain management groups and a
  complete lifecycle (create, archive, restore, permanent delete), group-scoped
  read behavior, group/delete guardrails, and the documented scope set.
- `frontend/shoptify`: the stores overview is reorganized into a management
  surface with add, group editing, archive/restore, delete confirmation, and
  group-aware empty states across the app.

## Impact

- Data: one new `shoptify_stores.managed_groups` column plus a migration.
- API: `ShoptifyStore.managedGroups`, `ShoptifyStoreGroup` enum,
  `shoptifySetStoreGroups`, `shoptifyRestoreStore`, `shoptifyDeleteStore`, and
  the matching input types; existing queries/mutations keep their signatures
  but return group-filtered results.
- Backend: store connection domain, order/catalog/customer/finance/automation
  filters and detail guards, exports, audit events, authorization map, contract
  diff and its documentation.
- Frontend: stores panel, GraphQL documents, en/vi messages, e2e specs.
- Configuration/docs: `backend/.env.example`, `docs/DEVELOPMENT.md`,
  `API_CONTACT_SPECIFICATION.md`.
- No new dependency. No change to webhook ingestion, token encryption, or the
  OAuth handshake contract.
