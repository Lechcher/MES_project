# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

### Requirement: Internal backing services are not publicly exposed
PostgreSQL, Garage S3-compatible storage, Mailpit, and any other backing service SHALL bind to loopback or the internal Compose network only and SHALL NOT be published on all host interfaces in production. Development Compose MAY expose local inspector ports for debugging while still preferring loopback or internal routing.

#### Scenario: Database port stays internal
- **WHEN** an operator inspects production stack published ports
- **THEN** PostgreSQL, Garage, and Mailpit are not reachable on all host interfaces from outside the internal network
