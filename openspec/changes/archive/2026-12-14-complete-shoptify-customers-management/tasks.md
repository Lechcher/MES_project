# Tasks

## 1. Mirror, scopes, and webhooks

- [x] 1.1 Extend `shoptify_customers` with nullable `display_name`, `locale`, `state`, and `last_order_at`; generate and apply the migration and verify the columns exist on the dev database
- [x] 1.2 Add `displayName`, `locale`, `state`, and `lastOrderAt` to the mirror type, `toCustomer`, and the cross-store list; verify `customers.test.ts` and the GraphQL shape tests pass
- [x] 1.3 Add an upsert that resolves a Shopify customer by email or phone and updates the display name, locale, state, and last-order date without dropping the order-derived aggregates; verify a new unit test covers create-then-update and a name-less payload
- [x] 1.4 Ingest `customers/create` and `customers/update` into the mirror from the webhook bus and invalidate the customers admin cache; verify a subscription test asserts the row changes and an unrelated topic does not
- [x] 1.5 Add store-credit account/transaction, merge, customer-data-erasure, and locale scopes to `REQUIRED_SCOPES`, document them in `docs/DEVELOPMENT.md`, and verify the store health check names each missing scope

## 2. GraphQL contract

- [x] 2.1 Add the customer store-board and profile types, inputs, queries (`shoptifyStoreCustomers`, `shoptifyStoreCustomer`), and connection fields; verify the SDL parses and the schema tests list the new queries
- [x] 2.2 Add the write mutations for details, addresses, consent, tax, store credit, merge, delete, invite, activation URL, erasure, bulk actions, import, import status, and export; verify each appears in the documented-mutation test and the contract-diff count
- [x] 2.3 Add segment additions (member totals through edges, duplicate) and company detail/location/contact mutations; verify the company and segment operations appear in the schema test and access map
- [x] 2.4 Register every new field in the access map under `shoptify.catalog.manage` and in the change areas under `shoptify`; verify the access and change-area tests pass
- [x] 2.5 Add the frontend GraphQL documents and run the document-validation test so every document matches the SDL; verify no unused or unknown field remains
- [x] 2.6 Update `API_CONTACT_SPECIFICATION.md` §6.8 and run `bun run contract-diff`; verify it reports the new operation and type totals

## 3. Live customer board and profile reads

- [x] 3.1 Implement the store customer list with the admin columns, customer query compilation, sort-key mapping, aggregate page sorting, and cursor paging; verify unit tests cover quoting, every filter dimension, and the empty page
- [x] 3.2 Implement `customersCount` with the store's precision marker; verify a test asserts the count is returned for the same filter as the list
- [x] 3.3 Implement the profile read with contact, state, per-channel consent, tax, addresses, store-credit accounts and ledger, statistics, last order, company memberships, tags, notes, and the first orders page; verify a mocked-transport test asserts every selected field group
- [x] 3.4 Surface unknown-store, missing-group, and unknown-customer failures with stable codes; verify tests assert no partial object is returned
- [x] 3.5 Record the page-scoped aggregate sort in the response and document the limit in the API spec; verify the flag is present only for the two aggregate sorts

## 4. Customer writes

- [x] 4.1 Implement create and update for contact details, language, tags, note, and tax-exempt flag with the store's refreshed customer and audit event; verify tests cover success and a field rejection
- [x] 4.2 Implement address create, update, delete, and set-default; verify a test asserts the resulting address list and default marker
- [x] 4.3 Implement email, SMS, and WhatsApp consent reads and writes with the normalized state and opt-in level; verify tests cover each channel and a single-channel rejection
- [x] 4.4 Implement the tax-exemption diff through add/remove and the stored exemption set; verify a test asserts exactly the requested set after add-and-remove
- [x] 4.5 Implement store-credit read, credit, and debit with amount, currency, expiry, note, notify, and an idempotency key; verify tests cover a credit, a debit, and an insufficient-balance rejection
- [x] 4.6 Implement merge with field overrides, delete with `canDelete`, invite, activation URL, and erasure request/cancel; verify tests cover a merge, a protected delete, and that the activation URL is not persisted
- [x] 4.7 Mirror a successful contact write into the aggregated profile and invalidate the store's customer cache; verify a test asserts the mirror name changes and the cache entry is dropped

## 5. Bulk actions, import, and export

