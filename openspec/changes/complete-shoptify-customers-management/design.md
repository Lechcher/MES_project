# Design

## Context

The Customers area today is a cross-store mirror plus thin segment and company panels. `shoptify_customers` holds email, phone, order count, spend, blacklist/high-risk flags, and a note; `customers.ts` recomputes aggregates from mirrored orders; `customers-surface.ts` calls `segments`, `customerSegmentMembers`, and `companies` directly. The frontend shows a searchable email list with a flag editor, and list/create forms for segments and companies. There is no store-scoped live read and no customer write.

The admin reference was read on the connected dev store (`waymelo`) at the three URLs in the request. Five customers exist. The board exposes 20 selectable columns, sortable Orders and Amount spent, bulk selection, import/export, and a query builder. A profile carries metric cards (Amount spent, Orders, Customer since, RFM group), Contact information, Default address, Marketing subscriptions, Tax details, Store credit, Tags, Notes, orders, and page actions (Issue store credit, Merge customer, Request customer data, Erase personal data, Delete customer). Segments list five store-managed segments with name, share of customers, last activity, creator, and row actions. `customers/companies` redirects to the customers board on this store, so B2B is unavailable and must stay gated rather than error.

The pinned `2026-10` Admin API was checked against this store. Relevant facts:

- `customers` supports `query` and `sortKey` (`NAME`, `LOCATION`, `CREATED_AT`, `UPDATED_AT`, `ID`, `RELEVANCE`) — no sort key for orders or spend; `customersCount` returns `count` and `precision`.
- `Customer` carries `displayName`, `defaultEmailAddress` (address plus marketing state and opt-in level), `defaultPhoneNumber` (SMS/WhatsApp consent objects with `state`, `optInLevel`, `updatedAt`), `addressesV2`, `storeCreditAccounts`, `statistics { rfmGroup predictedSpendTier }`, `mergeable { isMergeable }`, `canDelete`, and `companyContactProfiles`.
- Writes: `customerCreate`/`customerUpdate` (CustomerInput without addresses), `customerDelete`, `customerMerge`, `customerAddressCreate`/`Update`/`Delete`, `customerUpdateDefaultAddress`, `customerEmailMarketingConsentUpdate`, `customerSmsMarketingConsentUpdate`, `customerWhatsAppMarketingConsentUpdate`, `customerAddTaxExemptions`/`RemoveTaxExemptions`/`ReplaceTaxExemptions`, `storeCreditAccountCredit`/`Debit`, `customerSendAccountInviteEmail`, `customerGenerateAccountActivationUrl`, `customerRequestDataErasure`/`CancelDataErasure`.
- `customerSegmentMembers` is a connection of `edges { node }` — not `nodes`; the current query shape is wrong and must be fixed.
- `Segment` exposes only `id`, `name`, `query`, `createdAt`, `creationDate`, `lastEditDate`; there is no creator or member count on the type.
- The store grants customers, companies, merge, privacy, store-credit, and locale scopes.

## Goals / Non-Goals

**Goals:**

- A store-scoped live customer board and profile that covers the admin's read and write surface, with every state rendered as a phrase.
- Keep the aggregated cross-store profile view and make it name people, not just addresses.
- Reuse the module's existing store gate, cache, audit, export, and bulk-operation plumbing instead of adding a second pattern.
- Keep every write attributable: one concern per call, the store's field and message returned unchanged.

**Non-Goals:**

- Reproducing Shopify's natural-language segment builder or Sidekick.
- Staff comments and timeline events (no Admin API surface).
- Payment methods, subscription contracts, Multipass, and metafield editing beyond the fields the write forms carry.
- Server-persisted column preferences (device-local is accepted for now).

## Decisions

### 1. Live reads for the board and profile; the mirror stays for all stores

The store board reads `customers` live, the profile reads one `customer` live, and every write returns the store's refreshed object. The mirror is read only when "all stores" is selected, and it gains `display_name`, `locale`, `state`, and `last_order_at` so the aggregated rows can name a person.

**Why:** the admin board is defined by live filters and aggregates; mirroring it would add a second, stale copy of data that changes on every order. The mirror still owns cross-store identity, blacklist flags, and the aggregate spend the platform uses.

