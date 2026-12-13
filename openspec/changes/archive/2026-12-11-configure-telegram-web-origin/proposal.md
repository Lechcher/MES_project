# Proposal

## Why

The Telegram module is dead in every environment because its required isolated
Telegram Web origin is never configured anywhere. On the host the tracked
`frontend/.env.example` has no `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` entry, and in
the container stack the value never reaches the frontend image (no build arg in
`docker/frontend/Dockerfile`, `docker-compose.prod.yml`, or `pod-up.sh`) — so
the module always renders its fail-closed error: "Telegram module is not
configured: the isolated Telegram Web origin
(NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN) is not set." Even when an operator sets the
environment value, nothing serves that origin: the vendored telegram-tt build is
only reachable on the MES origin itself at `/telegram-web/`, and the reverse
proxy has no site for the Telegram Web host. The security remediation that
made the origin mandatory shipped the enforcement but not the configuration.

## What Changes

- Add `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` to `frontend/.env.example` with a
  working host-development value on a distinct dev origin
  (`http://telegram-web.localhost:3000/telegram-web` — `*.localhost` resolves
  to loopback in Chromium and Firefox), and document it in
  `docs/DEVELOPMENT.md` §15, whose environment table currently lists only the
  backend encryption key.
- Serve the vendored client from a second origin inside the stack: a new
  reverse-proxy site for the Telegram Web host that rewrites the request onto
  the frontend's `/telegram-web` path, emits `Content-Security-Policy:
  frame-ancestors <MES origin>` so only the configured MES origin may frame
  it, and sets no framing-blocking header of its own.
- Plumb the origin through the container stack: `ARG` in
  `docker/frontend/Dockerfile`, a frontend build argument in
  `docker-compose.prod.yml`, `--build-arg` in `pod-up.sh`, the
  `TELEGRAM_WEB_ORIGIN` / `TELEGRAM_WEB_HOST` environment values on the proxy
  service (Compose and pod paths), and the values in the tracked
  `docker/.env.example`, which today omits the `TELEGRAM_WEB_ORIGIN` row the
  deployment guide documents.
- Bind the proxy's `frame-src` to the configured origin instead of always
  falling back to the placeholder host, so a configured deployment is actually
  allowed to frame the isolated origin.
- Update `docs/DEPLOYMENT.md` (configuration table, network posture, and the
  new published host/port) so an operator can stand the module up from the
  tracked documentation alone.
- No behavior change in the module itself: with the origin absent it still
  reports a configuration failure and still offers no same-origin fallback.

## Capabilities

### New Capabilities

<!-- None. The change completes the configuration and serving story for an
     already-specified module; no new durable behavior boundary is introduced. -->

### Modified Capabilities

- `core/telegram-web-client`: add a requirement that the isolated Telegram Web
  origin is supplied per-environment configuration (host development value and
  stack values), keeping the fail-closed rule when it is absent.
- `deployment/container-stack`: add a requirement that the stack serves the
  vendored Telegram Web client on the configured isolated origin — the
  frontend image receives the origin, the proxy serves the Telegram Web host
  with the path rewritten onto the vendored build, the proxy's frame policy
  names exactly the configured origin, and the tracked example environment
  file lists the values.

## Impact

- `frontend/.env.example`, `frontend/next.config.ts` (dev origin allow-list),
  `docs/DEVELOPMENT.md` §15 — host development.
- `docker/frontend/Dockerfile`, `docker/docker-compose.prod.yml`,
  `docker/pod-up.sh`, `docker/Caddyfile`, `docker/.env.example` — the
  production stack, its pod bring-up, and its tracked environment template.
- `docs/DEPLOYMENT.md` — operator documentation for both paths.
- No backend, GraphQL, authorization, database, or module-runtime changes; the
  existing fail-closed behavior and the session-bridge design are untouched.
- Operators gain one DNS/hosts requirement: the Telegram Web host must resolve
  to the stack for the isolated origin to load; this is documented, and a
  missing origin still fails closed with the actionable module error.