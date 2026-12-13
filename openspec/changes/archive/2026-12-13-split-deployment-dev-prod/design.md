# Design

## Context

See proposal.md for motivation. Today there is one deployment shape:
`docker/pod-up.sh` / `docker-compose.yml` bring up the full stack — app
services, monitoring, a reverse proxy — used both for "the deployment" and as
the implicit target for local work. Tests (`backend`: `bun test`, per-file
isolated databases created from `MES_TEST_DATABASE_URL`) and the dev server run
on the host, but the only documented dependency stack is the full production
one, which competes for ports 8080/5432/3900/… and shares state with whatever
is considered production.

Constraints from the repo:

- Host is rootless Podman 6.2.0 (no docker CLI, bridge creation broken) — the
  pod path is first-class; the Compose path must keep working for standard
  hosts.
- Backend tests self-provision databases from `MES_TEST_DATABASE_URL`
  (default `postgres://mes:mes@localhost:5432/postgres`), so a dependency
  PostgreSQL on another port simply works by pointing the variable at it.
- Grafana/prometheus configs and the Caddy file are tracked; Garage data is a
  bind mount under `docker/volumes/`; `.gitignore` already covers
  `docker/volumes/`.
- The current production pod (`mes`) holds live state in `mes_*` named volumes.

## Goals / Non-Goals

**Goals**

- Two isolated environments from one codebase: `prod` (full stack, renamed
  `mes-prod`) and `dev` (dependencies only, `mes-dev`), both bring-up/teardown
  paths, without touching application code or the API contract.
- Zero-migration production rename: same ports, volumes, Garage directory,
  secrets file as today.
- Host-run `bun run dev` / `bun run test` bound to the dev environment via
  documented env values.

**Non-Goals**

- No dev-mode container builds (no bind-mounted source, no hot reload in
  containers). Dev runs on the host; containers stay production-like.
- No second MCP/prod split for the hosted agents — the MCP member stays a
  prod concern.
- No backup integration for dev (disposable by design). `backup.sh` keeps
  targeting the prod project only.
- No CI changes (`.github/workflows/e2e.yml` is self-contained).

## Decisions

### 1. Dev is a dependency-only environment; the app never runs in it

Dev publishes 5433/3901/3904/1026/8026, Grafana 3002, Prometheus
127.0.0.1:9091 — no app, no proxy, no web origin (8081 stays unassigned).
Matches how backend tests already work (isolated DBs against a reachable
server) and avoids a second frontend/backend runtime to maintain. Rejected: a
dev compose profile with dev servers in containers — doubles the runtime
matrix for no benefit on a single-developer host.

### 2. Compose becomes base + two overrides; the base carries no host bindings

`docker-compose.yml` keeps the shared service definitions **with no published
ports, project name, or env-specific volumes**. Compose list-merge makes port
and `volumes` entries additive across files — an override cannot *remove* a
port the base sets — so the only correct split is base-less-override being
invalid and each override supplying every host binding. `docker-compose.prod.yml`
adds the application services (backend, frontend, caddy, cadvisor) and the
production bindings, project `mes-prod`; `docker-compose.dev.yml` adds the dev
bindings only (dependency services come from the base), project `mes-dev`.
Rejected: one file with `${PORT:-…}` parameterization (env-file mix-ups
silently select the wrong environment) and Compose `profiles` (cannot express
"remove the app services" from a shared file).

The Garage bind mount becomes `${GARAGE_DIR:-./volumes/garage}` in the base,
set to `./volumes/garage-dev` by the dev override — one knob instead of
duplicating the service.

### 3. Production keeps every identifier it has today; the pod/project is renamed only

Pod `mes` → `mes-prod`; compose project `mes` → `mes-prod`. Volumes stay
`mes_pgdata`, `mes_backend-data`, `mes_mailpit-data`, `mes_caddy-*`,
`mes_prometheus-data`, `mes_grafana-data`; Garage stays in
`docker/volumes/garage/`; secrets file stays `docker/.env` (with
`docker/.env.prod` preferred going forward, `.env` honored with a deprecation
warning). Rationale: renaming volumes/paths would force a data migration for
zero benefit; only the *name* of the unit changes, and `pod-up.sh` must say so
when it sees the legacy `mes` pod (refuse + print the one manual step).

### 4. `--env dev|prod` flag on the pod scripts, default `prod`

