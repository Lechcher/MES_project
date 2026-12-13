# Tasks

## 1. Allocator

- [x] 1.1 Rewrite `nextTaskCode` in `backend/src/domain/tasks.ts`: query the
      month's highest stored code (`taskCode LIKE 'T<YYYYMM>%'`, ordered by
      `length(taskCode) DESC, taskCode DESC`, limit 1, no `deletedAt` filter),
      parse the numeric suffix, and return `max + 1` (starting at `0001` for an
      empty month). Keep the signature and the UTC month prefix unchanged.
      Verify: typecheck clean; the four existing call sites compile untouched.
- [x] 1.2 Add unit tests in `backend/src/domain/tasks.test.ts` (reuse the file's
      `run`/`runCreate`/`db` harness) for the spec's scenarios: consecutive
      creations ascend; a hard-deleted middle gap is not refilled (create three,
      hard-delete the middle row through `db`, create again, assert the new code
      is above every stored code); a hard-deleted top ticket still allows a
      successful creation; a previous month's codes do not affect the current
      month. Verify: `cd backend && bun test` passes.

## 2. Retry on collision

- [x] 2.1 Add a bounded retry helper (compute code → insert → on unique
      violation recompute and retry, max 3 attempts) next to `insertTask`, and
      use it in `createTask`'s per-assignee loop (`tasks.ts`, the
      `taskCode: await nextTaskCode(ctx)` call) and its auto-fork loop, plus
      `duplicateTask` in `backend/src/domain/schedule.ts`.
      Verify: typecheck clean; the multi-assignee fan-out test in
      `tasks.test.ts` still passes (two distinct codes, both `REQ`).
- [x] 2.2 Add a unit test for the race case: pre-insert a row occupying the code
      the next creation would compute, create a ticket, and assert the creation
      succeeds with a different code and no unique-violation error surfaces.
      Verify: `cd backend && bun test` passes.
- [x] 2.3 Leave `reports/schedule.ts`'s single allocation per imported row as
      is, with a short comment recording why a retry is not possible inside the
      import's transaction (design D3). Verify: no behavior change; the import
      path's existing tests still pass.

## 3. Gates

- [x] 3.1 Run the backend unit suite: `cd backend && bun test`. Verify: all
      tests pass, including the new allocator scenarios.
- [x] 3.2 Run `bunx tsc --noEmit` in `backend/` and Biome (`bun run lint`) at
      the repo root. Verify: clean, or only pre-existing diagnostics.
- [x] 3.3 Validate the change: `openspec validate --change fix-next-task-code-sequence`.
      Verify: passes.