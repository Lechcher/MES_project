# Proposal

## Why

The Telegram multi-account module embeds the vendored Telegram Web client
from the isolated origin configured by `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN`,
whose tracked dev value is `http://telegram-web.localhost:3000/telegram-web`
(`frontend/.env.example`). That value is inlined when the dev server starts,
so whenever the frontend dev server runs on any port other than 3000 — port
3000 occupied by another local process (the reported case: frontend on
`localhost:3100`), a `-p`/`PORT` override, or a proxied dev setup — the
module's iframe still points at `telegram-web.localhost:3000`, nothing is
listening there, and the browser reports "Unable to connect": the module is
unusable in that dev setup even though everything it needs is running. The
dev server's `allowedDevOrigins` and the CSP `frame-src` in
`frontend/next.config.ts` are likewise pinned to port 3000.

## What Changes

- Resolve the **effective** Telegram Web origin at runtime for loopback dev
  configurations: when the configured origin names a `*.localhost` host and
  the MES page itself is served from a localhost-family host, keep the
  configured scheme, host, and path but adopt the page's current port. One
  shared resolver feeds both the iframe `src` (`client-frame.tsx`) and the
  session bridge's exact postMessage target/validation
  (`session-bridge.ts`), so the two can never drift apart. The resolved
  origin is still a single exact origin — no wildcard postMessage target is
  introduced.
- Production and any non-localhost configured origin are used **verbatim,
  unchanged**. An unset origin keeps failing closed exactly as today: the
  module reports the missing configuration and never falls back to embedding
  from the MES origin (the M6/N12/N20 isolation posture is preserved).
- `frontend/next.config.ts`: the development allowances follow the actual
  dev port instead of assuming 3000 — `allowedDevOrigins` gains the
  `telegram-web.localhost` entry for the running port, and the dev CSP
  `frame-src` admits the configured loopback Telegram host on the page's
  port. Production CSP keeps the exact configured origin only.
- Documentation: `frontend/.env.example`, `docs/DEVELOPMENT.md`, and
  `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md` stop presenting port 3000 as a
  requirement; it remains the default-port example value.
- Tests: unit coverage for the resolver (custom port, default port,
  non-localhost unchanged, unset fails closed), bridge/frame regressions,
  and a browser smoke run of the dev server on a non-3000 port proving the
  embedded client loads.

Non-breaking: no API, schema, or production-behavior change; the only
widening is dev-only and loopback-scoped.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `core/telegram-web-client`: the "isolated Telegram Web origin is supplied
  per-environment configuration" requirement gains the dev-port rule — the
  documented host-run dev value works against the dev servers on whatever
  port they actually run, with the port adopted from the page at runtime.
  The fail-closed and exact-origin requirements are unchanged.

## Impact

- Affected code (frontend only): `frontend/src/lib/telegram/session-bridge.ts`
  (origin resolution, shared with the frame), `frontend/src/lib/mes/server.ts`
  (`TELEGRAM_WEB_ORIGIN` export), `frontend/src/components/telegram/client-frame.tsx`
  (iframe `src`), `frontend/next.config.ts` (`allowedDevOrigins`, CSP
  `frame-src`), `frontend/.env.example` (comment wording).
- Affected tests: `frontend/src/lib/telegram/session-bridge.test.ts`,
  telegram workspace/frame component tests, locale/config parity if docs
  examples are asserted.
- Affected docs: `docs/DEVELOPMENT.md` configuration table and
  `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md` origin notes (wording only).
- No backend, GraphQL, database, or dependency changes. The Docker/prod
  path (`TELEGRAM_WEB_ORIGIN` build arg → Caddy host) is untouched because
  production origins are not loopback hosts.
