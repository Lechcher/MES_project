# frontend/shoptify Specification

## Purpose

The in-platform dashboard for the Shopify multi-store module: role-gated entry into store connection, a cross-store order board with bulk fulfillment, catalog and inventory management keyed by master SKU, customer profiles, a finance view over payouts and net profit, and automation rule management — all in the platform's DESIGN.md theme with live refresh and exports.

## Requirements

### Requirement: Reach the shoptify app only with commerce access
The shoptify app SHALL appear in the dashboard launcher, the top navigation, and the app switcher only for roles granted commerce access by the platform's permission matrix, and its routes SHALL be unreachable for viewers without that access.

#### Scenario: No entry without access
- **WHEN** a viewer whose role has no commerce access opens the dashboard and the top navigation
- **THEN** no shoptify entry appears in either, and opening a shoptify route directly redirects to sign-in or an access-denied state

#### Scenario: Entry with access
- **WHEN** a viewer whose role has commerce access opens the dashboard
- **THEN** the shoptify entry appears with its name and description, and its route opens the stores overview

### Requirement: Manage store connections from the app
The stores overview SHALL list every connected store with its name, domain, currency, timezone, webhook state, and last sync time, SHALL offer the add-store, store-details, archive, restore, and permanent-delete actions the viewer's role allows, and SHALL never display token or secret values. Adding a store SHALL offer the OAuth handshake and the manual offline-token registration, and permanent deletion SHALL require typing the store's shop domain in a confirmation dialog.

#### Scenario: Stores overview
- **WHEN** a permitted viewer opens the shoptify app
- **THEN** each connected store is listed with its name and domain, currency, IANA timezone, webhook state, and last sync time, and no credential values are shown

#### Scenario: Start OAuth connect
- **WHEN** a permitted viewer chooses the OAuth method in the add-store dialog and submits a shop domain
- **THEN** the app leads into the Shopify OAuth handshake and shows the outcome after the callback completes

#### Scenario: Add a store with a manual token
- **WHEN** a permitted viewer chooses the manual-token method, submits a shop domain and token, and the connection succeeds
- **THEN** the new store appears in the list with the shop's own name, currency, and timezone read from Shopify, and the token is cleared from the form

#### Scenario: Archive and restore
- **WHEN** a permitted viewer archives a store and later restores it
- **THEN** the row moves to the archived list and back to active, keeping its shop profile and history

#### Scenario: Delete needs the shop domain
- **WHEN** a permitted viewer opens the delete dialog and does not type the store's exact shop domain
- **THEN** the confirm action stays unavailable; with the exact domain the store is deleted and the list refreshes

### Requirement: Operate orders across stores in one board
The orders view SHALL show a unified list across the viewer's permitted stores with the admin views (all, open, unfulfilled, unpaid, archived), filters for store, order status, payment status, fulfillment status, return status, exception flag, and date range, search by order number, customer, or product, and each order's statuses with the actions the viewer's permissions allow. Opening an order SHALL show its full detail.

#### Scenario: Filtered cross-store board
- **WHEN** a permitted viewer filters the board by one store and open orders
- **THEN** only matching open orders for that store are shown, paginated

#### Scenario: Order detail
- **WHEN** a permitted viewer opens an order
- **THEN** its line items, totals and money breakdown, presentment currency, customer, addresses, annotations, fulfillments, refunds, returns, risk, and timeline are shown

#### Scenario: Views switch the listing
- **WHEN** a permitted viewer selects the unpaid view
- **THEN** only authorized, pending, and partially paid orders are listed and expired orders are absent

#### Scenario: Every status dimension is visible
- **WHEN** an order has a payment status, fulfillment status, and return status
- **THEN** the row and the detail show all three as phrases, and a cancelled or archived order is marked as such

#### Scenario: Detail carries the money breakdown
- **WHEN** a permitted viewer opens an order with a discount, shipping, and tax
- **THEN** the detail shows subtotal, discount, shipping, tax, and total, plus the presentment currency when it differs from the shop currency

#### Scenario: Actions follow permissions
- **WHEN** a viewer without the order-write permission opens an order
- **THEN** no archive, cancel, mark-paid, hold, or fulfil action is offered

