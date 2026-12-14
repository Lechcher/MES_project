# Design

## Context

See `proposal.md` — Why. Two concrete current states shape the fix:

- `backend/src/graphql/resolvers/shoptify-surfaces.ts` exports two maps, `shoptifySurfaceQuery` and `shoptifySurfaceMutation`, merged by `resolvers/index.ts`. GraphQL.js leaves a field with no attached resolver to the default property lookup, so a query answered only by the mutation map silently resolves to `null`; on a non-null root field that surfaces as one `INTERNAL` reply with no usable message. The existing guard `resolvers/assembly.test.ts` asserts both directions and currently fails with exactly four names.
- The domain already returns connection-shaped pages (`nodes`, `hasNextPage`, `endCursor`, and sometimes `totalCount`). The resolver layer's `cursorConnection` helper converts them to the contract's `{ nodes, pageInfo }`, which drops `totalCount` — the segment member connection declares it and the UI renders it.

## Goals / Non-Goals

**Goals:**

- Every customer/company read operation is answered by the query root; no customer write leaves the mutation root.
- Customer board and segment member connections return `pageInfo` and the `totalCount` their reads provide.
- The regression class is caught by the normal backend test run, not only by a live report.

**Non-Goals:**

- No change to the GraphQL contract, domain shapes, Shopify queries, database, or frontend.
- No new resolver abstraction or schema-generation step.
- No attempt to make the Playwright suite exercise the real API; it stays fixture-driven.

## Decisions

**Fix the map placement, not the schema.** Moving the four entries into `shoptifySurfaceQuery` restores wiring without touching SDL or resolver bodies. Attaching resolvers dynamically to the mutation root was rejected: it hides the root/type mismatch the assembly test is meant to catch.

**Extend the shared connection helper instead of hand-building two responses.** `cursorConnection` gains an optional `totalCount` pass-through: when the domain page carries the key, the returned connection carries it too. Existing callers whose SDL type has no `totalCount` are unaffected because GraphQL ignores undeclared properties, and the helper keeps one conversion path. A second board-specific helper was rejected as duplicate logic.

**Treat the assembly test as the primary guard, and add execution coverage.** The exact-map assertions stay; the change adds schema-level execution tests (test database plus a stubbed Shopify transport) that request the four operations and assert data plus `pageInfo`/`totalCount`. Relying on the mocked Playwright fixtures was rejected: they satisfy any query shape and cannot detect a null root.

**Append the extra validation rule to the specification rules instead of replacing them.** GraphQL.js uses the caller's rule list verbatim, so passing only the introspection rule disables every specification check. The endpoint passes `[...specifiedRules, ...extraValidationRules(config)]`: specification errors are rejected as before with `VALIDATION_FAILED`, and the production introspection rule keeps applying. A note in the docs was rejected because the failure is silent and already produced two red tests.

**Verify live after unit tests.** The failure only appeared against a real store token, so the completion gate includes a call against the connected dev store for board, profile, import status, company, and segment members.

## Risks / Trade-offs

- [A future operation is added to the wrong map and only the live app notices] → the exact-map assembly test fails on any name that is not declared under the matching root; it is part of the graphql test suite.
- [Passing `totalCount` through `cursorConnection` adds an undeclared property on other connections] → GraphQL ignores undeclared properties; the helper only adds the key when the domain page declares it.
- [Segment member counts start appearing in the UI after previously rendering blank] → intended fix; the count comes from the same store read that already produced the members.
- [Adding specification rules makes some previously accepted documents fail] → that is the contract: a schema-invalid document must be rejected before execution; only documents the schema cannot satisfy are affected.
- [Archiving this fix before the parent Customers change] → the delta targets `backend/graphql-api`, while the parent change's deltas target `backend/shoptify-commerce` and `frontend/shoptify`, so the two archive cleanly in either order.

## Migration Plan

Backend-only deploy; no schema migration, scope, or configuration change. Rollback is a revert of the resolver file and the added tests. Operators do not need to reconnect the store or repair webhooks.
