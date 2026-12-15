# Spec Delta

## ADDED Requirements

### Requirement: Shopify webhook authentication binds store, topic, and replay metadata

Webhook authentication SHALL bind the verified signature to the store and topic being processed, using a store-specific secret or authenticated payload claims checked against the routing headers and the stored store record. The receiver SHALL require webhook identifier and event-time headers, SHALL reject missing or invalid replay metadata, and SHALL NOT process a body signed for one store or topic under another store's or topic's routing.

#### Scenario: Signed body re-routed to another store
- **WHEN** a caller replays a valid signed body while changing the shop-domain or topic routing header
- **THEN** the receiver rejects the request and no data changes for either store

#### Scenario: Missing replay headers
- **WHEN** a webhook arrives without its webhook identifier or event-time header
- **THEN** the receiver rejects it before processing

#### Scenario: Valid store-bound webhook
- **WHEN** Shopify delivers a webhook signed for that store and matching its topic and replay metadata
- **THEN** the receiver verifies it, deduplicates it durably, and processes the event

#### Scenario: Cross-store shared signature is not accepted
- **WHEN** a signature produced with another store's credentials is presented for a target store
- **THEN** verification fails and no crossing data is ingested or deleted
