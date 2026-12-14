# Tasks

## 1. Pin the `2026-10` shapes

- [x] 1.1 Re-introspect the product, option, variant, media, collection source, inventory, purchase-order, transfer, shipment, and gift-card types and mutations; record the drift table from `design.md` in the change notes
- [x] 1.2 Confirm the store's granted scopes and record that `read_inventory_transfers`/`write_inventory_transfers` are missing
- [x] 1.3 Confirm `productSet`, `productVariantsBulk*`, `productOptions*`, `stagedUploadsCreate`, `collectionConditionsSource*`, `inventorySetQuantities`, `inventoryShipmentReceive`, and `giftCardCredit`/`Debit` argument names against the live schema

## 2. Scopes and the one-time reconnect

- [x] 2.1 Add `read_inventory_transfers` and `write_inventory_transfers` to `REQUIRED_SCOPES`
- [x] 2.2 Add both scopes to `backend/.env.example`, the deployment docs, and the store-connection documentation
- [x] 2.3 Report the missing transfer scopes from the store health check with the reconnect step
- [x] 2.4 Reconnect the `waymelo` store with the new scope set and confirm the health check reports no missing scopes

## 3. Catalog mirror backfill and freshness

- [x] 3.1 Add a `backfillProducts` operation that pages a store's products and variants and upserts them through the existing ingestion path without duplicating rows
- [x] 3.2 Run the backfill on store connect, on profile refresh, and from an explicit sync action
- [x] 3.3 Handle the product-delete webhook: remove the product and cascade its variants
- [x] 3.4 Keep the low-stock check and `master_sku` cross-store sync working on the refreshed mirror
- [x] 3.5 Tests: backfill idempotency, delete webhook, sync-on-demand, and the existing cross-store bulk update

## 4. Products backend at `2026-10`

- [x] 4.1 Replace `productCreate`/`productUpdate` with `productSet` calls (details, options, variants) and update the local mirror from the response
- [x] 4.2 Add a live, store-scoped product list: views (all/active/draft/archived/unlisted), search, status/type/vendor/tag/low-stock filters, sorting, cursor paging
- [x] 4.3 Add a live product read returning details, options, variants (option values, price, compare-at, SKU, barcode, cost, tracked, inventory policy), media, collections, and inventory totals
- [x] 4.4 Add duplicate (`productDuplicate`) and delete (`productDelete`) with mirror removal
- [x] 4.5 Add variant-only edits (`productVariantsBulkUpdate`) and option edits (`productOptions*`) with the same mirror refresh
- [x] 4.6 Audit every accepted write with the product id and a field-level summary; return Shopify user errors verbatim
- [x] 4.7 Tests: productSet payloads, list filters, read mapping, duplicate/delete, variant and option edits, rejection path

## 5. Product media

- [x] 5.1 Attach an HTTPS image URL as the product's media source (`CreateMediaInput.originalSource`) after the product write
- [x] 5.2 Remove media by id through `fileDelete`
- [x] 5.3 Keep media out of the `productSet` document (the API takes it on `productUpdate`), so an unused variable cannot break a save
- [x] 5.4 Tests for attaching and removing media

## 6. Collections on the `sources` model

- [x] 6.1 Read collections with product count, handle, description, sort order, and sources (manual selections or conditions with `ANY`/`ALL`)
- [x] 6.2 Create a manual collection with selections, and an automated one with conditions
- [x] 6.3 Update membership with `sourcesToUpdate` selections add/remove; update conditions with `conditionsToCreate/Update/Delete`
- [x] 6.4 Add duplicate, reorder (`collectionReorderProducts`), and delete
- [x] 6.5 Tests: manual create/add/remove, automated conditions create/edit, reorder, duplicate, delete

## 7. Inventory by location

- [x] 7.1 Read a location-scoped grid: variant, SKU, unavailable, committed, available, on hand, incoming, with search and low-stock filter
- [x] 7.2 Adjust by delta with the store's reason enum (`inventoryAdjustQuantities`) and set an absolute quantity (`inventorySetQuantities`); refresh the mirror from the response
- [x] 7.3 Edit an inventory item's unit cost and tracked flag (`inventoryItemUpdate`)
- [x] 7.4 Audit adjustments with delta, reason, location, and actor; tests for accepted and refused paths

## 8. Purchase orders, read-only

- [x] 8.1 Fix the query to use `origin { supplierName }` and `destination { name }` (location snapshot)
- [x] 8.2 Read status, currency, ordered and created dates, line items with quantities, and linked transfers
- [x] 8.3 Add the detail read and an empty-page result for a store with no purchase orders
- [x] 8.4 Document the read-only limit (no mutation at `2026-10`) and test the mapping against an empty and a populated page

## 9. Transfers and receipt

