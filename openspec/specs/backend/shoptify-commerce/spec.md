# backend/shoptify-commerce Specification

## Purpose

Operates the business's Shopify stores from inside the MES platform: connects stores securely, ingests their orders and catalog data, executes order and fulfillment operations across stores, tracks payouts and net profit, and runs lightweight automation — all under the platform's existing identity, authorization, audit, notification, and live-update services.

## Requirements

### Requirement: Connect and disconnect Shopify stores
The system SHALL let a permitted user connect a store through the OAuth handshake or a Custom App offline token, archive a connected store, and restore an archived one, and SHALL give every connection a non-empty set of management groups defaulting to all groups. Connection attempts SHALL validate that the shop domain is a Shopify-hosted domain before any server-side request is made; IP addresses, hostnames with ports, and internal endpoints SHALL be rejected. Connections record shop domain, granted scopes, currency, and last sync time; archived stores stop receiving webhooks and serving data while keeping records, credentials, and groups.

#### Scenario: OAuth connect
- **WHEN** a permitted user completes the Shopify OAuth handshake for a store
- **THEN** the store appears as an active connection with its shop domain, granted scopes, currency, and all management groups recorded

#### Scenario: Manual offline-token connect
- **WHEN** a permitted user registers a Custom App offline access token for a shop domain
- **THEN** the store appears as an active connection without any OAuth round trip and with all management groups recorded

#### Scenario: Deactivate a store
- **WHEN** a permitted user archives (deactivates) a connected store
- **THEN** its webhook processing stops, its data leaves every group listing, and its orders, products, payouts, credentials, and groups remain stored

#### Scenario: Restore an archived store
- **WHEN** a permitted user restores an archived store whose credentials are still valid
- **THEN** the store returns to active with its management groups and history intact

#### Scenario: Restore with revoked credentials
- **WHEN** a permitted user restores an archived store whose access token Shopify no longer accepts
- **THEN** the restore is refused with an actionable message and the store stays archived

#### Scenario: Non-Shopify host is refused
- **WHEN** a caller attempts to connect or probe a shop domain that is not a valid Shopify-hosted domain
- **THEN** no server-side request to that host occurs and the connection is refused

### Requirement: Protect store credentials at rest and in transit
The system SHALL encrypt stored access tokens and webhook secrets at rest and SHALL never return them through any query, notification, log, or audit record. Credential material SHALL appear in no API response; masked forms MAY be shown where a setting is surfaced.

#### Scenario: Token never returned
- **WHEN** any store listing or detail is requested through the API
- **THEN** the response contains no access token or webhook secret, in any masked-or-plain form beyond a masked indicator, and none is written to logs or audit records

#### Scenario: Webhook secret stays internal
- **WHEN** webhook validation succeeds or fails for a store
- **THEN** the store's webhook secret is not exposed in the response or in the error detail

### Requirement: Verify Shopify webhooks before any processing
The webhook receiver SHALL validate the HMAC signature of every received request against the store's webhook secret using the raw request body, SHALL reject requests with a missing or invalid signature, and SHALL acknowledge a valid request with an HTTP success before doing any data work so Shopify never retries a successfully received event.

#### Scenario: Valid webhook acknowledged quickly
- **WHEN** Shopify delivers a webhook with a valid HMAC signature
- **THEN** the receiver responds with an HTTP 2xx immediately and processes the payload afterward

#### Scenario: Invalid signature rejected
- **WHEN** a webhook arrives with a missing, malformed, or wrong HMAC signature
- **THEN** the receiver rejects it and performs no data change

#### Scenario: Duplicate delivery is harmless
- **WHEN** the same webhook topic and payload identifier arrives twice
- **THEN** the second delivery causes no duplicate order, fulfillment, or inventory change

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

### Requirement: Manage order annotations and exceptions
The system SHALL let a permitted user set or clear internal notes, tags, and exception flags with a reason on local order records, SHALL record each change in the audit trail, and SHALL never treat an internal annotation as data synced back to Shopify.

#### Scenario: Flag an exception
- **WHEN** a permitted user flags an order as an exception with a reason
- **THEN** the order shows the flag and reason, and an audit event records the change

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

