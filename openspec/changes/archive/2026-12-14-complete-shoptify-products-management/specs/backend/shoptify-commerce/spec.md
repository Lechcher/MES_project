# Spec Delta

## ADDED Requirements

### Requirement: List and read products live
The system SHALL list and read products in one connected store through the `2026-10` Admin API. Listing SHALL support the admin views (all, active, draft, archived, unlisted), search, status/type/vendor/tag/low-stock filters, sorting, and cursor paging. A read SHALL return details, options, variants, media, collections, and inventory totals, and SHALL NOT modify the store or the mirror.

#### Scenario: Product list follows the admin views
- **WHEN** a permitted user opens the product list for a store and selects the draft view with a vendor filter
- **THEN** only that store's draft products for the vendor are returned, paginated by cursor, with status, inventory total, product type, and vendor

#### Scenario: Read one product
- **WHEN** a permitted user opens a product with two options, three variants, and two images
- **THEN** the response carries the product's details, both options with their values, every variant with price, SKU, barcode, cost, and inventory policy, the media, the collections, and the inventory total

#### Scenario: Reading is not a write
- **WHEN** the same product is read repeatedly
- **THEN** no product, variant, media, or collection is created or changed

#### Scenario: Unknown product reports a clear failure
- **WHEN** the product no longer exists in the store
- **THEN** the request returns a not-found failure and no partial product

### Requirement: Write products through productSet
The system SHALL create, update, duplicate, and delete products in one store. A write SHALL use the `2026-10` shape (`productSet` for details with options and variants, `productVariantsBulkUpdate` for variants, `productOptions*` for options), SHALL refresh the mirror from the returned product, and SHALL return the store's field and message when it rejects the call.

#### Scenario: Create a product with variants
- **WHEN** a permitted user creates a product with two options and three variants with their own price, SKU, and inventory quantity
- **THEN** the store creates the product and variant set, the local mirror carries the product and all variants, and the audit trail records the create

#### Scenario: Update details and one variant
- **WHEN** a permitted user changes the title, status, and one variant's price and SKU
- **THEN** the store applies both changes, the mirror reflects them, and no other variant is modified

#### Scenario: Duplicate and delete
- **WHEN** a permitted user duplicates a product and later deletes the copy
- **THEN** the store creates a second product with the same variants and the delete removes the product and cascades its local mirror rows

#### Scenario: Store rejection is surfaced
- **WHEN** the store rejects a write, for example because a variant has no option value
- **THEN** the response carries the store's field and message, the mirror keeps its previous state, and nothing is audited as applied

### Requirement: Attach product media by URL
The system SHALL add and remove product media. An image SHALL be supplied as an HTTPS URL and attached as the product's media source for Shopify to fetch; removing media SHALL use the product's media ids. A rejected source SHALL return the store's message and leave the product unchanged.

#### Scenario: Add an image by URL
- **WHEN** a permitted user adds an HTTPS image URL to a product
- **THEN** the product write carries it as an image media source and the returned product lists the new media

#### Scenario: Remove an image
- **WHEN** a permitted user removes one of a product's images
- **THEN** the media is deleted by id and the saved product no longer carries it

#### Scenario: Refuse a non-HTTPS source
- **WHEN** the URL is not HTTPS
- **THEN** the request is rejected before any store call and the product is not written

### Requirement: Read collections with their source
The system SHALL return each collection's title, handle, description, sort order, product count, and source summary: a manual source names its product selections, and an automated source names its inclusion and exclusion conditions with `ANY` or `ALL` matching.

#### Scenario: Manual collection summary
- **WHEN** a permitted user lists collections containing a manual collection with three selected products
- **THEN** its row shows the product count and the manual selection summary

#### Scenario: Automated collection summary
- **WHEN** an automated collection matches on product type and vendor
- **THEN** its row names both conditions and the `ALL` match

### Requirement: Operate manual and automated collections
The system SHALL create, update, duplicate, reorder, and delete collections. Membership SHALL change through the collection's product selections, conditions through their create/update/delete calls, and product order through `collectionReorderProducts`. Deleting a collection SHALL NOT delete products.

