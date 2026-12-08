# Tasks

## 1. Fixture teardown

- [x] 1.1 In `frontend/tests/fixtures/data.ts`, make `createTicket`'s teardown
      delete every ticket the create caused: query
      `tasks(filter: { search: <title> }, limit: 100) { nodes { id title } }`
      through the existing `graphql` helper, keep the nodes whose `title`
      equals the recorded title exactly, and `deleteTask` each id (still
      best-effort through `ignoreErrors`). The recorded primary id remains in
      the list so single-ticket cases behave as before.
      Verify: typecheck clean (`cd frontend && bunx tsc --noEmit`).
- [x] 1.2 Record the created title alongside the id (a parallel array or a
      `{ id, title }` entry replacing the `createdTickets: string[]` list) so
      the teardown knows what to search for.
      Verify: typecheck clean.

## 2. Unique titles for explicit callers

- [x] 2.1 Append a per-call unique token to any caller-supplied title in
      `createTicket` (e.g. `E2E-<counter>-<timestamp>`), keep the default
      `E2E ticket ${Date.now()}` unique as it already is, and return the
      suffixed title on the `Ticket`.
      Verify: a quick unit or scripted check that two calls with the same
      override produce different titles.
- [x] 2.2 Update the specs that pass fixed titles to assert against
      `ticket.title` instead of their literal: `frontend/tests/tests/jobs/board.spec.ts`
      ("Board lane placement", "Drag to accept", "Refused drop", "Preview dialog
      smoke"), `frontend/tests/tests/jobs/completion-request.spec.ts`
      ("Milestone completion test", "Full job completion test"),
      `frontend/tests/tests/jobs/journey-dialog.spec.ts` ("Journey dialog flow",
      "Journey empty window"), `frontend/tests/tests/jobs/ticket-lifecycle.spec.ts`
      ("Lifecycle test ticket"), and
      `frontend/tests/tests/planning/work-approval.spec.ts` ("Board legacy
      report"). Verify: grep shows no remaining literal title used as a
      matcher in those files. Done: no spec edit needed — every one of these
      files already matches through the returned `ticket.title` /
      `ticket.id`, so the suffix is transparent to them (grep-verified).

## 3. Verification

- [x] 3.1 Run the leak-sensitive specs: `cd frontend && bunx playwright test
      tests/tests/jobs/board.spec.ts tests/tests/jobs/completion-request.spec.ts
      tests/tests/jobs/journey-dialog.spec.ts
      tests/tests/jobs/ticket-lifecycle.spec.ts
      tests/tests/planning/work-approval.spec.ts --project=chromium`.
      Verify: every test passes except the documented pre-existing failures
      (completion-request ×2, ticket-dates ×2, ticket-lifecycle — dateless
      tickets hidden by the day context).
- [x] 3.2 Prove the leak is closed: read the `REQ` ticket count (and the count
      of rows matching the run's titles) through the app's GraphQL before and
      after one board spec run. Verify: the count returns to its starting
      value after the run.
- [x] 3.3 Run the full jobs suite once to confirm nothing else regressed:
      `cd frontend && bunx playwright test tests/tests/jobs --project=chromium`.
      Verify: 10 pass / 5 fail — exactly the documented pre-existing set.

## 4. Gates

- [x] 4.1 Run Biome (`bun run lint` in `frontend/`) over the changed test
      files. Verify: clean.
- [x] 4.2 Validate the change: `openspec validate --change fix-e2e-ticket-fork-leak`.
      Verify: passes.