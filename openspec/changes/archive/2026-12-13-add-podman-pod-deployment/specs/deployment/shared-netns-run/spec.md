# Spec Delta

## MODIFIED Requirements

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

## REMOVED Requirements

### Requirement: The degraded-mode bring-up is documented and verifiable

**Reason**: The shared-namespace run is no longer a hand-run degraded fallback —
it becomes a scripted one-command deployment path for Podman hosts, so the
requirement that mandates documenting it as a fallback with the broken-bridge
condition is replaced.

**Migration**: Follow the documented Podman bring-up command instead of the
hand-written runbook; the replacement requirement keeps every guarantee the
removed one held — naming rule, published ports, environment sourcing, the
known differences from the Compose run, and the verification drill.

## ADDED Requirements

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