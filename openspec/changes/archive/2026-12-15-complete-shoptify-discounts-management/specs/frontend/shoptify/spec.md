# Spec Delta

## MODIFIED Requirements

### Requirement: Operate a discounts workspace

The discounts area SHALL present the admin's board per store — views All/Active/Scheduled/Expired, search, sort, the admin's columns, bulk actions, export, and create — SHALL let a permitted viewer create and edit all four discount types for code and automatic methods, and SHALL render app-owned and expired discounts read-only with the reason shown.

#### Scenario: Discount created

- **WHEN** a permitted viewer creates a percentage code discount with a window and usage limit
- **THEN** it appears in the list with its code, value, and active state

#### Scenario: Discount edited

- **WHEN** a permitted viewer changes a discount's value or window
- **THEN** the row reflects the saved values after the mutation completes

#### Scenario: Expired discount read-only

- **WHEN** a viewer opens a discount whose window has passed
- **THEN** edit, duplicate, delete, and deactivate actions are unavailable with the reason shown

#### Scenario: Invalid input

- **WHEN** Shopify rejects a discount write
- **THEN** the form shows the field-level reason and keeps the entered values

#### Scenario: View selector

- **WHEN** a viewer switches between All, Active, Scheduled, and Expired
- **THEN** the table reloads that view and the count matches the visible rows

#### Scenario: Controls read as prose

- **WHEN** a viewer reads the view, sort, or form selectors
- **THEN** each one shows the translated option label rather than the stored enum value

#### Scenario: Bulk selection

- **WHEN** a viewer selects several discounts
- **THEN** the action bar offers activate, deactivate, delete, and tag, and reports a result per discount

#### Scenario: Type-aware create flow

- **WHEN** a viewer picks amount off products, amount off order, Buy X get Y, or free shipping
- **THEN** the form shows that type's value, applies-to, eligibility, minimum, usage, combination, and schedule fields

#### Scenario: App-owned discount read-only

- **WHEN** a viewer opens a discount owned by a Shopify app
- **THEN** the board marks it app-owned and the write actions are unavailable

## ADDED Requirements

### Requirement: Inspect one discount

The discounts area SHALL open one discount's detail with its configuration summary, performance (used count and total sales), schedule, tags, codes for code discounts, shareable URLs, and the MES audit activity, and SHALL offer the actions the discount's type and state allow.

#### Scenario: Detail summary

- **WHEN** a viewer opens a supported discount
- **THEN** the detail shows its method, type, value, applies-to, eligibility, minimum, usage, combinations, and schedule

#### Scenario: Performance and codes

- **WHEN** a viewer opens a used code discount
- **THEN** the detail shows its used count, total sales, and code list with each code's usage

#### Scenario: Audit activity

- **WHEN** a viewer opens a discount that MES has edited
- **THEN** the detail lists those edits from the MES audit trail

#### Scenario: Duplicate action

- **WHEN** a viewer chooses duplicate on an eligible discount
- **THEN** the new discount is created and opened, and the original row is unchanged
