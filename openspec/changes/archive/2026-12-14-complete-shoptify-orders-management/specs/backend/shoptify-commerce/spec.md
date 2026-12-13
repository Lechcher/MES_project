# Spec Delta

## ADDED Requirements

### Requirement: Operate an order's lifecycle
The system SHALL let a permitted user archive, unarchive, cancel, and mark an order as paid. Cancelling SHALL require a reason and SHALL NOT issue a refund from MES; it SHALL offer restocking and customer notification. Every action SHALL be sent to the store first and only then reflected locally, and a rejected call SHALL leave the local record unchanged and return Shopify's message.

#### Scenario: Archive and unarchive
- **WHEN** a permitted user archives an open order and later unarchives it
- **THEN** the store reflects both changes, the order's order status reads archived and then open, and each change is audited

#### Scenario: Cancel without refunding
- **WHEN** a permitted user cancels an order with a reason and restock enabled
- **THEN** the order becomes cancelled in its store, its inventory is restocked, no refund is issued, and the reason and actor are audited

#### Scenario: Cancel requires a reason
- **WHEN** a cancel request omits the reason
- **THEN** the request is rejected as invalid and nothing is sent to the store

#### Scenario: Mark as paid
- **WHEN** a permitted user marks an authorized order as paid outside Shopify checkout
- **THEN** the store records the payment, the order's payment status reads paid, and the timeline shows the manual payment event

#### Scenario: Shopkeeper rejection leaves the mirror intact
- **WHEN** the store rejects a lifecycle write
- **THEN** the local order keeps its previous state and the response carries the store's error message

### Requirement: Read an order in full
The system SHALL return one order's complete detail from its store: line items with the title, SKU, quantity, and unit price captured when the order was placed, the money breakdown (subtotal, discounts, shipping, tax, total) in shop and presentment currency, customer and shipping and billing addresses, fulfillments with tracking, refunds, returns with their status, risk indicators, tags, notes, and the timeline of events. Reading SHALL NOT create or modify any record.

#### Scenario: Detail matches the store
- **WHEN** a permitted user opens an order that has line items, a discount, shipping, tax, and a refund
- **THEN** the response carries every amount, the presentment currency, the line items, and the refund

#### Scenario: History is complete
- **WHEN** an order has fulfillments, returns, notes, and status changes
- **THEN** its detail lists the fulfillments, the returns with status, and the ordered timeline entries

#### Scenario: Reading is not a write
- **WHEN** an order detail is requested repeatedly
- **THEN** no order, refund, return, or note is created or changed

#### Scenario: Unavailable order reports a clear failure
- **WHEN** the order no longer exists in the store or the store cannot be reached
- **THEN** the request fails with an actionable message and no partial order is returned

### Requirement: Hold and release a fulfillment
The system SHALL place a fulfillment on hold with a reason and release a held fulfillment for a permitted user, SHALL reflect the hold state on the order's fulfillments, and SHALL report the store's reason when a hold cannot be applied.

#### Scenario: Hold and release
- **WHEN** a permitted user holds an unfulfilled order and later releases it
- **THEN** the fulfillment reads on hold and then released, and both changes are audited

#### Scenario: Hold rejected
- **WHEN** the store refuses the hold because the order is already fulfilled
- **THEN** the response names that reason and the order's state is unchanged

### Requirement: Send a draft order invoice
The system SHALL calculate a draft order's totals before saving, send its invoice to a customer email with an optional custom message, mark it as paid, and set payment terms with an optional deposit. It SHALL report invoice delivery failures without losing the draft.

#### Scenario: Calculate before saving
- **WHEN** a permitted user edits a draft's line items, shipping, or discount
- **THEN** the response carries the recalculated subtotal, shipping, tax, and total for that input

#### Scenario: Invoice sent
- **WHEN** a permitted user sends a draft invoice to an email address
- **THEN** the store records the invoice as sent, the draft shows its invoice URL and delivery status, and the attempt is audited

#### Scenario: Mark a draft paid
- **WHEN** a permitted user marks a draft as paid
- **THEN** the draft becomes a paid order in its store and the resulting order appears in the order board after ingestion

#### Scenario: Payment terms and deposit
- **WHEN** a permitted user sets payment terms due on a fixed date with a deposit
- **THEN** the draft carries those terms and the amount due is the total minus the deposit

