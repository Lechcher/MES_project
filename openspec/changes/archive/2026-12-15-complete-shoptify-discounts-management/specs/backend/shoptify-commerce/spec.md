# Spec Delta

## MODIFIED Requirements

### Requirement: Manage discounts

Every active store SHALL list, read, create, update, duplicate, activate, deactivate, and delete code and automatic discounts of the amount-off-products, amount-off-order, Buy-X-get-Y, and free-shipping types, including value, applies-to items, eligibility, minimum requirements, usage limits, combinations, tags, and the active window. App-owned and expired discounts SHALL be read-only.

#### Scenario: Code discount created

- **WHEN** a permitted user creates a percentage code discount with a usage limit and window
- **THEN** Shopify stores it and the list shows its code, value, and status

#### Scenario: Discount window updated

- **WHEN** a permitted user changes a discount's start or end time
- **THEN** Shopify reflects the new window and the list updates

#### Scenario: Discount deactivated

- **WHEN** a permitted user deactivates an active discount
- **THEN** it stops applying at checkout and the list shows it inactive

#### Scenario: Expired discount is read-only

- **WHEN** a permitted user opens an expired discount
- **THEN** the edit, duplicate, activate, and delete actions are unavailable and the reason is shown

#### Scenario: Buy X get Y created

- **WHEN** a permitted user creates a Buy X get Y discount with a customer-buys quantity, a customer-gets quantity, and a discounted value
- **THEN** Shopify stores the buy and get sides and the discount is listed as Buy X get Y

#### Scenario: Automatic free shipping restricted

- **WHEN** a permitted user creates an automatic free-shipping discount for selected countries with a maximum shipping rate and a minimum quantity
- **THEN** Shopify stores the destination and rate limit and the detail shows both

#### Scenario: Eligibility and combinations applied

- **WHEN** a permitted user targets customer segments and specific products and allows combining with order discounts
- **THEN** the saved discount reports those segments, products, and the order-discount combination

#### Scenario: App-owned discount read-only

- **WHEN** a permitted user opens a discount created by a Shopify app
- **THEN** the record is shown with its app as read-only and the write actions are unavailable

#### Scenario: Discount duplicated

- **WHEN** a permitted user duplicates an eligible discount
- **THEN** a second discount with the same configuration is created, a code discount receives a new unique code, and the original is unchanged

## ADDED Requirements

### Requirement: Filter and count discounts

Every active store SHALL list discounts through the All, Active, Scheduled, and Expired views, combined with a free-text search and a sort key, and SHALL return each row's method, type, eligibility summary, combinations summary, and used count alongside a count of the filtered view.

#### Scenario: Expired view

- **WHEN** a permitted user selects the Expired view
- **THEN** only discounts whose window has passed are returned and the view count matches the rows

#### Scenario: Search inside a view

- **WHEN** a permitted user searches a title fragment while a view is selected
- **THEN** the result contains only discounts that satisfy both the view and the search

#### Scenario: Sort by title

- **WHEN** a permitted user sorts by title in either direction
- **THEN** the returned page follows that order and paging continues from it

#### Scenario: Used sort stays within the page

- **WHEN** a permitted user sorts by used count
- **THEN** the current page is ordered by used count and the interface states that the order covers the fetched page

### Requirement: Manage discount codes

A code discount SHALL expose its codes with their usage and creation time, SHALL let a permitted user add codes in bulk where each added code reports success or failure, SHALL expose the status of an asynchronous bulk code creation, and SHALL let a permitted user delete a code without deleting the discount.

#### Scenario: Codes listed

- **WHEN** a permitted user opens a code discount with several codes
- **THEN** the codes are listed with their code text and usage count

#### Scenario: Bulk codes added

- **WHEN** a permitted user submits several new codes
- **THEN** Shopify accepts the bulk creation, its status is readable, and every code reports whether it was added or rejected

#### Scenario: Code deleted

- **WHEN** a permitted user deletes one code from a discount
- **THEN** that code no longer redeems and the discount and its other codes remain

#### Scenario: Automatic discount has no codes

- **WHEN** a permitted user opens an automatic discount
- **THEN** the code actions are unavailable and the reason is shown

### Requirement: Apply discount bulk actions

A permitted user SHALL be able to activate, deactivate, delete, and tag a selection of discounts, and the operation SHALL report an outcome per discount, treating code and automatic discounts through the endpoint each type supports and surfacing partial failures.

#### Scenario: Bulk deactivate mixed selection

- **WHEN** a permitted user deactivates a selection containing code and automatic discounts
- **THEN** each discount is deactivated through its matching endpoint and every discount reports success or a reason

#### Scenario: Bulk tag

- **WHEN** a permitted user adds tags to a selection of discounts
- **THEN** Shopify receives one tag request for the selection and the list shows the new tags

#### Scenario: Partial failure reported

- **WHEN** one discount in the selection is rejected by Shopify
- **THEN** the response names that discount and its reason while the others remain applied
