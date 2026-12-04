# Design

## Context

See `proposal.md` for motivation. The change adds a fourth audience-spanning app
(besides jobs, planning, performance) to a shell that already registers apps
through `frontend/src/lib/mes/navigation.ts`, persists records through Drizzle
(`backend/src/db/schema.ts`), enforces module permissions through the seeded
RBAC matrix, and stores evidence files through the polymorphic
`attachments` table (`owner_type`/`owner_id` are plain text, so a new owner
kind needs no migration) served by `backend/src/files/attachments.ts`.

Two established patterns constrain the shape:

- Violation tickets are the closest precedent: a lifecycle on a text state
  column, a domain service beside `backend/src/domain/violations.ts`,
  resolvers, module permission codes, deterministic seeding, and an
  `AttachmentPreview` (`frontend/src/components/shared/attachment-preview.tsx`)
  that already opens an image full-size in a dialog on click.
- The files route authorizes an upload against the owner's read scope and
  therefore requires the owner row to exist first.

## Goals / Non-Goals

**Goals:**

- A report can never exist without its evidence — the server, not only the
  form, refuses an evidence-less filing.
- One lifecycle (`OPEN` → `IN_PROGRESS` → `FIXED`) shared verbatim by the app
  and the MCP service, with the same permission checks on both paths.
- Reviewers' actions (claim, resolve) stay single-step and reversible only by
  re-filing; resolution is immutable once recorded.
- No new app dependency: the MCP service is the only new package.

**Non-Goals:**

- Notifications (inbox items, Telegram) on report events — a later change can
  wire `notify()` the way violation tickets do.
- Editing or deleting a filed report; correcting a report means filing a new
  one.
- Agent-filed reports: the MCP surface is read + claim + resolve, matching
  "nhận lỗi và sửa lỗi"; filing stays human.
- A distinguishable claim holder UI beyond the state label.

## Decisions

### 1. A new app module `bug-reports`, not tabs inside an existing app

The module gets a `bug-reports` code in `MES_MODULE_CODES`, an entry in
`MES_APPS` (`/bug-reports`, label "Bug Reports" / "Báo cáo lỗi"), a row in
`MES_APP_ACCESS` granting every role a `PERSONAL`-style app entry (report +
own list) while the review history inside is permission-gated, and the route
under `frontend/src/app/(app)/bug-reports/`.

- **Alternative: a tab inside Settings.** Rejected — every signed-in role
  uses reports, not just account managers, and Settings is account-scoped.
- **Alternative: a tab inside Performance.** Rejected — reports are
  operational and cross-role; Performance is an audit surface.

### 2. One `bugReports` table; resolution lives as columns

`id`, `reporter_id` (FK user), `title`, `location`, `state`
(`OPEN`/`IN_PROGRESS`/`FIXED`, check-constrained text like the ticket-state
codes), `claimed_by`/`claimed_at`, `fixed_title`, `fixed_content`,
`resolved_by`, `resolved_at`, `created_at`. Indexes: `(created_at DESC)` for
the newest-first listing and `(reporter_id, created_at DESC)` for own history.

- **Alternative: a separate `bugReportResolutions` table.** Rejected — the
  spec fixes resolution as a single immutable record; a second table buys
  history the requirements exclude and weakens the immutability invariant.
- **Alternative: a draft state for image-less reports.** Rejected — see
  decision 4.

### 3. Six GraphQL operations, violation/inbox naming style

`fileBugReport`, `myBugReports`, `bugReports` (reviewer list, connection),
`bugReport` (detail), `claimBugReport`, `resolveBugReport`.

- Reads are scoped in the domain service (own vs all), a foreign id returns
  the neutral not-found, and reviewer-only operations return `FORBIDDEN`.
- `claimBugReport`/`resolveBugReport` report `STATE_TRANSITION_INVALID`
  from the same state-machine helper shape the ticket transitions use.
- The API contract document gains a section beside the violation-ticket and
  inbox sections.

### 4. Evidence: pending-slot uploads adopted by the mutation

The client uploads its images to `POST /api/v1/files` naming its **own
pending-upload slot** (owner type `PENDING`, owner id = the caller), receives
the attachment ids, and passes them to `fileBugReport` /
`resolveBugReport`, which **re-own** the named rows to the report
(`owner_type = 'BUG_REPORT'`). A filing or resolution naming no attachment,
or one the caller did not upload, or one already owned, is refused and stores
nothing.

Why this over the alternatives:

