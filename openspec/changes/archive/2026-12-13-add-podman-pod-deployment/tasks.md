# Tasks

## 1. MCP container image

- [x] 1.1 Write `docker/mcp/Dockerfile` building the MCP service from `mcp/` on the official Bun Alpine image, installing with `--frozen-lockfile` against the tracked `bun.lock` and running the service's existing entrypoint; verify `podman build -f docker/mcp/Dockerfile -t mes-mcp:latest ..` (context `mcp/`) succeeds and the image contains the service source
- [x] 1.2 Verify the image carries no credential: grep the Dockerfile and build context for token/key/password patterns and confirm none, and confirm `podman run --rm mes-mcp:latest` without `MES_API_URL`/credential fails at startup with a clear error instead of an anonymous service

## 2. Pod bring-up script

- [x] 2.1 Write `docker/pod-up.sh` following the tracked shell style (strict mode, `.env` sourcing, clear failures): check `podman` and `docker/.env` exist, check each published port with `ss -ltn` before creating the pod and abort with the runbook's shared-namespace explanation when one is bound, refuse when a pod named `mes` already exists and print how to proceed
- [x] 2.2 Build the app images in the script (backend, frontend, mcp — rebuilt only when missing or older than their contexts); verify a second run on a warm host skips the builds and still succeeds
- [x] 2.3 Create the `mes` pod with the documented published ports (`8080:80`, `5432`, `3900`, `3903`, `1025`, `8025`, `127.0.0.1:9090`) and start the services in the runbook's order with real waits: postgres/garage/mailpit first, `pg_isready` via `podman exec`, then `init-garage.sh`, then the API with a health-endpoint wait, then frontend, monitoring (exporters, grafana, prometheus), caddy last, then `mcp`; verify every step prints its action as it runs
- [x] 2.4 Add the known post-start fix-ups: one conditional `podman restart prometheus` after everything is up (the `/etc/hosts` timing quirk); verify the restart happens only when Prometheus's targets were late
- [x] 2.5 End the script with the verification drill — origin answers 200/307, `/grafana/` answers 401, every Prometheus target `up`, the `mcp` container running — exiting non-zero when the origin check fails; verify a deliberately broken run (backend stopped by hand) fails the drill with a non-zero exit

## 3. Teardown script

- [x] 3.1 Write `docker/pod-down.sh`: remove the `mes` pod and keep the named volumes by default, with a `--purge` flag that also removes them; verify after teardown that `podman pod ls` is empty, `podman volume ls` still lists `mes_pgdata`, and `--purge` removes it

## 4. MCP service connection through the pod

- [x] 4.1 Document and verify the stdio connection: with the stack up, drive a minimal MCP client over `podman exec -i mcp <entrypoint>` using the seeded reviewer credential from `docker/.env`, and verify the initialize/list-tools handshake succeeds and `list_open_bug_reports` returns the seeded `OPEN` reports newest first
- [x] 4.2 Verify the boundary: the `mcp` container publishes no port (compare the pod's published ports with the documented set), a claim through the container with a non-reviewer credential is refused by the API with the stable authorization error, and `podman inspect mcp` shows the credential comes from the environment with no secret in any tracked file

## 5. Documentation

- [x] 5.1 Rewrite the shared-namespace section of `docs/DEVELOPMENT.md` for the scripted path: the two commands as the runbook, the port map, the environment sourcing, what still differs from the Compose run (state volumes, the cadvisor root-cgroup limitation), the MCP exec invocation, and the drill; verify every documented command matches the scripts exactly (grep each invocation against the script and the flag names)
- [x] 5.2 Extend `mcp/README.md` with the container path beside the host install (prerequisite, exec invocation, credential from the stack environment, per-session stdio usage); verify a fresh reader can reproduce the verified 4.1 handshake from the README alone
- [x] 5.3 Extend `docker/.env.example` with the MCP service's variables (API endpoint, agent bearer credential) documented as required for the pod path; verify `set -a; . ./.env.example; set +a` fails only on the placeholders the example itself marks

## 6. Integration verification

- [x] 6.1 Full cycle on a clean host: `pod-down.sh --purge`, then `pod-up.sh`, and verify the drill passes end to end (origin, guarded monitoring, metrics targets, agent session via 4.1)
- [x] 6.2 Idempotence and safety: a second `pod-up.sh` refuses cleanly without disturbing the running pod; `bash -n` passes on both scripts and shellcheck (when available) reports no errors
- [x] 6.3 Confirm the Compose path is untouched: `git diff` shows no change to `docker-compose.yml`, `docker/backend/`, or `docker/frontend/`, and the app images still build for Compose unchanged

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.