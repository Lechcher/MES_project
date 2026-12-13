## MODIFIED Requirements

### Requirement: Ingest orders and refunds from stores
The system SHALL create or update local order records from order webhooks, keyed by store and Shopify order id, SHALL track financial and fulfillment status, tags, notes, line items, and applied discount codes, and SHALL record refunds received from store refund webhooks without double-counting.

#### Scenario: New order ingested
- **WHEN** an order-create webhook arrives for an active store
- **THEN** an order record is stored with its identifiers, statuses, totals, currency, and Shopify creation time

#### Scenario: Order update ingested
- **WHEN** an order-update webhook arrives for an existing order
- **THEN** the stored order's statuses, tags, totals, line items, and discount codes reflect the webhook payload

#### Scenario: Refund recorded once
- **WHEN** a refund webhook arrives for an order
- **THEN** exactly one refund is recorded for that Shopify refund id and the order's financial status reflects it

#### Scenario: Line items and discounts feed analytics
- **WHEN** an order webhook carries line items and discount codes
- **THEN** each line item and discount code is stored against the order so product and discount analytics can aggregate them

### Requirement: Authorize and audit commerce operations
Every commerce query and mutation SHALL be authorized on the server under the same permission model as the platform's other apps — including the module's access matrix — and every administrative write in the module SHALL append an audit event naming the module, actor, resource, and changed fields with secrets redacted.

#### Scenario: Forbidden operation denied
- **WHEN** a caller without commerce access calls a commerce operation directly
- **THEN** the operation is denied and no data changes

#### Scenario: Admin write audited
- **WHEN** a permitted user changes an automation rule, deletes a store, or writes a discount, gift card, collection, transfer, segment, product, or company
- **THEN** an audit event records the module, actor, resource, and changed fields, with no secret values

## REMOVED Requirements

### Requirement: Assign management groups to each store
Each connected store SHALL carry a non-empty set of management groups — `ORDERS`, `CATALOG`, `CUSTOMERS`, `FINANCE`, and `AUTOMATION` — that a permitted user can change. The set SHALL default to all five on connect, persist across archive and restore, and be recorded as an audit event whenever it changes.

#### Scenario: Groups default on connect
- **WHEN** a store is connected through OAuth or a manual token
- **THEN** it manages all five groups

#### Scenario: Change a store's groups
- **WHEN** a permitted user replaces a store's groups with a different non-empty subset
- **THEN** the store's recorded groups become that subset and the stored order, catalog, customer, finance, and automation data of the store is not modified

#### Scenario: Reject an empty or unknown group set
- **WHEN** a permitted user submits no groups or a value outside the five group codes
- **THEN** the request is rejected with a validation error and the stored groups are unchanged

#### Scenario: Group change is audited
- **WHEN** a permitted user changes a store's groups
- **THEN** an audit event records the store, the actor, the previous and resulting groups, and no credentials

### Requirement: Restrict commerce data to a store's management groups
The system SHALL return data only from stores that manage the matching group: orders, order detail, and order exports for `ORDERS`; products and variants for `CATALOG`; customer profiles and their order aggregates for `CUSTOMERS`; payouts and order costs for `FINANCE`; and automation rules for `AUTOMATION`. Webhook ingestion SHALL keep storing every active store's events regardless of its groups.

#### Scenario: Order board excludes stores without ORDERS
- **WHEN** a permitted user lists orders and a connected active store does not manage `ORDERS`
- **THEN** no order from that store appears, even when the listing is filtered to that store

#### Scenario: Order detail outside the group is not found
- **WHEN** a permitted user requests the detail of an order whose store does not manage `ORDERS`
- **THEN** the detail resolves as not found and no order data is returned

#### Scenario: Catalog limited to CATALOG stores
- **WHEN** a permitted user lists products or updates a variant belonging to a store that does not manage `CATALOG`
- **THEN** the product is absent from listings and the update is refused