- **Violation-style draft-then-attach** (create the report, then upload to
  it): lets an image-less report exist whenever an upload fails or is
  abandoned — the user's "phải có hình ảnh" is a rule, not a form hint, so
  the server must hold it.
- **Inline base64 files in the mutation**: no precedent in this API, and
  screenshots through JSON bloat the request and the logs.

Costs accepted: a new owner form on the files route (one branch in the
existing owner resolution), adoption logic in the two mutations, and
un-adopted pending uploads that linger until a retention sweep (see Risks).

### 5. Authorization: three review codes beside the create code

`bug-reports.report.create` seeded for every role; `bug-reports.review.read`,
`.review.claim`, `.review.resolve` seeded for `TECH_LEAD` and `SUPER_ADMIN`
only, all adjustable in the RBAC matrix, all enforced server-side in the
domain service exactly as the violation-ticket codes are.

### 6. MCP service: standalone `mcp/` Bun process, stdio, bearer-authenticated

A new top-level `mcp/` package (`@modelcontextprotocol/sdk` is the one new
dependency in this change) exposing five tools — `list_open_bug_reports`,
`get_bug_report`, `get_bug_report_image` (base64), `claim_bug_report`,
`resolve_bug_report` — over stdio, talking to the backend's GraphQL endpoint
and files route over HTTP with a per-agent bearer credential. The service
holds no authority of its own: every tool is a call against the same
permission-checked API, so an MCP principal without review permissions is
refused by the API, not by the wrapper.

- **Alternative: mount MCP inside the backend.** Rejected — couples agent
  traffic to the API server's lifecycle and scaling; a separate process can
  be restarted, versioned, and run per agent machine.
- **Alternative: direct database access from the MCP server.** Rejected —
  bypasses the authorization matrix the spec makes authoritative.

### 7. UI: reuse the shared primitives

The report form mirrors the violation form (required inputs + the pending-slot
upload). The review history uses `ui/pagination.tsx` through
`shared/pagination-bar.tsx` and the shared responsive table; the detail and
resolve dialogs are `ui/dialog`; images render through the existing
`AttachmentPreview`, whose click-to-full-size behavior is exactly the
requested preview. State badges use text labels, not color alone. All strings
are localized `en`/`vi` beside the existing modules' messages.

## Risks / Trade-offs

- **Un-adopted pending uploads accumulate** (a user picks images, abandons
  the form) → the sweep task deletes `PENDING` attachments older than a
  bounded window alongside the stored object; until it exists, growth is
  bounded by the upload size ceiling and dev-scale volumes.
- **A long-lived bearer token in an agent's MCP config** → documentation
  mandates a dedicated least-privilege agent account, environment-based
  configuration (never committed), and rotation; the token grants only what
  the RBAC matrix grants that account.
- **Evidence abuse (huge or many screenshots)** → the existing per-file size
  ceiling and format validation apply unchanged; the form bounds the count
  of evidence images per report.
- **Claim collisions** (two reviewers claim at once) → `claimBugReport` is a
  conditional transition on `state = 'OPEN'`; the loser gets
  `STATE_TRANSITION_INVALID` and a refreshed row, like the ticket
  transitions' optimistic concurrency.
- **Module grows past these three surfaces** (report comments, assignment)
  → the capability boundaries (`backend/bug-reports`, `frontend/bug-reports`,
  `mcp/bug-report-server`) each own one seam so additions extend a spec
  rather than rewrite it.

## Migration Plan

1. **Migration** `backend/drizzle/0010_bug_reports.sql` (next number after
   the inbox's `0009`): create `bug_reports`, its check constraint, FKs, and
   the two indexes; schema.ts updated as source of truth.
2. **Seed**: module code + the four permission codes + role grants; a small
   deterministic report set covering all three states with evidence images,
   following the violation seeding pattern.
3. **Deploy**: backend and frontend together (the shell entry is inert
   without the operations); the MCP service ships in the same commit but runs
   independently — nothing in the app depends on it being up.
4. **Rollback**: drop the table and remove the module code/grants; the shell
   entry and routes disappear with the frontend build. No data other
   subsystems depend on.

## Open Questions

- Should a reviewer be able to **un-claim** (return `IN_PROGRESS` to `OPEN`)?
  Not required by the four parts; deferred — adding it later is a spec-level
  addition to `backend/bug-reports`, not a redesign.
- Should the reporter be **notified** when their report is resolved? Deferred
  with the notifications non-goal; the event sites are the natural hook.
- **HTTP/SSE transport** for the MCP server (remote agents) — deferred; the
  tool surface is transport-agnostic, so adding a second transport is
  additive.