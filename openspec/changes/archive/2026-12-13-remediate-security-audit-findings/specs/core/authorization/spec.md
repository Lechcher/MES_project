# Spec Delta

## MODIFIED Requirements

### Requirement: Preserve documented role asymmetries
The seeded default permission matrix SHALL preserve the documented role asymmetries — account management to `HR_MANAGER` and `SUPER_ADMIN`, RBAC and webhook management to `TECH_LEAD` and `SUPER_ADMIN`, penalty-leave assignment to `HR_MANAGER` and `SUPER_ADMIN`, and Audit Log access only to `TECH_LEAD` and `SUPER_ADMIN` — and the system SHALL enforce them through the matrix, so the same asymmetries may be adjusted in Settings without a deployment. The system SHALL allow account management to `HR_MANAGER` and `SUPER_ADMIN`, RBAC and webhook management to `TECH_LEAD` and `SUPER_ADMIN`, penalty-leave assignment to `HR_MANAGER` and `SUPER_ADMIN`, and Audit Log access only to `TECH_LEAD` and `SUPER_ADMIN`. In addition, `SUPER_ADMIN` may grant the `SUPER_ADMIN` and `TECH_LEAD` roles only through another `SUPER_ADMIN`; no actor SHALL grant itself a role, modify its own role assignments, or deactivate itself, and no actor SHALL deactivate the only remaining `SUPER_ADMIN`. Approve and review operations SHALL deny a caller acting on its own request, ticket, leave, overtime, or completion request.

#### Scenario: HR manages users but not RBAC
- **WHEN** an `HR_MANAGER` manages the user directory and then requests role permissions
- **THEN** user management is permitted and role-permission management is denied

#### Scenario: Department Head reviews scoped work
- **WHEN** a `DEPT_HEAD` reviews work for their department
- **THEN** the review is permitted only for in-scope records and no company-wide audit view is exposed

#### Scenario: HR Manager escalates itself
- **WHEN** an `HR_MANAGER` updates its own roles to add `SUPER_ADMIN`
- **THEN** the change is refused and no role assignment changes

#### Scenario: Another HR Manager changes roles
- **WHEN** an `HR_MANAGER` updates another user's roles to add `SUPER_ADMIN`
- **THEN** the change is refused unless a `SUPER_ADMIN` authorized the grant

#### Scenario: Last administrator remains
- **WHEN** an actor attempts to deactivate the only remaining `SUPER_ADMIN`
- **THEN** the deactivation is refused

#### Scenario: Self-approval denied
- **WHEN** the requester, assignee, issuer, or completer of an approval-eligible request attempts its approval or review
- **THEN** the operation returns `FORBIDDEN` and the record state is unchanged
