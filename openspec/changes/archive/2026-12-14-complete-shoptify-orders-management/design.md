# Design

## Context

See `proposal.md` — Why and What Changes. Current state that shapes the approach:

- `backend/src/domain/shoptify/orders.ts` already ingests orders, refunds, fulfilments, and checkouts from webhooks; `shoptify_orders` stores `financial_status` and `fulfillment_status` plus tags, note, and the MES exception flag. Line items, discounts, fulfilments, and refunds have their own tables.
- `orders-surface.ts` shows the established pattern for the new surface: live Shopify reads through `adminRead` (30-second per-store cache), writes through `adminWrite`, Shopify user errors mapped to validation errors naming the field, and every write audited.
- The board reads the local mirror (`listOrders`) for cross-store pagination and joins it with fulfilments and refunds; store scoping runs through `storeManagesGroup`/`storesManagingGroup`.
- All Shopify calls go through `createStoreClient` at the pinned Admin API version `2026-10`; `backend/contract-diff.ts` and `API_CONTACT_SPECIFICATION.md` §6.7 track the documented operation and type counts.
- The dev store `waymelo` currently has no orders, so verification must create one through the draft-order path this change also builds.

## Goals / Non-Goals

**Goals**

- Admin-equivalent order reads and the operational writes the user approved (archive, unarchive, cancel, mark paid, fulfil in whole or part, hold, release).
- Local mirror stays truthful for listing and analytics after every write.
- Draft orders behave as invoices, not records.
- One vocabulary for the four status dimensions, rendered as localized phrases.

**Non-Goals**

- Issuing refunds, editing an order's amounts or items, creating returns, buying shipping labels, purchase-order writes (see proposal).
- Replacing the local mirror with a live-only board; cross-store pagination and analytics stay on the mirror.
- Caching timeline history longer than the existing 30-second read cache.

## Decisions

### 1. Live read-through for order detail, mirror only for listing

`shoptifyOrderDetail` reads the order from Shopify on demand (`adminRead`, 30-second cache) and composes line items, money breakdown, addresses, fulfilments, refunds, returns, risk, and timeline. The mirror keeps the fields the listing, filters, and analytics need (statuses, totals, presentment currency, timestamps).

*Alternative considered:* mirror the timeline and returns locally. Rejected — timeline events are assembled from order events, transactions, and fulfilments that webhooks do not deliver as a single ordered stream, so a mirror would drift and need backfill.

### 2. Four status dimensions, stored where webhooks carry them

The order stores `order_status` (`OPEN`/`ARCHIVED`/`CANCELED`), `payment_status`, `fulfillment_status`, and `return_status`. Webhooks supply cancellation and closure timestamps, which derive `order_status`; the display-grade payment/return values come from the live detail read and are written back to the mirror when the detail is fetched.

*Alternative considered:* derive every dimension at read time. Rejected — the board filters and sorts on these dimensions in SQL, and a derived-only value cannot be indexed.

### 3. Shopify-first writes, then mirror, then audit — never optimistic

Every lifecycle action calls Shopify through `adminWrite`, then re-reads the affected order from Shopify, stores the fresh state, and records an audit event. A rejected call throws the mapped validation error and writes nothing locally, matching `bulkFulfill`.

*Alternative considered:* write locally first for instant feedback. Rejected — it produces a mirror that claims a state Shopify never accepted, which the refund/fulfilment history would then contradict.

### 4. Cancel is an order action, not a refund

Cancel calls `orderCancel` with `refund: false`, a reason, and optional `restock` and `notifyCustomer`. Refunds remain Shopify-admin work; the MES surface states that explicitly and links to the store's order.

*Alternative considered:* cancel with refund. Rejected — money movement needs finance controls and reconciliation MES does not own, and a mistaken refund cannot be undone.

### 5. Partial fulfilment goes through fulfillment orders

The detail read fetches the order's fulfillment orders with remaining quantities; a partial fulfil builds `fulfillmentCreate`-style line items per fulfillment order, validating requested quantities against the remaining amount before any call. Whole-order bulk fulfil keeps using the current path and delegates to the same builder.

### 6. Holds reuse Shopify's reason vocabulary, mapped from MES phrases

Hold sends a fulfillment-order hold with one of Shopify's `FulfillmentHoldReason` values, mapped from a short MES list (payment pending, address issue, stock issue, customer request, other); release sends the matching release. Unknown store reasons surface verbatim.

### 7. Draft totals, invoices, and payment terms are separate calls

`draftOrderCalculate` previews totals without saving; invoice delivery is `draftOrderInvoiceSend`; marking paid is `draftOrderComplete` followed by `orderMarkAsPaid` on the resulting order; payment terms and deposit travel on the draft input. Duplicate and checkout conversion both build a normal create input, so the create path stays the single writer.

