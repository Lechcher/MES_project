# Proposal

## Why

The Jobs ticket detail has one history surface — the **Journey of work stages** — but the development seed cannot demonstrate it. Every seeded completion request belongs to its own ticket, all five were authored at the same timestamp, and the generic transition history is stamped five days back for every expanded ticket. A fresh database therefore never shows a journey with more than one stage, and the stage-window rule (which history belongs to which submission) has no seeded example to read, demo, or test. The Playwright journey spec only drives a single milestone on a ticket it creates, so ordering, a rejected stage, a resubmission, and per-stage window grouping are covered only in unit tests.

## What Changes

- Add four deterministic `MULTI_DAY` seed tickets whose journeys cover the shapes a reviewer meets:
  - `T-0151` — an approved stage, a rejected stage with a decision reason and required-fix file, and the pending resubmission.
  - `T-0152` — a fully approved journey, every stage accepted and the final whole-job entry closing the ticket.
  - `T-0153` — an approved stage, then a stage returned and still awaiting rework.
  - `T-0154` — a rejected stage recovered by an approved resubmission, with one stage window left without a progress log so the empty state is visible.
- Give each ticket's state transitions, progress logs, and extension requests submission times that place them in the stage windows they belong to, and derive each ticket's transitions from its entries so the hand-authored history stays consistent.
- Keep these tickets out of the generic seeded transition/progress loops, so the seed does not write a second, contradictory history for them.
- Extend the seed test to assert every demo's shape: entry order and states, distinct submission times, rejection reasons, planned stage count, extension status, and stage-window membership.
- Extend the Playwright spec to open every demo, assert its journey order and state badges, and cover both the pending and recovered stage dialogs.
- Update the seed header comment and the demo-data documentation to count the new tickets and describe the journey examples.

No GraphQL, domain, UI, or migration change: the behavior being exercised already exists.

## Capabilities

### New Capabilities

- (none)

### Modified Capabilities

- `backend/persistence`: adds a requirement that the development seed include four multi-stage work journeys covering a pending resubmission, a fully approved completion, a returned stage awaiting rework, and a recovered journey, with ticket-level history aligned to their stage windows.

## Impact

- `backend/src/db/seed.ts` — four seed tickets, their journey entries, derived transitions, progress logs, extension requests, and attachment rows.
- `backend/src/db/seed.test.ts` — table-driven journey assertions.
- `frontend/tests/tests/jobs/journey-seeded.spec.ts` — seeded journey end-to-end coverage.
- `frontend/tests/pages/jobs/ticket-detail.ts` — ordered journey helpers.
- Documentation that lists seeded demo records, including the `seed.ts` header comment.
- No API, schema, dependency, or production-data change. The seed stays idempotent and development-only.