### Requirement: Fulfill orders in bulk with tracking
The orders view SHALL let a permitted viewer select multiple open orders across stores and submit one fulfillment with tracking company, tracking number, and tracking URL, or fulfill chosen line items and quantities of one order, SHALL show per-order results including failures, SHALL refresh the affected rows when the operation completes, and SHALL offer hold and release on the selected order.

#### Scenario: Bulk fulfillment from the board
- **WHEN** a permitted viewer selects several open orders and submits tracking details
- **THEN** each order's row shows the fulfillment outcome, failures name their order and error, and successful rows update without a manual page reload

#### Scenario: Line-item fulfillment
- **WHEN** a permitted viewer fulfils part of an order's line items from its detail
- **THEN** only those quantities are sent, the order reads partially fulfilled, and the remaining items stay fulfillable

#### Scenario: Hold from the detail
- **WHEN** a permitted viewer holds an order with a reason
- **THEN** the detail marks the fulfillment on hold and offers release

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

### Requirement: Review cross-store customers
The customers view SHALL list aggregated customer profiles with order count and total spend, and the profile SHALL show that customer's orders across stores, with blacklist and high-risk indicators wherever the profile appears.

#### Scenario: Customer profile with blacklist flag
- **WHEN** a permitted viewer opens a customer profile marked blacklisted
- **THEN** the profile shows the blacklist indicator and all the customer's cross-store orders

### Requirement: Review finance: payouts, costs, and net profit
The finance view SHALL show payouts with status, amount, and period, SHALL let a permitted viewer record per-order cost components (cost of goods, shipping, gateway fee, ad spend), and SHALL show net profit per order and aggregated by store and period.

#### Scenario: Record costs and see net profit
- **WHEN** a permitted viewer records cost components for an order
- **THEN** the order's net profit appears immediately and the store's period total reflects it

### Requirement: Manage automation rules
The automation view SHALL list stored rules with their scope (global or per store), trigger event, and enabled state, and SHALL let a permitted viewer create, edit, enable, and disable rules. Each rule SHALL state its trigger event, its conditions, and its actions, and the app SHALL show the actions this version supports only.

#### Scenario: Enable a rule
- **WHEN** a permitted viewer saves a rule with a valid trigger, conditions, and actions and enables it
- **THEN** the rule appears in the list as enabled and its next matching event performs its actions once

### Requirement: Keep commerce screens current and exportable
Commerce listing views SHALL refresh in place from the platform's live update signal without a manual reload, and the order and catalog listings SHALL offer the platform's spreadsheet and PDF export entry points, producing the same artifacts and download route the platform's other apps use.

#### Scenario: Live refresh
- **WHEN** a commerce mutation succeeds anywhere (including webhook ingestion)
- **THEN** the viewer's open commerce listing refreshes in place, without a manual reload

#### Scenario: Export orders
- **WHEN** a permitted viewer exports the current order listing
- **THEN** a spreadsheet or PDF artifact of the filtered listing is produced and downloadable through the platform's export route

### Requirement: Show OAuth connection outcomes
The stores overview SHALL consume OAuth callback outcomes, announce success or failure accessibly in the active locale, refresh connected stores after success, and clear consumed outcome parameters without removing unrelated navigation state.

#### Scenario: OAuth connection succeeds
- **WHEN** the OAuth callback returns to the stores overview with a connected shop
- **THEN** a success message identifies the connected shop and the store list refreshes

#### Scenario: OAuth connection fails
- **WHEN** the OAuth callback returns to the stores overview with a connection error
- **THEN** an accessible error message explains the failure without exposing credentials or internal diagnostics

#### Scenario: Consumed outcome does not repeat
- **WHEN** the stores overview has displayed an OAuth outcome
- **THEN** the outcome parameters are removed while unrelated query parameters remain, and a later refresh does not repeat the stale announcement

### Requirement: Guide development store connections
The connection area SHALL explain both development methods in the active locale: manual tokens work on localhost without webhook-driven synchronization, while OAuth requires a public HTTPS tunnel callback. The guidance SHALL explain that local-only connections gain webhook synchronization only after reconnection with public HTTPS configuration.