#### Scenario: Create a manual collection
- **WHEN** a permitted user creates a collection and adds two products
- **THEN** the store creates a collection whose product source holds those selections and the response counts both products

#### Scenario: Add and remove selections
- **WHEN** a permitted user adds one product and removes another from an existing manual collection
- **THEN** the store's selections change by exactly those two products and the membership list reflects the result

#### Scenario: Automated conditions are editable
- **WHEN** a permitted user creates an automated collection with two conditions and later changes one and removes the other
- **THEN** the store applies the condition update and delete and the collection's matches change accordingly

#### Scenario: Reorder and duplicate
- **WHEN** a permitted user reorders two products and duplicates the collection
- **THEN** the store keeps the new order and creates a second collection with the same source

#### Scenario: Delete a collection
- **WHEN** a permitted user deletes a collection
- **THEN** the collection disappears from the store and its local rows, and no product is deleted

### Requirement: Read and adjust inventory by location
The system SHALL return, for one store and location, every variant's unavailable, committed, available, on hand, and incoming quantities with search and low-stock filtering, and SHALL let a permitted user adjust by delta or set an absolute quantity with a store reason, edit an inventory item's unit cost and tracked flag, and keep the mirror's available quantity in step.

#### Scenario: Grid reads each location
- **WHEN** a permitted user selects one location
- **THEN** each variant row shows that location's committed, available, on hand, and incoming quantities

#### Scenario: Adjust with a reason
- **WHEN** a permitted user adjusts a variant by `+5` with the received reason
- **THEN** the store records the adjustment, the mirror's available quantity rises by five, and the audit entry names the reason and location

#### Scenario: Absolute set
- **WHEN** a permitted user sets a variant's available quantity to `12` with the correction reason
- **THEN** the store records the new quantity and the grid shows it

#### Scenario: Refused adjustment
- **WHEN** an adjustment would take available quantity below zero or hits a locked item
- **THEN** the store's rejection is returned unchanged and the mirror keeps its previous quantity

### Requirement: Read purchase orders
The system SHALL list and read a store's inventory purchase orders from the `2026-10` Admin API, including name, status, currency, dates, supplier snapshots, line items, and linked transfers. The surface SHALL be read-only and SHALL return an empty page for a store with none.

#### Scenario: List purchase orders
- **WHEN** a permitted user opens the purchase-order tab for a store with purchase orders
- **THEN** the list shows each order's name, status, supplier, destination, ordered date, and item count

#### Scenario: Detail matches the store
- **WHEN** a permitted user opens one purchase order
- **THEN** the detail lists its line items and quantities, both supplier snapshots, and any linked transfer

#### Scenario: Empty store is not an error
- **WHEN** the store has no purchase orders
- **THEN** the response is an empty page

#### Scenario: No write path
- **WHEN** any client attempts a purchase-order mutation
- **THEN** no such operation exists in the API and the read-only limit is documented

### Requirement: Read and prepare transfers
The system SHALL list and read transfers with status, origin, destination, total and received quantities, note, tags, and shipments, and SHALL create, edit, set items on, mark ready, cancel, duplicate, and delete transfers. When the store lacks the transfer scopes the system SHALL fail with the scope names and the reconnect step.

#### Scenario: Create and prepare a transfer
- **WHEN** a permitted user creates a transfer from the shop location to a second location with three items and marks it ready
- **THEN** the store creates the transfer, the status reads ready to ship, and the detail shows the items and both locations

#### Scenario: Edit items before shipping
- **WHEN** a permitted user changes the quantity of one item on a draft transfer
- **THEN** the store's transfer items change by that quantity and the totals update

#### Scenario: Cancel a transfer
- **WHEN** a permitted user cancels a draft or ready transfer
- **THEN** the store marks it canceled and no inventory moves

#### Scenario: Missing scope is actionable
- **WHEN** the connected store has not granted the transfer scopes
- **THEN** the surface returns an error naming both scopes and the reconnect step, and the store health check lists them as missing