**Alternatives considered:** mirror every live customer (schema growth, webhook-only freshness); read live even for all stores (N store calls per page, no cross-store aggregation). Both rejected.

**Consequence:** the store selector has the same shape as Products: a store is read-write and live, "all stores" is read-only with an explanation. `customersCount` gives the header count for the unfiltered board only — it ignores filters — so a filtered view reports the visible page instead of a false matching total. The mirror profile keeps its flags and gains an orders list from the existing order board query.

### 2. Structured filters compile to the store's customer query

The board exposes the admin's filter dimensions — name, email, phone, city/province/country, tag, company, orders count, amount spent, created/updated dates, account state, email/SMS subscription state, tax exempt — and compiles them into a Shopify customer query string. An optional advanced query box appends raw terms for dimensions MES does not model.

**Why:** Shopify owns the query grammar, and a single compiled string keeps one code path for the board and segment preview. Exposing only raw query would fail the "readable controls" requirement; exposing only fixed filters would lose parity with segments.

**Consequence:** values are quoted and escaped before concatenation. A malformed advanced query is returned verbatim by the store and shown next to the field.

### 3. Aggregate columns sort within the page

Name, location, created, and updated use the API sort keys. Orders and amount spent are ordered by MES after the page is fetched (the API has no sort key for them), and the UI states that the sort covers the current page.

**Why:** silently fetching everything to sort would break cursor paging and cost limits. The admin does its own server-side sort, which the public API does not expose.

**Consequence:** the default sort is Updated (newest first), and the two aggregate-sort headers carry a tooltip explaining the page scope.

### 4. One write per concern, each returning the refreshed customer

Contact details, tags, note, language, addresses, marketing consent, tax, store credit, merge, delete, invites, and privacy requests each call their own mutation and re-read the customer. The profile editor sends the fields it shows and surfaces a rejection on the matching field.

**Why:** `customerUpdate` cannot carry addresses or consent state, and per-concern calls keep user errors attributable. A single "save everything" call would be impossible and would hide which part failed.

**Consequence:** a rejection leaves the dialog open with the entered values; the cache for the store's customer area is invalidated on success; the mirror's display name follows contact writes.

### 5. Consent is normalized per channel

Email consent comes from `defaultEmailAddress.marketingState` plus opt-in level; SMS and WhatsApp come from their consent objects with `state`, `optInLevel`, and `updatedAt`. MES maps each into one normalized state (`SUBSCRIBED`, `NOT_SUBSCRIBED`, `PENDING`, `UNSUBSCRIBED`, `REDACTED`) and writes through the channel-specific mutation.

**Why:** the three channels use different types and enums, but the UI needs one readable vocabulary. Writing through the dedicated mutations preserves the opt-in level and source location the API expects.

**Consequence:** a channel the store rejects (for example WhatsApp not configured) fails alone; the other channels keep their state. Labels live in `messages/en.json` and `messages/vi.json`.

### 6. Tax exemptions are diffed, then humanized

The editor reads `taxExempt` and `taxExemptions`, writes the flag with `customerUpdate`, and applies the difference through `customerAddTaxExemptions`/`customerRemoveTaxExemptions`. Exemption tokens render through a curated label map for the common US/CA/EU entries and a deterministic humanizer for the rest (never a raw token).

**Why:** replacing the whole set risks clearing exemptions the user did not see, and the enum is far too large to hand-label in full. A curated map covers the frequent cases while the humanizer keeps every token readable.

**Consequence:** rare exemptions read as words, not official legal phrasing. The store remains the source of truth.

### 7. Store credit is read from accounts, written with idempotency

The profile sums `storeCreditAccounts.balance` and lists the first account's ledger. Credit and debit use `storeCreditAccountCredit`/`Debit` with an idempotency key, amount in minor units with the account currency, optional expiry on credit, and a note.

**Why:** store credit is money movement; a retry must not double-credit. Shopify's idempotency key gives that guarantee.

**Consequence:** if the store's schema requires the idempotent directive, the document carries it; if the balance is zero or no account exists, the actions read as unavailable with a reason.

### 8. Merge, delete, privacy, and invites are explicit, confirmed actions

