# Proposal

## Why

When something in the system misbehaves — a screen errors, an export comes out
wrong, an action fails — the user hitting it has no in-app way to say so.
Reports travel by chat or word of mouth, so they arrive without the evidence
needed to reproduce them, nobody can see which ones are still open, and the
people who fix the code (and the AI agents that work on this repository) have
no structured, current list of what users are actually hitting. The result is
repeated reports of the same breakage and fixes that start from a half-remembered
description instead of a screenshot.

## What Changes

- **Report an error.** Every signed-in user gets a report form requiring a
  title, where the error occurred, and at least one image of where it happened
  — the same evidence-image upload surface the violation tickets already use.
  A report records its reporter and the time it was filed and starts in the
  `OPEN` state.
- **My reports.** A reporter sees the reports they filed and how each one
  stands — open, being worked on, or fixed — without seeing others' reports.
- **Review history (Tech Lead and Super Admin only).** All reports, newest
  first, paginated with the shared shadcn pagination bar. Each row opens a
  detail dialog carrying the description and the evidence images, and each
  image opens a full preview on click. A report is claimed (moved to
  `IN_PROGRESS`) while someone works on it, and resolved with a second dialog
  that captures the title, what was fixed, and an image of the fixed state —
  after which it stands `FIXED`.
- **MCP server for AI agents (Tech Lead and Super Admin only).** A standalone
  stdio MCP service lets an authenticated agent list open reports, read a
  report's detail and fetch its evidence images, claim a report, and record a
  resolution — the same actions the review history offers, over the protocol
  agents already speak. Ships with documentation a human can follow to install
  and configure it and an agent can read to learn the tool surface.

## Capabilities

### New Capabilities

- `backend/bug-reports`: how an error report is filed by any signed-in user,
  how it moves through its lifecycle states, who may see which reports, and
  how claiming and resolution are recorded.
- `frontend/bug-reports`: the three surfaces — the report form, the
  reporter's own list, and the review history with its detail, image-preview,
  claim, and resolve dialogs.
- `mcp/bug-report-server`: the MCP service that exposes the report workflow
  to AI agents — its tools, its authorization, and its installable,
  documented surface.

### Modified Capabilities

- `backend/persistence`: the bug reports table, its constraints and indexes,
  and deterministic seeding.
- `backend/graphql-api`: the report, list, detail, claim, and resolve
  operations and their authorization.
- `backend/attachment-storage`: the evidence-image ownership and read scope
  rules gain a bug-report owner beside the existing ticket owners.
- `frontend/app-shell`: the shell offers the new app to the roles that may
  open it.
- `core/authorization`: the documented role asymmetries gain bug-report
  review and resolution reserved to `TECH_LEAD` and `SUPER_ADMIN`, with
  reporting open to every signed-in role.

## Impact

- **Backend** — a new table and migration, a domain service beside the
  existing ticket services, resolvers with the six operations, a new
  attachment owner, a `bug-reports` module code with seeded permissions, and
  e2e/domain tests following the ticket patterns.
- **Frontend** — a `/bug-reports` route with the form and the two lists,
  shadcn dialog and pagination composition, an image preview, `en`/`vi`
  messages, and Playwright coverage of filing, isolation, review, and
  resolution.
- **MCP** — a new `mcp/` Bun service, its package manifest, and
  installation/usage documentation under `docs/`.
- **Dependencies** — one new backend-independent dependency for the MCP
  service (`@modelcontextprotocol/sdk`); the app itself reuses the existing
  GraphQL, attachment, table, dialog, and pagination machinery and gains no
  new dependency.
- **Sequencing** — no requirement overlap with the in-flight
  `add-in-app-notification-inbox`, `add-frontend-vietnamese-locale`, or
  `add-playwright-sentry-testing` changes; new surfaces are localized and
  covered like the rest.