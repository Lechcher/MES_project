# Design

## Context

See proposal.md for motivation. Current state, all in `frontend/`:

- `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` (tracked dev value
  `http://telegram-web.localhost:3000/telegram-web` in `.env.example`) is
  inlined at dev-server/build start and read in exactly two client places:
  `src/lib/mes/server.ts` exports it verbatim (path included) for the iframe
  `src` in `src/components/telegram/client-frame.tsx`, and
  `src/lib/telegram/session-bridge.ts` parses it down to the bare origin for
  exact postMessage targeting/validation in both directions.
- `next.config.ts` additionally pins port 3000 in `allowedDevOrigins`
  (`mes.localhost:3000`, `telegram-web.localhost:3000`) and derives the CSP
  `frame-src` from the same env origin.

Constraints that shape the approach (from the audit history and the
`core/telegram-web-client` spec):

- The embedded client's origin MUST stay distinct from the MES origin:
  session material (decrypted auth keys handed over the bridge) must never
  land in storage readable from the MES origin (M6). No same-origin fallback.
- Bridge messages MUST stay bound to one exact origin, never `"*"`
  (N12/N20); an unset origin fails closed.
- Production reaches the client through a separately-hosted origin injected
  as a Docker build arg and routed by Caddy; that path must not change.
- `*.localhost` resolves to loopback in Chromium and Firefox without a
  hosts entry — this is already the documented dev mechanism.

## Goals / Non-Goals

**Goals:**

- The documented dev env value works unchanged on any host-run dev port:
  only the port is adopted from the page at runtime, and only for
  loopback/localhost configurations.
- One resolver is the single authority for the effective origin, used by
  both the iframe `src` and the session bridge, so they cannot drift.
- Dev-server allowances (`allowedDevOrigins`, CSP `frame-src`) stop assuming
  port 3000 in development, without widening production headers.

**Non-Goals:**

- Deriving an origin when none is configured — unset stays fail-closed
  (explicit operator configuration remains the only way the module embeds).
- Same-origin embedding, wildcard postMessage targets, backend/API/schema
  changes, Docker/Caddy changes, or new dependencies.

## Decisions

### Decision 1: Runtime port adoption for loopback configurations only

Add a resolver that takes the configured origin and the current page
location: when the configured hostname is `localhost`/`*.localhost` **and**
the page hostname is in the same family, rebuild the URL with the configured
scheme/host/path but the page's port (the `URL` API drops default ports when
serializing, covering the no-explicit-port case). In every other case —
non-localhost configured host, non-localhost page, SSR/no window, unparsable
configured value — return the configured value exactly as today.

Alternatives considered:

- *Documentation-only fix* (tell operators to edit `.env` to `:3100` and
  restart): rejected. `NEXT_PUBLIC_*` is inlined at startup, so every
  non-3000 dev run would need the same edit-and-restart dance; the next
  operator hits it again.
- *Serve the client same-origin under `/telegram-web`*: rejected — puts the
  client's storage on the MES origin, re-introducing the M6 exposure the
  isolated origin exists to prevent.
- *Auto-derive a loopback origin even when unset*: rejected. Guessing an
  origin silently changes the fail-closed contract; a production deploy
  missing the env value must report the configuration error, not embed from
  a guessed host.

### Decision 2: One shared resolver in the session bridge module

Extend `session-bridge.ts` (already the bridge's origin authority, with an
established test suite) to compute the effective origin, and expose the
full base (origin + configured path) alongside the bare origin so the
existing two contracts are preserved: `client-frame.tsx` consumes the base
for `src`, the bridge consumes the bare origin for postMessage. The resolver
accepts an injectable page location (defaulting to `window.location`) so
unit tests drive it without global stubs, matching the module's existing
pure-function style. `client-frame.tsx` stops importing the raw constant
from `mes/server.ts`; the workspace tests' mock seam moves to the resolver.

### Decision 3: Dev-only allowance widening in `next.config.ts`, production untouched

- `allowedDevOrigins`: derive entries from the environment — the port in
  the configured Telegram origin and `PORT` (default 3000) — for both
  `mes.localhost` and `telegram-web.localhost`, keeping the historical
  `:3000` entries. Verify against the installed Next 16 docs
  (`frontend/AGENTS.md` requires reading `node_modules/next/dist/docs/`)
  whether host patterns are supported; explicit entries are the safe
  fallback. This list is dev-server-only by definition.
- CSP `frame-src`: production keeps exactly today's derived origin. In
  development only, when the configured origin is localhost-family, add the
  host-source for that host on any port (`http://telegram-web.localhost:*`,
  scheme following the configured value). This widens only the browser's
  framing permission in dev; the bridge's exact-origin checks are unaffected
  because they compare against the single runtime-resolved origin.

### Decision 4: Exempt `/telegram-web/*` from the framing denial (found during apply)

The smoke run revealed a second, pre-existing blocker: `headers()` applies
`frame-ancestors 'none'` and `X-Frame-Options: DENY` to every path, including
the vendored client document itself, so browsers refuse to frame it on **any**
host dev port (the container stack is unaffected at the edge because Caddy
sets its own `frame-ancestors` for the Telegram site). Mirror that intent in
`next.config.ts`: a dedicated rule for `/telegram-web/:path*` (with the
catch-all excluding that prefix) replaces `frame-ancestors` with the MES
parent origins — any-port loopback parents in development, the exact
`MES_PUBLIC_ORIGIN` in production when set (otherwise no directive, leaving
the edge/Caddy policy authoritative) — and drops `X-Frame-Options` for that
path only. Every other path keeps the N26 denial byte-for-byte.

### Decision 5: Docs stop presenting :3000 as a requirement

`.env.example` keeps the `:3000` value (the default-port example) but its
comment states the port-adoption rule; `docs/DEVELOPMENT.md` and
`TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md` get matching wording. No values
change for the container stack.

## Risks / Trade-offs

- [Frame/bridge origin drift] → Mitigated by the single resolver (Decision
  2) plus a regression test asserting the iframe `src` origin equals the
  bridge origin for the same inputs.
- [CSP regression in production] → The wildcard-port source is emitted only
  under `isDev` with a localhost-family configured origin; verify the
  production header is byte-identical in behavior (exact origin only) during
  apply via a production build/config read.
- [Browser `*.localhost` resolution differences] → Already the documented
  dev mechanism today; the apply-phase smoke test covers Chromium on a
  custom port, and Firefox is noted as a manual check (the reporter's
  browser).
- [Page reached via a different loopback name (`mes.localhost` vs
  `localhost`)] → Only the port is adopted; the configured hostname is kept,
  so both names resolve to a working distinct origin.
- [Configured value without the `/telegram-web` path in some deployment] →
  Path is preserved from configuration verbatim for the frame base; the
  bridge continues to use the bare origin, as today.

## Migration Plan

No data or API migration. Ship as a normal frontend change; operators need
no `.env` edits (existing `:3000` values keep working on every dev port).
Rollback: revert the frontend commits — behavior returns to today's
verbatim-env handling, which still works on the default port 3000.

## Open Questions

- None blocking. Whether `allowedDevOrigins` accepts wildcard host patterns
  in the installed Next version is an apply-time check against the bundled
  docs; either answer leaves the spec and task breakdown unchanged (explicit
  derived entries are the fallback).
