# deployment/shared-netns-run Specification

## Purpose

The MES container stack can be brought up in a single shared network namespace
when the host's container runtime cannot provide a per-service network, so an
operator on such a host gets the same working stack — same names, same
guarantees — without a second set of configuration.

## Requirements

### Requirement: The stack runs in a single shared network namespace

The stack SHALL be bringable-up with all of its services in one shared network
namespace, with the containers named after the Compose services, so that every
service-to-service reference resolves without any configuration change. A
shared-namespace run SHALL reach the same ready state as the Compose run on the
same public origin, from one documented command driven by the Podman CLI, and
SHALL include the whole service set — application services, monitoring
services, and the MCP service.

#### Scenario: A shared-namespace bring-up resolves every peer
- **WHEN** the operator brings the stack up in a single shared namespace following the documented runbook, with the containers named after the Compose services
- **THEN** each service resolves the others by the same names the tracked configuration already uses — the API reaches its database, attachment store, and mail sink; the web client reaches the API; the metrics scrapes reach every target; the reverse proxy reaches both upstreams; the MCP service reaches the API — and the stack serves the application and the guarded monitoring path on the origin as in the Compose run

#### Scenario: One command brings the pod up from a clean host
- **WHEN** an operator on a Podman host with no stack running executes the documented bring-up command from the `docker/` directory with the stack's environment sourced
- **THEN** the images are built if needed, the pod and every service member — application, monitoring, and MCP — reach a running state without further manual steps, and the command's own verification confirms the application answers on the origin, the monitoring path is guarded, and the metrics targets scrape

#### Scenario: The Compose bring-up is unchanged
- **WHEN** the stack is brought up with the documented Compose command, with the new variables absent or at their defaults
- **THEN** the stack behaves exactly as it did before this capability existed: the same services, the same published ports, the same upstreams, the same ready state

### Requirement: Grafana's HTTP port can be relocated without breaking the origin

Grafana SHALL bind a configurable HTTP port (default `3000`), and the reverse
proxy SHALL route to whatever port Grafana is bound to, so that Grafana can
coexist with the web client — which owns port 3000 — in a single namespace. No
other pair of stack services SHALL need to bind the same TCP port in one
namespace under the documented settings.

#### Scenario: Defaults preserve Compose behavior
- **WHEN** the Grafana port and its proxy upstream are unset or at their defaults
- **THEN** Grafana serves on port 3000 and the monitoring path on the public origin reaches it, exactly as before

#### Scenario: The relocated port coexists with the web client
- **WHEN** the operator sets a Grafana HTTP port other than 3000 and the matching proxy upstream, in a namespace the web client also occupies
- **THEN** Grafana serves on the configured port, the monitoring path on the public origin still answers through the proxy behind its basic-auth guard, and the web client keeps its own port

### Requirement: The degraded mode keeps the stack's security posture

A shared-namespace run SHALL preserve the guarantees of the standard run: no
secret in any tracked configuration file, the monitoring UI reachable only
through the single origin behind basic authentication, and the metrics store
and exporters reachable, at most, on the loopback interface.

#### Scenario: No secret and no second public entry point
- **WHEN** the tracked configuration of the stack is read, or a client from outside the machine probes the metrics store or an exporter
- **THEN** no password, token, or key material appears in any tracked file, and the monitoring plumbing answers only within the machine's loopback

### Requirement: The scripted pod bring-up is documented and verifiable

The project SHALL document the shared-namespace bring-up as a first-class
deployment path driven by tracked scripts and the Podman CLI, covering the
bring-up and teardown commands, the published ports, how the environment is
sourced, what still differs from the Compose run (state volumes, the known
container-metrics limitation of this host's runtime), how the MCP service is
reached by a client on the same host, and the verification drill.

#### Scenario: An operator follows the scripted runbook
- **WHEN** an operator on a Podman host follows the documented runbook from a clean host state
- **THEN** the stack reaches the ready state the runbook describes, verified by the runbook's own drill: the application answers on the origin, the monitoring path is guarded by basic auth, and the metrics targets scrape

#### Scenario: Each deployment path is presented for the host it fits
- **WHEN** an operator reads the deployment documentation
- **THEN** the Compose command is presented for hosts whose runtime provides per-service networks and the scripted shared-namespace bring-up for Podman hosts, each with the condition that justifies it, and neither presented as a hand-run degraded mode

### Requirement: The pod bring-up selects an environment

The pod bring-up and teardown scripts SHALL take an environment selector
(`--env dev|prod`, default `prod`). Production SHALL bring up the existing
full stack as pod `mes-prod`; development SHALL bring up only the dev
dependency set as pod `mes-dev`. Both SHALL refuse to run when their pod
already exists or a needed host port is bound.

#### Scenario: Production bring-up keeps its identity

- **WHEN** the operator runs the pod bring-up with `--env prod` (or no flag)
- **THEN** the full stack comes up as pod `mes-prod` with the same published
  ports, the same named volumes (`mes_*`), the same Garage bind-mount
  directory, and the same secrets file the `mes` pod used before the rename

#### Scenario: Development bring-up starts only the dependencies

- **WHEN** the operator runs the pod bring-up with `--env dev`
- **THEN** pod `mes-dev` runs PostgreSQL, Garage, Mailpit, Prometheus,
  Grafana, and the exporter only — no web client, API, or MCP member — on the
  dev ports, with dev volumes and the dev Garage directory

#### Scenario: Existing pod of the same name blocks bring-up

- **WHEN** the operator runs a bring-up and a pod named `mes-prod` (for
  `--env prod`) or `mes-dev` (for `--env dev`) already exists
- **THEN** the script aborts with a message naming the pod and the teardown
  command to run, and does not modify the existing pod

### Requirement: Teardown is environment-aware and purge is scoped

The pod teardown script SHALL accept the same `--env` selector and SHALL act
only on that environment's pod. With `--purge`, production SHALL remove only
the production volumes and leave the dev environment untouched, and development
SHALL remove the dev volumes and the dev Garage directory and leave production
untouched.

#### Scenario: Purging dev cannot remove production state

- **WHEN** the operator runs teardown with `--env dev --purge` while the
  production pod is running
- **THEN** the production pod, volumes, and Garage directory are unchanged and
  only `mes-dev-*` volumes and `docker/volumes/garage-dev/` are removed

### Requirement: The verification drill matches the environment

After bring-up, the script SHALL verify the environment it created and exit
non-zero when the environment is not whole. The production drill SHALL remain
the application drill (origin answers, guarded monitoring path, metrics
targets). The development drill SHALL check the dependency set instead:
PostgreSQL accepts connections, the Garage S3 API answers and the dev bucket
exists, and Mailpit answers on its HTTP port.

#### Scenario: Dev bring-up verifies dependencies

- **WHEN** the dev bring-up finishes
- **THEN** the drill reports PostgreSQL, Garage, and Mailpit as healthy, or
  the script exits non-zero naming the dependency that failed

#### Scenario: Prod drill is unchanged

- **WHEN** the production bring-up finishes
- **THEN** the same origin / basic-auth / metrics-target checks as before the
  split are run, with the same success criteria
