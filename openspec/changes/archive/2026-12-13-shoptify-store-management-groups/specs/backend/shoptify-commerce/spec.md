## MODIFIED Requirements

### Requirement: Connect and disconnect Shopify stores
The system SHALL let a permitted user connect a store through the OAuth handshake or a Custom App offline token, archive a connected store, and restore an archived one, and SHALL give every connection a non-empty set of management groups defaulting to all groups. Connections record shop domain, granted scopes, currency, and last sync time; archived stores stop receiving webhooks and serving data while keeping records, credentials, and groups.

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

### Requirement: Authorize and audit commerce operations
Every commerce query and mutation SHALL be authorized on the server under the same permission model as the platform's other apps — including the module's access matrix — and every administrative write (store connection, management-group change, store deletion, rule change, expense entry, bulk operation) SHALL append an audit event naming the module, actor, resource, and changed fields with secrets redacted.

#### Scenario: Forbidden operation denied
- **WHEN** a caller without commerce access calls a commerce operation directly
- **THEN** the operation is denied and no data changes

#### Scenario: Admin write audited
- **WHEN** a permitted user changes an automation rule, a store's management groups, or deletes a store
- **THEN** an audit event records the module, actor, resource, and changed fields, with no secret values

## ADDED Requirements

### Requirement: Assign management groups to each store
Each connected store SHALL carry a non-empty set of management groups — `ORDERS`, `CATALOG`, `CUSTOMERS`, `FINANCE`, and `AUTOMATION` — that a permitted user can change. The set SHALL default to all five on connect, persist across archive and restore, and be recorded as an audit event whenever it changes.

#### Scenario: Groups default on connect
- **WHEN** a store is connected through OAuth or a manual token
- **THEN** it manages all five groups

#### Scenario: Change a store's groups
- **WHEN** a permitted user replaces a store's groups with a different non-empty subset
- **THEN** the store's recorded groups become that subset and the stored order, catalog, customer, finance, and automation data of the store is not modified

#### Scenario: Reject an empty or unknown group set
- **WHEN** a permitted user submits no groups or a value outside the five group codes
- **THEN** the request is rejected with a validation error and the stored groups are unchanged

#### Scenario: Group change is audited
- **WHEN** a permitted user changes a store's groups
- **THEN** an audit event records the store, the actor, the previous and resulting groups, and no credentials

### Requirement: Restrict commerce data to a store's management groups
The system SHALL return data only from stores that manage the matching group: orders, order detail, and order exports for `ORDERS`; products and variants for `CATALOG`; customer profiles and their order aggregates for `CUSTOMERS`; payouts and order costs for `FINANCE`; and automation rules for `AUTOMATION`. Webhook ingestion SHALL keep storing every active store's events regardless of its groups.

#### Scenario: Order board excludes stores without ORDERS
- **WHEN** a permitted user lists orders and a connected active store does not manage `ORDERS`
- **THEN** no order from that store appears, even when the listing is filtered to that store

#### Scenario: Order detail outside the group is not found
- **WHEN** a permitted user requests the detail of an order whose store does not manage `ORDERS`
- **THEN** the detail resolves as not found and no order data is returned

#### Scenario: Catalog limited to CATALOG stores
- **WHEN** a permitted user lists products or updates a variant belonging to a store that does not manage `CATALOG`
- **THEN** the product is absent from listings and the update is refused

#### Scenario: Customer aggregates only count CUSTOMERS stores
- **WHEN** customer profiles are listed and some stores do not manage `CUSTOMERS`
- **THEN** order count and total spend for each profile exclude orders from those stores

#### Scenario: Payouts and costs limited to FINANCE stores
- **WHEN** a permitted user lists payouts or records order costs for a store that does not manage `FINANCE`
- **THEN** the store's payouts are absent and the cost write is refused

#### Scenario: Automation limited to AUTOMATION stores
- **WHEN** a permitted user lists or creates a store-scoped automation rule for a store that does not manage `AUTOMATION`
- **THEN** the rule is absent from listings and the write is refused

#### Scenario: Re-enabling a group restores history
- **WHEN** a permitted user adds `ORDERS` back to a store whose order webhooks kept arriving while the group was removed
- **THEN** the store's full order history appears again without any re-import

### Requirement: Delete a store permanently
The system SHALL permanently delete a store only when the request names the store and repeats its exact shop domain. Deletion SHALL remove the store and everything that depends on it — orders, fulfillments, refunds, products, variants, payouts, order expenses, and store-scoped automation rules — and SHALL append an audit event naming the store, the actor, and the removed row counts, with no credentials.

#### Scenario: Shop-domain confirmation required
- **WHEN** a permitted user requests permanent deletion but the repeated shop domain does not match the store
- **THEN** the request is rejected with a validation error and nothing is deleted

#### Scenario: Permanent deletion cascades
- **WHEN** a permitted user confirms deletion by repeating the store's shop domain
- **THEN** the store and its orders, fulfillments, refunds, products, variants, payouts, order expenses, and store-scoped automation rules are removed

#### Scenario: Deletion is audited
- **WHEN** a store is permanently deleted
- **THEN** an audit event records the shop domain, the actor, and the removed row counts, and contains no access token or webhook secret

### Requirement: Release external state when a store is deleted
On permanent deletion the system SHALL clear the shop's stored OAuth session rows, SHALL remove customer profiles left without any order, and SHALL attempt to unregister the store's Shopify webhook subscriptions before removing the local record. A failed unregister SHALL NOT block the deletion and SHALL be reported in the result.

#### Scenario: Sessions and orphaned profiles removed
- **WHEN** a store is permanently deleted
- **THEN** rows for that shop in the module's session storage are gone and customer profiles with no remaining order are removed

#### Scenario: Webhook cleanup failure does not block
- **WHEN** unregistering the store's webhook subscriptions fails, for example because the token was revoked
- **THEN** the store is still deleted and the result reports that webhook cleanup failed