One code path with two profiles beats two forked scripts. `pod-up.sh` parses
`--env` (default `prod`), loads `.env.dev` or (`.env.prod` → legacy `.env`),
and branches: pre-flight port list, pod name, services to start, waits, and
the final drill. `pod-down.sh --env dev --purge` additionally removes
`docker/volumes/garage-dev/`; the prod purge path is unchanged (it never
removed the garage bind mount, and still doesn't).

Dev drill: `pg_isready` via `podman exec`, Garage S3 API answering (e.g.
`curl` the S3 endpoint / `garage bucket list`), Mailpit answering on 8026.
Prod drill: unchanged.

### 5. Dev gets its own Garage bootstrap into `.env.dev`

`init-garage.sh` gains the same `--env` selector (default `prod`): dev mode
targets the dev Garage (via `podman exec`/`docker compose ... garage` with the
dev project), creates the same bucket `ticket-jobs-attachment-files` and key
`mes-dev-s3-bucket` in the **dev** store, and prints keys with instructions to
put them in `backend/.env` (`S3_ENDPOINT=http://localhost:3901`) — the host-run
backend is the only consumer. No dev service needs the keys, so they are not
part of `docker/.env.dev`. Prod output and behavior are unchanged apart from
the added flag.

### 6. Dev telemetry is deliberately minimal

Dev runs Prometheus (loopback 9091) + Grafana (3002, own admin sign-in from
`.env.dev`, anonymous off, no Caddy/basic-auth layer) + postgres_exporter, with
a dedicated `docker/prometheus.dev.yml` that drops the cadvisor job (broken on
this rootless host anyway). Dashboard provisioning files are reused unchanged;
the container-metrics dashboard will simply be empty in dev. Rejected:
reusing the full prod monitoring config (cadvisor restart-loop noise) and
skipping monitoring entirely (user asked for it; also useful when chasing
dev-side query issues).

### 7. Backups stay prod-only

`backup.sh` auto-detects the compose project via container labels and defaults
to `mes`; the default becomes `mes-prod`. Dev is disposable (`pod-down.sh
--env dev --purge`), so wiring it into backup would protect nothing. The
backup documentation scopes backups to production explicitly.

### 8. Docs tell one story per environment

`docs/DEPLOYMENT.md` gains a "Environments" section up front (table: ports,
state, secrets, purpose) and splits quickstarts; `docs/DEVELOPMENT.md` §14
links to it and gains the dev recipe (env files, `MES_TEST_DATABASE_URL`,
`bun run db:migrate`/`db:seed` against dev, expected outputs). `AGENTS.md`'s
stack description gets one line. Migration note for the rename ships in
DEPLOYMENT.md: `podman pod rm -f mes` (volumes kept) → `./pod-up.sh --env prod`.

## Risks / Trade-offs

- **[Risk] Compose override merge surprises (lists append).** → Base carries
  zero host bindings; ports/volumes/project live only in overrides; verified
  with `docker compose -f … config` on both paths and an actual dev bring-up
  in the Podman path before commit.
- **[Risk] Operator expects `mes` back after upgrade.** → pod-up refuses with
  the exact rename/migration command; DEPLOYMENT.md carries the two-line
  migration; pod-down learns `--env` so old muscle memory fails loudly, not
  destructively.
- **[Risk] Dev and prod garage keys confuse operators** (same bucket name in
  both). → Different garage directories and volumes make cross-contamination
  impossible; docs show the dev endpoints (`localhost:3901`) next to every
  prod reference.
- **[Trade-off] Port 8081 unused in dev.** Kept free deliberately so a future
  dev web-origin experiment doesn't collide with anything.
- **[Trade-off] Dev has no reverse proxy**, so Grafana is exposed on host
  3002 with Grafana-native auth only. Acceptable on a loopback host; binding
  to `127.0.0.1` is the default and documented.
- **[Risk] `pg_isready`-style drill gives false comfort for dev.** Mitigated
  by also checking the Garage S3 API and Mailpit HTTP, and by documenting
  `bun run test` as the real acceptance gate for a dev environment.

## Migration Plan

1. Implement scripts, compose split, env templates, docs (this change).
2. On this host: `podman pod rm -f mes` (keeps volumes), `docker/pod-up.sh
   --env prod` → drill passes → production equivalent to before the rename.
3. `cp docker/.env.dev.example docker/.env.dev`, fill dev values,
   `docker/pod-up.sh --env dev` → dependency drill passes.
4. Point `backend/.env` at dev (`MES_DATABASE_URL=…@localhost:5433/mes`,
   `MES_TEST_DATABASE_URL=postgres://mes:<dev>@localhost:5433/postgres`,
   `S3_ENDPOINT=http://localhost:3901`, `MES_SMTP_URL=smtp://localhost:1026`),
   `bun run db:migrate && bun run db:seed`, `bun run test` → suite green.
5. Rollback: prod path is one flag away; reverting the rename restores the
   `mes` pod name with the same volumes.

## Open Questions

None — the environment set, ports, isolation model, and migration path are
decided above; anything else can be settled during implementation without
changing the specs.