#### Scenario: Customer aggregates only count CUSTOMERS stores
- **WHEN** customer profiles are listed and some stores do not manage `CUSTOMERS`
- **THEN** order count and total spend for each profile exclude orders from those stores

#### Scenario: Payouts and costs limited to FINANCE stores
- **WHEN** a permitted user lists payouts or records order costs for a store that does not manage `FINANCE`
- **THEN** the store's payouts are absent and the cost write is refused

#### Scenario: Automation limited to AUTOMATION stores
- **WHEN** a permitted user lists or creates a store-scoped automation rule for a store that does not manage `AUTOMATION`
- **THEN** the rule is absent from listings and the write is refused

#### Scenario: Re-enabling a group restores history
- **WHEN** a permitted user adds `ORDERS` back to a store whose order webhooks kept arriving while the group was removed
- **THEN** the store's full order history appears again without any re-import

**Reason:** The module is a multi-store management console: every store uses every commerce feature, so per-store group selection and group-scoped hiding add a silent failure mode without a product purpose.

**Migration:** Every store now carries the full seven-domain set (backfilled by migration `0021`); no operation narrows it. The `shoptifySetStoreGroups` mutation and the group editor are removed. `Every store manages every commerce domain` states the replacement behavior.

## ADDED Requirements

### Requirement: Manage draft orders
The system SHALL list, read, create, update, complete, and delete draft orders for every active store, SHALL convert a completed draft into a Shopify order, and SHALL report Shopify field errors as validation errors naming the field so the form can point at it.

#### Scenario: Draft orders listed
- **WHEN** a permitted user opens the drafts view for an active store
- **THEN** that store's draft orders appear with customer, total, currency, and status

#### Scenario: Draft created and completed
- **WHEN** a permitted user saves a draft with line items and completes it
- **THEN** Shopify creates the order, the draft shows as completed, and the new order appears in the order board after ingestion

#### Scenario: Draft update and delete
- **WHEN** a permitted user edits or deletes an existing draft
- **THEN** Shopify reflects the change and the drafts view refreshes

#### Scenario: Shopify field error surfaced
- **WHEN** Shopify rejects a draft write for one field
- **THEN** the response names that field and keeps the rest of the input available for correction

### Requirement: Review abandoned checkouts
The system SHALL list and read abandoned checkouts for every active store, SHALL expose totals, currency, line count, abandonment time, and the recovery link, and SHALL keep them separate from ingested orders so reading a checkout never creates or modifies an order.

#### Scenario: Abandoned checkouts listed
- **WHEN** a permitted user opens abandoned checkouts for an active store
- **THEN** each checkout shows its total, currency, line count, and abandonment time

#### Scenario: Recovery link available
- **WHEN** a permitted user opens one abandoned checkout
- **THEN** the app shows the checkout's recovery link and the customer contact details Shopify returns

#### Scenario: Reading does not create an order
- **WHEN** abandoned checkouts are listed or opened
- **THEN** no order record is created or changed

### Requirement: Show fulfillment tracking and label metadata
The system SHALL show each fulfillment's tracking company, number, URL, shipment status, and any label identifier Shopify returns, and SHALL NOT purchase shipping labels because the Admin API does not sell labels to non-fulfillment-service apps. The interface SHALL state that label purchase stays in Shopify.

#### Scenario: Tracking shown
- **WHEN** a permitted user opens an order with a fulfillment
- **THEN** its tracking company, number, URL, and status are shown

#### Scenario: Label bought in Shopify displayed
- **WHEN** Shopify reports a label identifier for a fulfillment
- **THEN** the app displays it without offering a purchase action

#### Scenario: No purchase operation
- **WHEN** any caller invokes the module's commerce API
- **THEN** no operation purchases a shipping label, and the fulfilment actions only record tracking details

### Requirement: Create, update, and delete products
The system SHALL create, update, and delete products in Shopify for every active store, SHALL mirror an accepted result into the local catalog so the board shows it without waiting for a webhook, and SHALL reject an invalid write with `VALIDATION_FAILED` carrying Shopify's field paths.