### Requirement: Aggregate customers across stores
The system SHALL maintain one customer profile per person across stores — keyed by contact identifiers — aggregating order count and total spend, and SHALL let a permitted user mark a profile as blacklisted or high risk with a note, which SHALL be visible wherever that customer's orders are shown. The profile SHALL carry the display name, locale, account state, and last-order date, kept current by the store's customer webhooks and by writes made in MES.

#### Scenario: Aggregated profile
- **WHEN** orders for the same customer synchronize from two stores
- **THEN** one customer profile shows the combined order count and total spend

#### Scenario: Name and last order stay current
- **WHEN** a store sends a customer create or update event with a name and a newer last order
- **THEN** the aggregated profile shows that name and last-order date

#### Scenario: Blacklist visible on orders
- **WHEN** a permitted user blacklists a customer
- **THEN** that customer's orders carry the blacklist indicator in every listing and detail view

### Requirement: Track payouts and compute net profit
The system SHALL track store payouts with their status (scheduled, in transit, paid, failed), SHALL record per-order cost components (cost of goods, shipping, gateway fee, ad spend), and SHALL compute net profit for an order as revenue minus those components, aggregated by store and period.

#### Scenario: Payout status tracked
- **WHEN** a store payout is known to be in transit
- **THEN** the payout appears with its in-transit status, amount, and period

#### Scenario: Net profit computed
- **WHEN** a permitted user records a cost of goods amount, a shipping cost, a gateway fee, and an ad spend for an order
- **THEN** the order's net profit equals revenue minus those components and the store's period total updates

### Requirement: Apply automation rules
The system SHALL store if-condition-then-action rules that are either global or scoped to one store, SHALL let a permitted user create, edit, enable, and disable them, and SHALL evaluate enabled rules against the store events they subscribe to. For this capability a rule action SHALL be limited to writing a local record and raising a notification through the platform's notification channel.

#### Scenario: Rule fires on subscribed event
- **WHEN** an enabled rule subscribes to ingested orders, its condition matches an ingested order, and the order has no prior action from that rule
- **THEN** the rule's local write and notification action execute once for that order

#### Scenario: Disabled rule is inert
- **WHEN** a rule is disabled
- **THEN** it performs no action until it is enabled again

### Requirement: Authorize and audit commerce operations
Every commerce query and mutation SHALL be authorized on the server under the same permission model as the platform's other apps — including the module's access matrix — and every administrative write in the module SHALL append an audit event naming the module, actor, resource, and changed fields with secrets redacted.

#### Scenario: Forbidden operation denied
- **WHEN** a caller without commerce access calls a commerce operation directly
- **THEN** the operation is denied and no data changes

#### Scenario: Admin write audited
- **WHEN** a permitted user changes an automation rule, deletes a store, or writes a discount, gift card, collection, transfer, segment, company, customer, customer address, consent, tax setting, or store credit
- **THEN** an audit event records the module, actor, resource, and changed fields, with no secret values

### Requirement: Delete a store permanently
The system SHALL permanently delete a store only when the request names the store and repeats its exact shop domain. Deletion SHALL remove the store and everything that depends on it — orders, fulfillments, refunds, products, variants, payouts, order expenses, and store-scoped automation rules — and SHALL append an audit event naming the store, the actor, and the removed row counts, with no credentials.

#### Scenario: Shop-domain confirmation required
- **WHEN** a permitted user requests permanent deletion but the repeated shop domain does not match the store
- **THEN** the request is rejected with a validation error and nothing is deleted

#### Scenario: Permanent deletion cascades
- **WHEN** a permitted user confirms deletion by repeating the store's shop domain
- **THEN** the store and its orders, fulfillments, refunds, products, variants, payouts, order expenses, and store-scoped automation rules are removed

#### Scenario: Deletion is audited
- **WHEN** a store is permanently deleted
- **THEN** an audit event records the shop domain, the actor, and the removed row counts, and contains no access token or webhook secret

### Requirement: Release external state when a store is deleted
On permanent deletion the system SHALL clear the shop's stored OAuth session rows, SHALL remove customer profiles left without any order, and SHALL attempt to unregister the store's Shopify webhook subscriptions before removing the local record. A failed unregister SHALL NOT block the deletion and SHALL be reported in the result.

#### Scenario: Sessions and orphaned profiles removed
- **WHEN** a store is permanently deleted
- **THEN** rows for that shop in the module's session storage are gone and customer profiles with no remaining order are removed

