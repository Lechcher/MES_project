# Design

## Context

The seed (`backend/src/db/seed.ts`) builds its schedule from three sources: the short `taskRows` set, the `EXPANDED_TASKS` list, and generated workflow rows. The expanded path stamps every ticket's transition history at `-5 days 08:00` and derives progress logs for every multi-day ticket with progress, while the five seeded completion requests all carry one timestamp (`-3 days 09:00`) and sit on five different tickets.

The journey surface (`TaskJourney` + `journey-window.ts`) associates ticket-level transitions, progress logs, and requests with a journey entry by stage window: from the previous submission up to this submission, exclusive at the end. Submission time is the completion request's `createdAt`. A seed that reuses the generic loop therefore cannot show a multi-stage journey or distinguish its stage windows. See `proposal.md` for why this matters.

## Goals / Non-Goals

**Goals:**

- Four seeded `MULTI_DAY` tickets demonstrate the journey surface's shapes on a fresh database and on an already-seeded development database: pending resubmission, fully approved, returned awaiting rework, and recovered after rejection.
- The seeded history exercises each stage window with different rows and covers approved, rejected with a required-fix file, pending, approved-then-recovered, and a window with no progress log.
- The backend seed test and a Playwright spec both pin every demo's shape, so the examples cannot silently drift from the UI contract.

**Non-Goals:**

- No change to completion-request rules, stage-window grouping, GraphQL shapes, migrations, or UI code.
- No new general-purpose fixture API; the e2e spec reads the seed, it does not author tickets.
- No production data path; the tickets remain behind the seed's existing development/test guard.

## Decisions

### D1 — A data-driven journey demo set, outside the generic loops

`JOURNEY_DEMO_TICKETS` holds a spec per ticket: identity, assignee/creator, priority/state/progress/planned stages, window, entries, progress logs, extension requests, and attachments. `seedDatabase` loops over it, inserts the ticket and rows, and derives each ticket's state transitions from its entries (creation, acceptance, each submission, each decision). Adding it to `EXPANDED_TASKS` would make the generic loops write a second, contradictory history (all `-5 08:00`) and generic logs at `-4`/`-1`; the standalone loop keeps generated code unchanged and makes the authored timeline explicit.

| Ticket | Story | Entries | Ticket | Progress |
| --- | --- | --- | --- | --- |
| `T-0151` | Press refurbishment, pending resubmission | `APP`, `REJ`, `PEN` milestones | `PEN` | 50% of 4 stages |
| `T-0152` | Cleanroom commissioning complete | `APP` milestone ×2, `APP` whole job | `APP` | 100% of 3 stages |
| `T-0153` | Instrument calibration returned | `APP`, `REJ` milestones | `REJ` | 25% of 4 stages |
| `T-0154` | Packaging line recovered | `REJ`, `APP` milestones | `PEN` | 50% of 2 stages |

`T-0151`, `T-0153`, and `T-0154` use different staff assignees and creators so the demos are spread across the department views; `T-0152` closes through a whole-job entry because approving a milestone leaves the ticket open.

### D2 — Timelines anchored to today, aligned to submissions

Days are offsets from the seed's `today`, so the demos stay meaningful whenever they run. Times are local, as `at()` already builds them. Each entry's submission time is a window boundary; the row created at that instant belongs to the next stage (exclusive end).

The pending demo (`T-0151`, window `-9 … +2`):

| Moment | Offset | Row |
| --- | --- | --- |
| Ticket created (`REQ`) | `-9 08:00` | transition `null → REQ` |
| Accepted | `-8 09:00` | transition `REQ → ACT` |
| Stage 1 progress (20%) | `-8 17:00` | progress log |
| Stage 1 submitted | `-7 16:00` | completion request `APP` + transition `ACT → PEN` |
| Stage 1 approved | `-6 11:00` | transition `PEN → APP` |
| Extension requested | `-5 10:30` | task request `EXTENSION` `PENDING` |
| Stage 2 progress (40%) | `-5 10:00` | progress log |
| Stage 2 submitted | `-5 15:00` | completion request `REJ` + transition `PEN → PEN` |
| Stage 2 rejected | `-4 09:30` | transition `PEN → REJ` + decision reason |
| Stage 3 progress (50%) | `-3 16:00` | progress log |
| Stage 3 submitted | `-2 11:00` | completion request `PEN` + transition `REJ → PEN` |

The other three follow the same rule with their own entries:

- `T-0152` (`-12 … -2`): approved milestones at `-10`/`-7`, whole-job submission at `-3`, decisions the next morning; logs at 30/70/100.
- `T-0153` (`-10 … 0`): approved baseline at `-8`, returned sweep at `-5`, decision `-4 09:30`; an approved extension sits in the second window.
- `T-0154` (`-14 … -4`): returned guarding at `-12`, recovered submission at `-7`, approval `-6 10:00`; the second window deliberately carries no progress log.

No row falls on two windows because each authored timestamp is strictly inside its intended window, except the submission transitions that correctly open the next one.

### D3 — Evidence and required-fix files are real seeded attachments

Each demo's evidence rides with the employee's submission (`TASK_COMPLETION_REQUEST`), and each rejection's required-fix file rides with the decision (`TASK_COMPLETION_DECISION`, the same shape the review mutation writes). Metadata follows the existing attachment seeds, and a tiny PNG is written per key inside the existing optional storage block; an unreachable store leaves the rows without bytes, as the bug-report evidence already does.

### D4 — Seed test asserts the database shape; Playwright asserts the rendered journey

`seed.test.ts` runs a table over all four demos: identity/state/progress/planned count, entry order and scopes, distinct submission times, rejection reasons, expected extension status, decision attachments, and that every transition/log/request timestamp belongs to exactly one window. It also checks the recovered demo's empty progress window.

`frontend/tests/tests/jobs/journey-seeded.spec.ts` logs in as the seeded manager, walks every demo's detail page asserting row order, state badges, progress, and stage-count line, then covers the pending demo's three stage dialogs and the recovered demo's required-fix and empty-log window. It is read-only, so it needs no cleanup. Existing `journey-dialog.spec.ts` keeps its runtime-driven single-milestone tests; the seed spec covers the multi-stage cases those tests cannot cheaply build.

### D5 — Document the count

The seed header changes from 55 to 59 tickets and names the four journey demos so they are discoverable without reading the seed.

## Risks / Trade-offs

- **Seeded tickets show up on the board and calendar** → Intended: four additional tickets among 55, with the pending/returned ones visible in their lanes. No test asserts an exact ticket total.
- **Playwright now depends on the seed's journey tickets** → The e2e suite already requires the seeded demo accounts and catalogue; the fixture database is expected to be seeded. The test fails with a clear not-found symptom if run against an unseeded database.
- **Attachment bytes need object storage** → Mirrors the bug-report seed: rows exist without bytes when the store is down, so the seed stays repeatable; the e2e spec does not click previews.
- **Existing databases only pick up revised demos on a fresh insert** → Idempotent inserts do not overwrite a ticket seeded by an earlier revision; a development database that ran the first revision must delete those four ids (or be recreated) before reseeding. Fresh databases and CI are unaffected.
- **A `PEN` ticket can sit between stages without a pending entry** → `T-0154` demonstrates that documented state after its recovered milestone is approved; the seed test asserts it.

## Migration Plan

1. Apply the code change and run `bun run db:seed` against the development/test database; on a fresh database the new rows insert and repeat runs are no-ops.
2. Verify with the backend seed test and the new Playwright spec.
3. Rollback is not required: removing the rows is a manual development cleanup, and no production path applies.
