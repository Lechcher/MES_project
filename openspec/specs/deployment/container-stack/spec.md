# deployment/container-stack Specification

## Purpose

Defines how the MES system is packaged and run as a set of containers: one
command brings up the frontend, the API, attachment storage, local mail, and a
reverse proxy, with state that survives a restart.

## Requirements

### Requirement: One command brings up the whole system
The stack SHALL be assembled from a shared base file plus one override per
environment. The production override selects the full stack as project
`mes-prod`; the development override selects the dependency set only, as
project `mes-dev`. One documented Compose invocation per environment brings it
up without manual steps. The stack SHALL start every MES service — web client, API, attachment storage, local mail, and reverse proxy — from a single Compose invocation in the `docker/` directory, without any service requiring manual steps first. Production Compose SHALL bind only public ingress ports; internal backing services SHALL not be published on all host interfaces.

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

### Requirement: The web client is served on one public origin
The reverse proxy SHALL be the only public entry point a browser needs, serving
the web client on a single origin, and the browser SHALL NOT need a second host
or port to reach the API. The reverse proxy SHALL be the only public entry point a browser needs, serving the web client on a single origin, and the browser SHALL NOT need a second host or port to reach the API. Production ingress SHALL terminate TLS over HTTPS with a public domain; HTTP SHALL be redirected or refused without serving the application.

#### Scenario: Opening the app

- **WHEN** a browser opens the proxy's published host and port
- **THEN** the MES web client loads and its API calls succeed through the same origin

#### Scenario: Backend is not the browser's origin

- **WHEN** an operator inspects the running stack's published ports
- **THEN** the API is reachable by the web client over the internal network and is not required to be published to the browser

#### Scenario: Production HTTPS-only ingress
- **WHEN** the production stack is reached over plain HTTP
- **THEN** the response does not serve the MES application and redirects or refuses the connection

### Requirement: The API reports health

The API service SHALL expose a health endpoint, and the stack SHALL use it to
decide when the API is ready, so the web client is not served before the API can
answer. The health response SHALL NOT disclose the runtime environment name.

#### Scenario: Healthy API

- **WHEN** the API has started inside the stack
- **THEN** a request to its health endpoint returns a success status reporting the service name, without naming the runtime environment

#### Scenario: Unhealthy API blocks readiness

- **WHEN** the API has not become healthy
- **THEN** dependent services do not treat it as ready

### Requirement: Attachment storage is available from the stack

The stack SHALL include a bundled S3-compatible storage service and SHALL make it
reachable to the API over the internal network, so ticket attachments work
without an external storage deployment.

#### Scenario: Attachments work end to end

- **WHEN** a viewer uploads a file to a ticket and then downloads it
- **THEN** the file is written to and streamed from the bundled storage service

#### Scenario: Storage is configured as a set

- **WHEN** the API starts in the stack
- **THEN** it is given the storage endpoint, region, bucket, and credentials together, and refuses to start if they are incomplete

### Requirement: Local mail is captured

The stack SHALL include a local SMTP sink and SHALL point the API at it, so
password-reset mail is delivered and inspectable without a hosted provider.

#### Scenario: Reset mail is captured

- **WHEN** a password reset is requested while the stack runs
- **THEN** the message is received by the local sink and is inspectable in its web interface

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

### Requirement: Production images run unprivileged and self-contained

Each application image SHALL build the application in a build stage and run from a
runtime stage that does not contain build tooling, SHALL run its process as a
non-root user, and SHALL NOT depend on host-mounted source at runtime.

#### Scenario: Non-root runtime

- **WHEN** the running application container's user is inspected
- **THEN** it is not the root user

#### Scenario: Built artifact, not mounted source

- **WHEN** the application container runs
- **THEN** it serves the built application and requires no source bind mount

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

### Requirement: No secret values are committed

The stack SHALL keep real credentials in a gitignored environment file and SHALL
commit only an example template, so passwords, tokens, and storage keys never
enter version control.

#### Scenario: Only the template is tracked

- **WHEN** the repository's tracked files are inspected
- **THEN** the example environment file is present and any real environment file is excluded

### Requirement: The stack serves the vendored Telegram Web client on its isolated origin

The stack SHALL serve the vendored Telegram Web client on the configured
isolated origin: the web-client image SHALL be built with the configured
Telegram Web origin, the reverse proxy SHALL route that origin's requests onto
the vendored build it already serves, and the proxy's framing policy SHALL
name exactly the configured origin on the MES site and bind the Telegram Web
response's frame ancestors to the configured MES origin.

#### Scenario: The built web client carries the configured origin

- **WHEN** the production stack builds the web-client image with a Telegram Web origin set in its environment file
- **THEN** the built client embeds the Telegram Web client from that configured origin, on both the Compose and the pod bring-up paths

#### Scenario: The proxy serves the Telegram Web origin

- **WHEN** a browser opens the configured Telegram Web origin on the stack's published port
- **THEN** the vendored client's entry document and its assets are served from that origin, and no MES application route or API surface is reachable through it

#### Scenario: Framing is bound in both directions

- **WHEN** the Telegram module frames the isolated Telegram Web origin
- **THEN** the MES site's frame policy permits exactly the configured Telegram Web origin, and the Telegram Web response permits only the configured MES origin as its frame ancestor — no other origin can frame either surface

#### Scenario: An unconfigured origin is a visible stack gap, not a silent embed

- **WHEN** the stack runs with no Telegram Web origin configured
- **THEN** the module keeps failing closed with its configuration error, and the documented example values remain the operator's reference for enabling it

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

### Requirement: Internal backing services are not publicly exposed
PostgreSQL, Garage S3-compatible storage, Mailpit, and any other backing service SHALL bind to loopback or the internal Compose network only and SHALL NOT be published on all host interfaces in production. Development Compose MAY expose local inspector ports for debugging while still preferring loopback or internal routing.

#### Scenario: Database port stays internal
- **WHEN** an operator inspects production stack published ports
- **THEN** PostgreSQL, Garage, and Mailpit are not reachable on all host interfaces from outside the internal network
