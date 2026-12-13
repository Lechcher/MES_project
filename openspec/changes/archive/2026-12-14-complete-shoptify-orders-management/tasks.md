# Tasks

## 1. Confirm the pinned Shopify contract

- [x] 1.1 Introspect the live Admin API at `2026-10` for the order-detail fields this change reads (`displayFinancialStatus`, `displayFulfillmentStatus`, `returnStatus`, presentment money sets, `transactions`, `risks`, `returns`, `fulfillmentOrders` with remaining quantities, line-item unit prices) and record each confirmed field in `API_CONTACT_SPECIFICATION.md` §6.7; verify every field name appears in the introspection output
- [x] 1.2 Introspect the mutations and inputs for archive/unarchive, cancel, mark paid, fulfillment hold/release, partial fulfilment, `draftOrderCalculate`, invoice send, draft mark-paid, duplicate, and payment terms/deposit; verify each argument the design relies on exists, and record any renamed argument in `design.md`
- [x] 1.3 Confirm the `read_all_orders` behaviour on the dev store (orders visible older than 60 days or not) and record the observed limit in `API_CONTACT_SPECIFICATION.md`; verify the note names the scope and its effect

## 2. Order lifecycle in the data model

- [x] 2.1 Add migration `0023` with `order_status` (non-null, default `OPEN`), `payment_status`, `return_status`, `presentment_currency`, `presentment_total`, `cancelled_at`, and `closed_at` on `shoptify_orders`, and verify `bun run db:migrate` applies it and `bun run test` still passes
- [x] 2.2 Extend the Drizzle schema and `shapes.ts` mapping for the new columns, and verify a unit test round-trips an order payload carrying a presentment currency and a cancelled timestamp
- [x] 2.3 Derive `order_status` from `cancelled_at`/`closed_at` in `ingestOrderWebhook` and `subscriptions.ts`, and verify tests cover cancelled, closed, and reopened deliveries
- [x] 2.4 Write back display-grade `payment_status` and `return_status` when an order detail is read, and verify a test proves the mirror updates without touching money fields

## 3. Full order detail read

- [x] 3.1 Implement the order-detail read in `orders-surface.ts` (or a sibling module) returning line items, money breakdown in shop and presentment currency, customer, addresses, fulfilments, refunds, returns, risk, tags, notes, and a capped timeline; verify unit tests against a recorded GraphQL fixture for an order with discount, shipping, tax, and one refund
- [x] 3.2 Map Shopify user errors and transport failures to actionable domain errors (missing order, missing scope, unknown store) and verify each path has a test asserting the message names the cause
- [x] 3.3 Expose `shoptifyOrderDetail` in the GraphQL schema with its types and register the access rule, and verify a resolver test covers permitted, forbidden, and archived-store cases

## 4. Order lifecycle writes

- [x] 4.1 Implement archive, unarchive, and mark-paid actions through `adminWrite` with a mandatory re-read of the order afterwards, and verify tests assert the store call, the refreshed mirror, and the audit event, and that a rejected call leaves the mirror unchanged
- [x] 4.2 Implement cancel with a mandatory reason, `refund: false`, and optional restock and notify, rejecting an empty reason before any call; verify tests cover the happy path, the missing-reason rejection, and a store refusal
- [x] 4.3 Emit the existing notification and live-update events for lifecycle changes and verify a test shows the event payload carries the order and the new order status without credentials
- [x] 4.4 Expose the four lifecycle mutations with inputs in GraphQL and update the access map, and verify resolver tests cover permission denial per store

## 5. Fulfilment: partial quantities and holds

- [x] 5.1 Read fulfillment orders with remaining quantities as part of the detail and build one shared fulfilment-resolver used by both whole-order and line-item paths; verify tests prove the same builder produces the current whole-order result
- [x] 5.2 Implement line-item fulfilment with per-item quantity validation against remaining quantities, and verify tests cover a partial fulfil, an over-quantity rejection, and a multi-fulfillment-order split
- [x] 5.3 Implement hold and release with the MES reason phrases mapped to Shopify reasons and unknown reasons surfaced verbatim; verify tests cover hold, release, and a store refusal
- [x] 5.4 Keep `bulkFulfill` behaviour intact on top of the shared builder and verify the existing bulk tests still pass unchanged

## 6. Drafts as invoices, and checkout conversion

