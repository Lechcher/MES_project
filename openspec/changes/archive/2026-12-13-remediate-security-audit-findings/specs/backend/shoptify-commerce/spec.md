# Spec Delta

## MODIFIED Requirements

### Requirement: Connect and disconnect Shopify stores
The system SHALL let a permitted user connect a store through the OAuth handshake or a Custom App offline token, archive a connected store, and restore an archived one, and SHALL give every connection a non-empty set of management groups defaulting to all groups. Connection attempts SHALL validate that the shop domain is a Shopify-hosted domain before any server-side request is made; IP addresses, hostnames with ports, and internal endpoints SHALL be rejected. Connections record shop domain, granted scopes, currency, and last sync time; archived stores stop receiving webhooks and serving data while keeping records, credentials, and groups.

#### Scenario: OAuth connect
- **WHEN** a permitted user completes the Shopify OAuth handshake for a store
- **THEN** the store appears as an active connection with its shop domain, granted scopes, currency, and all management groups recorded

#### Scenario: Manual offline-token connect
- **WHEN** a permitted user registers a Custom App offline access token for a shop domain
- **THEN** the store appears as an active connection without any OAuth round trip and with all management groups recorded

#### Scenario: Deactivate a store
- **WHEN** a permitted user archives (deactivates) a connected store
- **THEN** its webhook processing stops, its data leaves every group listing, and its orders, products, payouts, credentials, and groups remain stored

#### Scenario: Restore an archived store
- **WHEN** a permitted user restores an archived store whose credentials are still valid
- **THEN** the store returns to active with its management groups and history intact

#### Scenario: Restore with revoked credentials
- **WHEN** a permitted user restores an archived store whose access token Shopify no longer accepts
- **THEN** the restore is refused with an actionable message and the store stays archived

#### Scenario: Non-Shopify host is refused
- **WHEN** a caller attempts to connect or probe a shop domain that is not a valid Shopify-hosted domain
- **THEN** no server-side request to that host occurs and the connection is refused

### Requirement: Protect store credentials at rest and in transit
The system SHALL encrypt stored access tokens and webhook secrets at rest and SHALL never return them through any query, notification, log, or audit record. Credential material SHALL appear in no API response; masked forms MAY be shown where a setting is surfaced.

#### Scenario: Token never returned
- **WHEN** any store listing or detail is requested through the API
- **THEN** the response contains no access token or webhook secret, in any masked-or-plain form beyond a masked indicator, and none is written to logs or audit records

#### Scenario: Webhook secret stays internal
- **WHEN** webhook validation succeeds or fails for a store
- **THEN** the store's webhook secret is not exposed in the response or in the error detail

## ADDED Requirements

### Requirement: Shopify webhook authentication precedes any store disclosure
Every Shopify webhook SHALL be authenticated against the store's webhook secret over the raw request body before the store is looked up, acknowledged, or processed. Missing or invalid signatures SHALL return a uniform failure. Webhook identifiers SHALL be deduplicated durably, and timestamps outside the configured window SHALL be rejected.

#### Scenario: Valid webhook acknowledged quickly
- **WHEN** Shopify delivers a webhook with a valid HMAC signature
- **THEN** the receiver responds with an HTTP 2xx immediately and processes the payload afterward

#### Scenario: Invalid signature rejected
- **WHEN** a webhook arrives with a missing, malformed, or wrong HMAC signature
- **THEN** the receiver rejects it and performs no data change

#### Scenario: Store is not disclosed before authentication
- **WHEN** an unauthenticated caller probes a shop domain that may or may not be connected
- **THEN** webhook lookups and responses do not distinguish connected stores from unknown stores

#### Scenario: Duplicate delivery is harmless
- **WHEN** the same webhook topic and payload identifier arrives twice
- **THEN** the second delivery causes no duplicate order, fulfillment, or inventory change

#### Scenario: Old webhook is rejected
- **WHEN** a webhook arrives outside the configured timestamp tolerance
- **THEN** it is rejected before any processing

### Requirement: OAuth callbacks are bound to expiring single-use state
OAuth state SHALL be single-use and time-limited, and callback HMAC verification SHALL precede every store-state change or secret exchange. Secret material SHALL be sent only to verified Shopify origins.

#### Scenario: State is single-use and expiring
- **WHEN** a valid state is consumed or has expired
- **THEN** any reuse or late presentation is rejected before any token exchange
