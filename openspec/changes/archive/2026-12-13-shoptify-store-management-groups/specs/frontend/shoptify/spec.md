## MODIFIED Requirements

### Requirement: Manage store connections from the app
The stores overview SHALL list every connected store with its status, currency, management groups, and last sync time, SHALL offer the add-store, edit-groups, archive, restore, and permanent-delete actions the viewer's role allows, and SHALL never display token or secret values. Adding a store SHALL offer the OAuth handshake and the manual offline-token registration, and permanent deletion SHALL require typing the store's shop domain in a confirmation dialog.

#### Scenario: Stores overview
- **WHEN** a permitted viewer opens the shoptify app
- **THEN** each connected store is listed with status, currency, management-group chips, and last sync time, and no credential values are shown

#### Scenario: Start OAuth connect
- **WHEN** a permitted viewer chooses the OAuth method in the add-store dialog and submits a shop domain
- **THEN** the app leads into the Shopify OAuth handshake and shows the outcome after the callback completes

#### Scenario: Add a store with a manual token
- **WHEN** a permitted viewer chooses the manual-token method, submits a shop domain and token, and the connection succeeds
- **THEN** the new store appears in the list with all management groups and the token is cleared from the form

#### Scenario: Edit a store's groups
- **WHEN** a permitted viewer saves a different non-empty group set for a store
- **THEN** the row's group chips and the affected sections reflect the new set

#### Scenario: Archive and restore
- **WHEN** a permitted viewer archives a store and later restores it
- **THEN** the row moves to the archived group and back to active, keeping its groups and history

#### Scenario: Delete needs the shop domain
- **WHEN** a permitted viewer opens the delete dialog and does not type the store's exact shop domain
- **THEN** the confirm action stays unavailable; with the exact domain the store is deleted and the list refreshes

## ADDED Requirements

### Requirement: Show which management groups each store manages
Every store row SHALL show its management groups as labeled chips, the group editor SHALL offer only `ORDERS`, `CATALOG`, `CUSTOMERS`, `FINANCE`, and `AUTOMATION`, and every store selector in the app SHALL list only stores managing that section's group. When no store manages a section's group, that section SHALL show an empty state that names the group rather than a generic "no data" message.

#### Scenario: Group chips and editor
- **WHEN** a permitted viewer opens a store row and its group editor
- **THEN** the row names the store's current groups and the editor offers the five group codes with the current selection checked

#### Scenario: Store selector follows the section
- **WHEN** a permitted viewer opens orders, catalog, customers, finance, or automation
- **THEN** the section's store selector lists only stores managing that section's group

#### Scenario: Empty state names the missing group
- **WHEN** no connected active store manages the group a section belongs to
- **THEN** the section explains that no store manages that group and points to the stores overview

#### Scenario: Archived stores are separated
- **WHEN** a store is archived
- **THEN** it leaves the active list and appears in the archived list with its groups and a restore action
