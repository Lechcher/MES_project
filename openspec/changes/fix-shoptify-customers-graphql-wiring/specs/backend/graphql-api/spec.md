# Spec Delta

## ADDED Requirements

### Requirement: Declared operations execute from their declared root

The versioned endpoint SHALL execute every operation declared in the contract from the root type that declares it, and SHALL return each declared connection with its `pageInfo` and any aggregate (such as `totalCount`) that the underlying read provides.

#### Scenario: Customer board query returns its page

- **WHEN** a permitted viewer reads the store customer board from a connected store
- **THEN** the response returns the customer nodes and a `pageInfo` object instead of a null root or an internal error

#### Scenario: Customer profile read is answered

- **WHEN** a permitted viewer reads one store customer by id
- **THEN** the declared profile record is returned rather than `null`

#### Scenario: Segment member total is preserved

- **WHEN** a permitted viewer reads a segment's members and the store reports a member total
- **THEN** the connection returns that `totalCount` alongside its `nodes` and `pageInfo`

#### Scenario: Every declared operation is wired to its root

- **WHEN** the executable schema is assembled
- **THEN** every query field resolves under the query root and every mutation field resolves under the mutation root, and no field is answered only by the opposite root

### Requirement: Specification validation runs with the endpoint's own rules

The endpoint SHALL validate every document against the GraphQL specification's rules as well as its own extra rules before resolving any field, SHALL report a rejected document as a `VALIDATION_FAILED` error, and SHALL still deny introspection when running in production.

#### Scenario: Unknown field is rejected before execution

- **WHEN** a request selects a field the schema does not declare
- **THEN** the response carries a `VALIDATION_FAILED` error and no data, and no resolver runs

#### Scenario: Unknown argument is rejected before execution

- **WHEN** a request passes an argument the selected field does not declare
- **THEN** the response carries a `VALIDATION_FAILED` error and no data

#### Scenario: Production still denies introspection

- **WHEN** a production deployment receives an introspection field
- **THEN** the document is rejected with `VALIDATION_FAILED`
