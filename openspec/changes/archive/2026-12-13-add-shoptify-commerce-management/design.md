# Design

## Context

See `proposal.md` — Why. The module after `fix-shoptify-dev-store-connection` and
`shoptify-store-management-groups`:

- Connects stores (OAuth/manual token), keeps encrypted credentials, verifies
  webhooks, ingests orders/refunds/products/inventory-level webhooks, aggregates
  customers, tracks payouts/expenses, runs automation, and scopes reads by
  management groups (`ORDERS`, `CATALOG`, `CUSTOMERS`, `FINANCE`, `AUTOMATION`).
- Has a single Admin API client per store (`createStoreClient`) with a cost
  throttle helper, and a typed webhook bus (`webhook.<topic>`).
- Stores orders without line items and without applied discount codes, so
  product and discount analytics cannot be computed today.
- Has an in-app inbox and Telegram push with a fixed `NOTIFICATION_TEMPLATES`
  list mirrored by a table check constraint.
- Has no scheduler; all background work is webhook-driven or request-driven.

## Goals / Non-Goals

**Goals:**

- Give every listed Shopify management surface a real screen with working
  writes, group scoping, audit, and an actionable error path.
- Notify on commerce events through the channels already in place.
- Make analytics trustworthy from data MES owns.

**Non-Goals:**

- Growth (attribution/campaigns) — deferred.
- Purchasing shipping labels — not exposed by the Admin API for this app type.
- Mirroring every Shopify object locally; only analytics inputs are persisted.
- A background scheduler, per-store notification mute, or ShopifyQL reports.

## Decisions

### 1. New surfaces are read-through from Shopify with a short cache

Drafts, abandoned checkouts, collections, locations, inventory levels, purchase
orders, transfers, gift cards, segments, companies, and discounts are fetched
from the store's Admin API on demand rather than mirrored into PostgreSQL.

- Fifteen mirrored tables plus sync cursors, backfill, and reconciliation is a
  large, permanent cost for data whose source of truth must stay Shopify.
- A per-instance cache keyed `(store, resource, args)` with a 30-second TTL
  keeps repeated reads cheap; any successful mutation and any received webhook
  for that store/resource area invalidates the matching keys, and the existing
  live-update signal tells open screens to refetch.
- Lists use Shopify cursor pagination passed through to the client; page size
  is capped (50) and the existing cost-throttle helper pauses before exhaustion.
- Staleness is bounded and explicit: screens show the last refresh time.
- Alternative rejected: full local mirror (duplicate state, backfill bugs,
  large migrations) and no cache (rate limits and slow screens).

### 2. Writes are Shopify-first, then local effects, then audit

Each write mutation: validate scope + group + input → call Shopify → map
`userErrors` to a `VALIDATION_FAILED` error carrying `field` paths → refresh the
affected local rows (order board after a completed draft, variant quantity after
an inventory adjustment) → append an audit event with the changed fields.

- Shopify is authoritative, so a failed write leaves MES unchanged; there is no
  optimistic local row to reconcile.
- Transfers use Shopify's required idempotency key, generated per request, so a
  retried HTTP call cannot create two transfers.
- Rejections keep the submitted values in the UI and name the field, instead of
  a generic `INTERNAL` message.
- Alternative rejected: local-first writes (divergence after a rejection).

### 3. Persist only what analytics needs

Three additions to local storage:

| Table | Why |
| --- | --- |
| `shoptify_order_line_items` | top products by revenue/units; order detail line items |
| `shoptify_order_discounts` | discount usage counts and discounted amount per code |
| `shoptify_abandoned_checkouts` | abandoned count/value over time |