#### Scenario: Development setup guidance
- **WHEN** a permitted viewer uses either connection method in development
- **THEN** the interface explains the manual-token localhost option, its lack of webhook synchronization, and the HTTPS tunnel requirement for OAuth

### Requirement: Show actionable connection failures
Expected connection failures SHALL show the backend's corrective message rather than a generic internal error, and the connection form SHALL remain available for retry. Tokens and application secrets SHALL never appear in URLs, messages, or store data.

#### Scenario: Configuration error is actionable
- **WHEN** a connection cannot start because required Shopify configuration is absent or invalid
- **THEN** the form displays the corrective configuration message and remains available for retry after configuration is fixed

#### Scenario: Sensitive connection data stays hidden
- **WHEN** a manual token is submitted or any connection outcome is displayed
- **THEN** the token is cleared after submission and neither it nor any application secret appears in the URL, success message, error message, or store list

### Requirement: Operate an orders workspace with drafts and checkouts
The orders area SHALL provide sections for the order board, draft orders, and abandoned checkouts, SHALL let a permitted viewer create, edit, complete, and delete a draft, calculate its totals, send its invoice, mark it paid, set payment terms and a deposit, duplicate it, convert an abandoned checkout into a draft, and open an abandoned checkout's recovery link. Fulfillment detail SHALL show tracking and label metadata without offering label purchase.

#### Scenario: Draft created and completed
- **WHEN** a permitted viewer creates a draft with a customer and one line item, then completes it
- **THEN** the draft leaves the draft list and the resulting order appears on the board

#### Scenario: Abandoned checkout recovery
- **WHEN** a permitted viewer opens an abandoned checkout
- **THEN** its totals and a recovery link are shown, and following the link opens Shopify's recovery URL

#### Scenario: Fulfillment tracking
- **WHEN** a permitted viewer opens a fulfilled order
- **THEN** tracking details and any label identifier are shown, with a note that labels are bought in Shopify

#### Scenario: Archived store excluded
- **WHEN** a store is archived
- **THEN** its drafts and abandoned checkouts are absent from every section

#### Scenario: Invoice and payment from the draft list
- **WHEN** a permitted viewer sends a draft invoice and later marks the same draft paid
- **THEN** the row shows the invoice as sent and then the draft as paid with its resulting order

#### Scenario: Payment terms are edited in the draft dialog
- **WHEN** a permitted viewer sets payment terms and a deposit on a draft
- **THEN** the draft shows the due date and the amount due net of the deposit

#### Scenario: Checkout converted to a draft
- **WHEN** a permitted viewer converts an abandoned checkout
- **THEN** the draft section shows the new draft with that checkout's customer and line items

### Requirement: Operate a products workspace beyond the catalog
The products area SHALL provide sections for the catalog, collections, inventory by location, purchase orders, inventory transfers, and gift cards, SHALL let a permitted viewer add, edit, and delete a product, SHALL gate each section to active stores, and SHALL show Shopify's rejection reason when a write fails.

#### Scenario: Product management
- **WHEN** a permitted viewer adds a product, edits its title, and deletes it
- **THEN** the board shows the new product after creation, the edited title after saving, and no row after deletion

#### Scenario: Collection management
- **WHEN** a permitted viewer creates a collection and adds two products
- **THEN** the collection appears with those products in its detail

#### Scenario: Inventory adjustment
- **WHEN** a permitted viewer adjusts a variant at one location with a reason
- **THEN** the new quantity appears for that location and the catalog quantity refreshes

#### Scenario: Transfer lifecycle
- **WHEN** a permitted viewer creates a draft transfer and marks it ready to ship
- **THEN** the transfer shows the new status in the list

#### Scenario: Gift card issuance
- **WHEN** a permitted viewer issues a gift card
- **THEN** the card appears with its balance and a notification is announced in the inbox

#### Scenario: Unsupported plan or store
- **WHEN** a section is unavailable for a store, such as gift cards without plan support or B2B companies without B2B
- **THEN** the section explains the limitation instead of failing generically

