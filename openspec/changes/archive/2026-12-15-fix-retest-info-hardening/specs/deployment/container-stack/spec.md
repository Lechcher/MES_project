# Spec Delta

## MODIFIED Requirements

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
