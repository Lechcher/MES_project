# mcp/bug-report-server Specification

## Purpose

A standalone MCP service that lets AI agents work the bug-report module over the protocol they already speak — listing open reports, reading details and evidence, claiming, and resolving — under the same authorization the app enforces.

## Requirements

### Requirement: The service exposes the report workflow as tools
The MCP server SHALL expose tools to list open reports, read one report's detail, fetch an evidence image, claim a report, and record a resolution with its fixed title, fixed content, and after-fix image, over a local stdio transport, to any MCP-capable client. Claim and resolve tools SHALL require an explicit confirmation input that names the action and the target report; an unconfirmed request SHALL not mutate any report.

#### Scenario: An agent lists open reports
- **WHEN** an agent with review permissions calls the list tool
- **THEN** the tool returns the `OPEN` reports with their identifying fields, newest first

#### Scenario: An agent reads a report's detail
- **WHEN** an agent calls the detail tool for a report it may see
- **THEN** the tool returns the report's fields and the identifiers of its evidence images

#### Scenario: An agent fetches an evidence image
- **WHEN** an agent calls the image tool for an evidence image of a report it may see
- **THEN** the tool returns the image's bytes with its content type

#### Scenario: An agent records a resolution
- **WHEN** an agent calls the resolve tool with the fixed title, the fixed content, and an after-fix image
- **THEN** the report moves to `FIXED` with the resolution recorded, and the tool reports the resolved report

#### Scenario: An agent claims with confirmation
- **WHEN** an agent with review permissions calls the claim tool with the confirmation input naming the target report
- **THEN** the report moves to `IN_PROGRESS` with that principal recorded as its claimant

#### Scenario: An agent resolves with confirmation
- **WHEN** an agent with review permissions calls the resolve tool with the fixed title, fixed content, after-fix image, and confirmation input
- **THEN** the report moves to `FIXED` with the resolution recorded

#### Scenario: Unconfirmed mutation is refused
- **WHEN** a claim or resolve call omits or leaves its confirmation input unset
- **THEN** the call is refused with a stable validation error and no report state changes

### Requirement: Every tool call is authorized against the permission matrix
The server SHALL authorize each call against the connecting principal's roles and permissions — every review tool requiring its review permission — SHALL refuse an unauthorized call with a stable authorization error without performing it, and SHALL NOT offer anonymous access.

#### Scenario: A principal without review permissions claims
- **WHEN** a client whose principal lacks `bug-reports.review.claim` calls the claim tool
- **THEN** the call is refused with a stable authorization error and the report stays unchanged

#### Scenario: A reviewer's claim succeeds
- **WHEN** a client whose principal holds review permissions claims an `OPEN` report
- **THEN** the report moves to `IN_PROGRESS` with that principal recorded as its claimant

#### Scenario: An unauthenticated connection is refused
- **WHEN** a client connects without valid credentials
- **THEN** every tool call is refused and no report data is returned

### Requirement: Failures are stable and diagnosable
Tool failures SHALL carry stable machine-readable codes — not-found, forbidden, validation, invalid-state-transition, and backend-unavailable — so an agent can branch on them without parsing prose.

#### Scenario: Claiming an already-fixed report
- **WHEN** an agent claims a `FIXED` report
- **THEN** the tool fails with the invalid-state-transition code and the report is unchanged

#### Scenario: The API is unreachable
- **WHEN** the MCP server cannot reach the API
- **THEN** the tool fails with the backend-unavailable code naming the failed dependency

### Requirement: The service is installable and documented
The service SHALL be installable from its own directory with the project's package manager, SHALL be configurable by settings for the API endpoint and credentials, and SHALL ship documentation that a human can follow to install and connect a client and that an agent can read to learn the tool surface.

#### Scenario: A human installs and connects a client
- **WHEN** a human follows the documentation to install the service and add it to an MCP client
- **THEN** the client connects and the tools are listed

#### Scenario: An agent reads the tool reference
- **WHEN** an agent reads the shipped documentation before its first call
- **THEN** the documentation names every tool, its inputs, and the permission each requires