- [x] 5.1 Implement add-tags, remove-tags, subscribe-email, unsubscribe-email, and delete for a selected set with a per-customer result; verify a test asserts four successes and one failure
- [x] 5.2 Implement CSV import through a staged bulk `customerCreate` with polling and per-row outcomes; verify tests cover all-valid, mixed, and a bulk-operation failure
- [x] 5.3 Implement export of the current filter or a selection to CSV and XLSX through the export service with the chosen columns and the row cap; verify a test asserts headers, row count, and the cap message
- [x] 5.4 Document import columns, the sample row, and the 10,000-row export cap in the API spec; verify the documented columns match the importer's accepted fields

## 6. Segments and companies

- [x] 6.1 Fix segment members to read `edges { node }`, add `totalCount`, orders, and spend, and compute share against `customersCount`; verify a test asserts the member page and the share
- [x] 6.2 Add segment duplicate and last-edit ordering, and surface a refused edit/delete without changing the list; verify tests cover duplicate and refusal
- [x] 6.3 Add company detail with contacts, locations, orders, and spend; verify a test asserts the detail shape
- [x] 6.4 Add company delete plus location and contact create/update/delete; verify tests assert each write and the non-B2B rejection message

## 7. Frontend: live board

- [x] 7.1 Add the customer store-picker mode (single store or all stores), the default column set, the column picker with device-local persistence, and the total count; verify view-model tests cover defaults and persistence
- [x] 7.2 Build the filter builder and advanced query box, the two aggregate-sort tooltips, and paging; verify view-model tests compile every filter and quote values
- [x] 7.3 Add row selection with bulk tag, subscribe/unsubscribe, and delete confirmations and per-row results; verify view-model tests cover the confirmation copy and the result summary
- [x] 7.4 Add add-customer, import, and export entry points wired to the new mutations; verify a mocked integration test asserts each request and the import result list
- [x] 7.5 Add English and Vietnamese messages for columns, filters, states, and actions; verify every new key exists in both files and renders no raw token

## 8. Frontend: customer profile

- [x] 8.1 Build the profile header, metric cards, contact card with edit dialog, and activity section from the MES audit trail; verify component tests cover values, empty states, and activity rows
- [x] 8.2 Build the address list with add/edit/delete/set-default and field-level errors; verify tests cover the default marker and a kept form after rejection
- [x] 8.3 Build the consent, tax, store-credit, tags, and notes cards with their dialogs; verify tests cover each normalized state and the missing-scope explanation
- [x] 8.4 Build the orders and company sections with links into the order board; verify a test asserts the linked order and the no-orders state
- [x] 8.5 Add the page actions for merge, delete, invite, activation link, and erasure with confirmations and disabled reasons; verify tests cover each confirmation and the protected cases

## 9. Frontend: segments and companies

- [x] 9.1 Rebuild the segment list with share, last-edit date, duplicate, and member totals; verify tests assert the share, duplicate call, and refusal message
- [x] 9.2 Rebuild the segment member list with orders and spend and paging; verify a test asserts the columns and the pager
- [x] 9.3 Rebuild the company list and detail with locations and contacts; verify tests cover create, location add/edit/delete, and contact add/edit/remove
- [x] 9.4 Keep the non-B2B explanation and disable every write; verify a test asserts the gate and the absent actions
- [x] 9.5 Add English and Vietnamese messages for company and segment labels; verify both message files carry every key

## 10. All-stores profiles

- [x] 10.1 Update the aggregated profile list to show display name with email as secondary text and keep the blacklist/high-risk indicators; verify view-model tests cover the fallback when no name exists
- [x] 10.2 Add the aggregated profile detail with cross-store orders from the order board query and the existing flag editor; verify a test asserts orders from two stores and the flag update

## 11. Integration and verification

- [x] 11.1 Run backend `bun test src/domain/shoptify src/graphql` and clear every regression introduced by the change; verify the only remaining failures are the known baseline ones
- [x] 11.2 Run frontend `bun test src/`, `npx tsc --noEmit`, and Biome; verify zero failures and a clean format check
- [x] 11.3 Add and run a Playwright spec for the customers workspace covering the board, a profile edit, store credit, a segment, and the all-stores toggle; verify it passes against the dev servers
- [x] 11.4 Reconnect `waymelo` to grant the new scopes, confirm the health check is clean, and exercise live create/update, address, consent, tax, credit, duplicate segment, and export; verify each result against the admin
- [x] 11.5 Verify the B2B gap explicitly: confirm the dev store redirects `customers/companies` and that the MES companies section explains the limitation with unit-covered writes
- [x] 11.6 Run `openspec validate --specs`, `openspec validate --change complete-shoptify-customers-management --strict`, and `graphify update .`; verify all pass

## Workflow follow-up

- Archive the change after the implementation and live verification are complete.
- Confirm the archived specs contain the new customer, segment, company, and scope requirements.
