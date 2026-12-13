# Design

## Context

See `proposal.md` for motivation. The current state on this host:

- The runtime is **Podman 6.2.0**; there is no `docker` CLI, so every command in
  the documented shared-namespace runbook (`docker pod create`, `docker run`)
  fails as written.
- No pod exists right now — the stack was torn down after the bug-report
  module's container verification. The base images (postgres 18, garage,
  mailpit, grafana, prometheus, exporters, caddy) are present locally; the app
  images (`mes-backend`, `mes-frontend`) are present but their sources
  (`docker/backend/Dockerfile`, `docker/frontend/Dockerfile`) are tracked and
  rebuildable.
- The MCP service (`mcp/`) is a Bun package with no Dockerfile and no
  deployment path.
- Bridge networking on this host intermittently fails (netavark netlink
  errors), which is why the single-namespace pod is the path that must work
  here.

Constraints that shape the approach: the pod's members share one network
namespace, so only the pod publishes ports and service names resolve through
each container's `/etc/hosts` entry; the API refuses to boot until its Garage
keys exist; secrets live only in `docker/.env` (gitignored, documented by
`.env.example`).

## Goals / Non-Goals

**Goals:**

- One command from a clean host to a fully running, verified stack on the
  Podman CLI — the same service set the runbook documents, nothing more to
  type.
- The MCP service deployed beside the API it calls, configured like every
  other service, reachable by an agent on the same host over stdio.
- Teardown in one command, state volumes preserved by default.
- The Compose bring-up stays exactly as it is — this adds a path, it does not
  move the standard.

**Non-Goals:**

- A new transport for the MCP service (HTTP/SSE stays deferred; the container
  serves stdio to same-host clients only).
- Publishing the MCP service on a port, or any network exposure of it.
- Quadlet/systemd unit generation, or a migration of the Compose path.
- Replacing the monitoring stack or its dashboards.

## Decisions

### 1. Two tracked scripts in `docker/`, driven by the Podman CLI

`pod-up.sh` and `pod-down.sh` sit beside `docker-compose.yml`, `backup.sh`, and
`init-garage.sh`, following the same shell style (strict mode, tracked `.env`
sourcing, clear failure messages).

- **Alternative: systemd quadlet units.** Rejected — quadlet is tied to a
  systemd user session on one host; the repository's other deployment
  artifacts are portable shell plus Compose, and a script also serves hosts
  without systemd.
- **Alternative: docs-only rewrite.** Rejected — that is the status quo and it
  demonstrably fails: ~15 ordered commands with hand-managed waits is how the
  stack ended up not running.
- **Alternative: `podman-compose`/`podman play kube`.** Rejected — the pod
  path exists precisely because Compose's bridge network is unreliable on this
  host, and translating Compose to kube YAML would re-couple the two paths.

The scripts are **additive and idempotent-aware**: `pod-up.sh` refuses to
create a second pod with the same name (prints how to proceed: teardown or
reuse), builds images only when missing or older than their context, and
`pod-down.sh` keeps named volumes unless `--purge` is passed.

### 2. The pod is named `mes` and members keep Compose service names

The shared-namespace guarantee — every service-to-service name resolving
unchanged — is the reason the runbook exists, so the pod keeps the documented
name and each container keeps its Compose service name (`postgres`, `garage`,
`mailpit`, `backend`, `frontend`, `postgres_exporter`, `cadvisor`, `grafana`,
`prometheus`, `caddy`). The new member is named `mcp`, its image
`localhost/mes-mcp:latest` beside `mes-backend`/`mes-frontend`.

### 3. The MCP image is a small Bun image built from `mcp/`

`docker/mcp/Dockerfile` builds from the official Bun image
(`oven/bun:<version>-alpine`), installs with `--frozen-lockfile` against the
tracked `bun.lock`, and runs the service's entrypoint. No credential is copied
in — the container receives `MES_API_URL` and the agent bearer credential from
the environment at run time, exactly like `backend`.

- **Alternative: node-based image.** Rejected — the service is Bun-native;
  running it under node needs a compile step and a second runtime for no gain.
