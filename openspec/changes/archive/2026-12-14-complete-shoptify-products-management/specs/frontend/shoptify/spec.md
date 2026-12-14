# Spec Delta

## ADDED Requirements

### Requirement: List products with the admin views
The Products view SHALL let the viewer pick one store or all stores and SHALL offer the admin views (all, active, draft, archived, unlisted), search, filters for status, type, vendor, tag, and low stock, sortable columns, and cursor pagination, with each row showing title, readable status, inventory, type, and vendor.

#### Scenario: Store-scoped view
- **WHEN** a permitted viewer selects one store and the draft view
- **THEN** only that store's draft products are listed with their status, inventory, type, and vendor

#### Scenario: Filters combine
- **WHEN** a permitted viewer filters by vendor and low stock
- **THEN** only that vendor's products below their minimum remain and the filter state stays visible

#### Scenario: Status reads as a phrase
- **WHEN** a product's status is `DRAFT`, `ACTIVE`, `ARCHIVED`, or `UNLISTED`
- **THEN** the badge shows a localized phrase, never the raw token

#### Scenario: Row actions follow permission
- **WHEN** a viewer without catalog management opens the list
- **THEN** rows are readable and the create, edit, duplicate, delete, and import actions are absent

### Requirement: Keep the all-stores view read-only
When all stores is selected, the view SHALL read the cross-store mirror and SHALL disable create, edit, and import with an explanation.

#### Scenario: All-stores view
- **WHEN** a permitted viewer selects all stores
- **THEN** the list shows mirror rows across stores and the write actions are disabled with an explanation

### Requirement: Edit a product with variants, options, and media
The product editor SHALL edit title, handle, description, status, vendor, type, and tags, SHALL manage options, variants (option values, price, compare-at, SKU, barcode, cost, tracked, policy), and images by URL, and SHALL save the whole product in one call. A rejection SHALL keep the input and name the field.

#### Scenario: Create with options and variants
- **WHEN** a permitted viewer creates a product with two options and three variants
- **THEN** the editor saves once, the product appears in the list, and every variant shows its option values and price

#### Scenario: Edit one variant
- **WHEN** a permitted viewer changes one variant's price and SKU
- **THEN** only that variant changes in the store and the row reflects the new price

#### Scenario: Add and remove media
- **WHEN** a permitted viewer adds one image by URL and removes another
- **THEN** the saved product carries the added media and no longer carries the removed one

#### Scenario: Store rejection keeps input
- **WHEN** the store rejects the save because a variant has no option value
- **THEN** the editor stays open with all input, names the field, and the list is unchanged

### Requirement: Import products and follow progress
The Products view SHALL import a CSV, SHALL refuse an oversized file before upload, SHALL show the running state while the store processes the bulk mutation, and SHALL report each row's success or failure with its line number and the store's message.

#### Scenario: Import progress
- **WHEN** a permitted viewer imports a CSV with valid rows
- **THEN** the dialog shows the import running, then the success count, and the list refreshes

#### Scenario: Partial failure
- **WHEN** some rows fail
- **THEN** the dialog lists each failed row with its line number and message while successful rows import

#### Scenario: Oversized file
- **WHEN** the file exceeds the row or byte cap
- **THEN** the dialog refuses it and states the cap without contacting the store

### Requirement: Curate collections, manual and automated
The Collections view SHALL list title, product count, handle, and a readable source summary, SHALL create and edit manual or automated collections, SHALL add and remove products, SHALL edit conditions with `ANY` or `ALL`, SHALL reorder products, and SHALL delete after confirmation.

#### Scenario: Manual membership
- **WHEN** a permitted viewer adds two products to a manual collection
- **THEN** the product count and membership list grow by those two products

#### Scenario: Automated condition builder
- **WHEN** a permitted viewer builds conditions on product type and vendor with `ALL` matching
- **THEN** the saved collection shows a readable summary of both conditions and lists the matching products

#### Scenario: Empty collection
- **WHEN** a collection has no products
- **THEN** the view explains how to add products or conditions

#### Scenario: Delete confirmation
- **WHEN** a permitted viewer deletes a collection
- **THEN** a confirmation names the collection and states that products are not deleted

### Requirement: See and adjust stock by location
The Inventory view SHALL pick a store and location, SHALL list each variant's unavailable, committed, available, on hand, and incoming quantities with search and a low-stock filter, SHALL adjust by delta or set an absolute quantity with a reason, and SHALL edit the item's unit cost and tracked flag, updating the row in place.

#### Scenario: Location grid
- **WHEN** a permitted viewer selects a location
- **THEN** the table lists the variants for that location with all five quantities

