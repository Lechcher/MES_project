# Spec Delta

## MODIFIED Requirements

### Requirement: Agent guidelines index every reference document
`AGENTS.md` SHALL link each project reference document (`AGENTS_GIT.md`, `API_CONTACT_SPECIFICATION.md`, `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`, `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED_DIAGRAM.md`, `SYSTEM_ARCHITECTURE.md`, `SYSTEM_ARCHITECTURE_DIAGRAM.md`, `SYSTEM_PROCESS_FLOW.md`, `TELEGRAM_BOT_ARCHITECTURE.md`, `TELEGRAM_MULTI_ACCOUNT_ARCHITECTURE.md`) with a one-line statement of what it covers.

#### Scenario: All seven documents are linked
- **WHEN** `AGENTS.md` is read
- **THEN** it contains a working relative link to each of the nine reference documents, each with a purpose line

#### Scenario: Diagram companions are identified
- **WHEN** an agent looks up a source document that has a diagram companion
- **THEN** `AGENTS.md` names the companion (`SYSTEM_ARCHITECTURE_DIAGRAM.md` for `SYSTEM_ARCHITECTURE.md`, `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED_DIAGRAM.md` for `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`)
