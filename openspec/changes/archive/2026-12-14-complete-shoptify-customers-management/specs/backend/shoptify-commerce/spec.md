# Spec Delta

## ADDED Requirements

### Requirement: List customers live for one store
The system SHALL list one connected store's customers through the `2026-10` Admin API with free-text search, structured filters, sort keys, cursor paging, and the admin columns. Because the API exposes sort keys only for name, location, creation, and update, the order and amount-spent columns SHALL sort within the fetched page and the response SHALL state that limit. A filtered view SHALL NOT claim a matching total; only the unfiltered board reports the store's total.

#### Scenario: Filtered board
- **WHEN** a permitted user lists a store's customers filtered by email domain, tag, order count, and subscription state
- **THEN** only matching customers are returned, cursor-paged, with display name, email, phone, location, orders, amount spent, subscription state, tax state, created and updated dates

#### Scenario: Sort keys
- **WHEN** a permitted user sorts by name, location, creation date, or update date
- **THEN** the store applies that sort before paging

#### Scenario: Aggregate sort is page-scoped
- **WHEN** a permitted user sorts by orders or amount spent
- **THEN** the returned page is ordered by that aggregate and the response reports that the sort covers the fetched page only

#### Scenario: Unfiltered total
- **WHEN** a permitted user lists the board without a query
- **THEN** the response carries the store's total customer count with its precision marker

#### Scenario: Filtered view omits a total
- **WHEN** a filter is applied
- **THEN** the response carries no total count and the interface labels the row count as the visible page

#### Scenario: Read does not write
- **WHEN** the same board is read repeatedly
- **THEN** no customer, consent, address, or store-credit record changes

### Requirement: Read one customer in full
The system SHALL read one store customer with contact details, account state, per-channel marketing consent, tax settings and exemptions, addresses, store-credit accounts and their ledger, RFM statistics, the most recent order, company memberships, tags, and notes, plus a page of that customer's orders.

#### Scenario: Complete profile
- **WHEN** a permitted user opens a customer with two addresses, a store-credit balance, and three orders
- **THEN** the response carries every contact field, both addresses with the default marked, the credit balance and entries, the order aggregate, the RFM group, and the first page of orders

#### Scenario: Unknown customer
- **WHEN** the customer does not exist in that store
- **THEN** the request returns a not-found failure and no partial profile

### Requirement: Create and update a customer
The system SHALL create and update one store customer's contact details, language, tags, note, and tax-exempt flag, SHALL return the refreshed customer, and SHALL surface the store's field-level rejection without changing local data.

#### Scenario: Create a customer
- **WHEN** a permitted user creates a customer with name, email, phone, and language
- **THEN** the store creates it and the response carries the assigned identifier and the stored values

#### Scenario: Update details
- **WHEN** a permitted user changes the name, phone, language, tags, and note
- **THEN** the store applies every change and the response reflects them

#### Scenario: Store rejection
- **WHEN** the store rejects the write, for example for a malformed email
- **THEN** the response carries the store's field and message and no local record is written

### Requirement: Manage customer addresses
The system SHALL add, edit, and delete a customer's mailing addresses and SHALL set the default address. A write SHALL return the customer's resulting address list with the default marked.

#### Scenario: Add an address
- **WHEN** a permitted user adds an address with name, company, street, city, province, postal code, country, and phone
- **THEN** the store stores it, and the response lists it with the default marker

#### Scenario: Set default and delete
- **WHEN** a permitted user makes another address the default and deletes the previous default
- **THEN** the remaining address list marks the chosen default and no longer carries the deleted one

### Requirement: Manage marketing consent per channel
The system SHALL read and write email, SMS, and WhatsApp marketing consent for one customer, including the subscription state, opt-in level, and consent timestamp, and SHALL return the refreshed consent.

#### Scenario: Subscribe to email
- **WHEN** a permitted user subscribes a customer to email marketing with an explicit opt-in level
- **THEN** the store records the state with its timestamp and the profile shows the subscribed state

#### Scenario: Unsubscribe SMS
- **WHEN** a permitted user unsubscribes a customer from SMS marketing
- **THEN** the store records the unsubscribed state and the SMS column reflects it

