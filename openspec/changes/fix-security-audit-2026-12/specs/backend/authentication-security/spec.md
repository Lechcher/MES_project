# Spec Delta

## ADDED Requirements

### Requirement: Throttling uses server-derived client identity

Credential operations SHALL derive the source address from the server's connection data, honoring forwarded headers only through configured trusted proxies, and SHALL never use a session field or caller-supplied header as the only source. Throttle identities SHALL be normalized, an expired lock SHALL allow re-locking after new failures, and email-change password verification SHALL be throttled like login and password change.

#### Scenario: Anonymous login failure is counted
- **WHEN** an anonymous caller submits a wrong password to the login operation
- **THEN** the failure increments the persistent counter for that normalized identity and source address

#### Scenario: Expired lock re-locks
- **WHEN** a locked identity's lockout expires and the caller fails again enough times
- **THEN** the identity is locked again instead of remaining permanently unlocked

#### Scenario: Identifier variants share one counter
- **WHEN** the same account is attempted with different letter case or surrounding whitespace in the identifier
- **THEN** the attempts share the same failure counter

#### Scenario: Email-change password guessing is throttled
- **WHEN** a caller holding a session submits wrong current passwords to the email-change request repeatedly
- **THEN** further attempts are refused with `RATE_LIMITED` and no verification message is sent

#### Scenario: Spoofed forwarded address is ignored
- **WHEN** a request from an untrusted address carries a forged `x-forwarded-for` header
- **THEN** throttling and audit use the direct connection address rather than the header value

### Requirement: Self-service email change has one password-verified path

The system SHALL change an account's email only through the documented self-service request-and-confirm flow, which SHALL verify the current password, and SHALL NOT expose any library endpoint that changes the email with only a session and without that verification.

#### Scenario: Direct library endpoint is refused
- **WHEN** a caller holding a valid session posts directly to the authentication library's change-email endpoint
- **THEN** the request is rejected and the account's email is unchanged

#### Scenario: Password-verified flow still works
- **WHEN** a signed-in user requests an email change with the correct current password and confirms the verification link
- **THEN** the email changes to the confirmed address as documented

### Requirement: Password resets revoke existing sessions

A successful self-service password reset or administrative password reset SHALL revoke every existing session of the affected account so that previously issued session credentials can no longer authenticate.

#### Scenario: Self-service reset invalidates old sessions
- **WHEN** a user completes a password reset and then a previously issued session token is presented
- **THEN** the old session is rejected and the user must sign in with the new password

#### Scenario: Administrative reset invalidates old sessions
- **WHEN** an administrator resets another user's password
- **THEN** every session previously issued to that user is rejected

### Requirement: Password reset works for anonymous callers

The password-reset request operation SHALL be usable without an existing session, SHALL NOT fail because session data is absent, and SHALL return the documented neutral response for both known and unknown addresses while still attempting delivery for a known address.

#### Scenario: Anonymous reset request for a known address
- **WHEN** an anonymous caller requests a password reset for an existing address
- **THEN** the request does not crash, the neutral response is returned, and the reset message is attempted

#### Scenario: Anonymous reset request for an unknown address
- **WHEN** an anonymous caller requests a password reset for an address with no account
- **THEN** the request does not crash and returns the same neutral response without sending a message
