# Design

## Context

The Products workspace already has six tabs and a GraphQL surface, but it was written before the module pinned `2026-10`. Live checks against the connected dev store (`waymelo`) found four classes of failure: an empty catalog mirror (no backfill), removed or renamed mutation shapes for products and collections, a purchase-order query naming a field the type no longer has, and missing transfer scopes. The admin pages are the business reference: list views and columns, per-product editing, manual versus automated collections, the location-scoped inventory grid, read-only purchase orders, the transfer lifecycle, and gift cards with a transaction ledger.

The Admin API decides what is writable. At `2026-10`, products, variants, options, media, collections (through `sources`), inventory, transfers and shipments, and gift cards are writable. Purchase orders expose only `inventoryPurchaseOrders`/`inventoryPurchaseOrder` with a two-value status (`DRAFT`, `ORDERED`) and no mutation.

## Decisions

### 1. Live reads for management, the mirror for cross-store work

The management surfaces read the store live (cursor-paged, like drafts and checkouts), while the mirror stays as the "all stores" view and the input to `master_sku` stock sync and analytics.

**Why:** admin views are defined by live status, inventory, and vendor/type filters; copying every filter into the thin mirror would widen the schema and make every view stale. The mirror still earns its place for cross-store grouping and low-stock alerts.

**Consequence:** the Products tab keeps a store picker with an explicit "all stores" option. One store is read-write and live; "all stores" is the mirror view, read-only, with the existing `master_sku` bulk actions. The product editor is available only for a single store.

### 2. Products are written in whole-product calls

Create and update use `productSet` (details, `productOptions`, `variants`) with `identifier: { id }` on update; one document therefore carries details, options, variants, and their option values atomically. Duplication and deletion use `productDuplicate`/`productDelete`. After every accepted write the returned product is ingested into the mirror, so a row appears without waiting for a webhook. Media travels on `productUpdate(product, media)` after the product exists, and removals use `fileDelete`.

**Why:** `productSet` is the only call that can create options and variants atomically and is the same shape Shopify's own import uses. Sending one product per call keeps user errors attributable to a field and keeps the editor's save all-or-nothing.

**Consequence:** the editor always sends the full product state it shows. A write with a stale variant list can overwrite a concurrent change, so the editor re-reads the product before saving and the store's user errors are returned verbatim.

### 3. Collections follow the `sources` model

At `2026-10`, membership and automation live on `Collection.sources`:

- a manual collection carries `inclusion.selections` (`productId`, optional `variantIds`);
- an automated collection carries `inclusion`/`exclusion` conditions with `matchType` `ANY` or `ALL`.

Create uses `collectionCreate(collection: CollectionCreateInput!)` with `sources: [{ source: CollectionCreateConditionsSourceInput }]`; edits use `collectionUpdate` with `sourcesToCreate`, `sourcesToUpdate`, `sourcesToDelete` (nested under `source`/`condition`); ordering uses `collectionReorderProducts`. A source's `inclusion.conditions` is a union (`…ConditionProductType`, `…ProductTag`, `…ProductVendor`, `…ProductTitle`, `…ProductStatus`, and others), so the read fragments the five fields MES can rebuild and keeps the raw condition count for the rest.

**Why:** `collectionAddProducts`/`collectionRemoveProducts` and `CollectionInput.products` no longer exist. Building on sources also gives automated collections for free instead of a second model.

**Consequence:** the condition builder is limited to the fields the API exposes (product tag, title, category, type, vendor, status; variant title, price, compare-at price, inventory, weight) with a readable summary. Metafield conditions stay out of scope.

### 4. Inventory adjustments are reasons-first

Adjustments use `inventoryAdjustQuantities` (`name: available`, `reason`, `changes[]`) and absolute edits use `inventorySetQuantities`. Item cost and tracked use `inventoryItemUpdate`. The mirror's available quantity is updated from the store's response, not computed locally.

**Why:** Shopify's reason list drives reporting and the ledger; computing locally would drift on concurrent adjustments. `inventorySetQuantities` returns the changed levels, so the grid can update in place.

**Consequence:** the reason list is the store's enum, surfaced as phrases. A refused adjustment (negative stock, locked item) leaves the mirror untouched.

