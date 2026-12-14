# Proposal

## Why

The Customers workspace is unusable on a connected store: opening `shoptify/customers` returns `Internal server error` (observed live on `waymelo` as ref `479c62c5-de62-4da1-96a2-60791ea299a3`). Four read operations of the just-completed Customers change (`shoptifyStoreCustomers`, `shoptifyStoreCustomer`, `shoptifyStoreCustomerImportStatus`, `shoptifyCompany`) were registered under the mutation root instead of the query root, so the non-null board query resolves to `null` and the other three silently answer `null`. A second defect hides the segment member count, and the existing resolver-assembly guard test already fails but was not part of the verification run.

While verifying the fix, the endpoint was found to pass only its own extra validation rule to GraphQL validation, which replaces the specification's rule set: unknown fields, unknown arguments, and other document errors reach execution instead of being rejected as `VALIDATION_FAILED` with the operation name. Two committed tests already fail on this, so the repair belongs with the same contract.

## What Changes

- Register the four misplaced customer/company read operations on the query root, and keep every customer write on the mutation root.
- Return the customer board as the contract's connection shape — `nodes` plus `pageInfo` — while still returning `totalCount` for the unfiltered board.
- Preserve the segment member connection's `totalCount`, which the domain already reads and the UI already displays, instead of dropping it when wrapping the page.
- Apply the GraphQL specification's validation rules together with the endpoint's own extra rules, so unknown fields and arguments are rejected as `VALIDATION_FAILED` before any resolver runs while the production introspection rule still applies.
- Make the resolver-root invariant enforceable and actually run it: the assembly guard test must cover every declared query and mutation field, and the customer reads must be exercised against the real schema rather than only mocked GraphQL fixtures.
- Add a live smoke check of the four operations against a connected store before the change is called done.
- No API shape change, no schema or database migration, no frontend change: the frontend already queries these fields and expects `pageInfo`/`totalCount`.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `backend/graphql-api`: require that every operation declared in the contract is executed from the root type that declares it, that a declared connection returns its `pageInfo`, that declared nullable aggregates the read provides (such as `totalCount`) are populated rather than dropped, and that the specification's validation rules run alongside the endpoint's own rules.

## Impact

- `backend/src/graphql/resolvers/shoptify-surfaces.ts`: move the four read entries into `shoptifySurfaceQuery`; wrap `listStoreCustomers` and `listSegmentMembers` pages in the connection shape without losing `totalCount`.
- `backend/src/graphql/index.ts`: combine the specification's validation rules with the endpoint's extra rules instead of replacing them.
- `backend/src/graphql/resolvers/assembly.test.ts`: keep the query/mutation exact-map assertions as the regression guard; ensure the graphql test run includes it.
- New backend execution tests that run the four operations end to end against the real schema, plus a segment-member `pageInfo`/`totalCount` assertion and a schema-invalid argument test that fails when the specification rules are dropped.
- Verification against the connected dev store `waymelo` (board, one profile, import status, one company, segment members) and a Playwright pass of the Customers workspace.
- No new dependency, migration, scope, or environment variable.
- Relationship to in-flight work: this repairs behavior promised by `complete-shoptify-customers-management`, which is complete but not yet archived. This change does not modify that change's requirements; it makes the implementation satisfy them before archive.
