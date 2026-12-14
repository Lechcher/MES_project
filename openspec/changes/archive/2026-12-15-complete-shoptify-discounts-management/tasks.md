# Tasks

## 1. Read model and list

- [x] 1.1 Extend the discount record with method, type, class, source, eligibility, minimum requirement, combinations, usage, tags, performance, and codes, and read all eight Shopify discount variants plus app-owned discounts; verify a backend test maps one fixture per variant to the normalized fields.
- [x] 1.2 Compose list views and search into the Shopify query, add sort keys, and return the filtered count from `discountNodesCount`; verify tests assert the composed query for All/Active/Scheduled/Expired, a search inside a view, and the count.
- [x] 1.3 Support the Used sort inside the fetched page and expose the flag the interface uses to explain it; verify a test with unsorted input returns the page ordered by used count.
- [x] 1.4 Read one discount in full — value, customer-buys/gets, applies-to items, eligibility, minimum, combinations, tags, schedule, performance, shareable URLs — for every supported type and app-owned discounts; verify fixtures for amount-off-products, amount-off-order, Buy X get Y, free shipping, and one app discount.
- [x] 1.5 Return the MES audit activity for a discount; verify a test writes two audit rows and reads them back in order.
- [x] 1.6 Export the current list view to CSV and XLSX through the platform export service; verify a test asserts the file contents for a filtered view.

## 2. Write model

- [x] 2.1 Add the normalized draft with validation and the eight create/update documents; verify tests cover method × type selection and the required-value/missing-title failures.
- [x] 2.2 Create every type for code and automatic methods with the full input; verify transport tests assert the mutation document and input for each type.
- [x] 2.3 Update a discount by diffing the current record against the draft and sending add/remove for products, collections, variants, customers, segments, and countries; verify a test that removes one product and one segment sends both removals.
- [x] 2.4 Write free-shipping destination countries, maximum shipping rate, and one-time/subscription purchase flags; verify the transport input for an automatic free-shipping update.
- [x] 2.5 Write Buy X get Y customer-buys/gets items, quantities, discounted value, and per-order use limit; verify the transport input for a code Buy X get Y create.
- [x] 2.6 Implement duplicate for eligible discounts with a fresh unique code for code discounts and rejection for app-owned or expired records; verify tests assert the copy input, the code suffix loop, and both rejections.
- [x] 2.7 Guard activate, deactivate, and delete for app-owned and expired discounts and keep auditing every write; verify the rejection paths and one audit row per successful action.

## 3. Discount codes

- [x] 3.1 Page and search a code discount's codes with their code, usage, and creation time, and expose the total code count; verify a fixture test pages two codes and filters by query.
- [x] 3.2 Add codes in bulk and expose the bulk-creation status with done state, counts, and per-code errors; verify tests cover the submitted codes and a completed and a failed creation.
- [x] 3.3 Delete a code from a code discount without deleting the discount; verify the transport mutation and the resulting code list.

## 4. Bulk actions

- [x] 4.1 Partition a selection into code and automatic discounts, call the matching bulk or per-id endpoints, and return per-id outcomes plus any job id; verify a mixed-selection test with one rejected id.
- [x] 4.2 Bulk add and remove tags on a selection; verify the transport request and the returned job.
- [x] 4.3 Expose a bulk status lookup that reports the job state and counts; verify a test with a pending and a completed job.

## 5. GraphQL contract

- [x] 5.1 Extend the SDL with the normalized discount fields and enums, list filter/sort inputs, full create/update inputs, bulk/tag/codes/duplicate/export operations, and read-only metadata; verify the schema test reports the new fields and the SDL compiles.
- [x] 5.2 Wire resolvers, access entries, and change areas for every new operation under the existing discount permission; verify the assembly, access, and change-area tests pass.
- [x] 5.3 Update `API_CONTACT_SPECIFICATION.md` and the `contract-diff` expectations; verify `bun run contract-diff` reports parity.

## 6. Frontend board

- [x] 6.1 Add the discount queries, mutations, and TypeScript types; verify the frontend document test validates every document against the schema.
- [x] 6.2 Rebuild the board with view selector, search, sort, paging, the admin's columns, and row selection; verify component tests plus the Playwright discounts spec.
- [x] 6.3 Add the bulk action bar, per-discount outcomes, and the export action; verify the Playwright spec asserts a bulk action and an export request.
- [x] 6.4 Add the create entry with the four-type picker and disable row actions for app-owned and expired discounts with a visible reason; verify the Playwright spec.

## 7. Frontend create/edit and detail

- [x] 7.1 Build the type-aware create/edit form for value, minimum requirement, usage limits, combinations, schedule, and tags; verify view-model tests map form state to the draft for each type.
- [x] 7.2 Add applies-to and eligibility pickers for products, collections, variants, markets, customer segments, and specific customers, including removing a selection; verify view-model tests cover add and remove.
- [x] 7.3 Build the detail panel with configuration summary, performance, schedule, tags, shareable URLs, allowed actions, and MES audit activity; verify the Playwright spec asserts the summary and one action.
- [x] 7.4 Add the codes section with listing, bulk add, bulk-creation status, and per-code delete; verify the Playwright spec asserts an added and a deleted code.
- [x] 7.5 Wire duplicate to create and open the copy; verify the Playwright spec asserts the new row and unchanged original.

## 8. Messages and labels

- [x] 8.1 Add English and Vietnamese messages for every method, type, class, status, eligibility, combination, minimum requirement, bulk outcome, and error; verify a label test covers both locales and no raw enum token is the primary text.

## 9. Verification

- [x] 9.1 Run the backend discount, graphql, and export suites; verify all pass except the documented environment baseline.
- [x] 9.2 Run the frontend unit suite, `tsc`, Biome, and the Playwright discounts spec; verify all pass.
- [x] 9.3 Drill the feature live on `waymelo` — create each type, edit eligibility/items/usage/combinations, duplicate, bulk activate/deactivate/delete, add and delete a code, export — and remove the test records; verify each step against the store.
- [x] 9.4 Run `openspec validate complete-shoptify-discounts-management --strict`, `openspec validate --specs`, and `graphify update .`; verify each reports success.

## Workflow follow-up

- Archive this change after review and user approval.
- Commit and push to `main` only when the user asks, following `AGENTS_GIT.md`.