#### Scenario: Webhook cleanup failure does not block
- **WHEN** unregistering the store's webhook subscriptions fails, for example because the token was revoked
- **THEN** the store is still deleted and the result reports that webhook cleanup failed

### Requirement: Shopify webhook authentication precedes any store disclosure
Every Shopify webhook SHALL be authenticated against the store's webhook secret over the raw request body before the store is looked up, acknowledged, or processed. Missing or invalid signatures SHALL return a uniform failure. Webhook identifiers SHALL be deduplicated durably, and timestamps outside the configured window SHALL be rejected.

#### Scenario: Valid webhook acknowledged quickly
- **WHEN** Shopify delivers a webhook with a valid HMAC signature
- **THEN** the receiver responds with an HTTP 2xx immediately and processes the payload afterward

#### Scenario: Invalid signature rejected
- **WHEN** a webhook arrives with a missing, malformed, or wrong HMAC signature
- **THEN** the receiver rejects it and performs no data change

#### Scenario: Store is not disclosed before authentication
- **WHEN** an unauthenticated caller probes a shop domain that may or may not be connected
- **THEN** webhook lookups and responses do not distinguish connected stores from unknown stores

#### Scenario: Duplicate delivery is harmless
- **WHEN** the same webhook topic and payload identifier arrives twice
- **THEN** the second delivery causes no duplicate order, fulfillment, or inventory change

#### Scenario: Old webhook is rejected
- **WHEN** a webhook arrives outside the configured timestamp tolerance
- **THEN** it is rejected before any processing

### Requirement: OAuth callbacks are bound to expiring single-use state
OAuth state SHALL be single-use and time-limited, and callback HMAC verification SHALL precede every store-state change or secret exchange. Secret material SHALL be sent only to verified Shopify origins.

#### Scenario: State is single-use and expiring
- **WHEN** a valid state is consumed or has expired
- **THEN** any reuse or late presentation is rejected before any token exchange

### Requirement: Connect development stores without OAuth infrastructure
In development and test, manual-token connection SHALL require only the shop domain, a valid offline token, and token-encryption configuration. It SHALL NOT require OAuth client configuration or a public callback. Development OAuth SHALL require an explicitly configured public HTTPS callback, while production SHALL retain complete credential and webhook requirements.

#### Scenario: Local development manual-token connect
- **WHEN** a permitted user registers a valid offline token in development with token encryption configured but without OAuth credentials or a public callback
- **THEN** the store becomes active after token verification, no webhook registration is attempted against localhost, and no webhook secret is persisted for the local-only connection

#### Scenario: Development OAuth requires a public callback
- **WHEN** a permitted user starts OAuth in development without an explicitly configured public HTTPS callback
- **THEN** no Shopify redirect or OAuth state is created and the response explains that an HTTPS tunnel callback must be configured

#### Scenario: Development OAuth through an HTTPS tunnel
- **WHEN** a permitted user starts OAuth with a valid public HTTPS callback configured
- **THEN** the authorization URL uses that exact callback and the normal state, HMAC, token-exchange, encryption, and webhook protections apply

#### Scenario: Production requirements remain enforced
- **WHEN** a store connection is attempted in production without the complete required credentials or public HTTPS callback
- **THEN** the connection is rejected and no credential or store data is changed

### Requirement: Actionable Shopify connection failures
Expected Shopify configuration, validation, authorization, and upstream rejection failures SHALL return stable client-safe errors that identify the corrective action without exposing credentials, SQL, stack traces, or internal paths. Unexpected faults SHALL remain generic `INTERNAL` errors and SHALL retain server-side diagnostic detail.

#### Scenario: Commerce is not configured
- **WHEN** a permitted user starts a connection without the configuration required for that connection method
- **THEN** the response names the missing setup and uses a non-`INTERNAL` stable error code

#### Scenario: Invalid shop or rejected token
- **WHEN** a user submits a non-Shopify shop domain or Shopify rejects the supplied credentials
- **THEN** the request is rejected with a safe validation or authorization message and no store credentials are persisted

#### Scenario: Unexpected connection fault
- **WHEN** an unexpected database or runtime failure interrupts a connection
- **THEN** the client receives a generic `INTERNAL` error and the server log contains diagnostic detail correlated to the request

