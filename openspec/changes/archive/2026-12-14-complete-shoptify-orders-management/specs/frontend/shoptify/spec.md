# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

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
