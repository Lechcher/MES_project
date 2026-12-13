# Tasks

## 1. Environment files

- [x] 1.1 Create `docker/.env.dev.example` documenting every dev value (dev DB password placeholder, garage secrets, Grafana dev admin, S3 key placeholders, `MES_TEST_DATABASE_URL` example pointing at port 5433, explicit "development only, never production" header) and verify it lists everything `docker-compose.dev.yml` and the dev pod path require — verify by cross-checking every interpolated variable in the override file
- [x] 1.2 Update `docker/.env.example` to describe the production environment (`docker/.env.prod`, legacy `docker/.env` fallback) and point to `.env.dev.example` for the dev counterpart — verify every variable the prod override interpolates appears in it
- [x] 1.3 Confirm `.gitignore` covers `docker/.env`, `docker/.env.dev`, `docker/.env.prod` and `docker/volumes/`; verify with `git check-ignore -v` on each path

## 2. Compose split (base + overrides)

- [x] 2.1 Refactor `docker/docker-compose.yml` into a base file: shared service definitions (postgres, garage, mailpit, prometheus, grafana, postgres_exporter) with no published ports, no project name, no environment-specific volume names (only the shared `garage.toml` mount stays in the base; the environment-specific data/meta mounts live in the overrides); verify the file is valid YAML and `grep -nE 'ports:|name:|mes_' docker/docker-compose.yml` returns nothing — done, verified with `podman compose ... config`
- [x] 2.2 Create `docker/docker-compose.prod.yml`: project `mes-prod`, explicit `mes_*` volume names (continuity with pre-split state), current port set on 8080/5432/3900/3903/1025/8025/127.0.0.1:9090, `docker/volumes/garage` Garage directory, plus the application services (backend, frontend, caddy, cadvisor) and Grafana on 3000 behind Caddy — verify `docker compose -f docker-compose.yml -f docker-compose.prod.yml config` (or `podman compose`) renders a stack identical in service set, ports, and volumes to the pre-split file
- [x] 2.3 Create `docker/docker-compose.dev.yml`: project `mes-dev`, dev ports (5433, 3901, 3904, 1026, 8026, grafana 3002, prometheus 127.0.0.1:9091), `mes-dev-*` volumes, `./volumes/garage-dev` Garage directory, `GF_SERVER_HTTP_PORT=3002`, no app services — verify the rendered config publishes exactly the dev port set and contains no backend/frontend/caddy services
- [x] 2.4 Create `docker/prometheus.dev.yml` (no cadvisor job; postgres_exporter + prometheus self + garage) — verify `promtool check config` passes or the YAML/job list matches the spec (no cadvisor job) when promtool is unavailable

## 3. Pod scripts: environment selector

- [x] 3.1 `docker/pod-up.sh`: parse `--env dev|prod` (default `prod`, unknown flag exits 2), load `.env.dev` for dev, and for prod load `.env.prod` with fallback to legacy `.env` plus a deprecation warning on stderr — verify `bash -n`, and verify each branch prints which file it sourced
- [x] 3.2 `pod-up.sh` dev path: pod `mes-dev`, dependency services only (postgres, garage, mailpit, postgres_exporter, grafana with `GF_SERVER_HTTP_PORT=3002`, prometheus with `prometheus.dev.yml` on 127.0.0.1:9091), dev port set, `mes-dev-*` volumes, `docker/volumes/garage-dev` bind mount, no image builds (app images must not be required) — verify the script source shows no backend/frontend/mcp/caddy invocations on the dev path
- [x] 3.3 `pod-up.sh` prod path: rename pod `mes` → `mes-prod`, keep ports/volumes/garage dir/images/drill unchanged apart from the name — verify `diff`-level review against the previous script shows only the rename, flag plumbing, and message strings changed on that path
- [x] 3.4 Dev drill + gate: dev brings up waits for PostgreSQL (`pg_isready` via `podman exec`), checks Garage S3 answers and Mailpit answers on 8026, exits non-zero naming the failed dependency; prod keeps the existing origin/grafana/prometheus drill unchanged — verify by reading the script and by the integration runs in group 6
- [x] 3.5 `docker/pod-down.sh`: same `--env` selector and `mes-dev`/`mes-prod` names; `--purge` on dev also removes `docker/volumes/garage-dev/`; prod purge semantics unchanged; both refuse unknown flags — verify `bash -n` and a `--env bogus` run exits 2
- [x] 3.6 `docker/init-garage.sh`: add `--env dev|prod` (default `prod`) targeting the dev Garage and printing dev keys with instructions to add them to `backend/.env` (key `mes-dev-s3-bucket` in the dev store) — verify dev keys differ from prod and are scoped to the dev garage
- [x] 3.7 Guard the rename: when the legacy `mes` pod exists and `--env prod` is requested, abort with the exact migration command (`podman pod rm -f mes`) instead of port-conflict errors — verify by reading the guard and (if a `mes` pod exists at implementation time) observing the refusal
- [x] 3.8 `docker/backup-lib.sh`: change the fallback project default `mes` → `mes-prod` and the docs comment accordingly (label auto-detection path unchanged) — verify `grep -n 'mes-prod' docker/backup-lib.sh`