Order webhooks already carry `line_items` and `discount_codes`; ingestion writes
them idempotently against the order. Abandoned checkouts are upserted from
`checkouts/create|update` webhooks and pruned by age (90 days, matching
Shopify's retention). Existing orders without line items show an empty line-item
section rather than a fabricated one; an optional "backfill recent orders"
action re-reads the last 60 days through the Admin API.

### 4. Groups gain `DISCOUNTS` and `ANALYTICS`

The enum extends to seven codes; the migration default stays all-groups for
existing rows, so nothing disappears on upgrade. Reads are gated with the same
`storesManagingGroup` predicate; the analytics dashboard filters every metric
through `ANALYTICS` stores and the discounts section through `DISCOUNTS`.

### 5. Two new permissions, seeded for existing databases

`shoptify.discount.manage` (discount CRUD) and `shoptify.analytics.view`
(dashboard). Everything else reuses `shoptify.catalog.manage` (collections,
inventory, purchase orders, transfers, gift cards), `shoptify.order.view`
(orders, drafts, checkouts, tracking), and `shoptify.customer.manage`
(segments, companies).

- Permissions live in `permission-matrix.ts` and are seeded on fresh databases;
  an idempotent migration `INSERT ... ON CONFLICT DO NOTHING` adds them (and
  their role grants for the technical roles) to existing databases, following
  migration `0014`.
- Notification recipients are resolved from the permission code itself — a user
  receives the new-order item because they hold `shoptify.order.view`, not
  because a list of names is hard-coded.

### 6. Notifications ride the existing webhook bus and inbox

- New topics: `orders/paid`, `orders/fulfilled`, `orders/cancelled`,
  `checkouts/create|update`, `customers/create|update`,
  `discounts/create|update|delete`, `gift_cards/create|update`,
  `collections/create|update|delete`, `draft_orders/create|update|delete`.
- Handlers stay thin: publish a typed event, write one inbox item per recipient,
  hand the outbound push to the existing notifier. The webhook dedup table
  suppresses duplicate deliveries, so a retried `checkouts/update` notifies once.
- Gift-card issuance is notified from the mutation as well, because webhook
  coverage for gift cards varies by plan; the dedup key uses the gift-card id.
- Archived stores never notify: the webhook receiver already rejects them.
- New templates are added to `NOTIFICATION_TEMPLATES` and the table's check
  constraint is recreated in the same migration.
- V1 has no per-store mute; the inbox cap and per-event dedup bound the volume.

### 7. Analytics is SQL over local tables

One resolver computes the dashboard for `(storeId | all eligible, from, to)`:
revenue and order count by status from orders, AOV, top products from line
items, customer growth from customer `createdAt`, discount usage from order
discounts, inventory risk from variants below minimum, abandoned value from the
checkout table. Results are grouped in SQL, not in JavaScript, and every query
carries the `ANALYTICS` store predicate. Cancelled/refunded orders are included
in "orders by status" but excluded from revenue when their financial status is
refunded.

### 8. GraphQL naming and contract

Queries/mutations follow the existing `<domain><Thing>` convention
(`shoptifyDraftOrders`, `shoptifyDiscountCreate`, …). Cursor-paginated lists
return `pageInfo { hasNextPage endCursor }` rather than the local offset shape,
so the API does not pretend Shopify data is local. `contract-diff.ts`,
`schema.test.ts`, and `API_CONTACT_SPECIFICATION.md` are updated in the same
change; the docs state the label-purchase and Growth limitations.

### 9. Frontend workspaces

The shoptify app gains a two-level navigation: Orders (Board, Drafts,
Abandoned), Products (Catalog, Collections, Inventory, Purchase orders,
Transfers, Gift cards), Customers (Profiles, Segments, Companies), Discounts,
Analytics, Finance, Automation, Stores. Each section reuses the shared
group-aware selector/notice, and forms render Shopify field errors inline. All
labels are added to both `en` and `vi`.

## Risks / Trade-offs

- **Live reads make screens depend on Shopify availability** → 30s cache,
  explicit last-refresh, actionable "Shopify unavailable" state; local
  order/catalog/customer boards keep working.
- **Rate limits during heavy browsing or analytics backfill** → page cap,
  existing throttle backoff, cache invalidation instead of polling.
- **Notification volume** in busy stores → one item per event, dedup, inbox cap;
  per-store mute is a follow-up if needed.
- **Plan/approval differences** (B2B, gift cards, protected customer data,
  read_all_orders) → capability-gated errors and docs; the module never hides a
  feature silently.
- **No scheduler** means "discount expiring soon" is shown on the dashboard and
  refreshed on read, not pushed; documented rather than faked with a timer.
- **Shopify API churn** (`fulfillmentCreateV2` deprecated, `price_rules`
  removed, purchase-order writes unstable-only) → pin `2026-10`, use
  `fulfillmentCreate`, keep purchase orders read-only with an explicit
  limitation, and let contract tests catch drift.
- **Large change** → tasks are grouped per domain and each group lands its own
  tests and docs, so partial progress is verifiable.

## Migration Plan

1. One migration adds: `shoptify_order_line_items`, `shoptify_order_discounts`,
   `shoptify_abandoned_checkouts`, the `managed_groups` check/default update,
   the new permission rows and role grants, and the expanded notification
   template check. Review generated SQL and trim unrelated snapshot drift as in
   `0016`.
2. Deploy backend before frontend; old clients keep working (existing
   operations unchanged, new enum values ignored by old UI).
3. Backfill line items for recent orders is an explicit admin action, not part
   of the migration.
4. Rollback: revert code first, then drop the three tables and restore the old
   group/template constraints; no Shopify data is affected by a rollback.
