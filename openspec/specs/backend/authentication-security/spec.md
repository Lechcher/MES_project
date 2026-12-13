# backend/authentication-security Specification

## Purpose

Protects MES account provisioning and credential flows from unauthorized enrollment, guessing attacks, identifier collisions, secret misuse, and unnecessary disclosure of account or session information.

## Requirements

### Requirement: Account creation is administrative-only
The system SHALL reject unauthenticated account-creation requests on every HTTP and GraphQL surface and SHALL NOT create a user, credential, or session for the caller.

#### Scenario: Public better-auth sign-up is disabled
- **WHEN** an anonymous caller submits an email sign-up request
- **THEN** the request is rejected and no user, credential, or session is persisted

#### Scenario: Authorized provisioning still works
- **WHEN** an authorized administrator creates a user through the documented operation
- **THEN** the user is provisioned with the configured roles and an automatically allocated user code

### Requirement: Credential and recovery attempts are durably throttled
The system SHALL bound login, password-change, password-reset, and Telegram credential-link attempts using persistent identity-and-source counters, with a separate broader source limit. A rejected attempt SHALL return `RATE_LIMITED` without changing credentials or linking an account.

#### Scenario: Repeated wrong passwords are blocked
- **WHEN** a caller exceeds the configured login failure budget within its window
- **THEN** further attempts are rejected with `RATE_LIMITED` until the retry window expires

#### Scenario: Telegram guessing is blocked
- **WHEN** a Telegram chat exceeds the credential-link failure budget
- **THEN** further guesses are throttled and no Telegram identity is linked

#### Scenario: Limits survive a restart
- **WHEN** the service restarts before a caller's retry window expires
- **THEN** the remaining failure count and retry delay are still enforced

#### Scenario: Reset responses remain neutral
- **WHEN** password-reset requests are accepted or throttled for known and unknown addresses
- **THEN** the caller receives a response that does not reveal account existence and delivery cannot be triggered above the configured budget

### Requirement: Production secrets meet strength requirements
The system SHALL fail production startup when an authentication or token-encryption secret is missing, a known placeholder, or below its documented entropy and length requirement, without printing the supplied value.

#### Scenario: Weak authentication secret
- **WHEN** production starts with a short or placeholder authentication secret
- **THEN** startup fails with a configuration error naming the variable but not its value

#### Scenario: Invalid encryption key
- **WHEN** production starts with an encryption key that does not decode to the required key size
- **THEN** startup fails before the affected credential surface becomes available

### Requirement: User-code allocation is collision-safe
The system SHALL allocate the next free `V0000000`–`V9999999` code from existing codes rather than row counts and SHALL resolve concurrent allocation conflicts at the insert boundary.

#### Scenario: Codes contain gaps
- **WHEN** earlier users were removed and the highest assigned code is still present
- **THEN** a new user receives a code above the highest assigned code rather than a colliding count-derived code

#### Scenario: Concurrent user creation
- **WHEN** two administrators create users concurrently
- **THEN** each successful creation receives a distinct code and any uniqueness conflict is retried within the documented bound

### Requirement: Authentication failures do not disclose account state
Unknown, wrong-password, and deactivated-account credential failures SHALL return the same externally visible authentication failure and SHALL NOT grant a session.

#### Scenario: Deactivated account is indistinguishable
- **WHEN** a caller submits valid credentials for a deactivated account
- **THEN** the response matches other rejected credentials and reveals no deactivated-account detail

### Requirement: Viewer reads do not echo session credentials
The viewer operation SHALL return identity and authorization data without returning the current bearer session token. Session establishment operations SHALL remain the only API operations that return a newly established session credential.

#### Scenario: Authenticated viewer read
- **WHEN** an authenticated client queries its viewer and session information
- **THEN** no bearer token is included in the response while identity, roles, and session metadata remain available