### Requirement: Validate OAuth callback configuration
OAuth callback and webhook base URLs SHALL be absolute URLs with no embedded credentials, query, or fragment. OAuth callbacks SHALL use public HTTPS in every non-test runtime; development SHALL NOT silently derive a localhost OAuth callback from the authentication URL.

#### Scenario: Unsafe callback rejected
- **WHEN** the configured callback is malformed, contains credentials, or uses a non-HTTPS or local address where a public callback is required
- **THEN** OAuth setup fails before a state nonce is persisted and the response explains the callback requirement

#### Scenario: Existing state and signature checks preserved
- **WHEN** an OAuth callback has an unknown, expired, reused, shop-mismatched, or bad-HMAC state
- **THEN** the callback is rejected and no access token or store change is persisted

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
Every active store SHALL list, read, create, update, duplicate, and delete customer segments and SHALL list a segment's members with their contact identifiers and order aggregates. The list SHALL show each segment's name, share of the store's customers when the store reports it, and last-edit date. A refused edit or delete SHALL leave the segment unchanged and surface the store's reason.

#### Scenario: Segment created
- **WHEN** a permitted user saves a segment with a name and query
- **THEN** the store creates it and the segment appears with its member share when reported

#### Scenario: Segment updated and deleted
- **WHEN** a permitted user edits or deletes an existing segment
- **THEN** the store reflects the change and the list refreshes

#### Scenario: Segment duplicated
- **WHEN** a permitted user duplicates a segment
- **THEN** a second segment exists with the same query and a distinct name

#### Scenario: Members listed
- **WHEN** a permitted user opens a segment
- **THEN** its members are listed with display name, email, order count, and amount spent, cursor-paged

#### Scenario: Read-only segment
- **WHEN** the store refuses an edit or delete on a segment it manages
- **THEN** the response carries the store's reason and the segment is left unchanged

### Requirement: Manage B2B companies
Every active B2B-enabled store SHALL list and read companies with their contacts, locations, orders, and spend; SHALL create and update companies; and SHALL create, update, and delete company locations and contacts. On a store without B2B the operation SHALL fail with an actionable message.

#### Scenario: Companies listed
- **WHEN** a permitted user opens companies for a B2B store
- **THEN** each company shows its name, contact count, location count, and spend

#### Scenario: Company created with a location
- **WHEN** a permitted user creates a company with one location
- **THEN** Shopify stores both and the list reflects them

#### Scenario: Company created with a contact
- **WHEN** a permitted user creates a company together with one contact
- **THEN** Shopify stores the company and the contact and the list shows the contact count

#### Scenario: Location and contact maintained
- **WHEN** a permitted user adds a location, edits a contact, and deletes the other location
- **THEN** the store reflects exactly those changes

#### Scenario: Non-B2B store
- **WHEN** a permitted user opens companies on a store without B2B
- **THEN** the app explains that B2B is unavailable instead of showing an error page

### Requirement: Manage discounts

Every active store SHALL list, read, create, update, duplicate, activate, deactivate, and delete code and automatic discounts of the amount-off-products, amount-off-order, Buy-X-get-Y, and free-shipping types, including value, applies-to items, eligibility, minimum requirements, usage limits, combinations, tags, and the active window. App-owned and expired discounts SHALL be read-only.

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
- **THEN** the edit, duplicate, activate, and delete actions are unavailable and the reason is shown

#### Scenario: Buy X get Y created

- **WHEN** a permitted user creates a Buy X get Y discount with a customer-buys quantity, a customer-gets quantity, and a discounted value
- **THEN** Shopify stores the buy and get sides and the discount is listed as Buy X get Y

#### Scenario: Automatic free shipping restricted

- **WHEN** a permitted user creates an automatic free-shipping discount for selected countries with a maximum shipping rate and a minimum quantity
- **THEN** Shopify stores the destination and rate limit and the detail shows both

#### Scenario: Eligibility and combinations applied

- **WHEN** a permitted user targets customer segments and specific products and allows combining with order discounts
- **THEN** the saved discount reports those segments, products, and the order-discount combination

#### Scenario: App-owned discount read-only

- **WHEN** a permitted user opens a discount created by a Shopify app
- **THEN** the record is shown with its app as read-only and the write actions are unavailable