### Requirement: Operate a customers workspace with segments and companies
The customers area SHALL keep the aggregated profiles and add sections for segments and companies, SHALL gate them by stores managing `CUSTOMERS`, and SHALL offer segment creation, editing, deletion, and member listing plus company creation and editing on B2B stores.

#### Scenario: Segment created with members
- **WHEN** a permitted viewer creates a segment and opens it
- **THEN** the segment shows its member count and the member list with contact identifiers

#### Scenario: Company created
- **WHEN** a permitted viewer creates a company with a location on a B2B store
- **THEN** the company appears with its location in the list

#### Scenario: Non-B2B store
- **WHEN** a viewer opens companies for a store without B2B
- **THEN** the section explains that B2B is unavailable

### Requirement: Operate a discounts workspace
The discounts area SHALL list code, automatic-basic, and free-shipping discounts per store with value, requirements, usage, and window, SHALL let a permitted viewer create, edit, activate, deactivate, and delete them, and SHALL render expired discounts as read-only.

#### Scenario: Discount created
- **WHEN** a permitted viewer creates a percentage code discount with a window and usage limit
- **THEN** it appears in the list with its code, value, and active state

#### Scenario: Discount edited
- **WHEN** a permitted viewer changes a discount's value or window
- **THEN** the row reflects the saved values after the mutation completes

#### Scenario: Expired discount read-only
- **WHEN** a viewer opens a discount whose window has passed
- **THEN** edit, delete, and deactivate actions are unavailable with the reason shown

#### Scenario: Invalid input
- **WHEN** Shopify rejects a discount write
- **THEN** the form shows the field-level reason and keeps the entered values

### Requirement: Present a commerce analytics dashboard
The analytics area SHALL present revenue, order counts by status, average order value, top products, customer growth, discount usage, inventory risk, and abandoned-checkout value for a selectable store and period, SHALL refresh from the live update signal, and SHALL explain when no active store is connected.

#### Scenario: Store and period selection
- **WHEN** a permitted viewer selects a store and a period
- **THEN** every card and table reflects that selection

#### Scenario: Top products and discount usage
- **WHEN** the period contains orders with line items and discount codes
- **THEN** the top-products and discount-usage tables list them with revenue, units, and usage counts

#### Scenario: Live refresh
- **WHEN** an order, refund, or inventory change lands while the dashboard is open
- **THEN** the affected metrics refresh in place without a manual reload

#### Scenario: No active store
- **WHEN** no store is connected and active
- **THEN** the dashboard explains that a store must be connected and points to the stores overview

### Requirement: Operate as a multi-store console
Every connected store SHALL expose every commerce feature: the stores overview SHALL show each row's name, domain, currency, last sync, and lifecycle actions without group chips or a group editor, and every section's store selector SHALL list all active stores. The app SHALL NOT offer a way to enable or disable a feature per store.

#### Scenario: Store row has no group editor
- **WHEN** a permitted viewer opens the stores overview
- **THEN** each row shows the store, domain, currency, last sync, and archive/delete actions, with no group chips or edit-groups action

#### Scenario: Every selector lists every active store
- **WHEN** a permitted viewer opens orders, products, customers, discounts, finance, automation, or analytics
- **THEN** the section's store selector lists every active store

#### Scenario: Archived stores are separated
- **WHEN** a store is archived
- **THEN** it leaves the active list and appears in the archived list with a restore action

### Requirement: Render human labels instead of raw identifiers
Every commerce screen SHALL render human-readable labels for statuses, triggers, actions, conditions, operators, notification templates, and store/location selectors. It SHALL NOT display a database UUID, a Shopify GID, or a snake_case/SCREAMING_SNAKE internal code as the primary text of a control or table cell; the stored code remains the data contract.

#### Scenario: Store selectors show names
- **WHEN** a permitted viewer opens any commerce store selector
- **THEN** the trigger and options show the store's name (and domain), never its UUID

#### Scenario: Automation labels
- **WHEN** a permitted viewer opens the automation form or rule list
- **THEN** triggers, actions, conditions, operators, and templates read as phrases such as "Order created" or "Flag as an exception", not `ORDER_CREATED` or `flag_exception`

#### Scenario: Status labels
- **WHEN** an order, discount, transfer, purchase order, payout, or analytics row shows a status
- **THEN** the status reads as a localized phrase rather than the raw enum token

