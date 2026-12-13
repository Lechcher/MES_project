# Spec Delta

## ADDED Requirements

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
