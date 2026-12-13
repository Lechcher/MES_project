# Tasks

## 1. Foundation: groups, permissions, scopes

- [x] 1.1 Extend `SHOPTIFY_STORE_GROUPS` with `DISCOUNTS` and `ANALYTICS`, update the store check constraint and migration default, and keep `toStore` ordering; verify the migration applies and the group unit tests cover seven codes.
- [x] 1.2 Add `shoptify.discount.manage` and `shoptify.analytics.view` to `permission-matrix.ts` and an idempotent migration inserting them with technical-role grants; verify a fresh `bun run db:seed` and the migrated development database both expose the codes.
- [x] 1.3 Update `backend/.env.example` and `docs/DEVELOPMENT.md` with the full scope set for drafts, inventory writes, purchase orders, transfers, gift cards, customer writes, and discounts, including plan/approval notes; verify `bun test src/config.test.ts` and that the documented string matches the example file.

## 2. Shopify read/write layer

- [x] 2.1 Add a cached Admin read helper (per store/resource/args, 30-second TTL, capped page size, invalidation by store tag) and wire it to the existing store client; verify with a fake transport that a repeated read hits the cache once and an invalidation forces a refetch.
- [x] 2.2 Add a Shopify error mapper turning `userErrors` and GraphQL errors into `VALIDATION_FAILED` with field paths, plus actionable messages for missing scopes, unsupported plans, and archived or non-group stores; verify unit tests for each class.
- [x] 2.3 Add a write helper that asserts store active + management group, executes the mutation, invalidates the store cache, and appends an audit event; verify tests for refusal, success, and audit contents without credentials.
- [x] 2.4 Invalidate cached reads when a webhook for the store's resource area arrives; verify with a test that a received `discounts/update` forces the next discount read to refetch.

## 3. Orders

- [x] 3.1 Implement draft-order list/read/create/update/complete/delete against the Admin API with field-error mapping; verify with a fake transport covering create+complete, update, delete, and a rejected field.
- [x] 3.2 Implement abandoned-checkout list/detail with totals, currency, line count, abandonment time, and recovery URL, without writing orders; verify tests that reading creates no order.
- [x] 3.3 Show fulfillment tracking and label identifiers and migrate `fulfillmentCreateV2` to `fulfillmentCreate`; verify bulk fulfillment tests still pass and no purchase-label operation exists.
- [x] 3.4 Notify on order created/paid/fulfilled/cancelled and refund webhooks, one item per event; verify handler tests including duplicate delivery.

## 4. Products

- [x] 4.1 Implement collection list/read/create/update/delete and product membership add/remove; verify with fake-transport tests for create, membership change, delete, and refusal outside `CATALOG`.
- [x] 4.2 Implement location listing, per-location inventory levels for a variant, and a quantity adjustment with reason; verify tests that refresh the stored variant quantity and surface Shopify rejections.
- [x] 4.3 Implement purchase-order list/read with origin, destination, currency, status, and line items, and refuse write attempts with a message explaining that Shopify exposes purchase-order writes only in an unstable API version; verify tests for listing, detail, the write limitation, and refusal outside `CATALOG`.
- [x] 4.4 Implement transfer create (draft), set items, ready-to-ship, edit, cancel, and read, sending idempotency keys; verify tests covering the lifecycle and idempotent retry.
- [x] 4.5 Implement gift-card list/read/issue/disable/adjust and transaction listing with plan-capability errors; verify tests for issuance, disable, transactions, and unsupported stores.

## 5. Customers

- [x] 5.1 Implement segment list/read/create/update/delete and member listing; verify tests for creation, update/delete, members, and refusal outside `CUSTOMERS`.
- [x] 5.2 Implement company list/read/create/update with locations and B2B capability detection; verify tests for create with location, non-B2B message, and group refusal.

## 6. Discounts

- [x] 6.1 Implement code, automatic-basic, and free-shipping discount list/read/create/update/activate/deactivate/delete with expiry handling; verify tests for create, window edit, deactivate, delete, and read-only expired discounts.
- [x] 6.2 Notify on `discounts/create|update|delete` with dedup; verify handler tests for one notification per event and archived-store silence.

## 7. Notifications

- [x] 7.1 Extend `NOTIFICATION_TEMPLATES`, recreate the table's check constraint in the migration, and add inbox messages in both locales; verify the template-coverage test and locale parity.
- [x] 7.2 Resolve recipients by permission code (`shoptify.order.view`, `shoptify.catalog.manage`, `shoptify.customer.manage`, `shoptify.discount.manage`); verify each event reaches exactly the holders and nobody without the code.
- [x] 7.3 Register the new webhook topics (orders paid/fulfilled/cancelled, checkouts, customers, discounts, gift cards, collections, draft orders) and type them on the bus; verify `registerStoreWebhooks` covers the full topic list and unknown topics stay ignored.
- [x] 7.4 Ensure notification writes reuse webhook dedup and skip archived stores; verify retried deliveries produce one inbox item and archived stores produce none.

## 8. Analytics

- [x] 8.1 Add `shoptify_order_line_items`, `shoptify_order_discounts`, and `shoptify_abandoned_checkouts` tables in the migration; verify the migration applies and schema tests cover the new tables.
- [x] 8.2 Ingest order line items and applied discount codes idempotently from order webhooks; verify re-delivery does not duplicate rows and totals stay consistent.
- [x] 8.3 Ingest abandoned checkout summaries from checkout webhooks and prune rows older than 90 days; verify upsert, dedup, and pruning tests.
- [x] 8.4 Add an explicit "backfill recent orders" action that re-reads up to 60 days of orders through the Admin API and upserts line items and discounts; verify it is bounded, audited, and idempotent.
- [x] 8.5 Implement the dashboard aggregation (revenue, orders by status, AOV, top products, customer growth, discount usage, inventory risk, abandoned value) in SQL; verify each metric with seeded fixtures.
- [x] 8.6 Scope every dashboard query to active stores managing `ANALYTICS` and return an explicit empty reason when none do; verify with mixed-group stores.

