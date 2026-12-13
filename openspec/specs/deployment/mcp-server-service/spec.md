# deployment/mcp-server-service Specification

## Purpose

Lets an AI agent work the bug-report module from the deployed stack itself: the
MCP service runs as a container member of the pod beside the API it calls,
configured through the environment like every other service, and connects to a
client on the same host over its stdio transport.

## Requirements

### Requirement: The MCP service runs as a container member of the deployment

The MCP service SHALL be packaged as a container image built from a tracked
Dockerfile beside the stack's other image definitions, and SHALL be started by
the same one-command pod bring-up that starts the rest of the stack, named after
its service name so it resolves the API and the other services by the names the
stack already uses. The image SHALL carry no credential, token, or key
material.

#### Scenario: The one-command bring-up starts the service with the stack
- **WHEN** an operator brings the deployment up from a clean host state with the documented command
- **THEN** the MCP container reaches a running state together with the other services, and it reaches the API by the same service name the stack's other members use

#### Scenario: The image carries no credential
- **WHEN** the tracked Dockerfile and build context of the MCP service are read
- **THEN** no password, token, or key material appears in them, and the built image contains none

### Requirement: The service is configured entirely through the environment

The service SHALL take its API endpoint and its agent bearer credential from the
environment, sourced from the same secrets file the rest of the stack sources,
validated at startup the same way, so the service holds no configuration of its
own beyond the deployment's shared one.

#### Scenario: The credential comes from the stack's environment
- **WHEN** the deployment starts with the stack's environment sourced
- **THEN** the MCP service reads the API endpoint and the bearer credential from it, and a missing or unset credential fails the startup with a clear error rather than an anonymous service

#### Scenario: No credential is committed
- **WHEN** the tracked configuration of the deployment is read
- **THEN** no bearer credential, token, or password appears in any tracked file

### Requirement: Agents connect over stdio on the same host

The service SHALL serve its tool surface over its existing stdio transport to a
client running on the same host, started through the container runtime's exec
against the running container, and SHALL publish no network listener of its own.
Every tool call SHALL remain authorized by the API's permission matrix exactly
as when the service runs from a host clone — the container adds no authority.

#### Scenario: An agent on the host drives the service through the container
- **WHEN** an agent on the deployment's host starts the service through the container runtime's exec with the reviewer credential in its environment
- **THEN** the tools are listed over stdio, and a review call succeeds against the running API exactly as it does from a host clone

#### Scenario: No network surface of its own
- **WHEN** the deployment's published ports are inspected
- **THEN** the MCP service has none of its own, and a client that cannot execute a process on the host cannot reach its tool surface
