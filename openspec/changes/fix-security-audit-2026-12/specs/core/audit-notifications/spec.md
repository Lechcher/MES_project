# Spec Delta

## ADDED Requirements

### Requirement: Notification webhook destinations are validated against SSRF

The configured notification webhook URL SHALL be validated when saved and again before every request: it SHALL use HTTPS, SHALL contain no embedded credentials or fragment, SHALL resolve only to public addresses with loopback, private, link-local, and metadata ranges rejected, and SHALL NOT follow redirects to another host. Validation failures SHALL be reported as validation errors without sending a request.

#### Scenario: Internal metadata address refused
- **WHEN** an administrator saves a notification webhook URL pointing at a loopback, private, link-local, or cloud-metadata address
- **THEN** the save is refused with a validation error and no request is made

#### Scenario: Redirect to internal network refused
- **WHEN** the configured public webhook responds with a redirect to an internal address
- **THEN** the redirect is not followed and the delivery is recorded as failed

#### Scenario: Public HTTPS destination accepted
- **WHEN** an administrator saves a public HTTPS webhook URL without credentials
- **THEN** the configuration is saved and a documented event posts its notification to that destination