#### Scenario: Adjust in place
- **WHEN** a permitted viewer adjusts a variant by five with a reason
- **THEN** the row's available and on-hand quantities update without a reload

#### Scenario: Low-stock filter
- **WHEN** the viewer enables the low-stock filter
- **THEN** only variants at or below their minimum remain

#### Scenario: Refused adjustment
- **WHEN** the store refuses an adjustment
- **THEN** the row keeps its previous values and the message is shown next to it

### Requirement: Read purchase orders within the store's limit
The Purchase orders view SHALL list name, readable status, supplier, destination, ordered date, and item count, SHALL open a detail with line items and linked transfers, SHALL state that MES cannot write purchase orders, and SHALL explain an empty store.

#### Scenario: List and detail
- **WHEN** a permitted viewer opens the tab and selects an order
- **THEN** the list and detail match the store's purchase order

#### Scenario: Read-only is explicit
- **WHEN** the view renders
- **THEN** it explains that purchase orders are managed in Shopify admin and offers no write action

#### Scenario: Empty state
- **WHEN** the store has no purchase orders
- **THEN** the view explains where they are created and shows no error

### Requirement: Prepare transfers
The Transfers view SHALL create a transfer with origin, destination, items, note, and reference, SHALL edit details and items while draft, SHALL mark ready, cancel, duplicate, and delete, SHALL show a readable status with total and received quantities, and SHALL show the reconnect instruction when the scopes are missing.

#### Scenario: Create and mark ready
- **WHEN** a permitted viewer creates a transfer with items and marks it ready
- **THEN** the row shows the ready-to-ship status, both locations, the item count, and the total quantity

#### Scenario: Missing scopes
- **WHEN** the store has not granted the transfer scopes
- **THEN** the view explains which scopes are missing and how to reconnect, and offers no transfer actions

#### Scenario: Cancel
- **WHEN** a permitted viewer cancels a draft transfer
- **THEN** the row shows canceled and no inventory moves

### Requirement: Receive a transfer
The receive dialog SHALL capture per-line accepted and rejected quantities, SHALL be offered only when the transfer has a shipment, and SHALL reflect the resulting status and received quantity.

#### Scenario: Receive partially
- **WHEN** a permitted viewer receives a shipment with one line accepted and one rejected
- **THEN** the dialog captures both quantities and the transfer shows the received quantity

### Requirement: Read gift cards and their ledger
The Gift cards view SHALL list code ending, note, readable status, customer, created date, current and initial balance, and expiry, SHALL search by code ending or customer, and SHALL open a detail with the transaction ledger.

#### Scenario: List and detail
- **WHEN** a permitted viewer opens the tab and selects a card
- **THEN** the list shows masked codes and balances and the detail adds the ledger

### Requirement: Write gift cards
The view SHALL create a gift card with amount, optional code, customer email, note, and expiry, SHALL show the code once with a warning (the supplied code when one was entered, otherwise the code ending, because Shopify never returns a generated code), SHALL update note, expiry, and customer, SHALL deactivate, and SHALL credit or debit with a note.

#### Scenario: Issue and reveal once
- **WHEN** a permitted viewer issues a gift card with a code
- **THEN** the dialog shows that code once with a warning and the list afterwards shows only the masked code

#### Scenario: Generated code
- **WHEN** a permitted viewer issues a gift card without a code
- **THEN** the dialog shows the code ending and explains that the full generated code is only available in Shopify admin

#### Scenario: Adjust balance
- **WHEN** a permitted viewer credits an amount with a note
- **THEN** the balance updates and the ledger shows the entry

#### Scenario: Deactivate
- **WHEN** a permitted viewer deactivates a gift card
- **THEN** the row's status reads disabled and no further balance change is offered

## MODIFIED Requirements

### Requirement: Manage catalog and cross-store inventory
The workspace SHALL present six sections (catalog, collections, inventory, purchase orders, transfers, gift cards), SHALL keep the all-stores mirror view for cross-store stock sync, SHALL group variants by master_sku, and SHALL let a permitted viewer update quantity, price, and status in bulk for one variant across every store variant sharing that master_sku. Low stock SHALL be flagged and every status, source type, and action SHALL read as a localized phrase.

#### Scenario: Section navigation
- **WHEN** a permitted viewer opens the Products workspace
- **THEN** the six sections are reachable and the selected store carries across them until changed

#### Scenario: Bulk update by master SKU
- **WHEN** a permitted viewer updates the quantity of a variant group in the all-stores view
- **THEN** every variant row in that group updates and a low-stock flag appears on any variant below its minimum

#### Scenario: No raw identifiers
- **WHEN** any list, detail, or confirmation renders
- **THEN** it shows names, codes, and phrases, never a raw GID or UUID as primary text