- **Alternative: distroless.** Rejected — `podman exec` into the service needs
  a shell to start it for a stdio client; distroless would push the exec into
  an entrypoint change in service code.

### 4. Agents connect through `podman exec -i`, credential carried by the container

A same-host client runs `podman exec -i mcp bun run src/index.ts` (exact
invocation documented) and speaks MCP over that stdio pipe. The container's own
environment — sourced from the same `.env` the stack uses — already holds the
API endpoint and the bearer credential, so the exec passes nothing secret on the
command line (where it would land in shell history and `ps`).

- **Alternative: require the client to pass the credential at exec.**
  Rejected — duplicates the stack's single environment source and leaks the
  token into process listings.
- **Alternative: an HTTP transport behind Caddy.** Deferred by design (see the
  bug-report module's design open questions); the container makes that a later
  additive change rather than a prerequisite.

### 5. Start order with real waits, and a self-verifying drill

`pod-up.sh` follows the runbook's order with its waits made explicit:

1. build images (backend, frontend, mcp) — layer cache makes this cheap;
2. create the pod with the documented published ports
   (`8080:80`, `5432`, `3900`, `3903`, `1025`, `8025`, `127.0.0.1:9090`),
   warning when a port is already bound (the shared-namespace/host-network
   foot-gun);
3. state services (postgres, garage, mailpit), then **wait** for
   `pg_isready` via `podman exec`;
4. run `init-garage.sh` (unchanged — it targets the published `3900`), then
   start the API and wait for its health endpoint;
5. frontend, then the monitoring services (exporters, grafana, prometheus),
   then caddy last;
6. start `mcp` (it only needs the API);
7. one `podman restart prometheus` if its targets came up late — the runbook's
   known `/etc/hosts` timing quirk;
8. **drill**: curl the origin (expect 200/307), curl `/grafana/` (expect 401),
   query Prometheus `/api/v1/targets` (expect every job `up`); the script
   exits non-zero if the origin check fails.

`pod-down.sh` removes the pod (`podman pod rm -f mes`), leaving the named
volumes (`mes_pgdata`, `mes_backend-data`, …) so a later Compose run or
`pod-up.sh` reuses the same state; `--purge` also removes them.

### 6. Documentation is rewritten in place, not added beside

`docs/DEVELOPMENT.md` §14 becomes the scripted path: the commands are the two
scripts, and the prose keeps what the scripts cannot show — the port map, the
environment sourcing, the known differences from Compose, the MCP exec
invocation, and the drill. `mcp/README.md` gains the container connection
beside the host install. The fallback framing and the raw `docker run` blocks
are removed (the scripts are the runbook now).

## Risks / Trade-offs

- **Bridge creation fails again mid-script** (the pod silently shares the host
  network) → step 2 checks each published port with `ss -ltn` before creating
  the pod and aborts with the runbook's explanation rather than half-starting.
- **The Bun base image is not present and the host is offline** → the build
  step fails with the pull error; the script prints the exact image name to
  fetch once. All other images are already local.
- **One exec = one MCP session** → an agent that expects a long-lived daemon
  reconnects per client; documented as the expected stdio usage, and the
  deferred HTTP transport is the answer when remote agents arrive.
- **The script hides the runbook's manual steps** → every step it automates
  stays printed as it runs (no silent waiting), so the output doubles as the
  literate version of the old runbook.
- **cadvisor's root-cgroup limitation** → unchanged, documented in §14; the
  stack-overview dashboard shows fewer per-container series on this host.

## Migration Plan

1. Add the scripts, the MCP Dockerfile, and the rewritten §14 in one commit.
2. Bring the stack up with `./pod-up.sh` from `docker/` on a clean host; the
   drill at the end is the acceptance check.
3. Rollback: `./pod-down.sh` (volumes kept); the Compose path and prior
   documentation remain valid — the scripts add a path, they replace no
   existing behavior.

## Open Questions

- None that block implementation. The deferred HTTP/SSE transport for the MCP
  service becomes an additive change on top of the container (new port,
  Caddy route, transport flag in `mcp/`) and can be proposed separately.