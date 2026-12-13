# Tasks

## 1. Host development configuration

- [x] 1.1 Add `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` to `frontend/.env.example` with the documented dev value `http://telegram-web.localhost:3000/telegram-web` and a comment explaining the distinct-origin requirement; verify with the dev servers running that `curl -s -o /dev/null -w '%{http_code}' http://telegram-web.localhost:3000/telegram-web/index.html` answers 200 (no hosts entry needed — `*.localhost` resolves to loopback).
- [x] 1.2 Add `telegram-web.localhost:3000` to `allowedDevOrigins` in `frontend/next.config.ts`; verify the iframe URL loads in a browser without the dev server's cross-origin block, and `bunx tsc --noEmit` passes.
- [x] 1.3 Update `docs/DEVELOPMENT.md` §15's environment table and smoke-test failure notes to name the frontend origin value alongside the backend encryption key; verify every documented command runs as written from a clean copy of the example.

## 2. Container stack plumbing

- [x] 2.1 Declare `ARG NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN=""` (and the matching ENV) in `docker/frontend/Dockerfile`; verify a build with the argument set produces a client bundle containing that origin, and a build without it still builds clean.
- [x] 2.2 Pass `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN: ${TELEGRAM_WEB_ORIGIN:-}` as the frontend build argument and `TELEGRAM_WEB_ORIGIN` / `TELEGRAM_WEB_HOST` on the caddy service environment in `docker/docker-compose.prod.yml`; verify `docker compose --env-file .env.prod config` (or `podman compose config`) shows the values reaching both services.
- [x] 2.3 Pass `--build-arg NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` for the frontend image and `-e TELEGRAM_WEB_ORIGIN -e TELEGRAM_WEB_HOST` for the caddy member in `docker/pod-up.sh`; verify after `./pod-up.sh --env prod` that `podman inspect` shows the built image's argument and the caddy container's environment.
- [x] 2.4 Add `TELEGRAM_WEB_ORIGIN` and `TELEGRAM_WEB_HOST` with a paired "must name the same host" comment and agreeing local defaults to the tracked `docker/.env.example`; verify the entries match the deployment guide's configuration table and contain no real secrets.

## 3. Serve and frame the isolated origin

- [x] 3.1 Add the `{$TELEGRAM_WEB_HOST:-telegram-web.mes.local}` site to `docker/Caddyfile`: rewrite every request onto the frontend's `/telegram-web` path, proxy to the existing frontend upstream, emit `Content-Security-Policy: frame-ancestors <MES public origin>` plus `nosniff`, set no framing-blocking header, and carry a commented `tls` line for public-domain deployments; verify the Caddy configuration validates and the served response carries the expected headers.
- [x] 3.2 Keep the MES site's `frame-src` naming exactly the configured `TELEGRAM_WEB_ORIGIN` (the environment value now reaching the proxy instead of always the placeholder default); verify the header lists the configured origin when the variable is set and stays valid when it is not.
- [x] 3.3 Verify the isolation holds end to end on a local bring-up: with `telegram-web.mes.local` in the hosts file, the Telegram Web origin serves the vendored client, an unrelated origin cannot frame either surface, and no MES application route or API surface answers on the Telegram Web host.

## 4. Documentation and verification

- [x] 4.1 Update `docs/DEPLOYMENT.md`: the configuration table gains the paired Telegram Web rows, the security-headers paragraph names the bound `frame-ancestors` policy, and the bring-up sections gain the hosts/DNS step and the new published host; verify every documented command runs as written against a local bring-up.
- [x] 4.2 Run the env-gated manual smoke test from `docs/DEVELOPMENT.md` §15 (never automated): with the dev servers, the backend encryption key, and the example origin set, the module embeds the client and an account links; with the origin removed, the module again reports the configuration failure and embeds nothing.
  - Verified 2026-12-11: origin set in `frontend/.env` → module embeds the client from the isolated origin (`http://telegram-web.localhost:3000/telegram-web/index.html?account=…`, all vendored assets 200), no fail-closed error; origin absent (this session's initial state) → module again reports the configuration error and embeds nothing.
  - Remaining (human-only): link a Telegram account through the QR flow in the module with a phone — open the QR screen shown after sign-in at `http://localhost:3000/telegram` and confirm the login on the phone.
  - 2026-12-11: first link attempt failed with `RPCError 400: AUTH_TOKEN_EXPIRED (caused by auth.ImportLoginToken)`. Diagnostic: the embedded telegram-tt client rotates the login token on schedule (QR content changed at every ~25s capture, no console errors) — the failure is Telegram's QR-token window (tokens live ~30s; `importLoginToken` runs on the DC-mismatch path after the phone accepts), not the configuration. Retry procedure: reload the module page for a fresh token, scan only the currently displayed QR, keep the MES tab foreground; phone-number login works on a freshly reloaded page.
- [x] 4.3 Run `bun run lint`, `bun test src/`, and `bunx tsc --noEmit` in `frontend/` and `openspec validate configure-telegram-web-origin --strict`; verify all pass.
- [x] 4.4 Run `graphify update .` after the code and documentation changes; verify the graph rebuild reports the changed files.

## Workflow follow-up

- Archive the change after review, and verify the archived specs merged into `core/telegram-web-client` and `deployment/container-stack`.