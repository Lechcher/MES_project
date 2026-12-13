# deployment/dev-environment Specification

## Purpose

A dependency-only development environment: a small companion stack that provides
the backing services a host-run checkout needs (database, object storage, mail,
metrics), fully isolated from production, so developers and CI can run `bun run dev`
and `bun run test` against real services without touching production state.

## Requirements

### Requirement: The dev environment runs only the backing services

The dev environment SHALL run only the services host-run development and tests
depend on: PostgreSQL, the Garage object store, Mailpit, Prometheus, Grafana,
and the PostgreSQL exporter. It SHALL NOT run the web client, the API, or the
MCP service — those run on the host. cAdvisor SHALL NOT be part of the dev
environment on a rootless runtime (it cannot watch cgroups); if present it is
a documented no-op.

#### Scenario: Dev bring-up contains no app services

- **WHEN** the operator brings up the dev environment
- **THEN** PostgreSQL, Garage, Mailpit, Prometheus, Grafana, and the exporter
  are running, and no container publishes or serves the web client, the API,
  or the MCP endpoint — nothing answers on a web origin

#### Scenario: Host-run toolchain uses the dev services

- **WHEN** the developer runs `bun run dev` or `bun run test` on the host
- **THEN** the backend reaches the dev PostgreSQL on its dev port, stores
  attachments in the dev Garage, captures mail in the dev Mailpit, and the
  test suite creates its per-file test databases on the dev PostgreSQL server

### Requirement: Dev is published on offset ports distinct from production

The dev environment SHALL publish PostgreSQL `5433`, Garage S3 `3901` and S3
admin `3904`, Mailpit SMTP `1026` and HTTP `8026`, Grafana `3002`, and
Prometheus on loopback `9091`. Port `8081` SHALL remain unused (dev publishes
no web origin). Dev SHALL be able to run alongside production on the same host
without a port conflict.

#### Scenario: Dev and prod coexist

- **WHEN** both environments are brought up on the same host
- **THEN** both stay up; every dev port answers while every production port is
  also owned by production, with no overlap

#### Scenario: Dev exposes no public web origin

- **WHEN** a browser requests `http://localhost:8081/` or `http://localhost:8080/`
  while only the dev environment is running
- **THEN** nothing answers on either port, and the dev documentation states the
  app must be started with `bun run dev` instead

### Requirement: Dev state is isolated from production state

The dev environment SHALL keep its state in its own named volumes (`mes-dev-*`),
its own Garage bind-mount directory (`docker/volumes/garage-dev/`), and its own
environment file (`docker/.env.dev`). It SHALL NOT read or write production
volumes, the production Garage directory, or the production environment file,
and production SHALL NOT read `docker/.env.dev`.

#### Scenario: Dev reset leaves production untouched

- **WHEN** the operator purges the dev environment and brings it up again
- **THEN** the dev database is empty (migrations apply cleanly), `docker/volumes/garage-dev/` starts empty, and production volumes and data are unchanged and still in use by production

#### Scenario: Secrets do not cross environments

- **WHEN** either environment file is inspected
- **THEN** neither file references the other's secrets, and no dev credential
  is required to boot production and vice versa

### Requirement: The dev environment is resettable

The dev environment SHALL be disposable: a documented single command tears it
down and removes its volumes and Garage directory, after which bringing it up
again yields a clean, empty stack. Persisting dev state is optional; the
default dev lifecycle SHALL NOT destroy production state under any flag.

#### Scenario: Clean slate

- **WHEN** the operator purges and recreates the dev environment
- **THEN** the next bring-up initializes a fresh database and a fresh Garage
  layout/bucket/key, and `bun run test` passes against it

### Requirement: Dev is configured through its own tracked template

`docker/.env.dev.example` SHALL document every value the dev environment
needs, with development-only placeholder secrets. `docker/.env.dev` SHALL be
gitignored. Missing required dev values SHALL fail the bring-up fast with a
message naming the variable. Production configuration SHALL be unaffected by
the presence or absence of dev files.

#### Scenario: Missing dev secret fails fast

- **WHEN** the operator brings up the dev environment with a required dev
  value unset
- **THEN** the bring-up stops with a message naming the missing variable

#### Scenario: Template documents dev values

- **WHEN** the operator reads the tracked dev example file
- **THEN** it lists every required variable with a placeholder and a note that
  development placeholders are not for production

### Requirement: Host-run tests target the dev database

The backend test suite SHALL remain able to run on the host against the dev
PostgreSQL via `MES_TEST_DATABASE_URL`, with the dev port and dev credentials
in the documented example value, and the dev docs SHALL state the exact
command sequence (bring up dev, create/migrate, run the suite).

#### Scenario: Backend suite against dev

- **WHEN** the operator sets `MES_TEST_DATABASE_URL` to the documented dev value
  and runs `bun run test` in `backend/`
- **THEN** the suite creates its isolated per-file databases on the dev server
  and passes without touching production

### Requirement: Demo data can be loaded in dev only

Because the dev environment and host toolchain run with
`NODE_ENV=development`, the documented seed command (`bun run db:seed` against
the dev database) SHALL load demo data into dev, and the production
environment SHALL continue to refuse seeds.

#### Scenario: Seed loads demo data into dev

- **WHEN** the operator seeds with the documented dev connection
- **THEN** the demo accounts and tickets appear in the dev database and remain
  absent from production