#### Scenario: Delivery failure keeps the draft
- **WHEN** the store cannot deliver the invoice email
- **THEN** the response reports the delivery failure and the draft remains unchanged and editable

### Requirement: Duplicate a draft order
The system SHALL create a new draft from an existing draft, copying its customer, line items, shipping, discount, and payment terms, and SHALL leave the original draft unchanged.

#### Scenario: Duplicate creates an independent draft
- **WHEN** a permitted user duplicates a completed draft
- **THEN** a new draft exists with the same line items and customer, a new identifier, and the original draft is untouched

### Requirement: Convert an abandoned checkout into a draft order
The system SHALL create a draft order from an abandoned checkout, copying its customer contact and line items, SHALL return the new draft for review, and SHALL NOT mark the checkout recovered or modify any order.

#### Scenario: Checkout becomes a draft
- **WHEN** a permitted user converts an abandoned checkout into a draft
- **THEN** a new draft exists with that checkout's customer and line items, the checkout is unchanged, and no order is created

#### Scenario: Checkout without line items
- **WHEN** a checkout carries no line items
- **THEN** the conversion is rejected as invalid and no draft is created

## MODIFIED Requirements

### Requirement: Ingest orders and refunds from stores
The system SHALL create or update local order records from order webhooks, keyed by store and Shopify order id, SHALL track the order status, payment status, fulfillment status, and return status together with tags, notes, line items, applied discount codes, and the presentment currency and total, and SHALL record refunds received from store refund webhooks without double-counting.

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

#### Scenario: Cancel and archive are mirrored
- **WHEN** an order-cancelled or order-update webhook reports a cancelled or closed order
- **THEN** the stored order reads cancelled or archived with its timestamps and leaves the open views

#### Scenario: Presentment currency is preserved
- **WHEN** an order was paid in a currency different from the shop's currency
- **THEN** the order stores the presentment currency and presentment total alongside the shop-currency total

### Requirement: List and filter orders across stores
The system SHALL provide an order listing with the admin views (all, open, unfulfilled, unpaid, archived), filters by store, order status, payment status, fulfillment status, return status, exception flag, and date range, search by order number, customer, or product, pagination, and restriction to the caller's permitted scope. The unpaid view SHALL select Authorized, Pending, and Partially paid orders and SHALL exclude Expired.

#### Scenario: Cross-store filtered listing
- **WHEN** a permitted user lists orders filtering by store and unfulfilled status
- **THEN** only matching unfulfilled orders from the selected store are returned, paginated

#### Scenario: Scope enforcement on listing
- **WHEN** a caller without access to a store requests that store's orders
- **THEN** no order data from that store is returned

#### Scenario: Unpaid view matches the admin
- **WHEN** a permitted user opens the unpaid view
- **THEN** authorized, pending, and partially paid orders are returned and expired orders are not

#### Scenario: Archived orders leave the open views
- **WHEN** an order is archived
- **THEN** it appears only in the archived view and no longer in the open or unfulfilled views

#### Scenario: Search by product
- **WHEN** a permitted user searches for a product title contained in an order's line items
- **THEN** that order is returned

### Requirement: Fulfill orders in bulk with tracking
The system SHALL create fulfillments with tracking company, tracking number, and tracking URL for multiple orders across stores in one operation, SHALL accept either a whole order or a chosen set of line items and quantities, SHALL update each order's fulfillment status and store a fulfillment record per successful order, and SHALL report per-order success or failure so one failed order does not block the rest.

#### Scenario: Bulk fulfillment succeeds
- **WHEN** a permitted user fulfills several open orders with tracking details
- **THEN** each order is fulfilled in its store, its fulfillment status updates, and a fulfillment record with tracking is stored

#### Scenario: Partial failure reported
- **WHEN** one order in a bulk fulfillment fails in its store
- **THEN** the other orders are fulfilled and the operation result names the failed order with its error

#### Scenario: Partial fulfillment of selected items
- **WHEN** a permitted user fulfills two of an order's three line items
- **THEN** only those items are fulfilled, the fulfillment records the fulfilled quantities, and the order reads partially fulfilled

#### Scenario: Over-quantity is refused
- **WHEN** a fulfillment asks for more units of an item than the order allows
- **THEN** the request is rejected as invalid and nothing is sent to the store