- [x] 9.1 Read a transfer with status, origin, destination, total and received quantities, note, tags, and shipments
- [x] 9.2 Create, edit details, set items, mark ready, cancel, and delete through their `2026-10` mutations
- [x] 9.3 Add duplicate (`inventoryTransferDuplicate`)
- [x] 9.4 Receive a transfer's shipment (`inventoryShipmentReceive`) with per-line accepted/rejected quantities and `bulkReceiveAction`
- [x] 9.5 Guard the surface when the transfer scopes are missing: return the scope names and the reconnect step
- [x] 9.6 Tests: create/ready, item edits, cancel, duplicate, partial receipt, missing-scope error

## 10. Gift cards

- [x] 10.1 Read the list with code ending, note, enabled state, customer, created, current/initial balance, and expiry; search by code ending or customer
- [x] 10.2 Read one gift card with its transaction ledger
- [x] 10.3 Create with amount, optional code, customer, note, and expiry; return the code once
- [x] 10.4 Update note, expiry, and customer; deactivate; credit and debit with a note
- [x] 10.5 Tests: issue, code masking after creation, credit/debit ledger, deactivate, update

## 11. Product import

- [x] 11.1 Define the CSV column contract (handle, title, description, status, vendor, type, tags, option names/values, variant price/SKU/barcode/cost, quantity) and the row/byte caps
- [x] 11.2 Parse the CSV on the backend and build a JSONL payload of `productSet` mutations with one line per row
- [x] 11.3 Stage the JSONL and run `bulkOperationRunMutation`; return the operation id
- [x] 11.4 Poll the operation, collect per-row results, and refresh the mirror from the successes
- [x] 11.5 Reject oversized files before any store call; tests for valid rows, a failing row, and the size cap

## 12. GraphQL surface and contract

- [x] 12.1 Add the queries: `shoptifyProduct`, store-scoped `shoptifyProducts` arguments, `shoptifyCollectionSources`, `shoptifyInventoryGrid`, `shoptifyTransferShipment`, `shoptifyGiftCardTransactions`, import status
- [x] 12.2 Add the mutations: product duplicate/import/media, collection sources/reorder/duplicate, inventory set/item update, transfer duplicate/delete/receive, gift-card update/credit/debit
- [x] 12.3 Expand the inputs and types for options, variants, media, selections, conditions, reasons, receipt lines, and CSV import
- [x] 12.4 Update the access map, change areas, and `backend/contract-diff.ts` counts
- [x] 12.5 Update `API_CONTACT_SPECIFICATION.md` §6.7, `SYSTEM_ARCHITECTURE.md` §6.6, and the scope documentation
- [x] 12.6 Run `openspec validate --strict`, `contract-diff`, and the frontend document validation tests

## 13. Frontend workspace

- [x] 13.1 Add the store picker with an explicit all-stores option and persist the selection across the six sections
- [x] 13.2 Products list: views, search, filters, sortable columns, status badges, row actions, and cursor pagination
- [x] 13.3 Product editor: details, options and values, variants table, media add/remove by URL, duplicate/delete dialogs
- [x] 13.4 Import dialog: file pick, row preview, size validation, running state, and per-row results
- [x] 13.5 Collections: list with source summary, manual membership picker, automated condition builder (`ANY`/`ALL`), reorder, delete confirmation
- [x] 13.6 Inventory: location picker, quantity grid, low-stock filter, adjust/set dialog with reasons, item cost and tracked editing
- [x] 13.7 Purchase orders: list, detail, read-only notice, empty state
- [x] 13.8 Transfers: create/edit items dialog, ready/cancel/duplicate/delete, receipt dialog with accepted/rejected quantities, missing-scope state
- [x] 13.9 Gift cards: list, create dialog with one-time code, detail ledger, update, credit/debit, deactivate
- [x] 13.10 Messages: every status, source type, condition field, reason, and action in `messages/en.json` and `messages/vi.json`
- [x] 13.11 Unit tests for the pure view models (filters, source summary, reason labels, import parsing, receipt validation)

## 14. Verification and wrap-up

- [x] 14.1 Run `bun test` in `backend` and `frontend`, and `tsc`/Biome on both
- [x] 14.2 Live on `waymelo`: product create with options, variants, and an image; edit; duplicate; delete
- [x] 14.3 Live: manual and automated collections, inventory adjust and set, purchase-order read, transfer create → ready, gift card issue → credit → debit → deactivate
- [x] 14.7 Live: transfer receipt — MES now ships the transfer (creates/uses its shipment and marks it in transit), so the full lifecycle runs without leaving the workspace
- [x] 14.4 Live: a small CSV import with two rows — one created, one rejected with its store message (Bulk mutations are enabled for the app)
- [x] 14.5 Run a Playwright pass over the workspace navigation, product editor, and inventory grid
- [ ] 14.6 Run `graphify update .`, archive the change, and confirm `openspec validate --specs`
