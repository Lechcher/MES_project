# Tasks

## 1. Restore the query-root wiring

- [x] 1.1 Move `shoptifyStoreCustomers`, `shoptifyStoreCustomer`, `shoptifyStoreCustomerImportStatus`, and `shoptifyCompany` from `shoptifySurfaceMutation` into `shoptifySurfaceQuery` in `backend/src/graphql/resolvers/shoptify-surfaces.ts`, leaving every customer/company write in the mutation map; verify `cd backend && bun test src/graphql/resolvers/assembly.test.ts` reports 6 pass and 0 fail.
- [x] 1.2 Confirm neither map declares a name owned by the other root and that the whole graphql suite is green; verify `cd backend && bun test src/graphql` has no failing test other than the documented baseline.

## 2. Return complete connection pages

- [x] 2.1 Extend `cursorConnection` so a domain page's `totalCount` is passed through when present, then wrap `listStoreCustomers` in it and keep the board's `totalCount`; verify the new schema-execution test asserts a board page returns `nodes`, `pageInfo`, and `totalCount`.
- [x] 2.2 Use the same helper for `listSegmentMembers` so the segment member connection returns the member `totalCount`; verify the new schema-execution test asserts `nodes`, `pageInfo`, and the reported total.
- [x] 2.3 Add schema-execution tests (test database, stubbed Shopify transport, `executeGraphQL`) for the customer board, one customer profile, import status, one company, and segment members; verify the tests fail before the wiring fix (board error, profile `null`) and pass after it.

## 3. Restore specification validation

- [x] 3.1 Pass the GraphQL specification rules together with the endpoint's extra rules in `backend/src/graphql/index.ts` instead of replacing them; verify `cd backend && bun test src/graphql/graphql.test.ts src/logging/service-logs.test.ts` reports 0 fail.
- [x] 3.2 Add a regression test that a schema-invalid argument is rejected as `VALIDATION_FAILED` before any resolver runs, and confirm it fails when the specification rules are dropped; verify `cd backend && bun test src/graphql/graphql.test.ts` passes.

## 4. Integration and live verification

- [x] 4.1 Restart the backend and call the five operations against the connected dev store; verify the board returns customers with `pageInfo`, the profile returns the customer, import status answers, the company read returns a company, and segment members return `totalCount` with no `INTERNAL` reply.
- [x] 4.2 Re-run the frontend Customers workspace Playwright spec and the full backend and frontend unit suites; verify every assertion passes outside the documented environment baseline (attachment storage, export storage, and the two hook timeouts) with `tsc` and Biome clean.
- [x] 4.3 Run `openspec validate fix-shoptify-customers-graphql-wiring --strict`, `openspec validate --specs`, and `cd backend && bun run contract-diff`; verify each reports success, then refresh the code graph with `graphify update .`.

## Workflow follow-up

- Archive this change after the parent `complete-shoptify-customers-management` review is satisfied; no capability conflict prevents archiving in either order.
- Commit and push to `main` only when the user asks, following `AGENTS_GIT.md`.
