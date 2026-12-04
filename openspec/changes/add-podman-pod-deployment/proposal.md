# Proposal

## Why

On this host the documented single-namespace bring-up is unusable as written: the
runbook drives the `docker` CLI, which is not installed (the runtime is Podman
6.2.0), no pod currently exists, and standing the whole stack back up by hand
means re-issuing ~15 ordered `podman run` commands with hand-managed
environment, waits, and the Garage key step. The new MCP bug-report service —
shipped in the previous change — has no deployment story at all: it only runs
from a host clone, so an operator or agent machine has no supported way to run
it beside the stack it serves.

## What Changes

- **Scripted pod bring-up.** `docker/pod-up.sh` brings the whole stack up with
  the Podman CLI in one command: it builds the app images from the tracked
  Dockerfiles, creates the `mes` pod with the documented published ports,
  starts every service in dependency order with readiness waits
  (`pg_isready`, Garage key initialization, API health), and prints the
  verification drill's result. `docker/pod-down.sh` tears the pod down,
  optionally keeping the state volumes.
- **Full stack.** The pod runs the complete service set — postgres, garage,
  mailpit, backend, frontend, postgres_exporter, cadvisor, grafana,
  prometheus, and caddy — with Grafana's relocated HTTP port and the
  loopback-only metrics publish, exactly as the shared-namespace runbook
  describes.
- **MCP service as a pod member.** A new `docker/mcp/Dockerfile` builds the MCP
  service into the pod as service `mcp`, configured entirely through the
  environment (API endpoint and the agent's bearer credential, sourced from
  `docker/.env`, never committed). Agents connect over the service's existing
  stdio transport through `podman exec -i` on the same host — no new transport
  and no code change to the service.
- **Documentation.** The shared-namespace section of `docs/DEVELOPMENT.md` is
  rewritten for the Podman CLI and reframed from a degraded fallback into a
  first-class scripted deployment; `mcp/README.md` documents the container
  connection beside the host install.

## Capabilities

### New Capabilities

- `deployment/mcp-server-service`: the MCP bug-report service runs as a
  container member of the deployment, environment-configured, reachable only
  through the stack's own authorization, and connectable over its stdio
  transport by an agent on the same host.

### Modified Capabilities

- `deployment/shared-netns-run`: the shared-namespace run becomes a complete,
  scripted, Podman-native bring-up — one command, the full service set
  including monitoring, readiness waits, and a self-verifying drill —
  documented as a first-class deployment path rather than a hand-run fallback;
  the pod's service set gains the MCP service.

## Impact

- **New files** — `docker/pod-up.sh`, `docker/pod-down.sh`,
  `docker/mcp/Dockerfile`; the pod gains an `mcp` member and a
  `mes-mcp` build.
- **Docs** — `docs/DEVELOPMENT.md` §14 rewritten (Podman CLI, full stack,
  MCP service and its `podman exec` connection), `mcp/README.md` extended
  with the container path.
- **Unchanged** — the Compose bring-up (still the standard path on hosts with
  working bridges), all application code, the MCP service's tool surface and
  stdio transport, and the stack's volumes, ports, and secret handling. No new
  dependency: the MCP service reuses its existing
  `@modelcontextprotocol/sdk`.