#### Scenario: Product created
- **WHEN** a permitted user creates a product with a title and status
- **THEN** Shopify stores it and the catalog board lists it with its default variant

#### Scenario: Product updated
- **WHEN** a permitted user changes a product's title or publishing status
- **THEN** the board shows the new value and the product's variants keep their stored price and quantity

#### Scenario: Product deleted
- **WHEN** a permitted user deletes a product
- **THEN** Shopify deletes it and it is removed from the local catalog and every board

#### Scenario: Invalid product rejected
- **WHEN** Shopify rejects a product write with a field error
- **THEN** the operation fails as `VALIDATION_FAILED` naming that field and no local row changes

### Requirement: Manage product collections
Every active store's collection operations SHALL list, read, create, update, and delete collections, SHALL add and remove products, and SHALL write each change to Shopify before reporting success.

#### Scenario: Collection created
- **WHEN** a permitted user creates a collection with a title and description
- **THEN** Shopify stores it and it appears in the collections list

#### Scenario: Product membership changed
- **WHEN** a permitted user adds or removes products on a collection
- **THEN** the collection's product list reflects the change on Shopify

#### Scenario: Collection deleted
- **WHEN** a permitted user deletes a collection
- **THEN** it disappears from the list and its products remain untouched

### Requirement: Manage inventory levels by location
Every active store SHALL list locations, SHALL read per-location inventory levels for a variant, and SHALL adjust available quantity at one location with a reason, writing the change to Shopify and refreshing the stored variant quantity.

#### Scenario: Levels per location
- **WHEN** a permitted user opens a variant's inventory
- **THEN** each location shows its available, incoming, and committed quantities

#### Scenario: Quantity adjusted
- **WHEN** a permitted user adjusts a quantity at one location with a reason
- **THEN** Shopify records the change and the variant's stored quantity is refreshed

#### Scenario: Shopify rejection surfaced
- **WHEN** Shopify rejects an adjustment, for example for an unstocked item
- **THEN** the response carries a safe actionable message and no local quantity changes

### Requirement: Review purchase orders
Every active store SHALL list and read purchase orders with their origin, destination, currency, status, and line items. Because Shopify exposes purchase-order writes only in an unstable API version, the system SHALL NOT expose a purchase-order write operation and the interface SHALL label purchase orders read-only.

#### Scenario: Purchase orders listed
- **WHEN** a permitted user opens purchase orders for an active store
- **THEN** each order shows its origin, destination, status, currency, and ordered date

#### Scenario: Purchase order detail
- **WHEN** a permitted user opens one purchase order
- **THEN** its line items, quantities, and status are shown

#### Scenario: No write surface
- **WHEN** the commerce API and interface are inspected
- **THEN** no purchase-order create or update operation exists and the interface labels purchase orders read-only

### Requirement: Manage inventory transfers
Every active store SHALL create draft transfers between locations, set their line items, mark them ready to ship, edit or cancel them, and read their status and shipments. Mutations that require an idempotency key SHALL send one.

#### Scenario: Draft transfer created
- **WHEN** a permitted user creates a transfer from one location to another with line items
- **THEN** Shopify stores it as a draft and it appears in the transfer list

#### Scenario: Transfer marked ready to ship
- **WHEN** a permitted user marks a draft transfer ready to ship
- **THEN** its Shopify status changes and the list reflects it

#### Scenario: Transfer cancelled
- **WHEN** a permitted user cancels a transfer Shopify still allows to cancel
- **THEN** Shopify cancels it and the list reflects the new status

### Requirement: Issue and manage gift cards
Every active store whose Shopify plan supports gift cards SHALL list, read, issue, disable, and adjust gift cards, and SHALL list their transactions. On a store without gift cards the operation SHALL fail with an actionable message instead of a generic error.

#### Scenario: Gift card issued
- **WHEN** a permitted user issues a gift card with an initial value
- **THEN** Shopify creates it, the card shows its code state and balance, and an inbox notification is written

