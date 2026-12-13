# Spec Delta

## MODIFIED Requirements

### Requirement: One command brings up the whole system

The stack SHALL be assembled from a shared base file plus one override per
environment. The production override selects the full stack as project
`mes-prod`; the development override selects the dependency set only, as
project `mes-dev`. One documented Compose invocation per environment brings it
up without manual steps.

#### Scenario: Full stack starts
- **WHEN** an operator runs the documented production Compose command from `docker/`
- **THEN** the web client, API, Garage S3, Mailpit, monitoring services, and
  reverse proxy all reach a running state as project `mes-prod`

#### Scenario: Dev bring-up starts only the dependencies
- **WHEN** an operator runs the documented development Compose command from
  `docker/`
- **THEN** the PostgreSQL, Garage, Mailpit, Prometheus, Grafana, and exporter
  services start as project `mes-dev` and no application container is created

#### Scenario: A service waits for its dependency
- **WHEN** the stack starts and the API is not yet accepting connections
- **THEN** the reverse proxy does not serve the app as ready until the API is healthy

### Requirement: State survives container recreation

Database, generated exports, and stored attachments SHALL be kept on persistent
volumes so that stopping and recreating the containers does not lose them.
Production SHALL keep the volume names and Garage bind-mount directory used by
the pre-split stack, so existing production state carries over without
migration; development SHALL use `mes-dev-*` volumes and its own Garage
directory.

#### Scenario: Data survives a restart
- **WHEN** the stack is stopped and started again
- **THEN** previously created records, exported artifacts, and stored attachments are still present

#### Scenario: Production data survives the environment split
- **WHEN** the production project is recreated from the split Compose files
- **THEN** the pre-split production database, exports, and attachments are the ones the stack uses — no copy or migration is required

### Requirement: Configuration is externalized and validated

Service configuration SHALL be supplied through environment values read by the
Compose stack, SHALL have a tracked example template per environment, and the
API SHALL fail fast and report missing required values rather than starting
misconfigured. The production environment SHALL read `docker/.env.prod`
(falling back to the legacy `docker/.env` with a deprecation warning); the
development environment SHALL read `docker/.env.dev` only.

#### Scenario: Missing required values fail fast
- **WHEN** the API starts without a required secret or storage setting in production
- **THEN** it exits with a message naming the missing values instead of starting

#### Scenario: Example template lists the values
- **WHEN** an operator reads the tracked example environment file for either environment
- **THEN** it lists every value that environment needs, with placeholder or local defaults and no real secrets

#### Scenario: Dev never reads production secrets
- **WHEN** the development Compose command runs with only `docker/.env.dev` present
- **THEN** it comes up (or fails fast naming the missing dev values) without consulting `docker/.env.prod` or the legacy `docker/.env`

## ADDED Requirements

### Requirement: Compose is composed from a base file plus one override per environment

`docker-compose.yml` SHALL define the services shared by both environments
with no environment-specific host bindings. The production override SHALL
supply the prod project name, ports, volumes, Garage directory, and the
application services; the development override SHALL supply the dev project
name, dev ports, `mes-dev-*` volumes, and the dev Garage directory. An
environment is selected by passing the base file plus that override and env
file; there SHALL be no other supported invocation.

#### Scenario: Production keeps its published ports
- **WHEN** the production Compose command is run and the host is inspected
- **THEN** ports 8080, 5432, 3900, 3903, 1025, 8025 and loopback 9090 are
  published exactly as before the split

#### Scenario: Development publishes the dev offsets
- **WHEN** the development Compose command is run
- **THEN** PostgreSQL 5433, Garage 3901 and 3904, Mailpit 1026 and 8026,
  Grafana 3002, and Prometheus on loopback 9091 are published, and port 8081
  and a web origin remain unpublished

#### Scenario: The base file alone is not a supported bring-up
- **WHEN** the base file is used without an override
- **THEN** no service publishes a host port, so the bring-up is intentionally
  unusable on its own and the documentation directs the operator to the
  per-environment command
