# Tasks

## 1. Effective-origin resolver (session bridge)

- [x] 1.1 Add the runtime origin resolver to `frontend/src/lib/telegram/session-bridge.ts`: parse the configured `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN`; when both the configured hostname and the page hostname are localhost-family (`localhost` or `*.localhost`), rebuild with the configured scheme/host/path and the page's current port (default port serializes with no port); otherwise return the configured value verbatim, with unset/invalid/SSR behavior identical to today. Expose both the bare origin and the full base (origin + configured path), and accept an injectable page location for tests — verify: new unit cases in `session-bridge.test.ts` pass for custom port (3000→3100), `mes.localhost` page, default-port page (no port), non-localhost configured origin (verbatim), unset (`""`), and invalid env value (current fallback preserved), via `bun test src/lib/telegram/session-bridge.test.ts`.
- [x] 1.2 Switch the bridge's postMessage targeting and incoming-origin validation to the effective origin — verify: existing bridge tests pass, plus a case where the page is on port 3100 accepts messages from the resolved `:3100` origin and rejects the stale configured `:3000` origin.

## 2. Frame consumption

- [x] 2.1 Update `frontend/src/components/telegram/client-frame.tsx` to build the iframe `src` from the resolver's full base instead of the raw constant from `mes/server.ts` (checking for other importers of that export first); the not-configured alert still renders when the effective origin is empty — verify: `bun run typecheck` in `frontend/` is clean and the telegram workspace/frame component tests pass with the mock seam moved to the resolver.
- [x] 2.2 Add a regression test asserting the iframe `src` origin equals the bridge origin for the same inputs on a custom dev port — verify: the new test passes in `/telegram-workspace.test.tsx` (or the frame test file) under `bun test src/`.

## 3. Dev-server allowances in `next.config.ts`

- [x] 3.1 Read the installed Next 16 docs (`node_modules/next/dist/docs/`, per `frontend/AGENTS.md`) for `allowedDevOrigins`, then derive the dev entries from the environment — the configured Telegram origin's port and `PORT` (default 3000) for both `mes.localhost` and `telegram-web.localhost`, retaining the historical `:3000` entries — verify: the dev server starts on a custom port and requests for the embedded client under `telegram-web.localhost:<port>` are not rejected as a disallowed dev origin (observed in the group-5 browser smoke).
- [x] 3.2 Make the CSP `frame-src` dev-aware: in development only, when the configured origin is localhost-family, add that host as an any-port host-source (scheme following the configured value); production keeps today's exact derived origin — verify: a development response header contains the any-port loopback source, and a production build's header contains only the exact configured origin with no any-port source.

## 4. Documentation and example config

- [x] 4.1 Update the `NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN` comment in `frontend/.env.example`: the `:3000` value stays as the default-port example, and the comment states that on loopback dev hosts the running page's port is adopted automatically — verify: `git diff` shows comment-only change to the value block and no stale claim that port 3000 is required.
- [x] 4.2 Align `docs/DEVELOPMENT.md` (env-table row and Telegram module notes) and `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md` (origin notes) with the port-adoption rule — verify: `grep -n "telegram-web.localhost" docs/DEVELOPMENT.md TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md` shows only wording consistent with the new rule, and no other doc still presents `:3000` as mandatory.

## 5. Integration verification

- [x] 5.1 Run the full frontend checks — verify: `bun test src/`, `bun run typecheck`, and Biome on all touched files are green in `frontend/`.
- [x] 5.2 Browser smoke on a custom port: run the frontend dev server on port 3100 with the env value still naming `:3000`, sign in, open `/telegram`, and confirm the iframe `src` targets `telegram-web.localhost:3100` and the embedded client loads (no "Unable to connect"); repeat the default-port sanity check if port 3000 is free — verify: scripted Playwright/Chromium run passes with the observed iframe URL recorded; Firefox (the reporter's browser) noted as a manual check. (Observed: `iframe src: http://telegram-web.localhost:3100/telegram-web/index.html?account=…&theme=light`, embedded client rendered its QR login screen, zero failed requests to `:3000`; screenshot `/tmp/opencode/telegram-custom-port.png`. Port 3000 remained occupied, so the default-port check was covered by unit tests instead. The smoke also surfaced the pre-existing `frame-ancestors 'none'` denial on the client document itself — fixed via design Decision 4.)
- [x] 5.3 Final hygiene — verify: `openspec validate fix-telegram-web-origin-dev-port --strict` is clean and `graphify update .` has been run.