#### Scenario: Order status dimensions read as words
- **WHEN** an order shows an order status, payment status, fulfillment status, or return status
- **THEN** each reads as a localized phrase such as "Partially fulfilled", "Partially paid", or "Return requested", never `PARTIALLY_FULFILLED` or `RETURN_REQUESTED`

#### Scenario: Action choices read as words
- **WHEN** a permitted viewer opens a cancel or hold dialog
- **THEN** the reason choices read as phrases such as "Customer changed their mind" or "Out of stock", never raw codes

### Requirement: Show a store's connection and repair it

The stores overview SHALL show each active store's name, domain, currency, timezone, last order sync, and webhook state, and SHALL open a detail view with the shop profile, the result of a live connection check, and the actions that keep the connection working. The detail view SHALL render the profile Shopify reports (primary domain, currency, timezone, country, plan, contact email) and SHALL NOT substitute the shop domain for the store name or a default currency for the shop's own.

#### Scenario: Index shows what distinguishes two stores
- **WHEN** a permitted viewer opens the stores overview
- **THEN** every active row shows the store name with its domain beneath, the shop currency, its IANA timezone, the last order sync, and a webhook state of healthy, needs repair with a count, or not checked

#### Scenario: Detail view checks the connection
- **WHEN** a permitted viewer opens a store's detail view
- **THEN** it shows the shop profile and runs a live check that reports the token as accepted or rejected, the number of granted scopes, the missing required scopes, the expected callback URL, the registered and missing topics, and the stale or duplicate subscriptions

#### Scenario: Refresh repairs a store connected before the profile was read
- **WHEN** a permitted viewer chooses "Refresh profile" on a store whose name is its domain and whose currency is the default
- **THEN** the detail view shows the shop's real name, currency, timezone, country, plan, and contact email without closing

#### Scenario: Repair reports per-topic outcomes
- **WHEN** a permitted viewer chooses "Repair webhooks"
- **THEN** the view reports how many subscriptions were created and removed, names any rejected topic in words, and refreshes the asset webhook state in the overview

#### Scenario: Sync orders from the store
- **WHEN** a permitted viewer chooses "Sync orders" in the detail view
- **THEN** the recent orders are re-read from Shopify and the last order sync time is updated

#### Scenario: Never-checked is not healthy
- **WHEN** a store has no stored webhook inspection
- **THEN** its webhook state reads "Not checked" rather than "Healthy"

### Requirement: Confirm order lifecycle actions before sending
The orders view SHALL open a confirmation dialog for archive, unarchive, cancel, mark as paid, hold, and release, naming the order and the exact change, SHALL require a cancel reason and offer restock and customer-notification switches, and SHALL report the store's outcome in place without a manual reload.

#### Scenario: Cancel confirmation
- **WHEN** a permitted viewer chooses Cancel on an order
- **THEN** a dialog asks for the reason and the restock and notify options, and nothing is sent until the viewer confirms

#### Scenario: Outcome shown in place
- **WHEN** a lifecycle action succeeds
- **THEN** the row and the open detail show the new state without a page reload and the dialog reports success

#### Scenario: Store failure is readable
- **WHEN** the store rejects the action
- **THEN** the dialog shows the store's message, keeps the viewer's input, and the row is unchanged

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
The Transfers view SHALL create a transfer with origin, destination, items, note, and reference, SHALL edit details and items while draft, SHALL mark ready, ship, cancel, duplicate, and delete, SHALL show a readable status with total and received quantities, and SHALL show the reconnect instruction when the scopes are missing.

#### Scenario: Create and mark ready
- **WHEN** a permitted viewer creates a transfer with items and marks it ready
- **THEN** the row shows the ready-to-ship status, both locations, the item count, and the total quantity

#### Scenario: Missing scopes
- **WHEN** the store has not granted the transfer scopes
- **THEN** the view explains which scopes are missing and how to reconnect, and offers no transfer actions

#### Scenario: Ship
- **WHEN** a permitted viewer ships a ready transfer
- **THEN** the row shows the in-progress status with an in-transit shipment and the receive action appears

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
