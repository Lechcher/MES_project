# Deployment Guide

How to deploy the MES prototype as a container stack. The repository ships two
environments built from the same sources — pick the one you need; they can run
side by side on one host.

| | **Production** (`mes-prod`) | **Development** (`mes-dev`) |
| --- | --- | --- |
| What runs in containers | The full stack: API, web client, PostgreSQL, Garage, Mailpit, monitoring, Caddy, the MCP bug-report service | Only the backing services: PostgreSQL, Garage, Mailpit, Prometheus, Grafana, postgres_exporter |
| App runs where | In the pod/Compose network | On the host — `bun run dev` / `bun run test` |
| Purpose | The real deployment | Disposable sandbox for development and tests |
| Compose project | `mes-prod` | `mes-dev` |
| Pod name | `mes-prod` | `mes-dev` |
| Ports | 8080 (proxy), 5432, 3900/3903, 1025/8025, `127.0.0.1:9090` | 5433, 3901/3904, 1026/8026, Grafana 3002, `127.0.0.1:9091`; no web origin |
| State | `mes_*` named volumes + `docker/volumes/garage/` | `mes-dev-*` named volumes + `docker/volumes/garage-dev/` |
| Secrets | `docker/.env.prod` (legacy `docker/.env` still honored) | `docker/.env.dev` only |
| Seeding | Never (production posture) | `bun run db:seed` against it (development only) |
| Backups | Yes — `./backup.sh` | Not applicable — reset with `--env dev --purge` |
| Bring-up | `./pod-up.sh --env prod` (or `docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml up -d --build`) | `./pod-up.sh --env dev` (or `docker compose --env-file .env.dev -f docker-compose.yml -f docker-compose.dev.yml up -d`) |

For running the applications on the host without containers, see
[`DEVELOPMENT.md`](DEVELOPMENT.md).

## Migrating from the pre-split layout

Before the environment split, the stack was a single pod `mes` / Compose
project `mes` and a single `docker/.env`. Production state is unchanged by the
split; only names change. One-time steps on the deployment host:

```bash
cd docker
podman pod rm -f mes           # state volumes are kept
# point the frontend upstream at the renamed pod (was: mes:3000)
sed -i 's/^MES_FRONTEND_UPSTREAM=mes:3000/MES_FRONTEND_UPSTREAM=mes-prod:3000/' .env
./pod-up.sh --env prod         # recreates the stack as pod mes-prod
```

The Compose path keeps the same volumes because `docker-compose.prod.yml`
declares them with their previous explicit names (`mes_pgdata`, …). The pod
reuses the same volumes; `docker/volumes/garage/` is untouched. A stale
`MES_FRONTEND_UPSTREAM=mes:3000` makes Caddy fail name resolution (502s on the
origin) — update it as above, or unset it to take the built-in default
(`mes-prod:3000`). `./pod-up.sh --env prod` also refuses to start while a
legacy `mes` pod exists, with the exact migration command.

## The production environment

### The stack

| Service | Image | Published (host) | Purpose |
| --- | --- | --- | --- |
| `caddy` | `docker.io/library/caddy:2` | 8080 → 80 | The single public origin; also fronts `/grafana` behind basic auth and serves the isolated Telegram Web origin |
| `postgres` | `docker.io/library/postgres:18-alpine` | 5432 | Application database (also for local tooling) |
| `garage` | `docker.io/dxflrs/garage:v2.4.1` | 3900 (S3), 3903 (admin) | Bundled single-node attachment store |
| `mailpit` | `docker.io/axllent/mailpit:latest` | 1025 (SMTP), 8025 (UI) | Local mail sink for password-reset flows |
| `backend` | built from `docker/backend/Dockerfile` | — | The API (`/health`, `/api/v1/graphql`, SSE) |
| `frontend` | built from `docker/frontend/Dockerfile` | — | The web client behind the proxy |
| `postgres_exporter` | `docker.io/prometheuscommunity/postgres-exporter:v0.19.1` | — | PostgreSQL metrics |
| `cadvisor` | `gcr.io/cadvisor/cadvisor:v0.52.0` | — | Container metrics |
| `grafana` | `docker.io/grafana/grafana:13.2.6` | — (3002 inside the pod) | Monitoring UI behind the proxy's basic auth |
| `prometheus` | `docker.io/prom/prometheus:v3.16.0-busybox` | 127.0.0.1:9090 | Metrics store (loopback only) |
| `mcp` | built from `docker/mcp/Dockerfile` | — | The bug-report MCP service for AI agents (stdio, no port) |

