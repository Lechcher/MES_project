# Design

## Context

See `proposal.md` — Why. The current implementation (`backend/src/domain/shoptify/discounts-surface.ts`, `frontend/src/components/shoptify/discounts-panel.tsx`) models four kinds (`CODE_BASIC`, `AUTOMATIC_BASIC`, `CODE_FREE_SHIPPING`, `AUTOMATIC_FREE_SHIPPING`) and always writes `customerSelection: { all: true }`, `items: { all: true }`, no minimum, no combinations, and no once-per-customer limit. The live admin was inspected on `waymelo` (list, four create pages, eligibility and combination panels, two detail pages) and the `2026-10` schema was introspected for the exact operations and input fields this design relies on.

## Goals / Non-Goals

**Goals:**

- One normalized discount record and one normalized draft drive every type, method, and surface.
- Full-parity board, create/edit flow, and detail panel without changing how live reads work elsewhere in the module.
- Safe writes: full-set form state converted to Shopify's add/remove deltas, with read-only guards for app-owned and expired discounts.

**Non-Goals:**

- No local discount mirror, no database migration, no new Shopify scope, no store reconnect.
- Rollouts, Promote, saved views, Shopify staff comments, sales-channel access editing, app-discount authoring, and Shopify sales-report links stay out.
- No server-side scheduled jobs for Shopify bulk operations; the UI polls a status operation.

## Decisions

**Normalize once, map to eight mutations.** `DiscountShape` gains `method` (CODE/AUTOMATIC), `type` (AMOUNT_OFF_PRODUCTS/AMOUNT_OFF_ORDER/BUY_X_GET_Y/FREE_SHIPPING), `class` (PRODUCT/ORDER/SHIPPING), `source` (SHOPIFY/APP), eligibility, minimum, combinations, usage, tags, performance, and codes. The existing `kind` enum keeps its values and gains `CODE_BXGY`/`AUTOMATIC_BXGY`, derived from method × type, so current clients keep reading. A single `DiscountDraft` maps to `discountCodeBasic*`, `discountAutomaticBasic*`, `discountCodeBxgy*`, `discountAutomaticBxgy*`, `discountCodeFreeShipping*`, and `discountAutomaticFreeShipping*` create/update. A second read model per type was rejected: it duplicates the list, detail, and form logic eight times.

**Convert selected sets to add/remove deltas on update.** Shopify's item, customer, segment, country, and combination inputs are delta-shaped. The write layer reads the current record, diffs it against the draft, and sends both `add`/`remove` (and `productsToAdd`/`productsToRemove`, `add`/`remove` tags) so removing a product or segment in MES actually removes it. Sending only `add` lists was rejected: removals would silently do nothing.

**Views and search compose into one Shopify query.** The All view sends only the user's search; Active/Scheduled/Expired prepend `status:active`/`status:scheduled`/`status:expired` and AND the user's text. The filtered count uses `discountNodesCount(query)` so the header matches the rows. Sorting uses `sortKey`/`reverse` for title, start, end, created, and updated; Used is ordered inside the fetched page because the API exposes no usage sort key, and the interface says so.

**Read app discounts, never write them.** The `DiscountNode.discount` union includes `DiscountCodeApp` and `DiscountAutomaticApp`. They are normalized with the common fields and `source: APP`, shown read-only. Writes resolve the node's type first and reject app-owned records with a domain error. A list that hides them was rejected: the admin shows them, and staff need to know why a discount cannot be edited.

**Duplicate = read draft, create copy.** `discountDuplicate` reads the record, rebuilds the draft from its current configuration, and creates it. Code discounts get a fresh unique code derived from the original (`-COPY`, `-COPY-2`, …) checked through `codeDiscountNodeByCode`; the title is copied verbatim. App and expired records are rejected. A Shopify-side duplicate mutation does not exist in `2026-10`, so this is the only faithful implementation.

**Bulk actions use the endpoints each method supports.** Code discounts use `discountCodeBulkActivate`/`discountCodeBulkDeactivate`/`discountCodeBulkDelete` and tag bulk mutations, which return an async job; automatic discounts use the single activate/deactivate/delete mutations per id (and automatic bulk delete where offered). One normalized operation partitions the selection, issues the calls, and returns per-id outcomes plus any job id. The UI polls a status operation until the job finishes and then refetches. Pretending a mixed selection is one atomic bulk call was rejected.

**Codes are a sub-resource of code discounts.** The detail reads `codes(first, after, query)` with `codesCount`. Adding codes calls `discountRedeemCodeBulkAdd` with `{ code }` entries and returns the bulk-creation id; the UI polls `discountRedeemCodeBulkCreation(id)` for `done`, counts, and per-code errors. Codes are deleted through the redeem-code bulk delete endpoint (args confirmed during implementation). Automatic discounts reject code actions.

**Audit trail instead of Shopify comments.** MES already records discount writes through `adminWrite`; the detail reads the platform audit log for `shoptify_discount`, matching how customers show activity. Shopify's staff comments and the admin's Timeline are not replicated.

## Risks / Trade-offs

- [Delta conversion drops a selection when the store read is stale] → read the record immediately before diffing, and surface Shopify's `userErrors` per field.
- [Status filter syntax differs from expectation] → verify `status:active|scheduled|expired` live before locking the UI; if the store rejects it, filter the returned pages and keep the count from the unfiltered query with an explicit note.
- [Bulk jobs outlive the request] → return the job id, poll a status operation, and refetch once done; a failed job keeps its failed count visible.
- [App discounts expose fields the common shape does not expect] → normalize only the shared fields and mark the rest unavailable rather than inventing values.
- [Duplicate code collision] → generate and verify a suffix loop with a bounded number of attempts, then fail with a validation error.
- [GraphQL surface growth] → additive types and inputs only; `contract-diff` and schema tests are updated in the same change.

## Migration Plan

Backend first (additive schema and resolvers), then the frontend rebuild. No database migration, scope change, or store reconnect. Rollback is a revert; discounts already created in Shopify stay valid, and the old four-kind UI continues to read them through the retained fields.
