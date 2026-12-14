# Proposal

## Why

The Shopify module already ships a Products workspace with six tabs, but the workspace is not usable against the pinned `2026-10` Admin API and it stops well short of the admin surface store staff actually work in. Live checks on the connected dev store found:

- the Products list is empty because the catalog mirror has never been backfilled and only a product-update webhook feeds it;
- product and collection writes are built on argument shapes that no longer exist (`productCreate(input:)` instead of `product(…)`, `collectionCreate(input:)` instead of `collection(…)`, and the removed `collectionAddProducts`/`collectionRemoveProducts`);
- the purchase-order query asks for `origin { name }`, but the origin/destination are supplier snapshots that only expose `supplierName`, so the tab fails with a GraphQL error;
- transfers are denied by Shopify because the app never requested the `read_inventory_transfers`/`write_inventory_transfers` scopes;
- and the tabs offer only list/create: no variants, options or media, no automated-collection conditions, no inventory grid, no transfer receipt, no gift-card detail.

Store staff therefore still keep `admin.shopify.com` open for catalog work, which splits the operation across two systems and leaves the MES audit trail incomplete.

The business model this change adopts comes from the admin's own six menus (Products, Collections, Inventory, Purchase orders, Transfers, Gift cards), read from the logged-in admin pages of the dev store, and from the `2026-10` Admin API schema the module is pinned to. The pinned API decides what is writable: purchase orders are read-only there, while products, collections (through the new `sources` model), inventory, transfers and gift cards are fully writable.

## What Changes

**Align catalog writes with the pinned API**
- Create and update products through `productSet`, variants through `productVariantsBulk*` and options through `productOptions*`; duplicate and delete through their current mutations.
- Rebuild collection membership on the `sources` model: manual collections carry product/variant selections, automated collections carry conditions with `ANY`/`ALL` matching, and both are created/edited through `collectionCreate`/`collectionUpdate` (`sourcesToCreate`, `sourcesToUpdate`, `sourcesToDelete`).
- Fix the purchase-order read (supplier snapshot fields) and keep the surface explicitly read-only, because `2026-10` exposes no purchase-order mutation.

**Products parity**
- A live, per-store product list with the admin views (all, active, draft, archived, unlisted), search and filters (status, product type, vendor, tag, low stock), sorting and cursor paging.
- A product editor for details (title, handle, description, status, vendor, product type, tags), options and variants (option values, price, compare-at price, SKU, barcode, cost, tracked, inventory policy), and media added by URL (server-side staged upload).
- Duplicate, delete, and a CSV import that stages a JSONL payload and runs `bulkOperationRunMutation(productSet)` with per-row reporting.
- The cross-store mirror stays as the "all stores" view and keeps powering `master_sku` stock sync and analytics; a backfill and a product-delete webhook keep it current.

**Collections parity**
- Manual collections: create, edit (title, handle, description, sort order), add/remove products and variants, reorder, duplicate, delete.
- Automated collections: conditions over the fields the API supports (product tag, title, category, type, vendor, status; variant title, price, compare-at price, inventory, weight), with `ANY`/`ALL` matching, editable after creation.
- The list shows title, product count, source type and a readable condition summary.

**Inventory parity**
- A location-scoped grid across variants with unavailable, committed, available, on hand and incoming quantities, search and low-stock filtering.
- Adjust by delta or set an absolute quantity with a reason, and edit the inventory item's unit cost and tracked flag; the mirror's available quantity follows.

**Transfers parity**
- Request and require the transfer scopes; the store health check reports them and the UI explains how to reconnect instead of failing silently.
- Full lifecycle: create (origin, destination, items), edit details, set items, mark ready, cancel, duplicate, delete.
- Receive against the transfer's shipment with per-line accepted/rejected quantities, and show the resulting status (`DRAFT`, `READY_TO_SHIP`, `IN_PROGRESS`, `TRANSFERRED`, `CANCELED`).

**Gift cards parity**
- List with the admin columns (code ending, note, status, customer, created, current/initial, expiry), search, and a detail with the transaction ledger.
- Create, update note/expiry/customer, deactivate, and credit/debit a balance with a note. Codes stay masked outside the create response.

**Presentation**
- Every status, source type, condition and action reads as a localized phrase in English and Vietnamese; no raw enum, GID or UUID is the primary text.

**BREAKING**: the product and collection GraphQL inputs grow (options, variants, media, sources) and the product list gains store-scoped live filtering; existing fields keep working, so no client must change to keep reading.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `backend/shoptify-commerce`: product, collection, inventory, purchase-order, transfer and gift-card management at `2026-10`, catalog mirror backfill, transfer scopes, and a read-only purchase-order surface.
- `frontend/shoptify`: the six-tab Products workspace at admin parity (list views, product editor with variants/options/media, import, manual and automated collections, inventory grid, read-only purchase orders, transfer receipt, gift-card ledger), all rendered as human labels.

## Impact

- **Backend domain**: `backend/src/domain/shoptify/catalog.ts` (backfill), `products-crud.ts` (productSet/variants/options/media/duplicate/import), `products-surface.ts` (collections sources, inventory, POs, transfers, shipments, gift cards), `store-admin.ts` (required scopes), `subscriptions.ts` (product delete), `admin.ts` (bulk-operation polling).
- **GraphQL**: new queries (`shoptifyProduct`, `shoptifyCollectionSources`), mutations (product duplicate/import/media, collection sources, inventory set/item update, transfer duplicate/delete/receive, gift-card update/credit/debit), and expanded inputs/types; access map and change areas; `backend/contract-diff.ts` counts; `API_CONTACT_SPECIFICATION.md` §6.7.
- **Shopify API**: pinned `2026-10`. Adds `read_inventory_transfers`/`write_inventory_transfers` to the required scopes, `.env.example` and deployment docs; the connected store must be reconnected once to grant them.
- **Frontend**: `products-workspace.tsx`, `catalog-panel.tsx`, `product-sections.tsx`, `product-dialogs.tsx`, new product/collection/inventory/transfer/gift-card dialogs, `frontend/src/lib/mes/queries/shoptify.ts`, `messages/en.json` and `messages/vi.json`.
- **Database**: no new tables; the existing `shoptify_products`/`shoptify_variants` mirror is backfilled and kept current. Import runs and bulk operations are polled, not stored.
- **Out of scope**: purchase-order writes (no API), selling plans and subscription contracts, markets/publications beyond the store's default channel, metafield editing, theme/template editing, stock counts, shipping labels, and returns.