### Prerequisites

- **Podman 6.x** or **Docker** with a working engine. On this host the runtime
  is Podman and there is no `docker` CLI — use the pod path.
- The base images listed above available locally (the pod builds pull none
  beyond the app images; fetch any missing one once with network access).
- The environment file: `docker/.env.prod` (preferred) or legacy `docker/.env`,
  from `docker/.env.example`.

### Quickstart — the Podman pod (this host)

From a clean host, three commands:

```bash
cd docker
cp .env.example .env.prod   # fill in the secrets (or reuse docker/.env)
./pod-up.sh --env prod      # build what changed, create the pod, start everything, drill
```

The script, in order: checks `podman` and the environment file; checks the
published ports are free (in one namespace a bound port means the pod would
silently share the host's network); refuses if a legacy `mes` pod exists;
builds the app images (skipped when their inputs are unchanged — stamped into
the image); creates the pod with its ports; starts the state services and
**waits** for `pg_isready`; provisions Garage via `init-garage.sh`; starts the
API and **waits** for `/health`; starts the web client, the monitoring
services, Caddy as the origin, and the MCP member; one conditional Prometheus
restart if its targets came up late; and runs the verification drill, exiting
non-zero when the stack is not whole.

The pod publishes: `8080` (origin), `5432`, `3900`/`3903`, `1025`/`8025`, and
`127.0.0.1:9090` (Prometheus). In one namespace the web client owns port 3000,
so Grafana binds 3002 and Caddy proxies to it; the browser still reaches
Grafana at `/grafana` behind basic auth.

The Telegram module needs a second origin on that same published port: point
`telegram-web.mes.local` (or your `TELEGRAM_WEB_HOST` value) at the host with
an `/etc/hosts` entry (`127.0.0.1 telegram-web.mes.local`) or a DNS record, and
set the paired `TELEGRAM_WEB_ORIGIN` / `TELEGRAM_WEB_HOST` values in the
environment file — the origin is baked into the frontend image at build, so a
changed value needs a rebuild (the script rebuilds when its inputs changed).
With the pair unset the module reports its configuration error and embeds
nothing; the rest of the stack is unaffected.

### The Compose path (a standard host)

```bash
cd docker
cp .env.example .env.prod   # then fill in the secrets
docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml up -d --build
./init-garage.sh            # one-time: layout, bucket, key
```

The base file `docker-compose.yml` carries only the services every environment
shares; `docker-compose.prod.yml` adds the application services, the published
ports, and the `mes_*` volume names (identical to the pre-split stack). The
production project is `mes-prod`. The Telegram module's second origin resolves
to this stack the same way as in the pod path — see the Telegram Web origin
note above.

### Configuration

Everything secret comes from the environment file (gitignored — only
`.env.example` is tracked). The pod script and the Compose overrides read it
**without shell expansion surprises**: the scripts parse the file (a bcrypt
hash contains `$`), while Compose's `--env-file` does not expand `$` itself.
The real environment still wins, as it does under Compose.

| Variable | Purpose |
| --- | --- |
| `BETTER_AUTH_SECRET` | Signs sessions. `openssl rand -base64 32` |
| `POSTGRES_PASSWORD` | Password of the `mes` role. `openssl rand -base64 24` |
| `GARAGE_RPC_SECRET` | Garage inter-node secret. `openssl rand -hex 32` |
| `GARAGE_ADMIN_TOKEN` | Garage admin token. `openssl rand -base64 32` |
| `GARAGE_METRICS_TOKEN` | Prometheus metrics token for Garage |
| `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD` | Grafana's own sign-in |
| `GRAFANA_BASIC_AUTH_USER` / `GRAFANA_BASIC_AUTH_HASH` | Basic auth in front of `/grafana` (hash, never plaintext) |
| `MES_AGENT_TOKEN` | Bearer token of the agent account for the MCP service |
| `S3_BUCKET` / `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | Attachment store, printed by `init-garage.sh` |
| `MES_PUBLIC_ORIGIN` | The single origin a browser uses (`http://localhost:8080`). The Telegram Web origin permits only this origin to frame it |
| `MES_SMTP_URL` / `MES_RESET_EMAIL_FROM` | Mail transport (Mailpit by default) |
| `TELEGRAM_WEB_ORIGIN` | Isolated origin for the vendored Telegram Web client iframe (e.g. `http://telegram-web.mes.local:8080`). Inlined into the frontend image at build — changing it needs a rebuild. Unset, the module fails closed with a configuration error. Must name the same host as `TELEGRAM_WEB_HOST` |
| `TELEGRAM_WEB_HOST` | The host the proxy serves the Telegram Web origin on (default `telegram-web.mes.local`). It resolves to the stack on the same published port as `MES_PUBLIC_ORIGIN` — add it to the host's hosts file or DNS. With no Telegram configured, leave the default; nothing links accounts |
| `MES_PUBLIC_DOMAIN` | The public domain Caddy terminates TLS on (the MES site's address). Unset, the stack serves through its plain-HTTP `:80` fallback |
| `TELEGRAM_ENCRYPTION_KEY` | AES-256 key for encrypted Telegram bot settings (64 hex characters, `openssl rand -hex 32`). Required before any Telegram bot secret is stored. |
| `SHOPIFY_TOKEN_ENCRYPTION_KEY` | AES-256 key for encrypted Shopify tokens (64 hex characters, `openssl rand -hex 32`). Required before any Shopify connection is stored. |
| `BETTER_AUTH_SECRET` | Must be at least 32 characters and not a known placeholder in production. |

### Production network posture

- **HTTPS only:** Caddy terminates TLS on `:443` and redirects `:80` to HTTPS. A public domain (`MES_PUBLIC_DOMAIN`) resolving to this host is required; Caddy obtains and manages its certificate via ACME.
- **Backing services not public:** PostgreSQL, Garage, and Mailpit bind to `127.0.0.1` only. They are reachable from the internal compose network; host tooling uses `docker exec` or loopback.
- **Security headers:** Every serving path carries `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: same-origin` — in the web client's `headers()` config (so a directly served `next start`/`next dev` is covered) and again on every Caddy site block, including the plain-HTTP `:80` fallback (HSTS stays HTTPS-only, on the named site). The `Content-Security-Policy` is emitted by the web client (`object-src 'none'`, `base-uri 'none'`, `form-action 'self'`, `frame-ancestors 'none'`, `frame-src` limited to `'self'` plus the configured Telegram Web origin, `connect-src` limited to `'self'` plus the Sentry ingest origin when a DSN is configured; `'unsafe-eval'` appears only in development, never production). `script-src` still allows `'unsafe-inline'`: most routes are prerendered static/partial-prerender shells whose inline scripts are baked at build time, so a nonce/`strict-dynamic` policy was verified to block hydration entirely; moving to nonces requires opting the app into app-wide dynamic rendering first. Caddy therefore sets no static CSP of its own, which would replace the web client's policy and lose those runtime-derived origins. The Telegram Web site instead permits only `MES_PUBLIC_ORIGIN` via `frame-ancestors`, so no other origin can frame either surface.
- **Request-body bound:** Every Caddy site (named, Telegram Web, and the `:80` fallback) enforces `request_body { max_size 130MB }`, rejecting oversized uploads/JSON with 413 at the edge before they reach the web tier. 130MB covers the backend's default 128MB body ceiling; raising `MES_UPLOAD_MAX_FILE_BYTES`/`MES_UPLOAD_MAX_FILES_PER_REQUEST` beyond what fits under it requires raising this limit to match. The web tier additionally caps each proxy route by `content-length` before parsing (413): uploads 26MB (`/api/mes/files`, just above the backend's 25MB per-file default), GraphQL JSON 4MB (`/api/mes/graphql`, sized to carry base64 task imports), and sign-in JSON 16KB (`/api/mes/session`). The web tier applies tighter per-route ceilings before parsing (413 on `content-length`): uploads 26MB (`/api/mes/files`, above the backend's 25MB per-file default), GraphQL JSON 4MB (`/api/mes/graphql`, sized to carry base64 task imports), and sign-in JSON 16KB (`/api/mes/session`). The web tier applies tighter per-route ceilings before parsing (413): uploads 26MB (`/api/mes/files`, above the backend's 25MB per-file default), GraphQL JSON 4MB (`/api/mes/graphql`, sized to carry base64 task imports), and sign-in JSON 16KB (`/api/mes/session`).
- **Trusted proxies:** the backend derives the client IP from the socket (Bun `server.requestIP`) and throttles/limits on that identity. `x-forwarded-for` is honored only when the direct peer is listed in `MES_TRUSTED_PROXIES` (comma-separated peer IPs, e.g. the Caddy container). On a direct connection with no trusted proxies configured, forwarded headers are ignored and the socket peer is used.
- **The isolated Telegram Web origin:** the vendored Telegram Web client is served on a second origin (`TELEGRAM_WEB_ORIGIN` / `TELEGRAM_WEB_HOST`) so its session material never lands on the MES origin. The proxy's Telegram Web site serves only that build, and its `frame-ancestors` policy permits only the configured `MES_PUBLIC_ORIGIN` to embed it — no other origin can frame either surface. Resolve `TELEGRAM_WEB_HOST` to the stack (hosts file or DNS); with no Telegram configured the module stays fail-closed and nothing else changes.

- **Telegram secrets fail closed:** saving any Telegram bot token, AI API key, or webhook bot token requires `TELEGRAM_ENCRYPTION_KEY`; without it the save is refused rather than storing plaintext. The legacy webhook-config token is migrated to ciphertext on first use once a key is configured.
- **Notification webhook destination:** the configured notification `webhookUrl` must be a public HTTPS URL (no credentials, no loopback/private/metadata addresses); it is validated on save and again before delivery, and redirects are never followed.
- **Shopify webhooks:** deliveries must carry `X-Shopify-Webhook-Id` and `X-Shopify-Event-Time`; a signed payload whose shop claim (`myshopify_domain`) disagrees with the routed shop header is rejected. No secret rotation is required for existing stores — verification still uses each store's stored webhook secret.

## The development environment

The dev environment is a disposable companion stack: **only the backing
services** — PostgreSQL, Garage, Mailpit, Prometheus, Grafana, and the
PostgreSQL exporter — and nothing else. The API, web client and MCP service
run on the host with `bun run dev` / `bun run test`, which is how backend and
frontend test suites run against a real PostgreSQL and S3 store without
touching production.

```bash
cd docker
cp .env.dev.example .env.dev   # fill in dev-only values (any local secrets)
./pod-up.sh --env dev
```

The script creates pod `mes-dev` on the dev port set, waits for PostgreSQL,
initializes a **dev** Garage (bucket named by `S3_BUCKET` in `backend/.env`,
`ticket-jobs-attachment-files` when unset; access key `mes-dev-s3-bucket`) and
prints the keys. It finishes with a dependency drill
(PostgreSQL accepts connections, Garage answers, Mailpit answers) and exits
non-zero naming the dependency that failed.

| Service | Dev endpoint | Notes |
| --- | --- | --- |
| PostgreSQL | `localhost:5433` | role `mes`, db `mes`; dev password from `.env.dev` |
| Garage S3 | `http://localhost:3901` (admin `:3904`) | separate store under `docker/volumes/garage-dev/` |
| Mailpit | SMTP `localhost:1026`, UI `http://localhost:8026` | captured mail, no real delivery |
| Grafana | `http://localhost:3002` | dev admin from `.env.dev`; no basic-auth layer |
| Prometheus | `http://127.0.0.1:9091` | loopback only; no cadvisor (rootless limitation) |

Port `8081` is deliberately unused — dev publishes no web origin.

**Point the host toolchain at it.** In `backend/.env` (or the process
environment):

```bash
MES_DATABASE_URL=postgres://mes:<dev-password>@localhost:5433/mes
MES_TEST_DATABASE_URL=postgres://mes:<dev-password>@localhost:5433/postgres
S3_ENDPOINT=http://localhost:3901
# S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY — from `./init-garage.sh --env dev`
MES_SMTP_URL=smtp://localhost:1026
```

Then:

```bash
cd backend
bun run db:migrate      # create the schema
bun run db:seed         # demo data (development only; refuses in production)
bun run db:seed         # safe to re-run
bun run test            # backend suite creates its own per-file databases
```

The demo accounts (e.g. `tech.lead@mes.local` / `MES-dev-seed-2026!`) exist in
dev only after seeding. `MES_TEST_DATABASE_URL` points at the maintenance
database (`postgres`), and each test file creates and drops its own database
there — dev data is never touched by the suite.

**Repository hygiene:** dev state lives in `mes-dev-*` volumes and
`docker/volumes/garage-dev/` (gitignored); dev secrets in `docker/.env.dev`
(gitignored, separate from production). Reset any time:

```bash
./pod-down.sh --env dev --purge   # removes the pod, the volumes, garage-dev/
./pod-up.sh --env dev             # fresh, empty stack
```

**Compose instead of the pod** (a host with working bridges):

```bash
docker compose --env-file .env.dev -f docker-compose.yml -f docker-compose.dev.yml up -d
```

The dev Compose project is `mes-dev`; it starts only the dependency services.

## After the first production bring-up

### Object-store keys (one time)

`init-garage.sh` applies the single-node layout, creates the bucket, and
creates the access key, then prints `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`
for `.env.prod`. It is idempotent and runtime-agnostic — the pod script
already ran it; run it by hand after rotating keys, then restart the backend
(the API refuses to boot until its S3 keys exist).

### Demo data (development only)

Not for production. For a development pod:

```bash
podman exec -e NODE_ENV=development backend bun run db:seed
# Compose path: docker compose --env-file .env.prod \
#   -f docker-compose.yml -f docker-compose.prod.yml exec -e NODE_ENV=development backend bun run db:seed
```

The demo password is `MES-dev-seed-2026!` (development/test only) — see
[`DEVELOPMENT.md`](DEVELOPMENT.md) §5.

## Verify the deployment

For production, `pod-up.sh --env prod` runs this drill itself; to re-run it by
hand:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/          # 200/307 — the app
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/grafana/  # 401 — guarded
curl -s 'http://127.0.0.1:9090/api/v1/targets' | grep -o '"health":"[a-z]*"'  # up for every job
```

On a rootless runtime `cadvisor` stays down: it cannot watch `/sys/fs/cgroup`
(`inotify_add_watch ... permission denied`) and keeps restarting. That is the
one documented limitation — every other target must be up.

For the dev environment, `pod-up.sh --env dev` verifies its own dependencies;
run `bun run test` as the acceptance gate for the host toolchain.

## Using the MCP bug-report service

The `mcp` member publishes **no port**. It reads `MES_API_URL` (the API at
`http://backend:3001` inside the pod) and `MES_AGENT_TOKEN` from the
environment, and an unset token fails its startup loudly instead of running
anonymously.

A client on the same host speaks MCP over stdio through the container runtime:

```bash
podman exec -i mcp bun run start
```

Point an MCP client at that command — the container's own environment carries
the credential, so nothing secret goes on the command line. The member runs an
idle keeper rather than a server: a detached stdio server gets EOF on its
stdin and exits cleanly, which the restart policy would turn into a restart
loop. Each exec is one session, so a reconnecting client starts a fresh one.
The tool surface, the client configuration, and the stable failure codes are in
[`../mcp/README.md`](../mcp/README.md).

Use a dedicated least-privilege agent account (the three
`bug-reports.review.*` codes) and rotate the token like any other credential.

## Monitoring

- **Production** — Grafana on the single origin at `/grafana`, behind HTTP
  basic auth (`GRAFANA_BASIC_AUTH_USER` / `GRAFANA_BASIC_AUTH_HASH`), then its
  own admin sign-in. Prometheus at `http://127.0.0.1:9090` (loopback only).
- **Development** — Grafana at `http://localhost:3002` with the dev admin
  sign-in from `.env.dev` (no basic-auth proxy in front); Prometheus at
  `http://127.0.0.1:9091` (loopback only, no cadvisor job — rootless runtimes
  cannot watch cgroups). The Grafana dashboards and the Prometheus datasource
  are provisioned for both environments.

## Backups

Production only. All durable state — the database (`mes_pgdata`), the exported
reports (`mes_backend-data`), and the attachment store (`docker/volumes/garage/`)
— is captured by one command from `docker/`:

```bash
./backup.sh       # writes docker/database/mes-backup-<timestamp>.tar.gz
./restore.sh      # guided restore with a pre-restore safety snapshot
```

The dev environment is disposable by design — `./pod-down.sh --env dev --purge`
is the documented way to reset it; do not back it up. `backup.sh` targets the
`mes-prod` project (it auto-detects the project from container labels and
falls back to `mes-prod`).

## Teardown

```bash
./pod-down.sh                    # production, keep the state volumes
./pod-down.sh --purge            # remove the prod pod and its named volumes
./pod-down.sh --env dev          # remove the dev pod, keep mes-dev-* volumes
./pod-down.sh --env dev --purge  # also remove the dev volumes and garage-dev/
# Compose paths:
docker compose --env-file .env.prod -f docker-compose.yml -f docker-compose.prod.yml down [-v]
docker compose --env-file .env.dev  -f docker-compose.yml -f docker-compose.dev.yml  down [-v]
```

Neither `--purge` mode removes `docker/volumes/garage/` (production attachments
live there); delete it by hand only when you are certain.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `pod-up: the legacy 'mes' pod exists` | The pre-split production pod is still around | `podman pod rm -f mes`, set `MES_FRONTEND_UPSTREAM=mes-prod:3000` in the env file, re-run `./pod-up.sh --env prod` |
| The origin returns 502 right after bring-up | `MES_FRONTEND_UPSTREAM` still points at the old pod name | Point it at `mes-prod:3000` (or unset it), restart the pod |
| `host port N is already bound` (and the script aborts) | A pod can silently share the host's network namespace; then a container's port is the host's port | Free the port (`ss -ltnp \| grep N`) or stop the holder; the dev environment avoids this by not publishing 8080 |
| `postgres did not become ready` on a fresh volume | A purged `mes_pgdata`/`mes-dev-pgdata` makes PostgreSQL run its init process first — about a minute | The script waits up to 3 minutes; if it still fails, read `podman logs <env>-postgres` (`postgres` / `mes-dev-postgres`) |
| Grafana's basic auth rejects every password | The bcrypt hash lost its `$` — sourced by a shell instead of parsed | The scripts parse the env file without expansion; never `set -a; . ./.env` |
| Grafana sign-in fails in dev | Wrong dev credentials | They are per-environment: dev uses `GRAFANA_ADMIN_*` from `.env.dev`, not the production ones |
| The API restarts until its S3 keys exist | `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` empty in the environment file | Run `./init-garage.sh` (`--env dev` for dev), copy the printed keys, restart the backend |
| The MCP container is not running, or an agent call fails startup | `MES_AGENT_TOKEN` is not set | Set a valid reviewer token and restart the member; a missing token fails startup by design |
| `cadvisor` target down | Rootless runtime cannot watch `/sys/fs/cgroup` | Documented limitation (production only; the dev environment does not run cadvisor) — confirm every other target is up |
| A metrics target is down right after bring-up | The pod's `/etc/hosts` entries appear as containers start | `pod-up.sh` restarts Prometheus once when needed; by hand: `podman restart prometheus` (prod) or `podman restart mes-dev-prometheus` (dev) |
| Dev garage is unreadable after recreation (`Sqlite ... timed out`) | Fresh `volumes/garage-dev` directory without the container label | Delete `docker/volumes/garage-dev` and let `./pod-up.sh --env dev` recreate it (or `chcon -R -t container_file_t` it) |

## Further reading

- [`DEVELOPMENT.md`](DEVELOPMENT.md) — local development, migrations, tests,
  and how the host toolchain targets the dev environment.
- [`../mcp/README.md`](../mcp/README.md) — the MCP tool surface and client
  configuration.
- `docker/` — the Compose files (`docker-compose.yml` base,
  `docker-compose.prod.yml`, `docker-compose.dev.yml`), the two pod scripts,
  `init-garage.sh`, `backup.sh` / `restore.sh`, and the env templates.
