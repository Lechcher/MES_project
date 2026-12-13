# Design

## Context

See proposal.md — Why. The enforcement (fail closed when the origin is absent)
is already implemented in `frontend/src/components/telegram/client-frame.tsx`
and specified by the security remediation; what is missing is the
configuration and the serving side. Constraints that shape the approach:

- `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` is read server-side in
  `frontend/src/lib/mes/server.ts` and inlined into the client at build time,
  so it must arrive as an image build argument — a runtime environment value
  cannot reach it.
- The vendored telegram-tt build is already committed under
  `frontend/public/telegram-web/` and served by the web client at
  `/telegram-web/`; relocating it would churn a large tracked artifact.
- The MES site's policy already sets `X-Frame-Options: DENY` and
  `frame-ancestors 'none'`; the Telegram Web origin's responses must instead
  permit the MES origin, which requires a separate policy scope.
- `next.config.ts` already carries `allowedDevOrigins: ["mes.localhost:3000"]`,
  establishing the `*.localhost` second-origin pattern for host development.

## Goals / Non-Goals

**Goals:**

- A host developer can enable the module by copying the tracked example, with
  no undocumented variable.
- The container stack serves the vendored client on the configured isolated
  origin, on both the Compose and the pod bring-up paths, from the tracked
  example values alone.
- The proxy's frame policy names exactly the configured origin in both
  directions (MES site `frame-src`, Telegram Web site `frame-ancestors`).

**Non-Goals:**

- No change to the module's fail-closed behavior or to the session bridge.
- No relocation or re-vendoring of the telegram-tt build; no second image or
  static-file service.
- No backend, GraphQL, authorization, or database changes.
- No fix for the pod path's missing Sentry build arguments (pre-existing, out
  of scope).

## Decisions

### Serve the isolated origin from the existing web client, through the proxy

The reverse proxy gains a site for the Telegram Web host that rewrites each
request onto the frontend's `/telegram-web` path and proxies to the same
upstream. The vendored build stays where it is; the second origin is a routing
concern, not a new artifact.

Alternatives considered: a dedicated static container serving a copy of the
vendored tree (rejected — duplicates a large build artifact into a second
image and drifts from the frontend's copy); a second port on the same host
(rejected — cookies ignore ports, so the MES session cookie would be sent to
the Telegram origin, weakening the very isolation the isolation work bought).

### A subdomain host, not a shared host

`TELEGRAM_WEB_HOST` names a distinct host (default `telegram-web.mes.local`).
Host-only cookies for the MES host are not sent to it, and its localStorage is
a separate origin store — the properties the cross-origin embedding relies on.
The cost is one DNS/hosts entry, documented in the runbook.

### Two paired variables, documented as a pair

`TELEGRAM_WEB_ORIGIN` (full origin: consumed by the frontend build and the
`frame-src` policy) and `TELEGRAM_WEB_HOST` (host only: consumed by the
proxy's site address). The proxy cannot derive a host from an origin and
Compose cannot compose the two, so both are tracked with agreeing defaults and
a comment that they must name the same host. Deriving one from the other in
`pod-up.sh` only would leave the Compose path with a second convention.

### The frontend build argument stays empty by default

Compose and the pod script pass `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` through
only as configured (`${TELEGRAM_WEB_ORIGIN:-}`). An operator who has not
configured Telegram keeps the fail-closed module error rather than a frame
that points at a host that does not resolve — a configuration error is more
actionable than a browser DNS error.

### Host development uses `telegram-web.localhost:3000`

The dev value is `http://telegram-web.localhost:3000/telegram-web`: the dev
server already serves the vendored build, `*.localhost` resolves to loopback in
Chromium and Firefox without a hosts entry, and the host differs from
`localhost:3000`, so the MES session cookie and localStorage stay on the MES
side. `telegram-web.localhost:3000` joins `allowedDevOrigins` for the same
reason `mes.localhost:3000` is already there. Host development has no proxy,
hence no CSP, so framing is unconstrained there.

### Frame policy on the Telegram Web site

The new site emits `Content-Security-Policy: frame-ancestors <MES origin>`
(from the already-plumbed `MES_PUBLIC_ORIGIN`) plus `nosniff`, and no
framing-blocking header of its own. The MES site keeps `frame-ancestors
'none'` and its `frame-src` gains the configured origin in place of the
always-default placeholder.

## Risks / Trade-offs

- **Configured origin that does not resolve** → the frame shows a browser
  error instead of the module's configuration error. Mitigation: documented
  hosts/DNS step in the runbook, and the example values resolve against a
  local bring-up.
- **The two variables drifting apart** → Mitigation: agreeing defaults, a
  paired comment in both tracked example files, and the deployment table
  listing them together.
- **`MES_PUBLIC_ORIGIN` not matching the origin the browser actually uses** →
  the Telegram Web response refuses to be framed (a console CSP error, no
  silent breakage). Mitigation: the deployment table already states it is the
  single origin a browser uses; the new row repeats the coupling.
- **TLS in production** → `auto_https off` is global, so the new site starts
  as plain HTTP like the rest of the stack's local bring-up. Mitigation: a
  commented `tls` line on the new site for public-domain deployments.
- **`*.localhost` resolution** → relied on for the dev value only;
  Chromium and Firefox honor it, and the documented example value is not the
  only way to configure dev (any origin the operator controls works).

## Migration Plan

No data migration. Deployment order: update the tracked examples and
documentation, rebuild the frontend image with the new build argument,
recreate the proxy with the new site and environment values, add the hosts/DNS
entry. Rollback is a revert of the change commit: the module returns to its
fail-closed state and no data is affected.