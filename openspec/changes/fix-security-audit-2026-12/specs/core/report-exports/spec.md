# Spec Delta

## MODIFIED Requirements

### Requirement: CSV cells cannot become spreadsheet formulas

CSV exports SHALL neutralize every text cell whose first non-whitespace character could introduce a spreadsheet formula while preserving the underlying exported text for non-spreadsheet consumers. This applies to every CSV writer, including task, Audit Log, and commerce/customer exports, and to every user-controllable column such as names, emails, and user agents.

#### Scenario: Task title starts with a formula marker

- **WHEN** an exported text value starts with `=`, `+`, `-`, `@`, a tab, or a carriage return
- **THEN** the CSV representation prevents spreadsheet evaluation and preserves a visible apostrophe-prefixed value when opened

#### Scenario: Quoted formula remains inert

- **WHEN** a dangerous value also contains commas, quotes, or newlines
- **THEN** formula neutralization is applied before CSV quoting and the resulting cell remains inert

#### Scenario: XLSX strings retain their type

- **WHEN** the same value is exported as XLSX
- **THEN** it is written as a string cell rather than a formula and no CSV-only prefix is added

#### Scenario: Audit and commerce CSV writers neutralize too

- **WHEN** a customer name or audit user-agent value starts with a formula marker and is exported as CSV
- **THEN** that cell is neutralized before quoting just like task-list CSV exports