#### Scenario: Gift card disabled
- **WHEN** a permitted user disables an active gift card
- **THEN** Shopify marks it disabled and the list reflects it

#### Scenario: Transactions listed
- **WHEN** a permitted user opens a gift card's transactions
- **THEN** every credit, debit, and cash-out entry is shown with its amount

#### Scenario: Store without gift cards
- **WHEN** a permitted user issues a gift card on a store whose plan does not support them
- **THEN** the response explains the limitation and nothing is written

### Requirement: Manage customer segments
Every active store SHALL list, read, create, update, and delete customer segments and SHALL list a segment's members with their contact identifiers and order aggregates.

#### Scenario: Segment created
- **WHEN** a permitted user saves a segment with a name and query
- **THEN** Shopify creates it and the segment appears with its member count

#### Scenario: Segment updated and deleted
- **WHEN** a permitted user edits or deletes an existing segment
- **THEN** Shopify reflects the change and the list refreshes

#### Scenario: Members listed
- **WHEN** a permitted user opens a segment
- **THEN** its members are listed with contact identifiers and order counts

### Requirement: Manage B2B companies
Every active B2B-enabled store SHALL list, read, create, and update companies and their locations; on a store without B2B the operation SHALL fail with an actionable message.

#### Scenario: Companies listed
- **WHEN** a permitted user opens companies for a B2B store
- **THEN** each company shows its name, contact count, and locations

#### Scenario: Company created with a location
- **WHEN** a permitted user creates a company with one location
- **THEN** Shopify stores both and the list reflects them

#### Scenario: Non-B2B store
- **WHEN** a permitted user opens companies on a store without B2B
- **THEN** the app explains that B2B is unavailable instead of showing an error page

### Requirement: Manage discounts
Every active store SHALL list, read, create, update, activate, deactivate, and delete code, automatic-basic, and free-shipping discounts, including value, minimum requirements, usage limits, and the active window. Expired discounts SHALL be read-only.

#### Scenario: Code discount created
- **WHEN** a permitted user creates a percentage code discount with a usage limit and window
- **THEN** Shopify stores it and the list shows its code, value, and status

#### Scenario: Discount window updated
- **WHEN** a permitted user changes a discount's start or end time
- **THEN** Shopify reflects the new window and the list updates

#### Scenario: Discount deactivated
- **WHEN** a permitted user deactivates an active discount
- **THEN** it stops applying at checkout and the list shows it inactive

#### Scenario: Expired discount is read-only
- **WHEN** a permitted user opens an expired discount
- **THEN** the edit and delete actions are unavailable and the reason is shown

### Requirement: Notify commerce events
The system SHALL notify permitted users about new orders, paid, fulfilled, and cancelled orders, refunds, abandoned checkouts, new customers, low stock, discount changes, and issued gift cards, writing one in-app inbox item and the existing Telegram push per event to users holding the matching commerce permission. Events from archived stores SHALL NOT notify.

#### Scenario: New order notified
- **WHEN** an order-create webhook arrives for an active store
- **THEN** each user with `shoptify.order.view` receives one in-app item naming the store and order

#### Scenario: Abandoned checkout notified once
- **WHEN** a checkout webhook arrives twice for the same checkout
- **THEN** one notification is written for that checkout

#### Scenario: Discount and gift card notified
- **WHEN** a discount is created or updated, or a gift card is issued
- **THEN** users holding the matching permission receive one notification each

#### Scenario: Archived store stays silent
- **WHEN** a webhook arrives for an archived store
- **THEN** no notification is written

### Requirement: Present commerce analytics
The system SHALL present an analytics dashboard computed from MES's stored data — revenue, order counts by status, average order value, top products by revenue, customer growth, discount usage, inventory risk, and abandoned-checkout value — filtered by store and period.

#### Scenario: Period and store filter
- **WHEN** a permitted user selects a store and a date range
- **THEN** every metric reflects only that store and range

