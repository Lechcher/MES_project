# Proposal

## Why

The repository has a single deployment shape: one full-stack environment
(`docker/pod-up.sh` / `docker-compose.yml`) that doubles as "the deployment" and
"the thing you click in a browser". There is no supported way to run only the
dependencies (database, object storage, mail, metrics) as a stable target for
host-run development and `bun run test`, and no separation between a throwaway
experimental environment and the production stack. Testing currently risks
polluting the same volumes, credentials, and ports the production deployment
uses. This change splits the deployment into two environments with one shared
codebase: **production** (the existing full stack, renamed and documented) and
**dev** (a dependency-only environment behind different ports, volumes, and
secrets, which the host-run toolchain targets).

## What Changes

- **Dev environment (new).** A dependency-only stack for host-run development
  and tests: PostgreSQL, Garage (S3), Mailpit, Prometheus and Grafana (+ the
  postgres exporter) — and nothing else. The API, web client and MCP service
  run on the host (`bun run dev` / `bun run test`), not in the dev stack.
  Published on offset ports (PostgreSQL `5433`, Garage `3901`/`3904`, Mailpit
  `1026`/`8026`, Grafana `3002`, Prometheus `127.0.0.1:9091`), with its own
  named volumes (`mes-dev-*`), its own Garage bind-mount directory
  (`docker/volumes/garage-dev/`), and its own environment file
  (`docker/.env.dev`); no `MES_PUBLIC_ORIGIN` web origin is published.
- **Production environment (renamed).** The existing full stack becomes
  `mes-prod` (pod) / compose project `mes-prod`, keeping its current ports,
  named volumes (`mes_*`), Garage directory, and secrets. **BREAKING** for the
  pod path: the running `mes` pod is retired and recreated as `mes-prod`
  (documented migration; volumes unchanged, so no data is migrated).
- **Pod scripts gain an environment selector.** `docker/pod-up.sh --env
  dev|prod` and `docker/pod-down.sh --env dev|prod` (default `prod`). Prod
  behaves as today under the new pod name; dev brings up only the dependency
  set, waits for PostgreSQL, initializes a *dev* Garage bucket/key into
  `docker/.env.dev`, and runs no app images.
- **Compose splits into base + overrides.** `docker-compose.yml` keeps the
  shared service definitions; `docker-compose.prod.yml` selects the full
  application stack (app services + current ports/volumes), and
  `docker-compose.dev.yml` selects the dependency-only set with dev
  ports/volumes. Dev and prod use separate `.env` files; dev never inherits
  production secrets.
- **Environment files.** `docker/.env.prod` is introduced for production
  (falling back to the legacy `docker/.env` with a deprecation warning);
  `docker/.env.dev` is introduced for dev and is the only file dev reads.
  Tracked examples document both.
- **Docs.** `docs/DEPLOYMENT.md`, `docs/DEVELOPMENT.md`, and `AGENTS.md` are
  updated to describe the two environments, the port maps, the seed/test
  workflow against dev, and the `mes` → `mes-prod` migration step.

## Capabilities

### New Capabilities

- `deployment/dev-environment`: the dependency-only dev environment — its
  service set, published ports, isolated state (volumes, Garage directory,
  secrets), setup/reset workflow, and how host-run development and tests bind
  to it (including the test database URL).

### Modified Capabilities

- `deployment/shared-netns-run`: the pod bring-up/teardown scripts gain an
  `--env` selector and manage two named pods (`mes-prod`, `mes-dev`); the dev
  variant starts only the dependency set.
- `deployment/container-stack`: the single Compose file becomes a base plus
  per-environment override files; the production override reproduces the
  current full stack under project `mes-prod`, the dev override selects the
  dependency-only set under project `mes-dev`.

## Impact

- **Scripts** — `docker/pod-up.sh`, `docker/pod-down.sh` gain `--env`; the
  verification drill runs the full app checks on prod only (dev has no app to
  check) and a dependency-level check (Postgres accepts connections, Garage
  reachable, Mailpit UI answers) on dev.
- **Compose** — `docker/docker-compose.yml` refactored into base +
  `docker-compose.prod.yml` + `docker-compose.dev.yml`; `docker-compose`
  users switch to `-f docker-compose.yml -f docker-compose.<env>.yml`.
- **Environment** — `docker/.env.dev` (new, gitignored), `docker/.env.prod`
  (optional; supersedes `docker/.env`), `docker/.env.dev.example`, and an
  updated `.env.example`.
- **State** — prod volumes keep their current names (`mes_pgdata`, …); dev
  uses `mes-dev-*` volumes and `docker/volumes/garage-dev/`.
- **Docs** — `docs/DEPLOYMENT.md` (split into two environment sections +
  migration), `docs/DEVELOPMENT.md` (§5/§14: dev target on port 5433,
  `MES_TEST_DATABASE_URL`), `AGENTS.md` (one-line stack description).
- **Not affected** — application code, the GraphQL contract, the MCP service,
  backup/restore behavior (backups target prod state; dev is disposable),
  and the Compose prod semantics (ports, volumes, secret handling unchanged).