## 9. GraphQL and contract

- [x] 9.1 Add all new types, inputs, queries, and mutations to the schema, access map, and change areas, and register them in `schema.test.ts`; verify the schema builds and every operation has a permission policy.
- [x] 9.2 Wire resolvers to the domain helpers and cover authorization, group refusal, field-error propagation, and audit; verify resolver tests for a permitted and a forbidden caller.
- [x] 9.3 Update `backend/contract-diff.ts` and `API_CONTACT_SPECIFICATION.md` §6.7 with the new operations, cursor page info, and the label/Growth limitations; verify `bun run contract-diff` reports no drift.
- [x] 9.4 Add the frontend GraphQL documents for every new surface and confirm they match the SDL; verify the document/registry tests pass.

## 10. Frontend

- [x] 10.1 Add the two-level shoptify navigation (Orders, Products, Customers, Discounts, Analytics, Finance, Automation, Stores) and all en/vi labels; verify locale parity and that restricted roles still see no entry.
- [x] 10.2 Build the orders workspace sections (board, drafts, abandoned checkouts) with draft forms, recovery links, and tracking/label display; verify component and e2e coverage for draft creation and checkout opening.
- [x] 10.3 Build the products workspace sections (collections, inventory, purchase orders, transfers, gift cards) with write forms and inline field errors; verify e2e coverage for collection creation, inventory adjustment, and gift-card issuance.
- [x] 10.4 Build the customers segments and companies sections with CRUD dialogs and the non-B2B state; verify e2e coverage for segment creation and company creation.
- [x] 10.5 Build the discounts workspace with the type-specific form, activate/deactivate, delete, and expired read-only state; verify e2e coverage for create, edit, and expired rendering.
- [x] 10.6 Build the analytics dashboard with store/period selectors, metric cards, and the tables; verify live refresh and the missing-group empty state with component and e2e tests.

## 11. Integration verification

- [x] 11.1 Run the focused backend suites (`src/domain/shoptify`, `src/graphql/resolvers/shoptify.test.ts`, `src/graphql/schema.test.ts`, `src/config.test.ts`, notification tests) and the filtered typecheck; confirm no new failures outside the known baseline.
- [x] 11.2 Run the full frontend unit suite and the shoptify e2e project; confirm both pass and Biome is clean in backend and frontend.
- [x] 11.3 Validate the change with `openspec validate "add-shoptify-commerce-management" --strict`, run `graphify update .`, and verify `git diff --check` is clean.

## 12. Product CRUD (scope correction)

- [x] 12.1 Add Shopify-first create, update, and delete product operations that mirror the accepted result into the local catalog.
- [x] 12.2 Expose the three operations in the GraphQL contract, access map, change areas, documentation, and frontend documents.
- [x] 12.3 Add Add/Edit/Delete product controls to the catalog board and an always-visible commerce section navigation.
- [x] 12.4 Cover the writes with domain tests (create, update preserving variants, delete, field error) and validate the change.
- [x] 12.5 Remove the per-store group editor and group gating from the product: all stores manage all domains (migration `0021`), the `shoptifySetStoreGroups` operation is gone, and the stores overview shows only connection state and lifecycle actions.
- [x] 12.6 Replace raw identifiers with human labels: store/location/variant selectors resolve names, automation triggers/actions/conditions/templates read as phrases, statuses are localized, audit rows humanize action and resource type, and raw resource IDs are no longer printed in the audit tables.

## 13. Store console (scope correction)

- [x] 13.1 Record the shop profile on connect: both the OAuth and the offline-token path read `shop { name currencyCode ianaTimezone shopAddress.countryCodeV2 primaryDomain contactEmail plan.displayName }` and `currentAppInstallation.accessScopes` before persisting, so a store is never stored with its domain as its name or `USD` as a VND shop's currency (migration `0022`).
- [x] 13.2 Make webhook registration idempotent: list what Shopify holds, create only the missing topics on the current callback URL, delete subscriptions left on a previous callback host or registered twice, and store the inspection on the store row.
- [x] 13.3 Stop registering `gift_cards/*`: Shopify exposes no `WebhookSubscriptionTopic` for gift cards at `2026-10`, so those two topics failed silently on every connect. The module still accepts a delivery if an app sends one.
- [x] 13.4 Add the store administration domain (`store-admin.ts`): live profile read/refresh with audit, connection health (token, granted and missing scopes, registered and missing topics, stale and duplicate subscriptions), and webhook repair that reports per-topic failures.
- [x] 13.5 Expose the surface: `shoptifyStoreHealth` query, `shoptifyRefreshStore` and `shoptifyRepairStoreWebhooks` mutations under `shoptify.store.manage`, plus the store profile and webhook summary on `ShoptifyStore`; update the access map, change areas, `API_CONTACT_SPECIFICATION.md` §6.7, and the contract-diff lists.
- [x] 13.6 Build the store overview and detail view: name with domain, currency, timezone, webhook state, last sync, and a detail dialog with the profile, a live connection check, refresh, repair, and sync-orders actions. Fix the connect dialog copy that still promised per-store feature groups.
- [x] 13.7 Cover the work with tests: profile persistence on connect and OAuth, idempotent registration, stale/duplicate detection, repair reporting, health persistence, the webhook-state helper, and both locales' detail copy; refresh the OAuth route and store-connect fixtures for the profile read.

## Workflow follow-up

- Archive the change after review and confirm both capability specs reflect the delta.
- Plan the deferred Growth change (attribution, campaigns) separately.