### 5. Purchase orders are read-only, by API

`inventoryPurchaseOrders` exposes name, status, currency, dates, `origin` as `InventorySupplierSnapshot { supplierName }`, `destination` as `LocationSnapshot { name }`, line items, and `transfers`. There is no purchase-order mutation at `2026-10`.

**Why:** the previous query asked for `origin { name }`/`destination { supplierName }`, which is why the tab returned an internal error; the two snapshots carry different fields.

**Consequence:** the UI states that purchase orders are created and received in Shopify admin, and no write operation exists. The read still carries statuses and links to transfers so a receipt can be followed.

### 6. Transfer receipt goes through the shipment

Transfers are created, edited, and prepared with `inventoryTransferCreate`/`Edit`/`SetItems`/`MarkAsReadyToShip`/`Cancel`/`Delete`/`Duplicate`. Receiving is not a transfer mutation: the transfer carries `shipments`, and receipt is `inventoryShipmentReceive(id, lineItems, dateReceived, bulkReceiveAction)` with per-line accepted/rejected quantities.

**Why:** that is the only API path that moves stock for a transfer, and the admin's receive dialog maps directly onto it.

**Consequence:** shipping is a first-class step: MES creates the shipment (`movementId` is the transfer id) or reuses a draft one, marks it in transit, and then offers receipt. The detail shows the shipment and its status; partial receipt is supported, and a rejected quantity is reported rather than dropped.

### 7. Transfer scopes are required, and the failure is explained

`inventoryTransfers` requires `read_inventory_transfers`; the mutations require `write_inventory_transfers`. Neither is in the app's current token, so the tab is denied today.

**Why:** relying on the generic "grant the module's scopes" message hides a one-time deployment step.

**Consequence:** both scopes join `REQUIRED_SCOPES` and `.env.example`/deployment docs; the store health check reports them; the transfers surface replaces its error state with the reconnect instruction when they are missing. The store must be reconnected once.

### 8. Media is attached by URL

The editor accepts an HTTPS image URL and passes it as `CreateMediaInput.originalSource` (`mediaContentType: IMAGE`) on the product write. Shopify fetches the image itself; MES never proxies the bytes. Removing media uses `fileDelete` with the product's media ids.

**Why:** the pinned API accepts remote media sources directly, so a staged upload would add a server-side fetch, an SSRF surface, and a temporary file pipeline for no benefit. Direct browser uploads to a staged target would expose its credentials to the client.

**Consequence:** the URL must be HTTPS and reachable by Shopify; the store reports its own fetch errors, which are returned verbatim. Media removal never deletes the underlying file referenced by another product.

### 9. Import is a staged bulk mutation

CSV text is parsed by the backend (row and byte caps), converted to a JSONL payload with one `productSet` mutation per row, staged through `stagedUploadsCreate` (`stagedTargets[].parameters.key` is the bulk path), and run with `bulkOperationRunMutation`. The client polls `bulkOperation(id:)` until it finishes and the mirror is refreshed from the operation's result.

**Why:** Shopify's rate limits make per-row synchronous calls unreliable at even a few hundred products, and bulk operations are the supported import path. Parsing on the backend keeps the column contract in one place.

**Consequence:** the import is asynchronous from the client's point of view; progress is a polled operation id, and row errors come from Shopify's JSONL result. Files over the caps are refused before any store call.

### 10. Permissions keep the domain grant

All management reads and writes on these six surfaces require `shoptify.catalog.manage`, as the existing catalog and inventory operations do.

**Why:** the workspace is a single grant today, and splitting it now would silently remove access from seeded roles. Finer inventory or gift-card grants can follow when a role needs them.

**Consequence:** viewers without the grant see no Products workspace; the access map gains entries for each new operation.

### 11. Writes are Shopify-first and audited only on success

Every mutation sends to the store, re-reads or ingests the returned resource, writes the mirror, and only then records an audit entry. Shopify user errors are returned with their field and message; scope and transport failures are mapped to an actionable message.

**Why:** the module's existing invariant. It keeps the mirror from claiming a state the store rejected and keeps the audit trail honest.

**Consequence:** a failed import row is not audited as applied; a failed transfer receipt leaves both the transfer and the inventory untouched.