#### Scenario: Channel the store does not support
- **WHEN** the store rejects a WhatsApp consent write
- **THEN** the response carries the store's message and the other channels keep their state

### Requirement: Manage customer tax settings
The system SHALL read and write a customer's tax-exempt flag and tax exemptions and SHALL return the resulting tax settings in readable form.

#### Scenario: Exempt a customer
- **WHEN** a permitted user marks a customer tax exempt and adds two exemptions
- **THEN** the store records the flag and both exemptions and the profile shows them

#### Scenario: Replace exemptions
- **WHEN** a permitted user removes one exemption and adds another
- **THEN** the store reflects exactly the requested exemption set

### Requirement: Issue and adjust store credit
The system SHALL read a customer's store-credit accounts and ledger and SHALL credit or debit one account with an amount in the store's currency, an optional expiry for credits, a reason, and a notify flag.

#### Scenario: Issue credit
- **WHEN** a permitted user credits an amount with a reason and asks the customer to be notified
- **THEN** the store records the credit, the account balance grows, and the ledger shows the entry

#### Scenario: Debit credit
- **WHEN** a permitted user debits an amount
- **THEN** the account balance falls by that amount and the ledger shows the debit

#### Scenario: Insufficient balance
- **WHEN** the debit exceeds the available balance
- **THEN** the store rejects the write and the response carries its message with no balance change

### Requirement: Merge and delete customers
The system SHALL merge a duplicate customer into a kept customer with explicit field overrides and SHALL delete a customer only when the store permits deletion, reporting why otherwise.

#### Scenario: Merge duplicates
- **WHEN** a permitted user merges customer B into customer A and chooses which name, email, phone, and address to keep
- **THEN** the store merges the records and the profile reflects the chosen fields and the combined order history

#### Scenario: Delete
- **WHEN** a permitted user deletes a customer the store marks deletable
- **THEN** the store deletes it and the board no longer lists it

#### Scenario: Protected customer
- **WHEN** the store reports the customer cannot be deleted
- **THEN** the response explains the store's reason and the customer remains

### Requirement: Handle customer privacy requests
The system SHALL request and cancel a customer's data erasure through the store's privacy API and SHALL report the resulting request state.

#### Scenario: Request erasure
- **WHEN** a permitted user requests erasure for a customer
- **THEN** the store records the request and the response reports the pending state

#### Scenario: Cancel erasure
- **WHEN** a permitted user cancels a pending erasure
- **THEN** the store records the cancellation and the response reports the cancelled state

### Requirement: Send a customer account invite
The system SHALL send a customer an account invite and SHALL return an account activation URL on request, so staff can onboard a customer without leaving MES.

#### Scenario: Send invite
- **WHEN** a permitted user sends an account invite to a customer's email
- **THEN** the store queues the invite and the profile shows the invited state after refresh

#### Scenario: Activation link
- **WHEN** a permitted user requests an activation URL for a customer who has not signed in
- **THEN** the response carries a one-time activation URL and the link is not stored

### Requirement: Run bulk customer actions
The system SHALL apply add-tags, remove-tags, subscribe-email, unsubscribe-email, and delete to a set of selected customers, reporting a per-customer result so a partial failure is visible.

#### Scenario: Bulk tag
- **WHEN** a permitted user selects five customers and adds a tag
- **THEN** each customer carries the tag and the response reports five successes

#### Scenario: Partial failure
- **WHEN** one selected customer no longer exists
- **THEN** the response reports the successful rows and the failing row with the store's message

### Requirement: Import and export customers
The system SHALL export the current customer view or a selection to CSV/XLSX with the chosen columns, and SHALL import a CSV through a staged bulk create that reports a row-level outcome for every row.

#### Scenario: Export the view
- **WHEN** a permitted user exports a filtered board with the default columns as CSV
- **THEN** the file contains one row per matching customer with human-readable headers and values

#### Scenario: Import with errors
- **WHEN** a permitted user imports a file where one row has an invalid email
- **THEN** the valid rows are created and the response names the failing row and the store's reason