Merge requires choosing the surviving customer and which name, email, phone, and address to keep. Delete requires typing/confirming the customer. Data erasure requires an explicit confirmation because it is irreversible. Invites and activation URLs are separate actions; the activation URL is returned once and never stored.

**Why:** these actions are destructive or security-sensitive, and the admin treats them as page actions rather than part of the edit form.

**Consequence:** `canDelete` and `mergeable.isMergeable` drive availability; a refused action explains the store's reason. All actions are audited without storing the URL.

### 9. Import reuses the product import pattern; export reuses the platform exporter

Import stages a JSONL payload and runs `bulkOperationRunMutation` with `customerCreate`, then polls and maps the result file to per-row outcomes. Export pages the live query server-side and writes CSV/XLSX through the existing export service, capped at 10,000 rows with a narrowing instruction beyond that.

**Why:** both patterns already exist in the module and are proven against this store. A Shopify bulk query would add a second download and polling path for no visible gain.

**Consequence:** import needs Bulk mutations enabled (already documented for products). Export is bounded; the UI states the cap when reached.

### 10. Segments keep the query contract; members are fixed

Segments read name, query, and `lastEditDate`; the list computes share from `customerSegmentMembers.totalCount` when the store returns it and omits the figure otherwise. Duplicate creates a segment with the same query and a " (copy)" name. Member listing switches to `edges { node }` and adds orders and spend.

**Why:** the API exposes no creator or count on `Segment`, so the UI must not promise either. The existing `nodes` shape is simply wrong for this connection.

**Consequence:** Shopify-managed segments are editable in the UI until the store refuses; the refusal is shown and the row is unchanged. Creating a duplicate of a managed segment is a supported path.

### 11. Companies are complete behind the B2B gate

The company list shows name, contacts, locations, and spend; the detail adds addresses, tax settings, orders, and contact roles. Create/update cover the company and its locations and contacts. A store without B2B keeps the section's explanation and no write actions.

**Why:** B2B companies are a first-class admin menu and the API supports the full model. The dev store cannot verify it, so the gate must be honest.

**Consequence:** company writes are unit-tested with a mocked transport; the change records the live-verification gap.

### 12. One permission, existing plumbing

Every new operation uses the module's existing `shoptify.customer.manage` permission, the `CUSTOMERS` store-group assertion, the 30-second admin cache, `adminWrite` audit, and the existing change-area (`shoptify`) live signal.

**Why:** a second customer permission would fork the module's access matrix and the store-group gate already expresses "this store manages customers".

**Consequence:** no new permission seeds or role migrations. The customer webhooks invalidate the customers area so a board refresh sees the change.

## Risks / Trade-offs

- **Aggregate sorts are page-scoped** → the header tooltip and the response flag state it; the default sort avoids the case.
- **`customersCount` and live board reads consume API cost** → 30-second cache, debounced search, 50-row cap, and no count refresh on every keystroke.
- **Segment share may be absent** → the figure is omitted rather than guessed; the members list still works through `edges`.
- **B2B cannot be verified on `waymelo`** → unit tests with mocked transport, and the section stays behind the gate; the change records this explicitly.
- **Store credit and erasure are destructive** → idempotency keys, explicit confirmation, audited actions, and no stored activation URL.
- **Column preferences are device-local** → accepted; the default columns match the admin and the choice affects only that browser.
- **Tax exemption wording is best-effort** → the curated map covers common cases and the humanizer keeps rare tokens readable; the store's code is retained in data.
- **Mirror rows without orders stay hidden** → the aggregated view keeps its order-derived visibility rule; the live board is the way to see a customer with no orders.

## Migration Plan

1. Generate and apply one migration adding nullable `display_name`, `locale`, `state`, and `last_order_at` to `shoptify_customers`.
2. Deploy the backend with the expanded required-scope list; the store health check will report the new scopes until the store is reconnected.
3. Reconnect `waymelo` once to grant store-credit, merge, and erasure scopes, then confirm the health check is clean.
4. Deploy the frontend; the board defaults to the first active store and falls back to the mirror when "all stores" is selected.
5. Rollback: the new columns are nullable and unused by older code, so reverting the backend is safe; the store may keep the extra scopes without effect.