## 4. Backend test wiring

- [x] 4.1 Confirm `backend/src/db/test-db.ts` works against the dev PostgreSQL by running `MES_TEST_DATABASE_URL=postgres://mes:<dev-password>@localhost:5433/postgres bun test` against a running dev environment — verify the suite passes (known baseline failures, if any, identical to `localhost:5432`)
- [x] 4.2 Verify `bun run db:migrate` and `bun run db:seed` against the dev database succeed with `NODE_ENV=development` and that the seeded demo account can sign in via the API on the host — verify with the documented commands

## 5. Documentation

- [x] 5.1 Rewrite `docs/DEPLOYMENT.md` around the two environments: environment matrix (ports, volumes, Garage dir, secrets, purpose), per-environment quickstart, pre-split → `mes-prod` migration steps, backups scoped to prod — verify every command in it matches the scripts as implemented (grep each invocation)
- [x] 5.2 Update `docs/DEVELOPMENT.md` (§5/§14 area): dev bring-up, `backend/.env` values for dev (`MES_DATABASE_URL`, `MES_TEST_DATABASE_URL`, `S3_ENDPOINT=http://localhost:3901`, `MES_SMTP_URL=smtp://localhost:1026`), seed/test commands — verify each documented command runs as written
- [x] 5.3 Update `AGENTS.md` stack line to mention the two environments and `docker/docker-compose.{prod,dev}.yml` — verify the wording matches the final file names
- [x] 5.4 Check for stale references to a single `mes` pod / single `docker-compose.yml` invocation across `docs/`, `README.md`, `mcp/README.md`, and `openspec/` (excluding archives) — verify `grep -rn "pod-up.sh\|pod-down.sh\|docker-compose.yml" --include='*.md' . | grep -v node_modules | grep -v archive` shows only intentional hits

## 6. Integration verification (this host)

- [x] 6.1 Migration rehearsal: `podman pod rm -f mes`, then `docker/pod-up.sh --env prod` — verify the drill passes and `podman pod inspect mes-prod` shows the `mes_*` volumes attached (data preserved)
- [x] 6.2 Dev bring-up: `docker/pod-up.sh --env dev` — verify the drill passes, `podman ps --pod` shows only the six dependency services, and port 8081/8080 have no listener
- [x] 6.3 Dev isolation: with both environments up, run `docker/pod-down.sh --env dev --purge` and confirm production is untouched (`podman pod inspect mes-prod` succeeds, counters unchanged) — then bring dev back up
- [x] 6.4 Compose path lint: with a Compose-capable runtime available (or `podman compose`), render and dry-create both environment stacks (`config --quiet`) — verify both render without errors and the dev config contains no app services
- [x] 6.5 Final consistency sweep: `grep -rniE '\bmes\b' docker/*.sh docker/*.yml docs/DEPLOYMENT.md` reviewed for unintended legacy references; `bash -n` all changed shell scripts — verify output clean

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
