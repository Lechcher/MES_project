## MODIFIED Requirements

### Requirement: Keep commerce screens current and exportable
Commerce listing views SHALL refresh in place from the platform's live update signal without a manual reload, and the order and catalog listings SHALL offer the platform's spreadsheet and PDF export entry points, producing the same artifacts and download route the platform's other apps use.

#### Scenario: Live refresh
- **WHEN** a commerce mutation succeeds anywhere (including webhook ingestion)
- **THEN** the viewer's open commerce listing refreshes in place, without a manual reload

#### Scenario: Export orders
- **WHEN** a permitted viewer exports the current order listing
- **THEN** a spreadsheet or PDF artifact of the filtered listing is produced and downloadable through the platform's export route

## REMOVED Requirements

### Requirement: Show which management groups each store manages
Every store row SHALL show its management groups as labeled chips, the group editor SHALL offer only `ORDERS`, `CATALOG`, `CUSTOMERS`, `FINANCE`, and `AUTOMATION`, and every store selector in the app SHALL list only stores managing that section's group. When no store manages a section's group, that section SHALL show an empty state that names the group rather than a generic "no data" message.

#### Scenario: Group chips and editor
- **WHEN** a permitted viewer opens a store row and its group editor
- **THEN** the row names the store's current groups and the editor offers the five group codes with the current selection checked

#### Scenario: Store selector follows the section
- **WHEN** a permitted viewer opens orders, catalog, customers, finance, or automation
- **THEN** the section's store selector lists only stores managing that section's group

#### Scenario: Empty state names the missing group
- **WHEN** no connected active store manages the group a section belongs to
- **THEN** the section explains that no store manages that group and points to the stores overview

#### Scenario: Archived stores are separated
- **WHEN** a store is archived
- **THEN** it leaves the active list and appears in the archived list with its groups and a restore action

**Reason:** The module is a multi-store console and every store uses every commerce feature. Per-store group chips and a group editor imply a capability switch that has no product purpose and can silently hide data.

**Migration:** Stores now manage the full domain set (backend migration `0021`), the group editor and group-scoped empty states are removed, and every selector lists all active stores. `Operate as a multi-store console` states the replacement behavior.

## ADDED Requirements

### Requirement: Operate an orders workspace with drafts and checkouts
The orders area SHALL provide sections for the order board, draft orders, and abandoned checkouts, SHALL let a permitted viewer create, edit, complete, and delete a draft, and SHALL open an abandoned checkout's recovery link. Fulfillment detail SHALL show tracking and label metadata without offering label purchase.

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