#### Scenario: Discount duplicated

- **WHEN** a permitted user duplicates an eligible discount
- **THEN** a second discount with the same configuration is created, a code discount receives a new unique code, and the original is unchanged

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

### Requirement: Ship a transfer
The system SHALL ship a ready transfer by creating its shipment (or reusing a draft one) and marking it in transit, so receipt follows without leaving MES. A transfer with nothing left to ship SHALL be rejected with an actionable message.

#### Scenario: Transfer shipped
- **WHEN** a permitted user ships a ready transfer that has shippable units
- **THEN** Shopify creates the shipment, marks it in transit, and the transfer reflects the shipped quantity and in-progress status

#### Scenario: Draft shipment reused
- **WHEN** the transfer already carries a draft shipment
- **THEN** the system dispatches that shipment instead of creating a duplicate

#### Scenario: Nothing to ship
- **WHEN** the transfer has no shippable units and no draft shipment
- **THEN** the request is rejected with an actionable message and no shipment is created

### Requirement: Receive a transfer's shipment
The system SHALL receive a transfer through its shipment, accepting per-line accepted and rejected quantities and an optional received date, and SHALL reflect the resulting received quantity and status.

#### Scenario: Partial receipt
- **WHEN** a permitted user receives a shipment and accepts two units while rejecting one
- **THEN** the shipment records the accepted and rejected quantities, the transfer's received quantity reflects them, and the receipt is audited

#### Scenario: Receive requires a shipment
- **WHEN** a transfer has no shipment yet
- **THEN** the request is rejected with an actionable message and no inventory moves

#### Scenario: Shipped in MES
- **WHEN** a transfer is shipped and then received entirely
- **THEN** the transfer's status becomes transferred and its received quantity equals the shipped quantity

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

### Requirement: List customers live for one store
The system SHALL list one connected store's customers through the `2026-10` Admin API with free-text search, structured filters, sort keys, cursor paging, and the admin columns. Because the API exposes sort keys only for name, location, creation, and update, the order and amount-spent columns SHALL sort within the fetched page and the response SHALL state that limit. A filtered view SHALL NOT claim a matching total; only the unfiltered board reports the store's total.

#### Scenario: Filtered board
- **WHEN** a permitted user lists a store's customers filtered by email domain, tag, order count, and subscription state
- **THEN** only matching customers are returned, cursor-paged, with display name, email, phone, location, orders, amount spent, subscription state, tax state, created and updated dates

#### Scenario: Sort keys
- **WHEN** a permitted user sorts by name, location, creation date, or update date
- **THEN** the store applies that sort before paging

#### Scenario: Aggregate sort is page-scoped
- **WHEN** a permitted user sorts by orders or amount spent
- **THEN** the returned page is ordered by that aggregate and the response reports that the sort covers the fetched page only

#### Scenario: Unfiltered total
- **WHEN** a permitted user lists the board without a query
- **THEN** the response carries the store's total customer count with its precision marker

#### Scenario: Filtered view omits a total
- **WHEN** a filter is applied
- **THEN** the response carries no total count and the interface labels the row count as the visible page

#### Scenario: Read does not write
- **WHEN** the same board is read repeatedly
- **THEN** no customer, consent, address, or store-credit record changes

### Requirement: Read one customer in full
The system SHALL read one store customer with contact details, account state, per-channel marketing consent, tax settings and exemptions, addresses, store-credit accounts and their ledger, RFM statistics, the most recent order, company memberships, tags, and notes, plus a page of that customer's orders.

#### Scenario: Complete profile
- **WHEN** a permitted user opens a customer with two addresses, a store-credit balance, and three orders
- **THEN** the response carries every contact field, both addresses with the default marked, the credit balance and entries, the order aggregate, the RFM group, and the first page of orders

#### Scenario: Unknown customer
- **WHEN** the customer does not exist in that store
- **THEN** the request returns a not-found failure and no partial profile

### Requirement: Create and update a customer
The system SHALL create and update one store customer's contact details, language, tags, note, and tax-exempt flag, SHALL return the refreshed customer, and SHALL surface the store's field-level rejection without changing local data.

#### Scenario: Create a customer
- **WHEN** a permitted user creates a customer with name, email, phone, and language
- **THEN** the store creates it and the response carries the assigned identifier and the stored values

