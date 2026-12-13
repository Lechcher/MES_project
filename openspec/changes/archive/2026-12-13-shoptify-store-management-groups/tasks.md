# Tasks

## 1. Data model

- [x] 1.1 Add `managedGroups` (`managed_groups text[]`) to `shoptifyStores` with the all-groups default, the five-code enum constant, and a check constraint; run `bun run db:generate`, review the generated SQL, run `bun run db:migrate`, and verify the existing development store reads all five groups.
- [x] 1.2 Include `managedGroups` in the store shape mapper and GraphQL field so every store payload carries the codes; verify with a mapping unit test and a resolver test asserting the array and its stable order.

## 2. Store lifecycle domain

- [x] 2.1 Add shared helpers that build the "active store managing group X" predicate and assert one store's membership for writes; verify with unit tests covering active, archived, and missing-group stores.
- [x] 2.2 Default every new connection to all five groups in both connect paths and keep the set on re-connect; verify with tests that connect a store through a manual token and through the OAuth callback and assert five groups.
- [x] 2.3 Implement `setStoreGroups` with non-empty/known/duplicate validation and a `shoptify.store.groups.update` audit event carrying previous and next groups; verify with tests for success, empty set, unknown code, and the audited diff.
- [x] 2.4 Implement `restoreStore` that decrypts the stored token, probes the shop, activates only on success, and audits `shoptify.store.restore`; verify with tests for success and for a rejected token (store stays archived, actionable error).
- [x] 2.5 Implement `deleteStore` with exact shop-domain confirmation, dependent-row counts, session cleanup, best-effort webhook unregistration with a non-blocking failure flag, cascade delete, orphan customer pruning, and a `shoptify.store.delete` audit event; verify with tests for confirmation mismatch, full cascade, cleanup failure, orphan pruning, and audit content without credentials.

## 3. Group-scoped commerce reads

- [x] 3.1 Apply the ORDERS predicate to `listOrders`, `getOrder`, `updateOrderFlags`, `bulkFulfill`, and order exports; verify with tests that a store without ORDERS is absent from lists, resolves `null` by id, and is refused for flag writes, fulfillment, and exports.
- [x] 3.2 Apply the CATALOG predicate to `listProducts`, `variantsByMasterSku`, `updateVariant`, and product exports; verify with tests for listing exclusion, refused variant update/sync, and master-SKU groups that span allowed and disallowed stores.
- [x] 3.3 Restrict customer aggregates and listing to orders from CUSTOMERS stores and keep flags on the profile; verify with tests where one of two stores is excluded from order count and total spend and a profile with no contributing order is not listed.
- [x] 3.4 Apply the FINANCE predicate to `listPayouts`, `financeSummary`, `setOrderExpenses`, `recordPayout`, and order `netProfit`; verify with tests that a non-FINANCE store's payouts are hidden, costs are refused, and `netProfit` resolves `null`.
- [x] 3.5 Apply the AUTOMATION predicate to store-scoped rule listing, saving, and evaluation while leaving global rules intact; verify with tests that a disabled-group store's rules are hidden, cannot be saved or deleted, and do not fire on ingested orders.
- [x] 3.6 Keep webhook ingestion group-independent and prove history returns when a group is re-added; verify with a test that ingests orders while ORDERS is absent and lists the full history after it is restored.

## 4. GraphQL API and contract

- [x] 4.1 Extend the schema with `ShoptifyStoreGroup`, `ShoptifyStore.managedGroups`, `shoptifySetStoreGroups`, `shoptifyRestoreStore`, `shoptifyDeleteStore`, and their input/result types; verify the schema builds and `backend/src/graphql/schema.test.ts` lists the new operations.
- [x] 4.2 Wire resolvers with the existing `shoptify.store.manage` permission and register the new mutations in `access.ts`, `change-areas.ts`, and the resolvers' tests; verify forbidden callers are denied, audit events are written, and live-refresh areas are correct.
- [x] 4.3 Update `backend/contract-diff.ts` operation/type lists and `API_CONTACT_SPECIFICATION.md` §6.7 (queries/mutations rows, enum, inputs, response notes); verify `cd backend && bun run contract-diff` reports no drift.

## 5. Frontend store management

- [x] 5.1 Add the new GraphQL documents and types (`managedGroups`, set-groups, restore, delete) to `frontend/src/lib/mes/queries/shoptify.ts`; verify the query registry test passes and the documents match the schema.
- [x] 5.2 Rebuild `stores-panel.tsx` as a lifecycle surface: add-store dialog with OAuth and manual-token methods, active table with group chips and row actions, archived section, group editor dialog with save disabled on an empty set, and delete dialog gated on the exact shop domain; verify with component tests for each dialog state.
- [x] 5.3 Add the shared group-aware store selector and section empty state, and use them in orders, catalog, customers, finance, and automation; verify component tests that each selector excludes non-group stores and each empty state names the missing group.
- [x] 5.4 Add the en and vi message keys for groups, dialogs, actions, confirmations, and empty states; verify `bun test src/lib/mes/i18n/locale-parity.test.ts` passes with identical key sets.
- [x] 5.5 Extend the shoptify e2e specs to cover add store, edit groups, archive/restore, group-filtered board, and delete confirmation; verify `bunx playwright test tests/tests/shoptify --project=chromium` passes.

## 6. Configuration and documentation

- [x] 6.1 Set `SHOPIFY_SCOPES` in `backend/.env.example` to `read_orders,read_all_orders,write_products,read_inventory,write_merchant_managed_fulfillment_orders,read_locations,read_customers,read_shopify_payments_payouts,read_shopify_payments_accounts` with a comment mapping each scope to its management group and the approval notes; verify `bun test src/config.test.ts` passes and the file contains no real credential.
- [x] 6.2 Align `docs/DEVELOPMENT.md` with the same scope list, document management groups and the archive/delete lifecycle, and note that the list must stay a subset of the app version's declared scopes; verify the documented scope string matches `.env.example`.

## 7. Integration verification

- [x] 7.1 Run the focused backend suites (`bun test src/domain/shoptify src/graphql/resolvers/shoptify.test.ts src/graphql/schema.test.ts src/config.test.ts`) and confirm no new failures outside the known baseline.
- [x] 7.2 Run the frontend unit suite and the shoptify e2e project; confirm both pass and `bun run lint` is clean in backend and frontend.
- [x] 7.3 Validate the change with `openspec validate "shoptify-store-management-groups" --strict`, run `graphify update .`, and verify `git diff --check` is clean.

## Workflow follow-up

- Archive the change after review and confirm the main specs reflect the delta.
- Re-verify the archived change and the two synced capability specs.
