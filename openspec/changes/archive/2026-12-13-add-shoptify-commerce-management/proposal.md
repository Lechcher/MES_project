# Proposal

## Why

The module today mirrors only part of a Shopify store: an order board, products,
customer aggregates, payouts, and automation. Owners still return to the Shopify
admin for everything else — draft orders, abandoned checkouts, collections,
inventory by location, purchase orders, transfers, gift cards, customer
segments, B2B companies, and discounts — and MES has no store-level analytics
view or notifications for those events. The goal is a working management
surface for the store inside MES: read, write, notify, and report on the
commerce data the team already has access to.

Growth (attribution, campaigns) is explicitly deferred: Shopify's attribution
API is incomplete and creating campaigns requires a marketing app approval.

## What Changes

- Extend the store management groups with `DISCOUNTS` and `ANALYTICS`;
  existing stores keep their current groups and gain nothing silently.
- Add full management for:
  - **Orders** — draft orders (create/update/complete), abandoned checkouts
    (list/detail/recovery link), and fulfillment tracking plus label metadata
    already present on fulfillments. Buying shipping labels stays in Shopify:
    the Admin API does not sell labels to non-fulfillment-service apps.
  - **Products** — collections with product membership, inventory levels per
    location with quantity adjustments, purchase orders (read-only: Shopify
    exposes purchase-order writes only in an unstable API version), inventory
    transfers (draft → ready to ship → cancel), and gift cards with their
    transactions.
  - **Customers** — segments (create/update/delete, member listing) and B2B
    companies with their locations.
  - **Discounts** — code, automatic basic, and free-shipping discounts with
    create/update/activate/deactivate/delete.
- Add commerce notifications: new order, order paid/fulfilled/cancelled,
  refund, abandoned checkout, new customer, low stock (already exists),
  discount created/updated/deleted, and gift card issued. Delivered to the
  in-app inbox and the existing Telegram channel, to users holding the
  matching commerce permission.
- Add an analytics dashboard over MES's own data: revenue, order counts by
  status, average order value, top products, customer growth, discount usage,
  inventory risk, and abandoned-checkout value, filtered by store, group, and
  period.
- Persist the inputs analytics needs and MES does not store yet: order line
  items, order discount codes, and abandoned-checkout summaries.
- Add `shoptify.discount.manage` and `shoptify.analytics.view` permissions,
  audit every new write, and declare the additional Admin API scopes in
  `.env.example` and the development docs.
- **BREAKING** (module-internal): managed groups gain two codes, and the
  GraphQL surface gains many operations; existing operations keep their
  signatures.

## Capabilities

### New Capabilities

- None.

### Modified Capabilities

- `backend/shoptify-commerce`: store groups and data scoping extend to
  discounts and analytics; new draft-order, checkout, collection, inventory,
  purchase-order, transfer, gift-card, segment, company, and discount
  management; commerce notifications; analytics aggregation; new permissions
  and scopes.
- `frontend/shoptify`: navigation and screens for the Orders, Products,
  Customers, and Discounts workspaces plus the analytics dashboard, all
  group-aware and locale-complete.

## Impact

- Data: order line items and order discount codes; abandoned-checkout
  summaries; management-group enum extension (migration).
- API: new queries/mutations for every surface above; two new permissions;
  extended management-group enum.
- Backend: Shopify live-read client with a short cache, write paths with
  per-field error mapping, webhook handlers and notification templates,
  analytics aggregation, access map, contract diff and API documentation.
- Frontend: navigation, five workspaces, dashboard, en/vi messages, e2e.
- Configuration/docs: `backend/.env.example`, `docs/DEVELOPMENT.md`,
  `API_CONTACT_SPECIFICATION.md`; additional scopes and plan/approval notes.
- No new dependency. Growth/campaigns/attribution and shipping-label purchase
  are out of scope.