#### Scenario: Top products from line items
- **WHEN** orders in the range carry line items
- **THEN** the top-products table ranks products by revenue and units

#### Scenario: Discount usage
- **WHEN** orders in the range carry discount codes
- **THEN** the dashboard shows how often each code was used and the total discounted amount

#### Scenario: Inventory risk
- **WHEN** variants fall below their configured minimum
- **THEN** the dashboard lists them with store and available quantity

#### Scenario: Abandoned value
- **WHEN** abandoned checkouts were recorded in the range
- **THEN** their count and total value appear on the dashboard

#### Scenario: No active store
- **WHEN** no store is connected and active
- **THEN** the dashboard explains that a store must be connected instead of showing empty charts

### Requirement: Every store manages every commerce domain
Every connected store SHALL manage all commerce domains — `ORDERS`, `CATALOG`, `CUSTOMERS`, `FINANCE`, `AUTOMATION`, `DISCOUNTS`, and `ANALYTICS` — applied on connect, preserved across archive and restore, and backfilled for stores connected before the full set existed. The set is a capability record, not a user setting: no query or mutation SHALL let a caller narrow or change it, and every active store's data SHALL appear on every surface.

#### Scenario: Full set applied on connect
- **WHEN** a store is connected through OAuth or a manual token
- **THEN** it manages all seven domains and no UI or API operation changes that

#### Scenario: Existing stores backfilled
- **WHEN** the module is deployed over stores connected with an older five-domain set
- **THEN** each store is updated to the full set without touching its orders, catalog, customers, or credentials

#### Scenario: No surface hides an active store
- **WHEN** a permitted user lists orders, catalog, customers, finance, automation, discounts, or analytics
- **THEN** every active store's data is included

#### Scenario: Archived store excluded
- **WHEN** a store is archived
- **THEN** its rows disappear from the surfaces until it is restored

#### Scenario: Ingestion is independent of the stored set
- **WHEN** webhooks arrive from any active store
- **THEN** they are stored and mirrored without waiting for a group change

### Requirement: Record the shop profile and keep webhooks true

Connecting a store SHALL read the shop profile from the Admin API before the row is stored — name, currency, IANA timezone, country, primary domain, plan, and contact email — and SHALL record the scopes the app actually holds rather than the scopes requested. Reconnecting the same shop domain SHALL update the profile and the token without duplicating the store.

#### Scenario: OAuth connect stores the real shop name and currency
- **WHEN** a store is connected through OAuth
- **THEN** the stored row carries the shop's own name and currency code, not the shop domain and not a default

#### Scenario: Reconnect is idempotent
- **WHEN** the same shop domain is connected again
- **THEN** the existing row is updated and no second store is created

### Requirement: Inspect and repair store webhooks

The system SHALL report the webhook subscriptions Shopify actually holds for a store, compared with the topics the module needs on the configured callback URL, and SHALL repair them on request. Repair SHALL create only missing topics, delete subscriptions left on a previous callback host or the same topic twice, and report each rejected topic without aborting the rest. Gift-card topics SHALL NOT be registered, because Shopify exposes no subscription topic for them at the pinned version.

#### Scenario: Health reports drift
- **WHEN** a store's subscriptions were registered against a previous callback host
- **THEN** the health report counts them as stale and names the topics missing from the current URL

#### Scenario: Repair removes the old generation
- **WHEN** a permitted user repairs the webhooks of a store whose subscriptions point at a previous host
- **THEN** the subscriptions on the old host are deleted, the missing topics are created on the current URL, and the health report afterwards has no stale or missing entries

#### Scenario: A rejected topic is reported, not swallowed
- **WHEN** Shopify rejects one topic during repair
- **THEN** the remaining topics are still registered and the result names the rejected topic and its message

#### Scenario: Inspection is stored for the overview
- **WHEN** a health check or repair completes
- **THEN** the store row records the inspection time, callback URL, missing topics, and stale count, and the stores listing reports them without a further Shopify call