#### Scenario: Update details
- **WHEN** a permitted user changes the name, phone, language, tags, and note
- **THEN** the store applies every change and the response reflects them

#### Scenario: Store rejection
- **WHEN** the store rejects the write, for example for a malformed email
- **THEN** the response carries the store's field and message and no local record is written

### Requirement: Manage customer addresses
The system SHALL add, edit, and delete a customer's mailing addresses and SHALL set the default address. A write SHALL return the customer's resulting address list with the default marked.

#### Scenario: Add an address
- **WHEN** a permitted user adds an address with name, company, street, city, province, postal code, country, and phone
- **THEN** the store stores it, and the response lists it with the default marker

#### Scenario: Set default and delete
- **WHEN** a permitted user makes another address the default and deletes the previous default
- **THEN** the remaining address list marks the chosen default and no longer carries the deleted one

### Requirement: Manage marketing consent per channel
The system SHALL read and write email, SMS, and WhatsApp marketing consent for one customer, including the subscription state, opt-in level, and consent timestamp, and SHALL return the refreshed consent.

#### Scenario: Subscribe to email
- **WHEN** a permitted user subscribes a customer to email marketing with an explicit opt-in level
- **THEN** the store records the state with its timestamp and the profile shows the subscribed state

#### Scenario: Unsubscribe SMS
- **WHEN** a permitted user unsubscribes a customer from SMS marketing
- **THEN** the store records the unsubscribed state and the SMS column reflects it

#### Scenario: Channel the store does not support
- **WHEN** the store rejects a WhatsApp consent write
- **THEN** the response carries the store's message and the other channels keep their state

### Requirement: Manage customer tax settings
The system SHALL read and write a customer's tax-exempt flag and tax exemptions and SHALL return the resulting tax settings in readable form.

#### Scenario: Exempt a customer
- **WHEN** a permitted user marks a customer tax exempt and adds two exemptions
- **THEN** the store records the flag and both exemptions and the profile shows them

#### Scenario: Replace exemptions
- **WHEN** a permitted user removes one exemption and adds another
- **THEN** the store reflects exactly the requested exemption set

### Requirement: Issue and adjust store credit
The system SHALL read a customer's store-credit accounts and ledger and SHALL credit or debit one account with an amount in the store's currency, an optional expiry for credits, a reason, and a notify flag.

#### Scenario: Issue credit
- **WHEN** a permitted user credits an amount with a reason and asks the customer to be notified
- **THEN** the store records the credit, the account balance grows, and the ledger shows the entry

#### Scenario: Debit credit
- **WHEN** a permitted user debits an amount
- **THEN** the account balance falls by that amount and the ledger shows the debit

#### Scenario: Insufficient balance
- **WHEN** the debit exceeds the available balance
- **THEN** the store rejects the write and the response carries its message with no balance change

### Requirement: Merge and delete customers
The system SHALL merge a duplicate customer into a kept customer with explicit field overrides and SHALL delete a customer only when the store permits deletion, reporting why otherwise.

#### Scenario: Merge duplicates
- **WHEN** a permitted user merges customer B into customer A and chooses which name, email, phone, and address to keep
- **THEN** the store merges the records and the profile reflects the chosen fields and the combined order history

#### Scenario: Delete
- **WHEN** a permitted user deletes a customer the store marks deletable
- **THEN** the store deletes it and the board no longer lists it

#### Scenario: Protected customer
- **WHEN** the store reports the customer cannot be deleted
- **THEN** the response explains the store's reason and the customer remains

### Requirement: Handle customer privacy requests
The system SHALL request and cancel a customer's data erasure through the store's privacy API and SHALL report the resulting request state.

#### Scenario: Request erasure
- **WHEN** a permitted user requests erasure for a customer
- **THEN** the store records the request and the response reports the pending state

#### Scenario: Cancel erasure
- **WHEN** a permitted user cancels a pending erasure
- **THEN** the store records the cancellation and the response reports the cancelled state

### Requirement: Send a customer account invite
The system SHALL send a customer an account invite and SHALL return an account activation URL on request, so staff can onboard a customer without leaving MES.

#### Scenario: Send invite
- **WHEN** a permitted user sends an account invite to a customer's email
- **THEN** the store queues the invite and the profile shows the invited state after refresh