### Requirement: Receive a transfer's shipment
The system SHALL receive a transfer through its shipment, accepting per-line accepted and rejected quantities and an optional received date, and SHALL reflect the resulting received quantity and status.

#### Scenario: Partial receipt
- **WHEN** a permitted user receives a shipment and accepts two units while rejecting one
- **THEN** the shipment records the accepted and rejected quantities, the transfer's received quantity reflects them, and the receipt is audited

#### Scenario: Receive requires a shipment
- **WHEN** a transfer has no shipment yet
- **THEN** the request is rejected with an actionable message and no inventory moves

### Requirement: Read gift cards and their ledger
The system SHALL list a store's gift cards with code ending, note, enabled state, customer, created date, current and initial balance, and expiry, and SHALL return one card with its transaction ledger. Only the masked code SHALL be returned after creation.

#### Scenario: List and detail
- **WHEN** a permitted user lists gift cards and opens one
- **THEN** the list shows the masked code and balances and the detail adds the transaction ledger

#### Scenario: Codes stay masked
- **WHEN** any list or detail read is made after creation
- **THEN** only the masked code and last characters are returned

### Requirement: Write gift cards
The system SHALL create a gift card with an initial amount and optional code, customer, note, and expiry, SHALL update its note, expiry, and customer, SHALL deactivate it, and SHALL credit or debit its balance with a note. The full code SHALL be returned only by the create call.

#### Scenario: Issue a gift card
- **WHEN** a permitted user issues a gift card with a 500000 amount and a note
- **THEN** the store creates it, the response carries the code once, and the list shows the masked code and the initial balance

#### Scenario: Credit and debit
- **WHEN** a permitted user credits 100000 and later debits 50000 with notes
- **THEN** the store records both transactions, the balance reflects them, and the detail ledger lists both

#### Scenario: Deactivate
- **WHEN** a permitted user deactivates a gift card
- **THEN** the store marks it disabled and the card is no longer redeemable

### Requirement: Import products from a file
The system SHALL import products from a CSV by staging a JSONL payload and running `bulkOperationRunMutation(productSet)`, SHALL report per-row outcomes with the store's message, SHALL refresh the mirror from the result, and SHALL refuse a file over the row or byte cap before contacting the store.

#### Scenario: Import valid rows
- **WHEN** a permitted user imports a CSV with two valid products
- **THEN** both products exist in the store afterwards, the import reports two successes, and the mirror lists both

#### Scenario: Row errors are reported
- **WHEN** one row has a missing title
- **THEN** the import reports that row's failure with its line number while the other rows still import

#### Scenario: Oversized file is refused
- **WHEN** the file exceeds the row or byte cap
- **THEN** the request is rejected before any store call and the cap is stated

## MODIFIED Requirements

### Requirement: Sync catalog and inventory across stores via master SKU
The system SHALL keep each store's product mirror current through a backfill at connect/refresh, an on-demand sync, product create/update webhooks, and a product-delete webhook that removes the product and its variants. It SHALL map variants across stores by `master_sku`, SHALL let a permitted user change quantity or price/status in bulk across every variant sharing that `master_sku`, and SHALL raise a low-stock alert below the configured minimum.

#### Scenario: Initial backfill
- **WHEN** a store is connected or a permitted user runs the catalog sync
- **THEN** every product and variant the token can read is upserted into the mirror without duplicating existing rows

#### Scenario: Product delete is mirrored
- **WHEN** a product-delete webhook arrives
- **THEN** the mirror removes that product and its variants and leaves other products untouched

#### Scenario: Cross-store stock change
- **WHEN** a permitted user updates the available quantity for a variant with a `master_sku`
- **THEN** every store variant carrying that `master_sku` is updated and the change is recorded per store

#### Scenario: Low stock alert
- **WHEN** a synced variant's available quantity falls below its configured minimum
- **THEN** a low-stock alert is delivered through the platform's notification channel
