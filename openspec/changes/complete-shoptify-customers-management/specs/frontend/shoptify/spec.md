# Spec Delta

## ADDED Requirements

### Requirement: Operate a live customers board
The Customers view SHALL select one store or all stores, SHALL list the selected store's customers live with the admin's selectable columns, search, a structured filter builder, sorting, and cursor paging, and SHALL disable create, edit, import, and bulk writes in the all-stores view with an explanation.

#### Scenario: Store board
- **WHEN** a permitted viewer selects a store
- **THEN** the list shows that store's customers with the default columns, the total count, and working search, filters, sorting, and paging

#### Scenario: Column picker
- **WHEN** a permitted viewer hides the note column and shows the phone and subscription columns
- **THEN** the table renders exactly the chosen columns and keeps the choice for that viewer

#### Scenario: All-stores view
- **WHEN** a permitted viewer selects all stores
- **THEN** the list shows aggregated profiles and the write actions are disabled with an explanation

#### Scenario: Empty result
- **WHEN** a filter matches no customer
- **THEN** the table explains that no customer matches and offers to reset the filters

### Requirement: Add, import, and export customers from the board
The board SHALL offer add customer, import, and export. Import SHALL report every row's outcome, and export SHALL write the current view or selection to CSV or XLSX with the chosen columns.

#### Scenario: Add customer
- **WHEN** a permitted viewer creates a customer from the board
- **THEN** the row appears in the list without a manual refresh

#### Scenario: Import rows
- **WHEN** a permitted viewer imports a file with one invalid row
- **THEN** the dialog lists each row's success or failure with the store's reason

#### Scenario: Export the view
- **WHEN** a permitted viewer exports the filtered view
- **THEN** the downloaded file has one row per matching customer and human-readable headers

### Requirement: Show a customer profile
Opening a customer SHALL show metric cards for amount spent, orders, customer since, and RFM group; contact information with account state; the default address and address list; marketing subscriptions per channel; tax details; store credit with its ledger; tags; notes; company memberships; the customer's orders; and the MES activity history for that customer.

#### Scenario: Profile sections
- **WHEN** a permitted viewer opens a customer
- **THEN** every section lists real values or an explicit empty state, and no raw identifier is shown as the primary text

#### Scenario: Orders
- **WHEN** the customer has three orders
- **THEN** the profile lists them with order name, date, total, and status, and links to the order detail

#### Scenario: Activity
- **WHEN** a permitted viewer has changed the customer's tags earlier
- **THEN** the activity section shows that change with the actor and time from the MES audit trail

### Requirement: Edit a customer's details and addresses
The profile SHALL edit contact details, language, tags, note, address records, and the default address, SHALL keep the entered values when the store rejects a field, and SHALL show the store's message on that field.

#### Scenario: Edit contact details
- **WHEN** a permitted viewer changes the name, email, phone, and language
- **THEN** the profile shows the saved values after the write completes

#### Scenario: Manage addresses
- **WHEN** a permitted viewer adds an address, edits another, sets one default, and deletes one
- **THEN** the address list reflects exactly those changes with the default marked

#### Scenario: Field rejection
- **WHEN** the store rejects a malformed email
- **THEN** the dialog keeps the other entered values and shows the store's reason on the email field

### Requirement: Edit marketing consent and tax details
The profile SHALL edit email, SMS, and WhatsApp marketing consent per channel and the tax-exempt flag and exemptions, and SHALL render each state as a phrase rather than a code.

#### Scenario: Subscribe a channel
- **WHEN** a permitted viewer subscribes the customer to email marketing
- **THEN** the subscription card shows the subscribed state with its date

#### Scenario: Add exemptions
- **WHEN** a permitted viewer marks the customer tax exempt and selects two exemptions
- **THEN** the tax card lists both exemptions by readable name

### Requirement: Issue and adjust store credit in the profile
The profile SHALL show the store-credit balance and ledger and SHALL offer credit and debit with amount, reason, optional expiry, and notify, SHALL keep the form values on rejection, and SHALL explain when the store lacks the scope.

#### Scenario: Credit the balance
- **WHEN** a permitted viewer credits an amount
- **THEN** the balance and ledger update and the success is announced

#### Scenario: Debit more than the balance
- **WHEN** a permitted viewer debits more than the available balance
- **THEN** the dialog shows the store's reason and the balance is unchanged

#### Scenario: Missing scope
- **WHEN** the store has not granted the store-credit scopes
- **THEN** the credit and debit actions are unavailable with reconnect guidance

### Requirement: Merge, delete, and handle privacy in the profile
The profile SHALL offer merge with another customer and field overrides, delete with confirmation, account invite, activation link, and data-erasure request and cancellation, and SHALL disable an action the store reports as unavailable.

#### Scenario: Merge with confirmation
- **WHEN** a permitted viewer merges the open customer into another after choosing the fields to keep
- **THEN** the surviving profile opens with the chosen values and the merged profile is gone from the board

#### Scenario: Delete with confirmation
- **WHEN** a permitted viewer deletes a deletable customer
- **THEN** the customer disappears from the board and a confirmation names the removed customer

#### Scenario: Protected customer
- **WHEN** the store reports the customer cannot be deleted
- **THEN** the delete action explains why and stays disabled

### Requirement: Run bulk customer actions from the board
Selecting customers SHALL offer add tags, remove tags, subscribe email, unsubscribe email, and delete, SHALL require confirmation for delete, and SHALL report per-customer results.