## API drift found at `2026-10`

| Existing call | Actual `2026-10` shape |
| --- | --- |
| `productCreate(input: ProductCreateInput!)` | `productCreate(product: ProductCreateInput!, media: [CreateMediaInput!])` |
| `productUpdate(input: ProductUpdateInput!)` | `productUpdate(product: ProductUpdateInput!, media, identifier)` |
| `collectionCreate(input: CollectionInput!)` | `collectionCreate(collection: CollectionCreateInput!)` |
| `collectionUpdate(id, input: CollectionInput!)` | `collectionUpdate(collection: CollectionUpdateInput!)` |
| `collectionAddProducts` / `collectionRemoveProducts` | removed; membership is `sources[].inclusion.selections` |
| PO `origin { name }` / `destination { supplierName }` | `origin { supplierName }` (`InventorySupplierSnapshot`) and `destination { name }` (`LocationSnapshot`) |
| `Collection.sources` with `targetType`/`inclusion` on the base type | interface with `CollectionConditionsSource`/`CollectionSubCollectionsSource`; conditions are a union with per-field relation/values |
| `stagedUploadsCreate` → `stagedUploads { url resourceUrl parameters }` | `stagedTargets { url parameters }`; the bulk path is the `key` parameter |
| `inventorySetQuantities(input:)` | requires `@idempotent(key:)` on the field |
| `inventoryTransferCreate(input:) @idempotent` | the directive belongs on the field: `inventoryTransferCreate(input:) @idempotent(key:)` |
| `productSet` with no options and an option-free variant | rejected ("product options input is required"); MES supplies the `Title`/`Default Title` option, and omits options unless variants travel with them |
| `bulkOperationRunMutation` | requires the app to enable **Bulk mutations** in the Dev Dashboard (Apps → Settings → Access requests) |
| `inventoryTransfers` | exists, but requires `read_inventory_transfers` |
| Transfer readiness | `inventoryTransferMarkAsReadyToShip` does not create a shipment; MES ships it with `inventoryShipmentCreate(movementId: transfer.id)` + `inventoryShipmentMarkInTransit`, then receives |

## Risks

- **Scope reconnect:** transfers stay unavailable until the store is reconnected with the two new scopes; the change must ship the config and docs with the code, and the UI must degrade cleanly.
- **`productSet` overwrite:** a stale editor can overwrite concurrent changes. Mitigation: re-read before save and surface user errors instead of retrying blind.
- **Bulk import:** staging and polling add failure modes (expired target, canceled operation, partial rows), and the app must have Bulk mutations enabled. Mitigation: explicit states, per-row results, a mirror refresh only from the operation's result, and an actionable message when the app lacks the bulk-mutation grant.
- **Image fetch:** Shopify fetches the URL, so MES cannot enforce a size cap or MIME allowlist. Mitigation: HTTPS-only validation before the write, a clear store error returned verbatim, and removal by id only.
- **Transfer receipt:** shipment creation, dispatch, and partial quantities are the least-tested path; verification covered create → ready → ship → receive (accepted line) and a mixed-quantity receipt unit test.
- **Rate cost:** bulk queries and product lists consume Shopify cost; paging uses the existing clamp and the module's 30-second cache for repeated reads where safe.

## Migration

No database change. The mirror is backfilled in place; import and bulk operations are polled, not stored. Existing rows and GraphQL fields stay valid; new inputs are additive.

## Verification

- Unit tests for each domain operation with a stub transport: productSet payloads, sources payloads, PO mapping, inventory reasons, transfer receipt lines, gift-card ledger.
- GraphQL contract tests: new operations in the schema, access map entries, `frontend-documents.test.ts`, and `contract-diff` parity.
- Live checks on `waymelo`: product create with options/variants and an image, update with media removal, duplicate, delete; manual and automated collections with add/remove/edit/delete; inventory grid, set, and item edit; PO list/detail (empty store); transfer create → ready (receipt waits for a shipment shipped in Shopify admin); gift card issue → credit → deactivate. The CSV import path needs the app's **Bulk mutations** grant enabled before it can run live.
- Frontend unit tests for the pure view models (filters, condition summary, status labels, import parsing) and a Playwright pass for the workspace navigation and the product editor.
