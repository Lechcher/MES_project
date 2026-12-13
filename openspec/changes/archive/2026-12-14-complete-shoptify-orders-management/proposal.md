# Proposal

## Why

The Shopify stores module can ingest orders and fulfill them in bulk, but it stops short of the admin surface store staff actually work in: an order cannot be archived, cancelled, marked paid, partially fulfilled, or held; its detail shows only totals and history rows instead of line items, money breakdown, customer, risk, returns, and timeline; and draft orders cannot be invoiced, marked paid, or given payment terms. Store staff therefore keep a browser tab on `admin.shopify.com` for daily order work, which splits the operation across two systems and leaves the MES audit trail incomplete.

REA analysis of Shopify's published order-management surface (Orders, order statuses, order details, draft orders, checkouts — captured from `help.shopify.com` because the logged-in admin tab exposes no CDP endpoint and the dev store has no orders) established the business model this change adopts: four independent status dimensions per order (order status, payment status, fulfillment status, return status), a detail page built from product information locked at order time plus a timeline of events, and drafts that become invoices rather than plain records.

## What Changes

**Order lifecycle (safe, operational writes only)**
- Archive, unarchive, cancel with a mandatory reason, and mark as paid from MES; cancel never issues a refund from MES (refunds stay in Shopify admin) and can optionally restock and notify the customer.
- Hold and release a fulfillment, and fulfill selected line items and quantities instead of only whole orders.
- Every write goes to Shopify first, then the local mirror, then the audit trail — and never rewrites a local row when Shopify rejects the call.

**Order detail parity**
- One live, cached read per order that returns line items with the prices captured at order time, the money breakdown (subtotal, discounts, shipping, tax, total) in both shop and presentment currency, customer and both addresses, fulfillments with tracking, refunds, returns and their status, risk indicators, tags, notes, and the timeline of events.
- Reading never creates or edits an order.

**Listing parity with the admin views**
- Order views (All, Open, Unfulfilled, Unpaid, Archived) plus filters for order status, payment status, fulfillment status, return status, store, and date range, and search by order number, customer, or product.
- Payment status follows Shopify's definition: `Unpaid` covers Authorized, Pending, and Partially paid, and excludes Expired.

**Draft orders are complete invoices**
- Calculate a draft total before saving, send the invoice to the customer, mark a draft as paid, send payment terms (due on receipt, net days, or a fixed date) with an optional deposit, reserve inventory, and duplicate an existing draft.

**Checkouts convert instead of only being read**
- An abandoned checkout can be copied into a draft order with its customer and line items, keeping the record separate from ingested orders until the draft is completed.

**Presentation**
- Every status, view, and action reads as a localized phrase in English and Vietnamese; no raw enum, GID, or UUID is ever the primary text.
- Store staff see the timer-free facts they need (next action, status of each dimension) rather than Shopify's raw tokens.

**BREAKING**: none. Existing queries, filters, and mutations keep their current shapes; new fields are additive.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `backend/shoptify-commerce`: order lifecycle writes, full order detail read, expanded listing filters, complete draft-order operations, and checkout-to-draft conversion.
- `frontend/shoptify`: order views and filters, row and detail actions, detail sections, draft invoice/payment-term/deposit controls, and checkout conversion, all rendered as human labels.

## Impact

- **Backend domain**: `backend/src/domain/shoptify/orders.ts`, `orders-surface.ts`, `shapes.ts`, new order-action module, `webhooks.ts`/`subscriptions.ts` (order lifecycle fields from existing `orders/cancelled`, `orders/paid`, `orders/edited` deliveries).
- **Database**: migration `0023` adding order lifecycle columns (order status, payment status, return status, presentment currency and total, cancelled/closed timestamps) to `shoptify_orders`.
- **GraphQL**: new queries (`shoptifyOrderDetail`), mutations (`shoptifyOrderArchive`, `shoptifyOrderCancel`, `shoptifyOrderMarkPaid`, `shoptifyOrderHoldFulfillment`, `shoptifyDraftInvoiceSend`, `shoptifyDraftMarkPaid`, `shoptifyDraftDuplicate`, `shoptifyCheckoutToDraft`), inputs and types; access map entries under `shoptify.store.manage`; `API_CONTACT_SPECIFICATION.md` §6.7 and `backend/contract-diff.ts` counts.
- **Frontend**: `orders-panel.tsx`, `orders-sections.tsx`, new order-detail and order-action dialogs, `frontend/src/lib/mes/queries/shoptify.ts`, `messages/en.json` and `messages/vi.json`.
- **Shopify API**: reads and writes pinned at `2026-10`; the `read_all_orders` scope is documented as a store-level configuration requirement, not added to the required-scope health check.
- **Out of scope**: issuing refunds, editing an existing order's line items or amounts, creating returns, buying shipping labels, and purchase-order writes.