### Requirement: Report missing customer-management scopes
The store health check SHALL report when store-credit, merge, or customer-data-erasure scopes are missing, and the affected actions SHALL explain how to reconnect instead of failing silently.

#### Scenario: Store credit without its scope
- **WHEN** a store has not granted the store-credit scopes
- **THEN** the health check lists them as missing and the store-credit action is unavailable with reconnect guidance

## MODIFIED Requirements

### Requirement: Aggregate customers across stores
The system SHALL maintain one customer profile per person across stores — keyed by contact identifiers — aggregating order count and total spend, and SHALL let a permitted user mark a profile as blacklisted or high risk with a note, which SHALL be visible wherever that customer's orders are shown. The profile SHALL carry the display name, locale, account state, and last-order date, kept current by the store's customer webhooks and by writes made in MES.

#### Scenario: Aggregated profile
- **WHEN** orders for the same customer synchronize from two stores
- **THEN** one customer profile shows the combined order count and total spend

#### Scenario: Name and last order stay current
- **WHEN** a store sends a customer create or update event with a name and a newer last order
- **THEN** the aggregated profile shows that name and last-order date

#### Scenario: Blacklist visible on orders
- **WHEN** a permitted user blacklists a customer
- **THEN** that customer's orders carry the blacklist indicator in every listing and detail view

### Requirement: Manage customer segments
Every active store SHALL list, read, create, update, duplicate, and delete customer segments and SHALL list a segment's members with their contact identifiers and order aggregates. The list SHALL show each segment's name, share of the store's customers when the store reports it, and last-edit date. A refused edit or delete SHALL leave the segment unchanged and surface the store's reason.

#### Scenario: Segment created
- **WHEN** a permitted user saves a segment with a name and query
- **THEN** the store creates it and the segment appears with its member share when reported

#### Scenario: Segment updated and deleted
- **WHEN** a permitted user edits or deletes an existing segment
- **THEN** the store reflects the change and the list refreshes

#### Scenario: Segment duplicated
- **WHEN** a permitted user duplicates a segment
- **THEN** a second segment exists with the same query and a distinct name

#### Scenario: Members listed
- **WHEN** a permitted user opens a segment
- **THEN** its members are listed with display name, email, order count, and amount spent, cursor-paged

#### Scenario: Read-only segment
- **WHEN** the store refuses an edit or delete on a segment it manages
- **THEN** the response carries the store's reason and the segment is left unchanged

### Requirement: Manage B2B companies
Every active B2B-enabled store SHALL list and read companies with their contacts, locations, orders, and spend; SHALL create and update companies; and SHALL create, update, and delete company locations and contacts. On a store without B2B the operation SHALL fail with an actionable message.

#### Scenario: Companies listed
- **WHEN** a permitted user opens companies for a B2B store
- **THEN** each company shows its name, contact count, location count, and spend

#### Scenario: Company created with a location
- **WHEN** a permitted user creates a company with one location
- **THEN** Shopify stores both and the list reflects them

#### Scenario: Company created with a contact
- **WHEN** a permitted user creates a company together with one contact
- **THEN** Shopify stores the company and the contact and the list shows the contact count

#### Scenario: Location and contact maintained
- **WHEN** a permitted user adds a location, edits a contact, and deletes the other location
- **THEN** the store reflects exactly those changes

#### Scenario: Non-B2B store
- **WHEN** a permitted user opens companies on a store without B2B
- **THEN** the app explains that B2B is unavailable instead of showing an error page

### Requirement: Authorize and audit commerce operations
Every commerce query and mutation SHALL be authorized on the server under the same permission model as the platform's other apps — including the module's access matrix — and every administrative write in the module SHALL append an audit event naming the module, actor, resource, and changed fields with secrets redacted.

#### Scenario: Forbidden operation denied
- **WHEN** a caller without commerce access calls a commerce operation directly
- **THEN** the operation is denied and no data changes

#### Scenario: Admin write audited
- **WHEN** a permitted user changes an automation rule, deletes a store, or writes a discount, gift card, collection, transfer, segment, company, customer, customer address, consent, tax setting, or store credit
- **THEN** an audit event records the module, actor, resource, and changed fields, with no secret values