#### Scenario: Activation link
- **WHEN** a permitted user requests an activation URL for a customer who has not signed in
- **THEN** the response carries a one-time activation URL and the link is not stored

### Requirement: Run bulk customer actions
The system SHALL apply add-tags, remove-tags, subscribe-email, unsubscribe-email, and delete to a set of selected customers, reporting a per-customer result so a partial failure is visible.

#### Scenario: Bulk tag
- **WHEN** a permitted user selects five customers and adds a tag
- **THEN** each customer carries the tag and the response reports five successes

#### Scenario: Partial failure
- **WHEN** one selected customer no longer exists
- **THEN** the response reports the successful rows and the failing row with the store's message

### Requirement: Import and export customers
The system SHALL export the current customer view or a selection to CSV/XLSX with the chosen columns, and SHALL import a CSV through a staged bulk create that reports a row-level outcome for every row.

#### Scenario: Export the view
- **WHEN** a permitted user exports a filtered board with the default columns as CSV
- **THEN** the file contains one row per matching customer with human-readable headers and values

#### Scenario: Import with errors
- **WHEN** a permitted user imports a file where one row has an invalid email
- **THEN** the valid rows are created and the response names the failing row and the store's reason

### Requirement: Report missing customer-management scopes
The store health check SHALL report when store-credit, merge, or customer-data-erasure scopes are missing, and the affected actions SHALL explain how to reconnect instead of failing silently.

#### Scenario: Store credit without its scope
- **WHEN** a store has not granted the store-credit scopes
- **THEN** the health check lists them as missing and the store-credit action is unavailable with reconnect guidance

### Requirement: Filter and count discounts

Every active store SHALL list discounts through the All, Active, Scheduled, and Expired views, combined with a free-text search and a sort key, and SHALL return each row's method, type, eligibility summary, combinations summary, and used count alongside a count of the filtered view.

#### Scenario: Expired view

- **WHEN** a permitted user selects the Expired view
- **THEN** only discounts whose window has passed are returned and the view count matches the rows

#### Scenario: Search inside a view

- **WHEN** a permitted user searches a title fragment while a view is selected
- **THEN** the result contains only discounts that satisfy both the view and the search

#### Scenario: Sort by title

- **WHEN** a permitted user sorts by title in either direction
- **THEN** the returned page follows that order and paging continues from it

#### Scenario: Used sort stays within the page

- **WHEN** a permitted user sorts by used count
- **THEN** the current page is ordered by used count and the interface states that the order covers the fetched page

### Requirement: Manage discount codes

A code discount SHALL expose its codes with their usage and creation time, SHALL let a permitted user add codes in bulk where each added code reports success or failure, SHALL expose the status of an asynchronous bulk code creation, and SHALL let a permitted user delete a code without deleting the discount.

#### Scenario: Codes listed

- **WHEN** a permitted user opens a code discount with several codes
- **THEN** the codes are listed with their code text and usage count

#### Scenario: Bulk codes added

- **WHEN** a permitted user submits several new codes
- **THEN** Shopify accepts the bulk creation, its status is readable, and every code reports whether it was added or rejected

#### Scenario: Code deleted

- **WHEN** a permitted user deletes one code from a discount
- **THEN** that code no longer redeems and the discount and its other codes remain

#### Scenario: Automatic discount has no codes

- **WHEN** a permitted user opens an automatic discount
- **THEN** the code actions are unavailable and the reason is shown

### Requirement: Apply discount bulk actions

A permitted user SHALL be able to activate, deactivate, delete, and tag a selection of discounts, and the operation SHALL report an outcome per discount, treating code and automatic discounts through the endpoint each type supports and surfacing partial failures.

#### Scenario: Bulk deactivate mixed selection

- **WHEN** a permitted user deactivates a selection containing code and automatic discounts
- **THEN** each discount is deactivated through its matching endpoint and every discount reports success or a reason

#### Scenario: Bulk tag

- **WHEN** a permitted user adds tags to a selection of discounts
- **THEN** Shopify receives one tag request for the selection and the list shows the new tags

#### Scenario: Partial failure reported

- **WHEN** one discount in the selection is rejected by Shopify
- **THEN** the response names that discount and its reason while the others remain applied
