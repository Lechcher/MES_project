# Proposal

## Why

The Shopify module already has a Customers area, but it is a thin cross-store mirror: a list of emails and phones with blacklist flags, plus list/create forms for segments and companies. Store staff still open `admin.shopify.com` for every real customer task, because MES cannot read a store's customers live, cannot open a profile, and cannot edit contact details, addresses, marketing consent, tax settings, store credit, tags, or notes. The admin was inspected on the connected dev store (`waymelo`): the customer board has 20 selectable columns, sorting on orders and amount spent, bulk selection, import/export, and a query builder; a profile carries metric cards, contact information, default address, marketing subscriptions, tax details, store credit, tags, notes, orders, and page actions (merge, delete, request/erase data); segments and companies are first-class menus.

The pinned `2026-10` Admin API supports all of it: `customers`/`customersCount` with search queries and sort keys, `customerCreate`/`customerUpdate`/`customerDelete`/`customerMerge`, address mutations, consent updates, tax exemptions, store-credit credit/debit, segments and segment members, and B2B companies with locations and contacts. The gap is MES-side, not Shopify-side.

## What Changes

**Live customer board per store**
- Add a store-scoped live list (`customers`/`customersCount`) with the admin's columns, column picker, search and structured filter builder compiled to Shopify's customer query, sorting (name, location, created, updated; the two aggregate columns sorted within the fetched page because the API exposes no sort key for them), and cursor paging.
- Bulk selection with add/remove tags, subscribe/unsubscribe email, and delete.

**Customer profile**
- Read one customer in full: metric cards (amount spent, orders, customer since, RFM group), contact details and account state, marketing consent per channel, tax settings and exemptions, addresses, store credit accounts and ledger, statistics, orders, company membership, tags, and notes.
- Write contact details, language, tags, notes, tax settings, marketing consent, addresses (create/edit/delete/set default), and store credit (credit/debit with expiry and notify).
- Page actions: merge two customers, delete, send an account invite, generate an activation URL, and request/cancel a GDPR data erasure.
- Show the MES audit trail for the customer as the activity timeline (Shopify does not expose staff comments through the Admin API).

**Segments**
- Keep create/edit/delete and members, and add the admin list columns (name, share of customers, last activity), duplicate, and member aggregates. A segment the store refuses to change stays untouched and the store's reason is surfaced verbatim.

**Companies (B2B)**
- List and read companies with their contacts, locations, orders, and spend; create and update companies; create/update/delete locations and contacts. A store without B2B keeps the actionable explanation instead of an error page.

**Import and export**
- Export the current view (or a selection) to CSV/XLSX through the platform's export service, with the chosen columns.
- Import a CSV through a staged bulk `customerCreate` with per-row results, matching the product import experience.

**Mirror and scopes**
- Enrich the cross-store mirror with display name, locale, state, and last-order date, kept current by `customers/create`/`customers/update` webhooks and by MES writes, so the all-stores view names people instead of only emails.
- Add store-credit, merge, and customer-data-erasure scopes to the required set so the store health check reports them and the UI explains how to reconnect.

**Presentation**
- Every state, consent, tax exemption, and action reads as a localized phrase in English and Vietnamese; no raw GID, UUID, or enum token is the primary text.

**BREAKING**: the customer GraphQL surface grows new store-scoped queries and mutations, and the `ShoptifyCustomer` mirror type gains fields. Existing fields keep working, so no client must change to keep reading.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `backend/shoptify-commerce`: live per-store customer list and detail, customer writes (details, addresses, consent, tax, store credit, merge/delete/data erasure, invite/activation), bulk actions, segment and company parity, customer import/export, mirror enrichment, and the additional required scopes.
- `frontend/shoptify`: the Customers workspace at admin parity — live board with columns/filters/bulk actions, full customer profile, segment and company workspaces, import/export, and the all-stores aggregated view with cross-store orders and risk flags.

## Impact

- **Backend domain**: new `backend/src/domain/shoptify/customers-live.ts` (board, detail, writes, import), expanded `customers-surface.ts` (segment counts/duplicate, company detail/locations/contacts), `customers.ts` (mirror enrichment), `subscriptions.ts` (`customers/*` webhook ingest), `store-admin.ts` (required scopes), `exports.ts` (customer export), `admin.ts` (bulk-operation reuse).
- **GraphQL**: new queries (`shoptifyStoreCustomers`, `shoptifyStoreCustomer`, `shoptifyCustomerCompany`, `shoptifyCompany`) and mutations (customer create/update/delete/merge, address, consent, tax, store credit, invite, activation URL, erasure, bulk, import/status, export); expanded `ShoptifyCustomer` and new customer/company types and inputs; access map and change areas; `backend/contract-diff.ts` counts; `API_CONTACT_SPECIFICATION.md` §6.8.
- **Shopify API**: pinned `2026-10`. Adds `read_store_credit_accounts`, `read_store_credit_account_transactions`/`write_store_credit_account_transactions`, `read_customer_merge`/`write_customer_merge`, and `read_customer_data_erasure`/`write_customer_data_erasure` to the required scope list; the connected store must be reconnected once. Shopify does not publish a `write_store_credit_accounts` scope, so credits run on the transaction scope.
- **Database**: one migration extending `shoptify_customers` with `display_name`, `locale`, `state`, and `last_order_at`. No new tables; live reads are not mirrored.
- **Frontend**: `customers-workspace.tsx`, `customers-panel.tsx` (live board and all-stores view), new `customer-detail.tsx`, `customer-dialogs.tsx`, expanded `customer-sections.tsx` (segments and companies), `frontend/src/lib/mes/queries/shoptify.ts`, `messages/en.json` and `messages/vi.json`, view-model helpers and tests.
- **Out of scope**: Shopify's natural-language segment builder and Sidekick, staff comments (no Admin API mutation), customer payment methods and subscription contracts, Multipass, metafield editing beyond what the write forms carry, and tax-exemption catalogs beyond the store's returned enum.
