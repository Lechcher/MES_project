# Proposal

## Why

The Shopify module's discounts area is a thin four-kind CRUD: a flat list (title, kind, value, status, usage) and one dialog that always applies to all products and all customers. The live admin on the connected dev store (`waymelo`) shows a real discounts workspace, and the gap blocks daily work:

- **List**: 10 columns (selection, title, flags, status, method, eligibility, rollouts, type, combinations, used), views `All`/`Active`/`Scheduled`/`Expired`, search, sort by title and used, bulk activate/deactivate/delete, export, and create.
- **Types**: the store already carries five discounts, two of them Buy X get Y (`Buy one, get the second 10 percent off`, `CODE_BXGY_DISCOUNT_SUMMERBOGO`) that MES cannot even represent — MES only knows amount-off product/order and free shipping as code/automatic.
- **Create/edit**: four types × code/automatic, with percentage or fixed value (and "applies on each item"), applies-to products/collections/variants, minimum purchase amount or quantity, eligibility (all customers, markets, customer segments, specific customers), usage limits (total, once per customer), combinations with product/order/shipping discounts, start/end dates, tags, and for free shipping destination countries plus a maximum shipping rate; Buy X get Y adds customer buys/gets items, quantity and per-order use limit.
- **Detail**: duplicate, more actions, code management (generate, bulk codes, codes list), performance (used, total sales), schedule and timeline (MES already keeps a per-resource audit trail), tags.
- **Read-only cases**: app-owned discounts and expired discounts are visible but not editable.

The pinned `2026-10` Admin API supports all of it — verified by introspecting the connected store: `discountNodes`/`discountNodesCount`/`discountNode`/`codeDiscountNodeByCode`, create/update for code and automatic basic, BXGY, and free shipping, activate/deactivate/delete, code bulk activate/deactivate/delete, redeem-code bulk add with a bulk-creation status, discount tag bulk add/remove, and `shareableUrls`/`totalSales` for performance.

## What Changes

**Read model**
- Replace the four-kind shape with one normalized discount record covering method (code/automatic), type (amount off products, amount off order, Buy X get Y, free shipping), discount class, status, eligibility summary, minimum requirement, combinations, usage (used vs limit, once per customer), schedule, tags, performance (used, total sales), and shareable URLs.
- Add list views (`All`/`Active`/`Scheduled`/`Expired`), search, sort (title, starts, ends, created, updated; "used" sorted within the fetched page because the API exposes no usage sort key), a filtered count, and paging.
- Read one discount in full for every supported type, including its codes (code, usage, created), customer-buys/gets and applies-to items, and app-owned discounts as read-only.
- Add a list export of the current view to CSV/XLSX through the platform export service.

**Write model**
- Create and update all four types for both code and automatic methods with the full input: value (percentage, fixed amount, applies on each item, Buy X get Y quantity/effect), applies-to products/collections/variants, minimum amount or quantity, eligibility (all, markets, customer segments, specific customers), total usage limit, once per customer, combinations, tags, schedule, free-shipping countries and maximum rate.
- Duplicate a discount by reading its normalized draft and creating a copy (code discounts receive a fresh unique code); app-owned discounts cannot be duplicated.
- Activate, deactivate, and delete one discount; bulk activate/deactivate/delete a selection with per-id outcomes, using Shopify's bulk code mutations and per-id calls for automatic discounts; bulk add/remove tags.
- Manage codes on a code discount: list and page them, add codes in bulk with a bulk-creation status lookup, and delete codes.

**Frontend**
- Rebuild the discounts workspace at admin parity: view selector, search, column set, sort, paging, bulk action bar, create, export.
- Replace the single dialog with a type-aware create/edit flow (method, type, value, applies-to picker, eligibility, minimum, usage, combinations, schedule, tags) and a discount detail panel with actions, performance, codes, and MES audit activity.
- Every method, type, status, eligibility, combination, and minimum requirement reads as a localized phrase in English and Vietnamese.

**Out of scope**
- Shopify rollouts, the Promote workflow, saved views, Shopify staff comments (MES shows its audit trail), sales-channel access editing, app-discount authoring, and links to Shopify-only sales reports.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `backend/shoptify-commerce`: expand the discount requirement from four basic kinds to the admin's four types × two methods with eligibility, items, minimums, usage limits, combinations, tags, codes, duplication, bulk actions, list views/counts/sort, detail performance, and read-only app/expired discounts.
- `frontend/shoptify`: expand the discounts workspace from a flat kind-based table and dialog to the admin-parity board, type-aware create/edit flow, and discount detail panel.

## Impact

- **Backend domain**: `backend/src/domain/shoptify/discounts-surface.ts` grows a normalized record, list filters/counts, detail for eight discount variants plus app discounts, the full input mapping per type, duplication, bulk operations, code management, and export; `exports.ts` gains a discounts export; `notify.ts`/audit continue to fire on discount writes.
- **GraphQL**: `ShoptifyDiscount` gains method/type/class, eligibility, minimum, combinations, usage, performance, tags, codes and shareable URLs; new connection/filter/sort enums, inputs for all types, and operations for bulk actions, tags, codes, code bulk creation status, duplicate, and export; access map, change areas, SDL, `contract-diff` counts, and `API_CONTACT_SPECIFICATION.md`.
- **Frontend**: `discounts-panel.tsx` is rebuilt, new `discount-detail.tsx`, `discount-dialogs.tsx`, `discount-view-model.ts` (+ tests), `frontend/src/lib/mes/queries/shoptify.ts`, `messages/en.json`, `messages/vi.json`.
- **Shopify API**: no new scopes — `read_discounts`/`write_discounts` already cover every call; no database migration and no store reconnect.
- **Delivery**: exchange a real discount end to end on `waymelo` (create each type, edit eligibility/items/usage/combinations, duplicate, bulk activate/deactivate/delete, add codes, delete, export) and clean up test records.