#### Scenario: Bulk tag
- **WHEN** a permitted viewer selects rows and adds a tag
- **THEN** each selected row shows the tag and the result counts the successes

#### Scenario: Bulk delete confirmation
- **WHEN** a permitted viewer selects rows and chooses delete
- **THEN** a confirmation names how many customers will be removed before anything is sent

### Requirement: Operate segments at admin parity
The Segments view SHALL list each segment's name, share of customers, and last-edit date; SHALL create, edit, duplicate, and delete segments; SHALL open a segment's members; and SHALL surface the store's refusal without changing the segment when a write is denied.

#### Scenario: Segment list
- **WHEN** a permitted viewer opens segments for a store
- **THEN** the list shows each segment's share of customers when the store reports it and its last-edit date

#### Scenario: Create and edit
- **WHEN** a permitted viewer saves a segment with a query and later edits the name
- **THEN** the list reflects both changes

#### Scenario: Members
- **WHEN** a permitted viewer opens a segment
- **THEN** its members are listed with display name, email, orders, and amount spent, paged

#### Scenario: Refused write
- **WHEN** the store refuses an edit or delete on a segment
- **THEN** the list and the segment detail keep their previous values and show the store's reason

### Requirement: Operate companies at admin parity
The Companies view SHALL list companies with contact, location, and spend; SHALL open a company; SHALL create and edit companies and manage their locations and contacts; and SHALL explain when the store does not offer B2B.

#### Scenario: Company list
- **WHEN** a permitted viewer opens companies
- **THEN** each row shows the company name, contacts, locations, and spend

#### Scenario: Manage a company
- **WHEN** a permitted viewer opens a company, adds a location, edits a contact, and removes another contact
- **THEN** the company detail reflects exactly those changes

#### Scenario: No B2B
- **WHEN** the selected store does not offer B2B
- **THEN** the section explains that B2B is unavailable and offers no write actions

## MODIFIED Requirements

### Requirement: Review cross-store customers
The customers view SHALL list aggregated customer profiles with display name, order count, and total spend, and the profile SHALL show that customer's orders across stores, with blacklist and high-risk indicators wherever the profile appears.

#### Scenario: Customer profile with blacklist flag
- **WHEN** a permitted viewer opens a profile marked blacklisted
- **THEN** the profile shows the blacklist indicator and all the customer's cross-store orders

#### Scenario: Aggregated profile names a person
- **WHEN** profiles from two stores share an email
- **THEN** the row shows the person's display name when a store has provided it, with the email as secondary text

### Requirement: Operate a customers workspace with segments and companies
The customers area SHALL present a customers board, segments, and companies in one workspace, SHALL gate them by stores managing `CUSTOMERS`, and SHALL keep the cross-store aggregated profiles available from the same store picker.

#### Scenario: Workspace sections
- **WHEN** a permitted viewer opens the customers area
- **THEN** the board, segments, and companies sections are reachable and the store picker applies to each

#### Scenario: Segment created with members
- **WHEN** a permitted viewer creates a segment and opens it
- **THEN** the segment shows its member count and the member list with contact identifiers

#### Scenario: Company created
- **WHEN** a permitted viewer creates a company with a location on a B2B store
- **THEN** the company appears with its location in the list

#### Scenario: No commerce store
- **WHEN** the viewer has no active store managing customers
- **THEN** the workspace explains that a store must be connected and offers the connection path

#### Scenario: Non-B2B store
- **WHEN** a viewer opens companies for a store without B2B
- **THEN** the section explains that B2B is unavailable

### Requirement: Render human labels instead of raw identifiers
Every commerce screen SHALL render human-readable labels for statuses, triggers, actions, conditions, operators, notification templates, store/location selectors, customer states, subscription states, tax exemptions, store-credit entries, and company roles. It SHALL NOT display a database UUID, a Shopify GID, or a snake_case/SCREAMING_SNAKE internal code as the primary text of a control or table cell; the stored code remains the data contract.

#### Scenario: Store selectors show names
- **WHEN** a permitted viewer opens any commerce store selector
- **THEN** the trigger and options show the store's name (and domain), never its UUID

#### Scenario: Customer state labels
- **WHEN** a customer row or profile shows the account or subscription state
- **THEN** it reads as a localized phrase such as "Invited", "Subscribed", or "Not subscribed", never `INVITED` or `NOT_SUBSCRIBED`

#### Scenario: Tax exemption labels
- **WHEN** the profile lists tax exemptions
- **THEN** each reads as a jurisdiction and exemption phrase, never a raw enum token

#### Scenario: Automation labels
- **WHEN** a permitted viewer opens the automation form or rule list
- **THEN** triggers, actions, conditions, operators, and templates read as phrases such as "Order created" or "Flag as an exception", not `ORDER_CREATED` or `flag_exception`

#### Scenario: Status labels
- **WHEN** an order, discount, transfer, purchase order, payout, or analytics row shows a status
- **THEN** the status reads as a localized phrase rather than the raw enum token

#### Scenario: Order status dimensions read as words
- **WHEN** an order shows an order status, payment status, fulfillment status, or return status
- **THEN** each reads as a localized phrase such as "Partially fulfilled", "Partially paid", or "Return requested", never `PARTIALLY_FULFILLED` or `RETURN_REQUESTED`

#### Scenario: Action choices read as words
- **WHEN** a permitted viewer opens a cancel or hold dialog
- **THEN** the reason choices read as phrases such as "Customer changed their mind" or "Out of stock", never raw codes