*Adapted after live introspection of `2026-10` (`draftOrderMarkAsPaid` no longer exists):* the two-call completion keeps the same observable outcome and lets the invoice/complete failure be reported separately from the payment. Completing can already mark the order paid (the dev store does), so the second call is skipped when the completed order reads `PAID`.

*Adapted after live testing on `waymelo`:* `DraftOrderInput.paymentTerms` needs the shop's `paymentTermsTemplateId` (a bare schedule is rejected with "Payment terms template id can not be empty") and net terms also need a schedule with an issue date. The module therefore reads `paymentTermsTemplates(paymentTermsType:)`, matches the requested type and day count, and sends the template id plus one schedule; a store without a matching template gets an actionable error naming the terms. Deposits are rejected on plans that do not offer them, and that message is surfaced unchanged.

*Alternative considered:* one combined "finalize draft" mutation. Rejected — invoice delivery can fail while the draft stays valid, and one combined call cannot report that distinction.

### 7b. The webhook row and the live row are the same row

Three defects surfaced only on the live store, because the module's tests used a plaintext webhook secret and numeric ids:

- `shoptify_stores.webhook_secret` is ciphertext (the connect flow encrypts it), but the receiver compared the header against that stored value, so every genuine delivery answered `401`. The route now decrypts with the configured key before verification; an unreadable secret stays a uniform `401`, never a `500`.
- The webhook path stored the numeric Shopify id while backfills and live reads stored the GraphQL id, so one order could sit on the board twice. Ingestion now widens the numeric id to `gid://shopify/Order/<id>`, matches the legacy numeric spelling so the row is normalised in place, and a migration collapses the duplicates the mixed keying created.
- The mirror's payment and fulfillment dimensions were only filled by a live read, which left the `Unpaid` view empty for orders nobody had opened. Ingestion maps the REST tokens (`financial_status`, `fulfillment_status`) into the same enum spelling the live read writes, and the status-only topics (`orders/paid`, `orders/fulfilled`, `orders/cancelled`) now ingest as well as notify.

### 7a. Archive and cancel follow the current operation names

Live introspection showed `orderArchive`/`orderUnarchive` are gone at `2026-10` (replaced by `orderClose`/`orderOpen`) and `orderCancel` takes `refundMethod: OrderCancelRefundMethodInput` instead of a `refund` boolean. Cancel omits `refundMethod` entirely, which is the store's "cancel without refunding" path, and always sends the required `restock` flag.

### 8. Additive migration with a safe default

Migration `0023` adds nullable `payment_status`, `return_status`, `presentment_currency`, `presentment_total`, `cancelled_at`, and `closed_at`, plus a non-null `order_status` defaulting to `OPEN`; existing rows stay valid and old orders read as open until the next webhook or detail read updates them.

### 9. Labels are a presentation map, codes stay the contract

Each dimension gets its own phrase map in `messages/en.json` and `messages/vi.json`, resolved through the existing code-label helper. Stored values remain Shopify's tokens (lowercase financial status from webhooks, uppercase display enums from the live read), so label changes never migrate data.

### 10. Access stays on the existing store-permission action

New operations require `shoptify.store.manage` and pass through `storeManagesGroup(store, "orders")`, so per-store permission scoping, archived-store rejection, and audit identity keep working without a new permission concept.

## Risks / Trade-offs

- **API drift at `2026-10`** (a prior change broke on `discountCodes { code }`) → first task is a live introspection of every new field and mutation name; `contract-diff` counts are updated in the same commit, and no operation is wired before it is confirmed.
- **Orders older than 60 days need `read_all_orders`** → documented as store configuration; the board keeps mirror data, and the detail read reports the scope failure actionably instead of pretending the order is missing.
- **Timeline and line-item breadth inflate the detail payload** → the detail returns the newest timeline entries with a limit and cursor, and line items are capped by the same page size used elsewhere.
- **Mirror divergence after a write** → the write path always re-reads the order from Shopify; the mutation payload is never trusted as the local state.
- **Permission leak through detail (customer PII, addresses)** → detail uses the same viewer scoping as the listing and never returns a store the viewer cannot manage; refusals name the store, not the data.
- **Cancel surprises a merchant who expected a refund** → the confirm dialog states that no refund is issued and links to the Shopify order for refunds.

## Migration Plan

1. Apply migration `0023` (additive, defaults in place); no backfill beyond the `OPEN` default.
2. Deploy the backend with reads and writes behind the existing access action; the frontend ships in the same release.
3. Verify on `waymelo` by creating a draft, completing it into an order, then exercising archive, unarchive, cancel, and hold on throwaway orders.
4. Rollback: revert the frontend and stop using the new operations; the added columns are harmless if the backend rolls back, and can be dropped in a follow-up migration once no client calls the new fields.

## Open Questions

- Timeline grouping (flat list versus grouped by day) is a presentation choice that does not change the contract; settle it while building the dialog.
- Whether the dev store should keep `read_all_orders` for verification against older orders is a store-administration decision, not an implementation one.