- [x] 6.1 Add draft calculation (preview totals without saving) and verify a test asserts the returned subtotal, shipping, tax, and total for a draft input
- [x] 6.2 Add invoice send with an optional email and message, storing the invoice URL and delivery outcome; verify tests cover success, a delivery failure that keeps the draft, and the audit event
- [x] 6.3 Add draft mark-as-paid and duplicate, and verify tests prove the paid draft becomes an order record after ingestion and the duplicate keeps the original untouched
- [x] 6.4 Add payment terms and deposit to the draft input and surface the amount due, and verify a test for due-on-receipt, net-days, and fixed-date terms
- [x] 6.5 Implement checkout-to-draft conversion building a normal draft create input, rejecting a checkout with no line items; verify tests cover the conversion, the empty-checkout rejection, and that no order is created
- [x] 6.6 Expose the draft and conversion operations in GraphQL with inputs and related types, and verify resolver tests cover permitted and denied callers

## 7. Contract and documentation

- [x] 7.1 Update `API_CONTACT_SPECIFICATION.md` §6.7 with every new operation, input, and type, and verify `bun run contract-diff` reports the new counts with no undocumented operation
- [x] 7.2 Update `backend/contract-diff.ts` lists to match, and verify the script exits clean
- [x] 7.3 Document the new order surface (status dimensions, lifecycle actions, non-goals, `read_all_orders`) in `SYSTEM_ARCHITECTURE.md` and verify the described operations match the schema

## 8. Orders board and detail (frontend)

- [x] 8.1 Add the admin views (all, open, unfulfilled, unpaid, archived) and the order/payment/return status filters to `orders-panel.tsx`, and verify component tests assert the filter variables sent for each view
- [x] 8.2 Add status columns and row actions gated by permission, with the confirm dialog for archive, unarchive, cancel, mark paid, hold, and release (mandatory cancel reason, restock/notify switches), and verify tests cover the dialog contract and the denied-permission case
- [x] 8.3 Build the order detail dialog with line items, money breakdown, presentment currency, customer and addresses, fulfilments, refunds, returns, risk, tags/notes, timeline, and the line-item fulfil and hold controls, and verify tests render each section from a fixture
- [x] 8.4 Add the English and Vietnamese phrases for every view, status dimension, action, reason, and dialog outcome, and verify no raw token is rendered by a snapshot test over the board and detail
- [x] 8.5 Refresh the row and open detail from the live update signal after an action, and verify a test proves no manual reload is needed

## 9. Drafts and checkouts (frontend)

- [x] 9.1 Add the draft dialog controls for calculate, invoice send, mark paid, payment terms, deposit, and duplicate, and verify component tests cover each control's request payload
- [x] 9.2 Add checkout-to-draft conversion and recovery-link copy, and verify a test proves the new draft appears in the draft section and the checkout row is unchanged
- [x] 9.3 Add English and Vietnamese phrases for the draft and checkout surfaces, and verify snapshot tests show phrases rather than enum tokens

## 10. End-to-end verification on the dev store

- [x] 10.1 Create a draft on `waymelo`, complete it into an order, and verify the order appears on the board after the webhook arrives with no manual sync
- [x] 10.2 Exercise archive, unarchive, cancel with restock, and a hold/release on that order, verifying each state in the MES detail and in Shopify admin and that no refund was issued
- [x] 10.3 Exercise a partial fulfilment and confirm the order reads partially fulfilled with the remaining quantity still fulfillable
- [x] 10.4 Send a draft invoice in test mode, mark a draft paid, and verify the resulting order and timeline reflect both
- [x] 10.5 Run `bun test` in `backend` and `frontend`, and verify both suites pass with the new tests included
- [x] 10.6 Verify the webhook receiver against a stored (encrypted) secret on the live store, and fix the HMAC key the receiver used
- [x] 10.7 Confirm a webhook-ingested order keys the same mirror row as a backfill, and that the payment and fulfillment dimensions arrive with the webhook
- [x] 10.8 Ingest the status-only order topics (`orders/paid`, `orders/fulfilled`, `orders/cancelled`) so the mirror follows them without a separate `orders/updated`

## Workflow follow-up

- Archive the change after the owner reviews the implemented surface.
- Run `graphify update .` after the implementation lands so the graph reflects the new modules.
