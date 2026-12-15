# API_CONTACT_SPECIFICATION.md

> GraphQL API contract for the MES prototype. This document defines the **interface** between clients and the system: the transport and JSON wire format, how sessions are established, how the two-layer authorization model is expressed, the GraphQL type system, and every query and mutation for the five apps (`Jobs`, `Planning`, `Performance`, `Settings & IAM`, `Audit Log`), the `Telegram` module (§6.6), the Shopify Commerce app (`shoptify`, §6.7), the Bug Reports app (`bug-reports`), plus shared/core concerns.

This is a **contract specification**, not code. It contains GraphQL SDL and JSON examples only; it introduces no resolvers, schema file, SQL, or client codegen.

---

## 1. Purpose & Scope

This document is the single interface reference for the MES prototype. It serves client developers, backend implementers, reviewers, and coding agents who need to build against the system without reading the underlying design documents end to end.

It is derived from, and should be read alongside:

- [`SYSTEM_PROCESS_FLOW.md`](./SYSTEM_PROCESS_FLOW.md) — behavior: roles, screens, flows, the two-layer authorization mechanism, and the shared code tables.
- [`SYSTEM_ARCHITECTURE.md`](./SYSTEM_ARCHITECTURE.md) — structure: the module catalog, core engines, the shared domain model, and the authorization architecture.
- [`DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql`](./DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql) — data: the persisted domain model (tables, enums, code registries, and views) that the type system mirrors.

**API style.** A single **GraphQL** endpoint over HTTP, with **JSON** request and response payloads.

**In scope:** API conventions and the JSON wire format; authentication and session operations; the authorization model and per-operation access; the GraphQL type system (scalars, enums, shared object types); queries and mutations for all five apps and for shared/core concerns; the error catalog; worked examples; and traceability back to the source documents.

**Out of scope:** implementation detail (resolvers, persistence, indexes, migrations); the concrete runtime stack beyond the transport and wire-format conventions this contract requires; REST/OpenAPI as an alternative surface; and any behavior, code, role, or value not described by the source documents. The planned apps `Recruitment`, `Payroll`, and `Assets` are noted as non-contractual extension points only.

---

## 2. API Conventions

### 2.1 Transport and endpoint

- **Protocol:** GraphQL over HTTP.
- **Endpoint:** a single versioned endpoint, `POST /api/v1/graphql`.
- **Content type:** `application/json` for both request and response.
- **Method:** `POST` for all operations (queries and mutations). Introspection is available on the same endpoint for authorized clients.

### 2.2 Request envelope

Every request is a JSON object with the standard GraphQL-over-HTTP shape:

```json
{
  "query": "query Viewer { viewer { user { id fullName } } }",
  "operationName": "Viewer",
  "variables": {}
}
```

| Field | Required | Description |
| --- | --- | --- |
| `query` | yes | The GraphQL document (query or mutation). |
| `operationName` | no | Required only when the document contains more than one operation. |
| `variables` | no | A JSON object supplying operation variables. Preferred over inline literals. |

### 2.3 Response envelope

Every response is a JSON object:

```json
{
  "data": null,
  "errors": [],
  "extensions": {}
}
```

- `data` — the result tree, or `null` when the request fails before execution.
- `errors` — an array of error objects (see §8); omitted or empty on success.
- `extensions` — optional metadata (for example request tracing); never used to carry domain data.

GraphQL semantics apply: when some fields resolve and others fail, `data` contains the partial result **and** `errors` is populated.

### 2.4 Operation naming

- **Queries** are nouns describing what is read: `tasks`, `project`, `leaveRequests`, `personalKpiDashboard`.
- **Mutations** are a verb followed by the subject, in `camelCase`: `createTask`, `acceptTask`, `submitTaskReport`, `registerLeave`, `assignPenaltyLeave`, `updateTelegramWebhookConfig`.
- A mutation with a single subject returns that subject's type directly; mutations that produce a side file return an `ExportResult`.
- Field names are stable API surface; they do not change when the underlying column names change.

### 2.5 Pagination

List operations use **offset/limit** pagination and return a connection object.

| Argument | Type | Default | Description |
| --- | --- | --- | --- |
| `offset` | `Int` | `0` | Number of items to skip. |
| `limit` | `Int` | `20` | Maximum items to return (server may cap). |

```graphql
type OffsetPageInfo {
  offset: Int!
  limit: Int!
  totalCount: Int!
  hasNextPage: Boolean!
}
```

Every `XxxConnection` type exposes `nodes: [Xxx!]!` and `pageInfo: OffsetPageInfo!`.

### 2.6 Filtering and sorting

- Each list operation accepts an optional `filter` input and an `orderBy` enum. Filter fields are combined with logical AND. Unset fields are ignored.
- `orderBy` enums use `FIELD_ASC` / `FIELD_DESC` values (for example `CREATED_AT_DESC`, `END_DATE_ASC`, `TOTAL_KPI_SCORE_DESC`).
- Omitting `orderBy` applies the operation's documented default order.

### 2.7 Naming and scalar mapping

The contract uses GraphQL naming conventions and maps the persisted model to GraphQL types.

| Source (schema) | Contract (GraphQL) | Notes |
| --- | --- | --- |
| `snake_case` column / table | `camelCase` field / `PascalCase` type | Reported to clients in camelCase. |
| `uuid` primary key | built-in `ID` scalar | Carried as an opaque UUID string. |
| `TIMESTAMPTZ` / `DATE` | `DateTime` scalar | ISO-8601 string (UTC). |
| `jsonb` | `JSON` scalar | Arbitrary JSON value. |
| `NUMERIC` | `Decimal` scalar | Arbitrary-precision decimal, serialized as a JSON number or string. |
| `VARCHAR` enum-like column / enum type | GraphQL `enum` | Enum values preserve the exact tokens. |

### 2.8 Custom scalars

```graphql
scalar DateTime
scalar JSON
scalar Decimal
```

The built-in `ID` scalar represents UUID identifiers. Enum values preserve the source tokens exactly (for example `REQ`, `TOIL`, `MULTI_DAY`).

---

## 3. Authentication & Session

### 3.1 How a session is established and carried

1. The client authenticates with the `login` mutation, supplying `email` and `password`.
2. On success, the mutation returns a **session token** and the authenticated `viewer`.
3. The client carries the token on every subsequent request in the HTTP header:

   ```text
   Authorization: Bearer <sessionToken>
   ```

4. The server resolves the token to a session whose **subject** is a `User` together with that user's assigned `roles`. The session's roles and the user's department determine which operations succeed and how much data they return (§4).
5. Sessions expire (`Session.expiresAt`); an expired or missing token causes `UNAUTHENTICATED` (§8).

### 3.2 Auth types

```graphql
type Session {
  id: ID!
  token: String!
  expiresAt: DateTime!
  ipAddress: String
  userAgent: String
}

# Session metadata on viewer reads. The bearer token is issued once in
# AuthPayload.session at login and is never re-echoed here (2026-12 audit N32).
type ViewerSession {
  id: ID!
  expiresAt: DateTime!
  ipAddress: String
  userAgent: String
}

type Viewer {
  user: User!
  session: ViewerSession!
  # The caller's effective permission codes — role grants, plus their
  # department's grants, plus per-user grants, minus per-user denies — the
  # same set the server enforces.
  permissionCodes: [String!]!
}
```

### 3.3 Auth operations

| Operation | Type | Input | Output | Access |
| --- | --- | --- | --- | --- |
| `login` | mutation | `LoginInput!` (`email` or `userCode`, `password`) | `AuthPayload!` | public |
| `logout` | mutation | none | `Boolean!` | any authenticated |
| `viewer` | query | none | `Viewer` | any authenticated |
| `requestPasswordReset` | mutation | `String!` (`email`) | `Boolean!` | public |
| `resetPassword` | mutation | `ResetPasswordInput!` (`token`, `newPassword`) | `Boolean!` | public |
| `changePassword` | mutation | `ChangePasswordInput!` (`currentPassword`, `newPassword`) | `Boolean!` | any authenticated |
| `requestEmailChange` | mutation | `RequestEmailChangeInput!` (`currentPassword`, `newEmail`) | `Boolean!` | any authenticated |
| `confirmEmailChange` | mutation | `String!` (`token`) | `Boolean!` | public (token-bound) |
| `completeTotpLogin` | mutation | `CompleteTotpLoginInput!` (`challengeToken`, `code`) | `AuthPayload!` | public (challenge-bound) |
| `setupTotp` | mutation | none | `TotpSetupPayload!` | any authenticated (self) |
| `verifyTotpSetup` | mutation | `VerifyTotpSetupInput!` (`code`) | `TotpSetupVerifiedPayload!` | any authenticated (self) |
| `disableTotp` | mutation | `DisableTotpInput!` (`currentPassword`) | `Boolean!` | any authenticated (self) |
| `myPasskeys` | query | none | `[PasskeyInfo!]!` | any authenticated (self) |
| `passkeyRegistrationOptions` | mutation | none | `PasskeyRegistrationOptionsPayload!` | any authenticated (self) |
| `verifyPasskeyRegistration` | mutation | `VerifyPasskeyRegistrationInput!` (`response` JSON string, `name`) | `PasskeyInfo!` | any authenticated (self) |
| `updatePasskey` | mutation | `UpdatePasskeyInput!` (`id`, `name`) | `PasskeyInfo!` | any authenticated (self) |
| `deletePasskey` | mutation | `DeletePasskeyInput!` (`id`) | `Boolean!` | any authenticated (self) |
| `passkeyAuthenticationOptions` | mutation | none | `PasskeyAuthenticationOptionsPayload!` | public |
| `verifyPasskeyAuthentication` | mutation | `VerifyPasskeyAuthenticationInput!` (`challengeId`, `response` JSON string) | `AuthPayload!` | public (challenge-bound) |
| `ssoAuthorizationUrl` | mutation | `SsoAuthorizationUrlInput!` (`redirectUri`, `linkOnly`) | `SsoAuthorizationUrlPayload!` | public (`linkOnly` requires session) |
| `completeSsoLogin` | mutation | `CompleteSsoLoginInput!` (`code`, `state`) | `AuthPayload!` | public (transaction-bound) |
| `mySsoIdentities` | query | none | `[SsoIdentityInfo!]!` | any authenticated (self) |
| `unlinkSsoIdentity` | mutation | `UnlinkSsoIdentityInput!` (`id`) | `Boolean!` | any authenticated (self) |
| `authMethods` | query | none | `AuthMethodsInfo!` | public |

Input/output types:

```graphql
input LoginInput {
  # Exactly one identifier: the account's email or its user code.
  email: String
  userCode: String
  password: String!
}

# `session`/`viewer` are null while a second factor is owed: login for a
# TOTP-enabled account returns twoFactorRequired + challengeToken instead.
type AuthPayload {
  session: Session
  viewer: Viewer
  twoFactorRequired: Boolean!
  challengeToken: String
}

input CompleteTotpLoginInput {
  challengeToken: String!
  code: String!
}

input VerifyTotpSetupInput {
  code: String!
}

input DisableTotpInput {
  currentPassword: String!
}

type TotpSetupPayload {
  secretBase32: String!
  otpauthUri: String!
  expiresAt: DateTime!
}

type TotpSetupVerifiedPayload {
  backupCodes: [String!]!
}

type PasskeyInfo {
  id: ID!
  name: String!
  createdAt: DateTime!
  lastUsedAt: DateTime
  deviceType: String
  backedUp: Boolean!
  transports: [String!]!
}

type PasskeyRegistrationOptionsPayload {
  options: String!
}

type PasskeyAuthenticationOptionsPayload {
  options: String!
  challengeId: String!
}

input VerifyPasskeyRegistrationInput {
  response: String!
  name: String
}

input UpdatePasskeyInput {
  id: ID!
  name: String!
}

input DeletePasskeyInput {
  id: ID!
}

input VerifyPasskeyAuthenticationInput {
  challengeId: String!
  response: String!
}

type SsoIdentityInfo {
  id: ID!
  issuer: String!
  email: String!
  createdAt: DateTime!
  lastLoginAt: DateTime
}

type AuthMethodsInfo {
  ssoEnabled: Boolean!
  ssoProviderName: String
}

input SsoAuthorizationUrlInput {
  redirectUri: String!
  linkOnly: Boolean
}

type SsoAuthorizationUrlPayload {
  url: String!
}

input CompleteSsoLoginInput {
  code: String!
  state: String!
}

input UnlinkSsoIdentityInput {
  id: ID!
}

input ResetPasswordInput {
  token: String!
  newPassword: String!
}

input ChangePasswordInput {
  currentPassword: String!
  newPassword: String!
}

input RequestEmailChangeInput {
  currentPassword: String!
  newEmail: String!
}

extend type Mutation {
  login(input: LoginInput!): AuthPayload!
  logout: Boolean!
  requestPasswordReset(email: String!): Boolean!
  resetPassword(input: ResetPasswordInput!): Boolean!
  changePassword(input: ChangePasswordInput!): Boolean!
  requestEmailChange(input: RequestEmailChangeInput!): Boolean!
  confirmEmailChange(token: String!): Boolean!
  completeTotpLogin(input: CompleteTotpLoginInput!): AuthPayload!
  setupTotp: TotpSetupPayload!
  verifyTotpSetup(input: VerifyTotpSetupInput!): TotpSetupVerifiedPayload!
  disableTotp(input: DisableTotpInput!): Boolean!
  passkeyRegistrationOptions: PasskeyRegistrationOptionsPayload!
  verifyPasskeyRegistration(input: VerifyPasskeyRegistrationInput!): PasskeyInfo!
  updatePasskey(input: UpdatePasskeyInput!): PasskeyInfo!
  deletePasskey(input: DeletePasskeyInput!): Boolean!
  passkeyAuthenticationOptions: PasskeyAuthenticationOptionsPayload!
  verifyPasskeyAuthentication(input: VerifyPasskeyAuthenticationInput!): AuthPayload!
  ssoAuthorizationUrl(input: SsoAuthorizationUrlInput!): SsoAuthorizationUrlPayload!
  completeSsoLogin(input: CompleteSsoLoginInput!): AuthPayload!
  unlinkSsoIdentity(input: UnlinkSsoIdentityInput!): Boolean!
}

extend type Query {
  viewer: Viewer
  myPasskeys: [PasskeyInfo!]!
  mySsoIdentities: [SsoIdentityInfo!]!
  authMethods: AuthMethodsInfo!
}
```

**Password-reset behavior.**

- `requestPasswordReset` returns `true` for an unknown address without sending anything, so account existence is not disclosed.
- For a known address, the reset message is mailed with a link to the web application's `/reset-password` route carrying the token. Each attempt is recorded in the notification log (`channel: EMAIL`).
- A failed delivery returns `INTERNAL` with `details.delivery = "FAILED"` and the `notificationId`; it is never reported as `true`. With no mail server configured, the call fails with `INTERNAL` ("mail sender unavailable") and nothing is sent.
- `resetPassword` rejects a bad token with `VALIDATION_FAILED` and `details.reason` = `INVALID_TOKEN` (invalid or expired) or `RESET_REJECTED`. The new password follows the same policy as the administrative `resetUserPassword`.

**Self-service email-change behavior.**

- `requestEmailChange` requires a valid session and the caller's current password, and mails a verification link to the **new** address. The account's email changes only after the link is confirmed; until then the previous address stays in use. A wrong current password or an unchanged address fails with `VALIDATION_FAILED`; an address already used by another account fails with `CONFLICT` and no message is sent.
- The verification message links to the web application's `/confirm-email` route carrying the token; each attempt is recorded in the notification log (`channel: EMAIL`). A failed delivery returns `INTERNAL` with `details.delivery = "FAILED"` and the `notificationId`; it is never reported as `true`. With no mail server configured, the call fails with `INTERNAL` ("mail sender unavailable") and nothing is sent.
- `confirmEmailChange` applies the change to the account that requested it — the token binds the change, so no session is required and no session is created — and rejects an invalid, expired, or already-consumed token with `VALIDATION_FAILED` and `details.reason` = `INVALID_TOKEN`. A duplicate address taken while the link waited fails with `CONFLICT`.
- `changePassword` is unchanged: it revokes the caller's other sessions and keeps the current one signed in.

**Second-factor and federated sign-in behavior** (add-account-2fa-passkey-sso).

- When a TOTP-enabled account signs in with a correct password, `login` returns `twoFactorRequired: true` with a 5-minute `challengeToken` and **no** session or viewer. `completeTotpLogin` exchanges the challenge plus a TOTP code (current/adjacent step, replay-protected) or an unused backup code for the full `AuthPayload`; failures are generic `VALIDATION_FAILED` (`details.reason` = `INVALID_CHALLENGE`/`INVALID_CODE`) and count against sign-in throttling. Password-only accounts return a session exactly as before.
- `setupTotp` returns a pending base32 secret + `otpauth://` URI (10 minutes); `verifyTotpSetup` enables 2FA only with a valid code and returns 10 backup codes once (stored scrypt-hashed; secret AES-256-GCM encrypted at rest). `disableTotp` requires the current password (throttled) and clears secret + backup codes. `User.twoFactorEnabled` exposes enrollment state.
- Passkey ceremonies use JSON-string payloads: `passkeyRegistrationOptions` (session required) → `verifyPasskeyRegistration` stores the verified credential; `passkeyAuthenticationOptions` (public, usernameless) → `verifyPasskeyAuthentication` verifies the assertion (challenge, RP ID, origin, signature, increasing sign-count) and returns a full `AuthPayload`. `myPasskeys`/`updatePasskey`/`deletePasskey` act only on the caller's own passkeys. RP ID and expected origins come from `MES_PASSKEY_RP_ID`/`MES_PASSKEY_EXPECTED_ORIGINS`.
- SSO is one generic OIDC provider configured all-or-nothing by `MES_SSO_*` environment (partial config fails startup; unset = dormant). `ssoAuthorizationUrl` stores a PKCE/state/nonce transaction server-side and returns the provider URL; `completeSsoLogin` exchanges the code, validates the ID token via the issuer JWKS (signature, issuer, audience, expiry, nonce, `email_verified`), resolves an existing active account by stored `(issuer, subject)` or verified email — never auto-provisioning — and returns a full `AuthPayload`. The web client drives both steps through its `/api/mes/sso/login|callback` proxy routes so tokens never reach browser code. `linkOnly: true` binds the transaction to the caller's session for Account-tab linking. `mySsoIdentities`/`unlinkSsoIdentity` manage the caller's links; unlink refuses to remove the last credential. `authMethods` (public) reports whether SSO is enabled and its provider label.
- Lifecycle events are audited without secret material: `user.totp_enabled`, `user.totp_disabled`, `user.totp_login`, `user.passkey_created`, `user.passkey_deleted`, `user.passkey_login`, `user.sso_linked`, `user.sso_unlinked`.
- Password-only surfaces do not bypass an enabled second factor: the Telegram bot's password `/login` fallback refuses TOTP-enabled accounts (the web-generated link code still works).

Every operation in §6 and §7 other than the public auth operations requires an authenticated session. Administrative account flows (create/edit/reset/lock a user) live in §6.4 and require the `Settings` authorization.

---

## 4. Authorization Model

### 4.1 Two layers of control

Authorization is enforced in **two independent layers**, both driven by the same role model. Every operation is annotated with the roles that may invoke it and the scope of data it returns.

- **Layer 1 — App-Level Access Guard.** Determines which app a role may open. A role that lacks app access cannot invoke that app's operations at all.
- **Layer 2 — View & Action-Level Access Guard.** Determines which operations (reads, actions, export buttons) a role may invoke and which data columns it sees.

### 4.2 Roles

```graphql
enum RoleCode {
  SUPER_ADMIN
  TECH_LEAD
  HR_MANAGER
  DEPT_HEAD
  EMPLOYEE
}
```

`TECH_LEAD` is the contract token for the documented **Manager / Tech Lead** role.

### 4.3 Scope vocabulary

```graphql
enum Scope {
  ALL
  COMPANY_WIDE
  DEPARTMENT_ONLY
  PERSONAL
}
```

| Scope | Meaning |
| --- | --- |
| `ALL` | Unrestricted within the function. |
| `COMPANY_WIDE` | All departments. |
| `DEPARTMENT_ONLY` | Restricted to the caller's own department. |
| `PERSONAL` | Restricted to the caller's own records. |

### 4.4 Per-operation annotation convention

Each operation in §6 and §7 is documented with:

- **Roles** — the roles permitted to invoke it (Layer 1 + Layer 2 entry check).
- **Scope** — the data scope applied, which may differ by role; when it does, the table lists each role's effective scope.

An operation invoked by a role that lacks access returns `FORBIDDEN` (§8). A role with access receives data already scoped to its effective scope; the server never returns records outside the scope.

### 4.5 App-level access summary

| App | Super Admin | Manager / Tech Lead (`TECH_LEAD`) | HR Manager | Department Head | Employee |
| --- | --- | --- | --- | --- | --- |
| **Jobs** | `ALL` | `ALL` | `COMPANY_WIDE` | `DEPARTMENT_ONLY` | `PERSONAL` |
| **Planning** | `ALL` | `ALL` | `COMPANY_WIDE` | `DEPARTMENT_ONLY` | `PERSONAL` |
| **Performance** | `ALL` | `ALL` | `COMPANY_WIDE` | `DEPARTMENT_ONLY` | `PERSONAL` |
| **Settings & IAM** | visible | visible | user directory + own account | own account only | own account only |
| **Audit Log** | visible | visible | fully hidden | fully hidden | fully hidden |
| **Bug Reports** | visible | visible | visible | visible | visible |

For Bug Reports every role files reports and reads back its own; only Super
Admin and Manager/Tech Lead read the all-reports history and act on a report
(§6.9).

### 4.6 Documented asymmetries (must be preserved)

- Only **HR Manager** and **Super Admin** can assign the penalty leave codes **`UAL`** / **`USL`**; Manager/Tech Lead and Department Head cannot (§6.2).
- Only **Super Admin** and **Manager / Tech Lead** can manage RBAC authorization and the Telegram webhook configuration (§6.4).
- HR Manager can manage accounts in the user directory but does **not** see the RBAC or webhook menus.
- The **Audit Log** app is visible only to **Super Admin** and **Manager / Tech Lead**; it is fully hidden from HR Manager, Department Head, and Employee (§6.5), even though HR can view the audit trail in the user directory.
- Department Head never sees the company-wide audit levels; Employee never sees any audit level above their personal KPI.
- An Employee cannot create tickets allocated to others (no `createTask` access).
- Only **Super Admin** and **Manager / Tech Lead** can read every bug report and claim or resolve one (§6.9); every role files reports and reads back its own.

---

## 5. Type System

### 5.1 Enums

```graphql
enum TicketStateCode {
  REQ
  ACT
  PEN
  APP
  REJ
  CAN
  OVERDUE
}

enum LeaveCode {
  AL
  UAL
  SL
  USL
  PL
  ML
  CL
  EL
  LWP
  TOIL
  VTO
}

enum Priority {
  LOW
  MEDIUM
  HIGH
  URGENT
}

enum TaskType {
  HOURLY
  DAILY
  MULTI_DAY
}

enum ApprovalStatus {
  PENDING
  APPROVED
  REJECTED
}

enum TaskRequestType {
  EXTENSION
  LATE_EXPLANATION
}

enum NotificationStatus {
  PENDING
  SENT
  FAILED
}

enum DepartmentType {
  DEPARTMENT
  DIVISION
}

enum LeaveEntryType {
  ACCRUAL
  USAGE
  ADJUSTMENT
  EXPIRY
  CARRY_OVER
}

enum LeaveCategory {
  PAID
  UNPAID
  INSURANCE
  SPECIAL
}

enum ExportFormat {
  PDF
  XLSX
  CSV
}
```

### 5.2 Code registries

```graphql
type TicketState {
  code: TicketStateCode!
  name: String!
  color: String!
  description: String
  isTerminal: Boolean!
  sortOrder: Int!
}

type LeaveCodeInfo {
  code: LeaveCode!
  name: String!
  category: LeaveCategory!
  isPaid: Boolean!
  payrollRule: String!
  deductsWage: Boolean!
  isPenalty: Boolean!
  isBalanceTracked: Boolean!
  sortOrder: Int!
}
```

`LeaveCodeInfo` is the registry record for a leave code; the `LeaveCode` enum is the bare token used elsewhere.

### 5.3 Identity, organization, and RBAC

```graphql
type User {
  id: ID!
  userCode: String!
  fullName: String!
  email: String!
  department: Department
  isActive: Boolean!
  roles: [Role!]!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type Department {
  id: ID!
  code: String!
  name: String!
  departmentType: DepartmentType!
  parent: Department
  manager: User
  isActive: Boolean!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type Role {
  id: ID!
  # The five system codes, or a custom role's code.
  code: String!
  name: String!
  description: String
  # True for the five seeded system roles: fixed identity, never deletable.
  isSystem: Boolean!
  # A custom role's own data scope; null for system roles.
  dataScope: String
  memberCount: Int!
  permissions: [Permission!]!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type Permission {
  id: ID!
  code: String!
  moduleCode: String!
  description: String
}

# One user's permissions: role grants, the department's grants, the per-user
# overrides, and the effective set the server enforces.
type UserPermissions {
  userId: ID!
  roleCodes: [String!]!
  roleGrants: [String!]!
  departmentGrants: [String!]!
  grants: [String!]!
  denies: [String!]!
  effective: [String!]!
}

# One department's granted set, with the dialog's context.
type DepartmentPermissions {
  departmentId: ID!
  codes: [String!]!
  memberCount: Int!
}

# A card in the RBAC Department grid.
type RbacDepartment {
  id: ID!
  code: String!
  name: String!
  departmentType: DepartmentType!
  memberCount: Int!
  grantedCount: Int!
}

# A card in the RBAC Personal grid.
type RbacPerson {
  id: ID!
  userCode: String!
  fullName: String!
  department: Department
  roleCodes: [String!]!
  overrideCount: Int!
}

type RbacPersonConnection {
  nodes: [RbacPerson!]!
  pageInfo: OffsetPageInfo!
}

type UserRole {
  user: User!
  role: Role!
  assignedAt: DateTime!
}

type RolePermission {
  role: Role!
  permission: Permission!
  grantedAt: DateTime!
}
```

### 5.4 Common types

```graphql
type ExportResult {
  id: ID!
  fileName: String!
  mimeType: String!
  format: ExportFormat!
  url: String!
  createdAt: DateTime!
}
```

`ExportResult.url` points to the generated artifact; the contract does not prescribe storage. Print outputs are PDF; spreadsheet exports are `.xlsx` and `.csv`.

---

## 6. App APIs

### 6.1 Jobs & Projects

The main operational and ticket-handling module: project/campaign tracking, time and progress classification, the ticket state lifecycle, completion requests, extension requests, and late-submission handling.

#### Types

```graphql
type Project {
  id: ID!
  code: String!
  name: String!
  description: String
  department: Department
  isActive: Boolean!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type Task {
  id: ID!
  taskCode: String!
  title: String!
  description: String
  project: Project
  taskType: TaskType!
  priority: Priority!
  state: TicketStateCode!
  createdBy: User
  assignedTo: User
  department: Department
  startDate: DateTime
  endDate: DateTime
  extendedDeadline: DateTime
  progressPercentage: Int!
  # Fractional ordering key within the ticket's state lane (the Jobs board).
  # Populated by the server; clients only read it, writes go through
  # `moveTaskBoardPosition`.
  boardPosition: Float!
  isUrgentHourly: Boolean!
  isExtensionRequested: Boolean!
  isOverdue: Boolean!
  badges: [TaskStateBadge!]!
  approvedBy: User
  approvedAt: DateTime
  reviewedBy: User
  reviewedAt: DateTime
  # `MULTI_DAY` only: how many stages the assignee expects the job to take.
  plannedStageCount: Int
  progressLogs: [TaskProgressLog!]!
  stateTransitions: [TaskStateTransition!]!
  requests: [TaskRequest!]!
  # The completion-request ledger, oldest first: the ticket's work stages and
  # the decision each one received.
  journey: [TaskCompletionRequest!]!
  attachments: [Attachment!]!
  createdAt: DateTime!
  updatedAt: DateTime!
}

enum TaskStateBadge {
  URGENT_PROCESSING
  PROGRESS_UPDATE
  AWAITING_EXTENSION_APPROVAL
  AWAITING_PROGRESS_VERIFICATION
}

type TaskStateTransition {
  id: ID!
  task: Task!
  fromState: TicketStateCode
  toState: TicketStateCode!
  actor: User
  reason: String
  createdAt: DateTime!
}

type TaskProgressLog {
  id: ID!
  task: Task!
  user: User!
  previousPercentage: Int!
  newPercentage: Int!
  logComment: String
  isVerifiedByManager: Boolean!
  createdAt: DateTime!
}

type TaskRequest {
  id: ID!
  task: Task!
  user: User!
  requestType: TaskRequestType!
  requestedDeadline: DateTime
  reason: String!
  status: ApprovalStatus!
  reviewedBy: User
  reviewComment: String
  reviewedAt: DateTime
  createdAt: DateTime!
  updatedAt: DateTime!
}

type TaskCompletionRequest {
  id: ID!
  task: Task!
  user: User!
  # MILESTONE (one stage of a multi-day job) or FULL_JOB (the whole ticket).
  scope: String!
  title: String!
  description: String
  # The assignee's estimate at request time; never a completion gate.
  declaredProgress: Int
  plannedStageCount: Int
  # PEN awaiting review, APP approved, REJ sent back.
  state: TicketStateCode!
  reviewedBy: User
  reviewComment: String
  reviewedAt: DateTime
  # The assignee's evidence.
  attachments: [Attachment!]!
  # The required-fix files an approver attached to a REJ.
  decisionAttachments: [Attachment!]!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type Attachment {
  id: ID!
  ownerType: String!
  ownerId: ID!
  url: String!
  fileName: String
  mimeType: String
  sizeBytes: Int
  uploadedBy: User
  createdAt: DateTime!
}

type TaskConnection {
  nodes: [Task!]!
  pageInfo: OffsetPageInfo!
}

type ProjectConnection {
  nodes: [Project!]!
  pageInfo: OffsetPageInfo!
}
```

`TaskStateBadge` corresponds to the documented `ACT` secondary badges, whose display labels are exactly:

| Enum value | Display label |
| --- | --- |
| `URGENT_PROCESSING` | `ACT - Urgent Processing` |
| `PROGRESS_UPDATE` | `ACT - Progress Update (X%)` |
| `AWAITING_EXTENSION_APPROVAL` | `ACT - Awaiting Extension Approval` |
| `AWAITING_PROGRESS_VERIFICATION` | `ACT - Awaiting Progress Verification` |

Time and progress classification (preserved): **Hourly** tasks follow the urgent slots `10:30`, `14:00`, `16:30`; **Daily** tasks default to `17:00`/`18:00` the same day. The daily planning/confirmation cutoff is `08:30`.

**Multi-day progress is derived from the stage ledger, not from milestone gates.** Each approved `MILESTONE` completion request is one stage of the journey; a ticket's `progressPercentage` is recomputed on every approval as `min(100, floor(approved * 100 / plannedStageCount))` when the assignee planned a number of stages, and otherwise as the request's `declaredProgress` (falling back to the recorded value). Progress never decreases. Approving a `MILESTONE` request does **not** complete the ticket — it stays `PEN` so the next stage can be requested. A `FULL_JOB` approval completes the ticket, and **no completion requires progress to reach 100%**: the approval is the completion signal. `logTaskProgress` still records quick notes and percentages, but no longer implies a milestone ladder.

> **Behavior change:** the documented `25%` / `50%` / `75%` / `100%` milestone gates no longer drive the ticket lifecycle, and a multi-day ticket can be completed at any progress. The milestone labels remain for rendering historical rows only.

#### Inputs

```graphql
input ProjectFilter {
  departmentId: ID
  isActive: Boolean
  search: String
}

enum ProjectOrderBy {
  NAME_ASC
  NAME_DESC
  CREATED_AT_DESC
}

input TaskFilter {
  projectId: ID
  departmentId: ID
  assignedToId: ID
  state: TicketStateCode
  # Restrict to a set of states (a board lane set); intersects with `state` when
  # both are given. An empty list is rejected with `VALIDATION_FAILED`.
  stateIn: [TicketStateCode!]
  # Tickets in `APP` whose review (or last-update) time is at/after this instant.
  completedAfter: DateTime
  taskType: TaskType
  priority: Priority
  isOverdue: Boolean
  isUrgentHourly: Boolean
  endDateBefore: DateTime
  endDateAfter: DateTime
  search: String
}

enum TaskOrderBy {
  CREATED_AT_DESC
  END_DATE_ASC
  PRIORITY_DESC
  STATE_ASC
  # The persisted board position; ties break by `createdAt` then `id`.
  BOARD_POSITION_ASC
}

input CreateTaskInput {
  title: String!
  description: String
  projectId: ID
  taskType: TaskType!
  priority: Priority!
  # One ticket is created per listed assignee; at least one is required.
  assignedToIds: [ID!]!
  departmentId: ID
  startDate: DateTime
  endDate: DateTime
  isUrgentHourly: Boolean = false
}

input LogTaskProgressInput {
  taskId: ID!
  newPercentage: Int!
  logComment: String
  attachmentIds: [ID!]
}

input SubmitTaskReportInput {
  taskId: ID!
  reportComment: String
  attachmentIds: [ID!]
}

input RequestExtensionInput {
  taskId: ID!
  requestedDeadline: DateTime!
  reason: String!
  attachmentIds: [ID!]
}

input ExplainLateSubmissionInput {
  taskId: ID!
  reason: String!
  attachmentIds: [ID!]
}

input ReviewTaskRequestInput {
  requestId: ID!
  decision: ApprovalStatus!
  reviewComment: String
}

input SubmitTaskCompletionRequestInput {
  taskId: ID!
  # MILESTONE or FULL_JOB. DAILY and HOURLY tickets submit FULL_JOB.
  scope: String!
  title: String!
  description: String
  declaredProgress: Int
  plannedStageCount: Int
  attachmentIds: [ID!]
}

input ReviewTaskCompletionRequestInput {
  requestId: ID!
  # APPROVED or REJECTED.
  decision: ApprovalStatus!
  # Mandatory when the decision is REJECTED.
  reviewComment: String
  # Required-fix files, REJECTED only.
  attachmentIds: [ID!]
}

input CancelTaskInput {
  taskId: ID!
  reason: String!
}
```





#### Operations

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `projects` | query | `(filter, orderBy, offset, limit): ProjectConnection!` | SA, TL, HR, DH | SA/TL `ALL`; HR `COMPANY_WIDE`; DH `DEPARTMENT_ONLY` |
| `project` | query | `(id: ID!): Project` | SA, TL, HR, DH | as `projects` |
| `tasks` | query | `(filter, orderBy, offset, limit): TaskConnection!` | all roles | SA/TL `ALL`; HR `COMPANY_WIDE`; DH `DEPARTMENT_ONLY`; EMP `PERSONAL` |
| `task` | query | `(id: ID!): Task` | all roles | same scoping as `tasks` |
| `createTask` | mutation | `(input: CreateTaskInput!): Task!` | SA, TL, HR, DH | creates one `REQ` ticket per assignee; Employees are **denied** |
| `acceptTask` | mutation | `(taskId: ID!): Task!` | all roles | `REQ → ACT` |
| `logTaskProgress` | mutation | `(input: LogTaskProgressInput!): Task!` | all roles | update multi-day `%`, appends a progress log |
| `submitTaskReport` | mutation | `(input: SubmitTaskReportInput!): Task!` | all roles | `ACT → PEN` |
| `approveTask` | mutation | `(taskId: ID!): Task!` | SA, TL, HR, DH | `PEN → APP` |
| `returnTask` | mutation | `(taskId: ID!, reason: String!): Task!` | SA, TL, HR, DH | `PEN → REJ` |
| `cancelTask` | mutation | `(input: CancelTaskInput!): Task!` | SA, TL, HR, DH, EMP | Employee (own) or Manager `→ CAN`; reason mandatory |
| `requestExtension` | mutation | `(input: RequestExtensionInput!): TaskRequest!` | all roles | creates an `EXTENSION` request |
| `explainLateSubmission` | mutation | `(input: ExplainLateSubmissionInput!): TaskRequest!` | all roles | creates a `LATE_EXPLANATION` request for `OVERDUE` |
| `reviewTaskRequest` | mutation | `(input: ReviewTaskRequestInput!): TaskRequest!` | SA, TL, HR, DH | approve updates the deadline; reject keeps it |
| `submitTaskCompletionRequest` | mutation | `(input: SubmitTaskCompletionRequestInput!): TaskCompletionRequest!` | all roles | `ACT → PEN` (and `REJ → PEN`, or the next stage of an open multi-day ticket); records a journey entry |
| `reviewTaskCompletionRequest` | mutation | `(input: ReviewTaskCompletionRequestInput!): TaskCompletionRequest!` | SA, TL, HR, DH | `FULL_JOB` approval → `APP`; `MILESTONE` approval keeps `PEN`; rejection → `REJ` with a mandatory reason |
| `moveTaskBoardPosition` | mutation | `(taskId: ID!, beforeTaskId: ID, afterTaskId: ID): Task!` | all roles | reorder within the ticket's own lane: both neighbours → their midpoint, one → that lane edge, none → the lane end; cross-lane neighbours refused; no state change |

```graphql
extend type Query {
  projects(filter: ProjectFilter, orderBy: ProjectOrderBy, offset: Int = 0, limit: Int = 20): ProjectConnection!
  project(id: ID!): Project
  tasks(filter: TaskFilter, orderBy: TaskOrderBy, offset: Int = 0, limit: Int = 20): TaskConnection!
  task(id: ID!): Task
}

extend type Mutation {
  createTask(input: CreateTaskInput!): Task!
  acceptTask(taskId: ID!): Task!
  logTaskProgress(input: LogTaskProgressInput!): Task!
  submitTaskReport(input: SubmitTaskReportInput!): Task!
  approveTask(taskId: ID!): Task!
  returnTask(taskId: ID!, reason: String!): Task!
  cancelTask(input: CancelTaskInput!): Task!
  requestExtension(input: RequestExtensionInput!): TaskRequest!
  explainLateSubmission(input: ExplainLateSubmissionInput!): TaskRequest!
  reviewTaskRequest(input: ReviewTaskRequestInput!): TaskRequest!
  submitTaskCompletionRequest(input: SubmitTaskCompletionRequestInput!): TaskCompletionRequest!
  reviewTaskCompletionRequest(input: ReviewTaskCompletionRequestInput!): TaskCompletionRequest!
  moveTaskBoardPosition(taskId: ID!, beforeTaskId: ID, afterTaskId: ID): Task!
}
```

State lifecycle (preserved): `REQ → ACT → PEN → {APP | REJ}`, cancel to `CAN` at any time, and passing a deadline moves the ticket to `OVERDUE` (which requires a late-submission explanation before `PEN`).

### 6.2 Planning & Attendance

The matrix work calendar, attendance, acceptance-report approval, and leave registration.

#### Types

```graphql
type AttendanceRecord {
  id: ID!
  user: User!
  workDate: DateTime!
  checkIn: DateTime
  checkOut: DateTime
  isLate: Boolean!
  isEarlyLeave: Boolean!
  leaveCode: LeaveCode
  workingHours: Decimal!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type LeaveRequest {
  id: ID!
  user: User!
  leaveCode: LeaveCode!
  startDate: DateTime!
  endDate: DateTime!
  totalDays: Decimal!
  reason: String!
  handoverUser: User
  status: ApprovalStatus!
  approvedBy: User
  approvedAt: DateTime
  attachments: [Attachment!]!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type LeaveBalanceEntry {
  id: ID!
  user: User!
  leaveCode: LeaveCode!
  entryType: LeaveEntryType!
  deltaDays: Decimal!
  periodYear: Int!
  referenceType: String
  referenceId: ID
  note: String
  createdBy: User
  createdAt: DateTime!
}

type LeaveBalance {
  user: User!
  leaveCode: LeaveCode!
  leaveName: String!
  balanceDays: Decimal!
}

type OvertimeRecord {
  id: ID!
  user: User!
  workDate: DateTime!
  hours: Decimal!
  isApproved: Boolean!
  approvedBy: User
  approvedAt: DateTime
  note: String
  createdAt: DateTime!
  updatedAt: DateTime!
}

type AttendanceRecordConnection {
  nodes: [AttendanceRecord!]!
  pageInfo: OffsetPageInfo!
}

type LeaveRequestConnection {
  nodes: [LeaveRequest!]!
  pageInfo: OffsetPageInfo!
}

type OvertimeRecordConnection {
  nodes: [OvertimeRecord!]!
  pageInfo: OffsetPageInfo!
}

type MatrixCalendar {
  department: Department
  fromDate: DateTime!
  toDate: DateTime!
  rows: [MatrixCalendarRow!]!
}

type MatrixCalendarRow {
  user: User!
  days: [MatrixCalendarDay!]!
}

type MatrixCalendarDay {
  workDate: DateTime!
  state: TicketStateCode
  progressPercentage: Int
  leaveCode: LeaveCode
  isLate: Boolean!
  isEarlyLeave: Boolean!
}
```

#### Inputs

```graphql
input RegisterLeaveInput {
  leaveCode: LeaveCode!
  startDate: DateTime!
  endDate: DateTime!
  reason: String!
  handoverUserId: ID
  attachmentIds: [ID!]
}

input ReviewLeaveInput {
  leaveRequestId: ID!
  decision: ApprovalStatus!
  reviewComment: String
}

input AssignPenaltyLeaveInput {
  userId: ID!
  leaveCode: LeaveCode!
  workDate: DateTime!
  note: String
}

input MatrixCalendarInput {
  departmentId: ID
  fromDate: DateTime!
  toDate: DateTime!
}

input ScheduleInput {
  departmentId: ID
  fromDate: DateTime!
  toDate: DateTime!
  state: TicketStateCode
}

input UpdateTaskInput {
  taskId: ID!
  title: String
  description: String
  taskType: TaskType
  priority: Priority
  assignedToId: ID
  departmentId: ID
  startDate: DateTime
  endDate: DateTime
  isUrgentHourly: Boolean
}

input DuplicateTaskInput {
  taskId: ID!
  assignedToId: ID
  startDate: DateTime
}

input ImportFileInput {
  fileName: String!      # must end in .csv or .xlsx
  contentBase64: String! # file bytes, at most 2 MB decoded
}

type TaskImportRow {
  line: Int!     # 1-based line in the file (header is line 1)
  values: JSON!  # the row keyed by template column
  errors: [String!]!
}

type TaskImportPreview {
  rows: [TaskImportRow!]!
  validCount: Int!
  errorCount: Int!
}

input AttendanceFilter {
  userId: ID
  departmentId: ID
  fromDate: DateTime
  toDate: DateTime
  isLate: Boolean
  isEarlyLeave: Boolean
  leaveCode: LeaveCode
}

input LeaveRequestFilter {
  userId: ID
  departmentId: ID
  leaveCode: LeaveCode
  status: ApprovalStatus
  fromDate: DateTime
  toDate: DateTime
}

input RecordOvertimeInput {
  userId: ID!
  workDate: DateTime!
  hours: Decimal!
  note: String
}

input ReviewOvertimeInput {
  overtimeId: ID!
  decision: ApprovalStatus!
  reviewComment: String
}
```

#### Operations

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `matrixCalendar` | query | `(input: MatrixCalendarInput!): MatrixCalendar!` | all roles | SA/TL `ALL`; HR `COMPANY_WIDE`; DH `DEPARTMENT_ONLY`; EMP `PERSONAL` |
| `attendanceRecords` | query | `(filter, offset, limit): AttendanceRecordConnection!` | all roles | same scoping as `matrixCalendar` |
| `leaveRequests` | query | `(filter, offset, limit): LeaveRequestConnection!` | all roles | same scoping as `matrixCalendar` |
| `leaveBalances` | query | `(userId: ID): [LeaveBalance!]!` | all roles | SA/TL `ALL`; HR `COMPANY_WIDE`; DH `DEPARTMENT_ONLY`; EMP `PERSONAL` (`AL`, `TOIL`) |
| `overtimeRecords` | query | `(filter, offset, limit): OvertimeRecordConnection!` | all roles | same scoping as `matrixCalendar` |
| `registerLeave` | mutation | `(input: RegisterLeaveInput!): LeaveRequest!` | all roles | creates a leave request (`AL`, `SL`, `PL`, `ML`, `CL`, `EL`, `LWP`, `TOIL`, `VTO`) |
| `reviewLeave` | mutation | `(input: ReviewLeaveInput!): LeaveRequest!` | SA, TL, HR, DH | approve shows the leave badge; reject keeps it absent |
| `assignPenaltyLeave` | mutation | `(input: AssignPenaltyLeaveInput!): AttendanceRecord!` | **SA, HR only** | tags `UAL`/`USL`; deducts 100% of the daily wage + KPI points |
| `recordOvertime` | mutation | `(input: RecordOvertimeInput!): OvertimeRecord!` | SA, TL, HR, DH | feeds the OT hours fund backing `TOIL` |
| `reviewOvertime` | mutation | `(input: ReviewOvertimeInput!): OvertimeRecord!` | SA, TL, HR, DH | approve/reject |
| `scheduledTasks` | query | `(input: ScheduleInput!): [Task!]!` | all roles | Planning Schedule: non-deleted tasks overlapping `[fromDate, toDate)`; same scoping as `tasks` |
| `updateTask` | mutation | `(input: UpdateTaskInput!): Task!` | SA, TL, HR, DH | edit planner fields / move / reassign; DH own department only (task and target assignee); `endDate ≥ startDate` |
| `deleteTask` | mutation | `(taskId: ID!): Boolean!` | SA, TL, HR, DH | soft delete (`deleted_at`); DH own department only |
| `duplicateTask` | mutation | `(input: DuplicateTaskInput!): Task!` | SA, TL, HR, DH | new `REQ` copy at 0%; optional new assignee and start (duration kept) |
| `previewTaskImport` | mutation | `(file: ImportFileInput!): TaskImportPreview!` | SA, TL, HR, DH | parse + validate CSV/XLSX rows; writes nothing; DH rows outside own department are errors |
| `commitTaskImport` | mutation | `(file: ImportFileInput!): [Task!]!` | SA, TL, HR, DH | re-validates; creates every row as `REQ` in one transaction, or nothing (`VALIDATION_FAILED` with `details.rows`) |

```graphql
extend type Query {
  matrixCalendar(input: MatrixCalendarInput!): MatrixCalendar!
  scheduledTasks(input: ScheduleInput!): [Task!]!
  attendanceRecords(filter: AttendanceFilter, offset: Int = 0, limit: Int = 20): AttendanceRecordConnection!
  leaveRequests(filter: LeaveRequestFilter, offset: Int = 0, limit: Int = 20): LeaveRequestConnection!
  leaveBalances(userId: ID): [LeaveBalance!]!
  overtimeRecords(offset: Int = 0, limit: Int = 20): OvertimeRecordConnection!
}

extend type Mutation {
  registerLeave(input: RegisterLeaveInput!): LeaveRequest!
  reviewLeave(input: ReviewLeaveInput!): LeaveRequest!
  assignPenaltyLeave(input: AssignPenaltyLeaveInput!): AttendanceRecord!
  recordOvertime(input: RecordOvertimeInput!): OvertimeRecord!
  reviewOvertime(input: ReviewOvertimeInput!): OvertimeRecord!
  updateTask(input: UpdateTaskInput!): Task!
  deleteTask(taskId: ID!): Boolean!
  duplicateTask(input: DuplicateTaskInput!): Task!
  previewTaskImport(file: ImportFileInput!): TaskImportPreview!
  commitTaskImport(file: ImportFileInput!): [Task!]!
}
```

The approval board covers reports in `PEN` (approve `APP` / return `REJ`) and pending extension/late-submission requests. HR/Super Admin may assign the penalty codes `UAL`/`USL`; unauthorized absence deducts 100% of the daily wage plus an attendance KPI deduction.

### 6.3 Performance & Audit

Deterministic KPI scoring and the multi-level audit tables. Scoring is reproducible from a fixed rule set: **Total Performance Score = Total Bonus Points (+) − Total Penalty Points (−)**.

| Rule code | Event | Points |
| --- | --- | --- |
| `KPI_ON_TIME_TICKET` | on-time ticket (`APP`) | `+10` |
| `KPI_ON_TIME_URGENT` | on-time urgent ticket (`APP`) | `+20` |
| `KPI_FIRST_TIME_APPROVAL` | approved immediately without edits | `+5` |
| `KPI_PERFECT_ATTENDANCE` | month of excellent attendance | `+50` |
| `KPI_OVERDUE_TICKET` | overdue ticket (`OVERDUE`) | `-15` |
| `KPI_RETURNED_TICKET` | instance returned (`REJ`) | `-5` |
| `KPI_EXTENSION_REQUEST` | extension request | `-2` |
| `KPI_UNAPPROVED_LEAVE` | late/early or unapproved leave (`UAL`/`USL`) | `-10` |
| `KPI_VIOLATION_TICKET` | confirmed violation ticket | `-10` |

A confirmed violation ticket also **forfeits its month's salary bonus**:
`kpi_monthly_summaries.bonus_forfeited` is recomputed from the recorded score
events, so the month a confirmed ticket belongs to is reported as
bonus-forfeited on the Personal KPI Dashboard (`summary.bonusForfeited`) and
in the printed KPI report.

#### Types

```graphql
type KpiPointRule {
  code: String!
  event: String!
  points: Int!
  description: String
  isActive: Boolean!
  sortOrder: Int!
}

type KpiScoreEvent {
  id: ID!
  user: User!
  task: Task
  ruleCode: String!
  points: Int!
  periodYear: Int!
  periodMonth: Int!
  occurredAt: DateTime!
}

type KpiMonthlySummary {
  id: ID!
  user: User!
  periodMonth: Int!
  periodYear: Int!
  totalTasksAssigned: Int!
  completedOnTime: Int!
  completedUrgentOnTime: Int!
  approvedFirstTime: Int!
  overdueTasks: Int!
  rejectedTasks: Int!
  extensionRequestsCount: Int!
  attendanceRate: Decimal!
  perfectAttendanceBonus: Int!
  unapprovedLeaveCount: Int!
  lateEarlyCount: Int!
  totalKpiScore: Int!
  bonusForfeited: Boolean!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type KpiMonth {
  periodYear: Int!
  periodMonth: Int!
}

type KpiMonthlyTotal {
  periodYear: Int!
  periodMonth: Int!
  totalKpiScore: Int!
}

type KpiPeriodSummary {
  totalTasksAssigned: Int!
  completedOnTime: Int!
  completedUrgentOnTime: Int!
  approvedFirstTime: Int!
  overdueTasks: Int!
  rejectedTasks: Int!
  extensionRequestsCount: Int!
  attendanceRate: Decimal!
  perfectAttendanceBonus: Int!
  unapprovedLeaveCount: Int!
  lateEarlyCount: Int!
  totalKpiScore: Int!
  bonusForfeited: Boolean!
}

type PersonalKpiDashboard {
  months: [KpiMonth!]!
  totalKpiScore: Int!
  monthlyTotals: [KpiMonthlyTotal!]!
  summary: KpiPeriodSummary
  leaveBalances: [LeaveBalance!]!
  recentEvents: [KpiScoreEvent!]!
}

type KpiAuditLevel1Row {
  periodYear: Int!
  periodMonth: Int!
  user: User!
  department: Department
  totalTasksAssigned: Int!
  completedOnTime: Int!
  overdueTasks: Int!
  unapprovedLeaveCount: Int!
  perfectAttendanceBonus: Int!
  attendanceRate: Decimal!
  totalKpiScore: Int!
}

type KpiAuditLevel2Row {
  periodYear: Int!
  periodMonth: Int!
  department: Department!
  totalEmployees: Int!
  totalTasksAssigned: Int!
  avgAttendanceRate: Decimal!
  avgDepartmentKpiScore: Decimal!
}

type KpiAuditLevel3Row {
  periodYear: Int!
  periodMonth: Int!
  department: Department!
  user: User!
  totalTasksAssigned: Int!
  completedOnTime: Int!
  overdueTasks: Int!
  immediateApprovalCount: Int!
  returnedCount: Int!
  perfectAttendanceBonus: Int!
  attendanceRate: Decimal!
  totalKpiScore: Int!
}

type KpiScoreEventConnection {
  nodes: [KpiScoreEvent!]!
  pageInfo: OffsetPageInfo!
}

type KpiAuditLevel1Connection {
  nodes: [KpiAuditLevel1Row!]!
  pageInfo: OffsetPageInfo!
}

type KpiAuditLevel2Connection {
  nodes: [KpiAuditLevel2Row!]!
  pageInfo: OffsetPageInfo!
}

type KpiAuditLevel3Connection {
  nodes: [KpiAuditLevel3Row!]!
  pageInfo: OffsetPageInfo!
}
```

#### Inputs

Every Performance operation names the period as a **list of months**. A quarter
or a year is a client-side expansion into the months it covers, so one request
can describe a whole period and the screen and its artifacts always describe the
same months. `KpiPeriodInput` was removed rather than kept alongside.

```graphql
input KpiMonthInput {
  periodYear: Int!
  periodMonth: Int!
}

input KpiPeriodSelectionInput {
  months: [KpiMonthInput!]!
}

input KpiAuditFilter {
  months: [KpiMonthInput!]!
  departmentId: ID
}
```

A selection names at least one month; an empty list is rejected with a
validation error.

#### Operations

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `personalKpiDashboard` | query | `(input: KpiPeriodSelectionInput!): PersonalKpiDashboard!` | all roles | `PERSONAL` |
| `kpiScoreEvents` | query | `(input: KpiPeriodSelectionInput!, offset, limit): KpiScoreEventConnection!` | all roles | SA/TL `ALL`; HR `COMPANY_WIDE`; DH `DEPARTMENT_ONLY`; EMP `PERSONAL` |
| `kpiPointRules` | query | `: [KpiPointRule!]!` | all roles | registry read |
| `kpiAuditLevel1Company` | query | `(filter: KpiAuditFilter!, offset, limit): KpiAuditLevel1Connection!` | SA, TL, HR | `ALL` / `COMPANY_WIDE`; **hidden from DH and EMP** |
| `kpiAuditLevel2Department` | query | `(filter: KpiAuditFilter!): KpiAuditLevel2Connection!` | SA, TL, HR | `ALL` / `COMPANY_WIDE`; **hidden from DH and EMP** |
| `kpiAuditLevel3Employee` | query | `(filter: KpiAuditFilter!, orderBy, offset, limit): KpiAuditLevel3Connection!` | SA, TL, HR, DH | SA/TL `ALL`; HR `COMPANY_WIDE`; DH `DEPARTMENT_ONLY`; **hidden from EMP** |

```graphql
extend type Query {
  personalKpiDashboard(input: KpiPeriodSelectionInput!): PersonalKpiDashboard!
  kpiScoreEvents(input: KpiPeriodSelectionInput!, offset: Int = 0, limit: Int = 20): KpiScoreEventConnection!
  kpiPointRules: [KpiPointRule!]!
  kpiAuditLevel1Company(filter: KpiAuditFilter!, offset: Int = 0, limit: Int = 20): KpiAuditLevel1Connection!
  kpiAuditLevel2Department(filter: KpiAuditFilter!): KpiAuditLevel2Connection!
  kpiAuditLevel3Employee(filter: KpiAuditFilter!, orderBy: KpiAuditOrderBy, offset: Int = 0, limit: Int = 20): KpiAuditLevel3Connection!
}

enum KpiAuditOrderBy {
  TOTAL_KPI_SCORE_DESC
  TOTAL_KPI_SCORE_ASC
  ATTENDANCE_RATE_DESC
}
```

The three audit levels correspond to the documented tables: Level 1 = company-wide per employee (HR/Admin); Level 2 = aggregated by department/division; Level 3 = per employee within a department (Department Head).

`personalKpiDashboard` aggregates the selected months into one period: the
counters sum across the months that recorded a summary, the attendance rate is
their mean, `monthlyTotals` reports one entry per selected month (a month with
no recorded score reports `0`), and `recentEvents` lists the score events of
every selected month newest-first.

#### Violation tickets

A manager files a violation ticket against an employee, a strictly-higher role
confirms it, and the confirmation prices the `KPI_VIOLATION_TICKET` deduction
and forfeits that month's bonus. The surface has three parts: create the
penalty document and submit the penalty request, review the requests, and read
the history. Filing names only the penalized employee and creates a `DRAFT` —
private to its issuer — whose penalty document is downloaded, printed, filled
in by hand and photographed; **the request may only be submitted once an image
of the completed document is attached** (`RULE_VIOLATION` otherwise). The
province/city, the reason, the consequences and the commitment are written on
the paper, so the API does not collect them. A `DEPT_HEAD` files only for their
own department's employees; a `DEPT_HEAD`'s request is confirmed by an
`HR_MANAGER` or a `SUPER_ADMIN`, an `HR_MANAGER`'s only by a `SUPER_ADMIN`,
and a `SUPER_ADMIN`'s is confirmed at submission. States: `DRAFT`, then the
shared ticket codes `REQ`, `APP`, `REJ`, `CAN`. The penalty document is a
generated A4 PDF in English (head of state, motto, both parties' names and
codes, the ticket number and its creation date, blank lines for the written
fields, and the two signature lines); its image is attached to the ticket
(`ownerType: "VIOLATION_TICKET"`, posted to `POST /api/v1/files` with
`violationTicketId`) and previewed in the client.

```graphql
type ViolationTicket {
  id: ID!
  code: String!
  # DRAFT, REQ, APP, REJ or CAN
  state: String!
  decisionReason: String
  user: User!
  department: Department
  issuedBy: User!
  confirmedBy: User
  confirmedAt: DateTime
  rejectedBy: User
  rejectedAt: DateTime
  attachments: [Attachment!]!
  createdAt: DateTime!
  updatedAt: DateTime!
}

input CreateViolationTicketInput {
  userId: ID!
}

input ViolationTicketFilter {
  state: String
  userId: ID
}
```

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `violationTickets` | query | `(filter: ViolationTicketFilter): [ViolationTicket!]!` | SA, HR, DH | DH sees their own filings; HR sees the queue and their own; SA sees all |
| `violationTicket` | query | `(id: ID!): ViolationTicket` | SA, HR, DH | same scoping as the list |
| `createViolationTicket` | mutation | `(input: CreateViolationTicketInput!): ViolationTicket!` | SA, HR, DH | DH names own-department employees only; creates a `DRAFT` |
| `submitViolationTicket` | mutation | `(id: ID!): ViolationTicket!` | SA, HR, DH | the issuer only, from `DRAFT`, with the signed document attached; SA's submission confirms at once |
| `confirmViolationTicket` | mutation | `(id: ID!): ViolationTicket!` | HR, SA | only a role strictly above the issuer's; records the KPI deduction and the bonus-forfeited month |
| `rejectViolationTicket` | mutation | `(id: ID!, reason: String!): ViolationTicket!` | HR, SA | same order; `reason` is required; no KPI effect |
| `printViolationTicket` | mutation | `(id: ID!): ExportResult!` | SA, HR, DH | generates the A4 penalty document (PDF) |

```graphql
extend type Query {
  violationTickets(filter: ViolationTicketFilter): [ViolationTicket!]!
  violationTicket(id: ID!): ViolationTicket
}

extend type Mutation {
  createViolationTicket(input: CreateViolationTicketInput!): ViolationTicket!
  submitViolationTicket(id: ID!): ViolationTicket!
  confirmViolationTicket(id: ID!): ViolationTicket!
  rejectViolationTicket(id: ID!, reason: String!): ViolationTicket!
  printViolationTicket(id: ID!): ExportResult!
}
```

### 6.4 Settings & IAM

The administration center for authorization, organization management, audit logging, and connection configuration.

#### Authorization is data

Every protected operation names exactly one permission code, and the server
resolves each caller's effective permission set per request in three layers:
the codes their roles grant (the permission matrix), then the codes granted to
their own department, then their per-user grants added and their per-user
denies removed — a deny always wins, and each later layer overrides an earlier
one. Changing the matrix, a department's set, or an override in this app
therefore changes what the server enforces on the next request, without a
deployment. A capability held only through the department layer acts at
department scope; one added by a personal grant keeps the operation's
documented scope. The five seeded roles carry the reviewed default grants;
custom roles are created beside them with their own data scope, and the system
roles are fixed. Denying oneself the RBAC-manage permission, clearing it from
one's own department, or removing one's own last role is refused so an
administrator cannot lock themselves out of this app, and a role that is a
user's only role cannot be deleted.

#### Types

```graphql
type SystemAuditLog {
  id: ID!
  user: User
  action: String!
  resourceType: String!
  resourceId: String
  oldData: JSON
  newData: JSON
  ipAddress: String
  userAgent: String
  createdAt: DateTime!
}

type AppSetting {
  id: ID!
  moduleCode: String!
  key: String!
  value: JSON
  isSecret: Boolean!
  description: String
}

type Notification {
  id: ID!
  channel: String!
  template: String
  recipient: String
  payload: JSON
  status: NotificationStatus!
  attempts: Int!
  relatedType: String
  relatedId: ID
  errorMessage: String
  sentAt: DateTime
  createdAt: DateTime!
  updatedAt: DateTime!
}

type TelegramWebhookConfig {
  botToken: String
  alertGroupChatId: String
  webhookUrl: String
  isEnabled: Boolean!
}

# Website-level bot configuration. botToken and aiApiKey are always returned
# masked; botTokenSet and aiApiKeySet report whether a secret is configured.
type TelegramBotSettings {
  isEnabled: Boolean!
  botToken: String
  botTokenSet: Boolean!
  aiBaseUrl: String
  aiApiKey: String
  aiApiKeySet: Boolean!
  aiDefaultModel: String
  pushAlertsEnabled: Boolean!
}

type UserConnection {
  nodes: [User!]!
  pageInfo: OffsetPageInfo!
}

type SystemAuditLogConnection {
  nodes: [SystemAuditLog!]!
  pageInfo: OffsetPageInfo!
}

type NotificationConnection {
  nodes: [Notification!]!
  pageInfo: OffsetPageInfo!
}
```

#### Inputs

```graphql
input CreateUserInput {
  # Optional: when omitted, the server assigns the next free code in the
  # V0000000–V9999999 range.
  userCode: String
  fullName: String!
  email: String!
  password: String!
  departmentId: ID
  roleCodes: [RoleCode!]!
}

input UpdateUserInput {
  id: ID!
  fullName: String
  email: String
  departmentId: ID
  roleCodes: [RoleCode!]
  isActive: Boolean
}

input UserFilter {
  departmentId: ID
  roleCode: RoleCode
  isActive: Boolean
  search: String
}

input CreateDepartmentInput {
  code: String!
  name: String!
  departmentType: DepartmentType!
  parentId: ID
  managerId: ID
}

input UpdateDepartmentInput {
  id: ID!
  name: String
  parentId: ID
  managerId: ID
  isActive: Boolean
}

input UpdateRolePermissionsInput {
  roleId: ID!
  permissionCodes: [String!]!
}

input UpdateUserPermissionsInput {
  userId: ID!
  grants: [String!]!
  denies: [String!]!
  # Optional: write the person's roles in the same save. Omitted keeps them.
  roleCodes: [String!]
}

input UpdateDepartmentPermissionsInput {
  departmentId: ID!
  codes: [String!]!
}

input UpdateAppSettingInput {
  moduleCode: String!
  key: String!
  value: JSON
  isSecret: Boolean
}

input UpdateTelegramWebhookConfigInput {
  botToken: String
  alertGroupChatId: String
  webhookUrl: String
  isEnabled: Boolean
}

input AuditLogFilter {
  userId: ID
  action: String
  resourceType: String
  resourceId: String
  fromDate: DateTime
  toDate: DateTime
}

input NotificationFilter {
  status: NotificationStatus
  channel: String
  relatedType: String
  relatedId: ID
}
```

#### Operations

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `users` | query | `(filter: UserFilter, offset, limit): UserConnection!` | SA, TL, HR | user directory; SA/TL `ALL`; HR `COMPANY_WIDE` |
| `user` | query | `(id: ID!): User` | all roles | SA/TL `ALL`; HR `COMPANY_WIDE`; DH `DEPARTMENT_ONLY`; EMP `PERSONAL` (self) |
| `departments` | query | `: [Department!]!` | SA, TL, HR, DH | org structure; DH `DEPARTMENT_ONLY` |
| `roles` | query | `: [Role!]!` | SA, TL | RBAC |
| `permissions` | query | `: [Permission!]!` | SA, TL | RBAC |
| `userPermissions` | query | `(userId: ID!): UserPermissions!` | SA, TL | one user's role grants, department grants, per-user overrides, and effective set |
| `rbacDepartments` | query | `: [RbacDepartment!]!` | SA, TL | the RBAC Department grid: every department with member and granted counts |
| `rbacPeople` | query | `(filter: UserFilter, offset, limit): RbacPersonConnection!` | SA, TL | the RBAC Personal grid: people with roles and override counts |
| `departmentPermissions` | query | `(departmentId: ID!): DepartmentPermissions!` | SA, TL | one department's granted codes and member count |
| `createUser` | mutation | `(input: CreateUserInput!): User!` | SA, HR | account lifecycle |
| `updateUser` | mutation | `(input: UpdateUserInput!): User!` | SA, HR | account lifecycle |
| `resetUserPassword` | mutation | `(userId: ID!, newPassword: String!): Boolean!` | SA, HR | account lifecycle |
| `deactivateUser` | mutation | `(userId: ID!): User!` | SA, HR | soft delete |
| `createDepartment` | mutation | `(input: CreateDepartmentInput!): Department!` | SA, TL | org structure |
| `updateDepartment` | mutation | `(input: UpdateDepartmentInput!): Department!` | SA, TL | org structure |
| `updateRolePermissions` | mutation | `(input: UpdateRolePermissionsInput!): Role!` | **SA, TL only** | RBAC |
| `createRole` | mutation | `(input: CreateRoleInput!): Role!` | **SA, TL only** | custom role (code, name, description, data scope) |
| `updateRole` | mutation | `(input: UpdateRoleInput!): Role!` | **SA, TL only** | custom role edits; system roles are fixed |
| `deleteRole` | mutation | `(id: ID!): Boolean!` | **SA, TL only** | custom role delete; system roles and sole roles refused |
| `updateUserPermissions` | mutation | `(input: UpdateUserPermissionsInput!): UserPermissions!` | **SA, TL only** | per-user grants/denies and, optionally, the person's roles in one save; a deny always wins |
| `updateDepartmentPermissions` | mutation | `(input: UpdateDepartmentPermissionsInput!): DepartmentPermissions!` | **SA, TL only** | replaces a department's granted set; members inherit it |
| `systemAuditLogs` | query | `(filter: AuditLogFilter, offset, limit): SystemAuditLogConnection!` | SA, TL | audit trail |
| `appSettings` | query | `(moduleCode: String): [AppSetting!]!` | SA, TL | configuration |
| `updateAppSetting` | mutation | `(input: UpdateAppSettingInput!): AppSetting!` | SA, TL | configuration |
| `telegramWebhookConfig` | query | `: TelegramWebhookConfig!` | SA, TL | webhook |
| `updateTelegramWebhookConfig` | mutation | `(input: UpdateTelegramWebhookConfigInput!): TelegramWebhookConfig!` | **SA, TL only** | webhook |
| `telegramBotSettings` | query | `: TelegramBotSettings!` | SA, TL | bot configuration |
| `telegramLinkCode` | query | `: TelegramLinkCode!` | every authenticated role | bot login (links the caller's own account) |
| `telegramLinks` | query | `: [TelegramLink!]!` | SA, TL | bot sessions |
| `telegramAiModels` | query | `: [TelegramAiModel!]!` | SA, TL | bot configuration |
| `saveTelegramBotSettings` | mutation | `(input: SaveTelegramBotSettingsInput!): TelegramBotSettings!` | **SA, TL only** | bot configuration |
| `refreshTelegramAiModels` | mutation | `: [TelegramAiModel!]!` | **SA, TL only** | bot configuration |
| `revokeTelegramLink` | mutation | `(linkId: ID!): Boolean!` | **SA, TL only** | bot sessions |
| `notifications` | query | `(filter: NotificationFilter, offset, limit): NotificationConnection!` | SA, TL, HR | notification log |

```graphql
extend type Query {
  users(filter: UserFilter, offset: Int = 0, limit: Int = 20): UserConnection!
  user(id: ID!): User
  departments: [Department!]!
  roles: [Role!]!
  permissions: [Permission!]!
  userPermissions(userId: ID!): UserPermissions!
  rbacDepartments: [RbacDepartment!]!
  rbacPeople(filter: UserFilter, offset: Int = 0, limit: Int = 20): RbacPersonConnection!
  departmentPermissions(departmentId: ID!): DepartmentPermissions!
  systemAuditLogs(filter: AuditLogFilter, offset: Int = 0, limit: Int = 20): SystemAuditLogConnection!
  appSettings(moduleCode: String): [AppSetting!]!
  telegramWebhookConfig: TelegramWebhookConfig!
  telegramBotSettings: TelegramBotSettings!
  telegramLinkCode: TelegramLinkCode!
  telegramLinks: [TelegramLink!]!
  telegramAiModels: [TelegramAiModel!]!
  notifications(filter: NotificationFilter, offset: Int = 0, limit: Int = 20): NotificationConnection!
}

extend type Mutation {
  createUser(input: CreateUserInput!): User!
  updateUser(input: UpdateUserInput!): User!
  resetUserPassword(userId: ID!, newPassword: String!): Boolean!
  deactivateUser(userId: ID!): User!
  createDepartment(input: CreateDepartmentInput!): Department!
  updateDepartment(input: UpdateDepartmentInput!): Department!
  updateRolePermissions(input: UpdateRolePermissionsInput!): Role!
  updateUserPermissions(input: UpdateUserPermissionsInput!): UserPermissions!
  updateDepartmentPermissions(input: UpdateDepartmentPermissionsInput!): DepartmentPermissions!
  updateAppSetting(input: UpdateAppSettingInput!): AppSetting!
  updateTelegramWebhookConfig(input: UpdateTelegramWebhookConfigInput!): TelegramWebhookConfig!
  saveTelegramBotSettings(input: SaveTelegramBotSettingsInput!): TelegramBotSettings!
  refreshTelegramAiModels: [TelegramAiModel!]!
  revokeTelegramLink(linkId: ID!): Boolean!
}
```

Access rules (preserved): the app is fully hidden from Employee and Department Head; HR Manager sees the user directory only (RBAC and webhook are hidden); Super Admin and Manager/Tech Lead see the full technical configuration set. The system audit log records user, action, field changes, timestamp, and IP address.

### 6.5 Audit Log

The technical activity-monitoring app. It exposes a system-wide activity stream and per-module activity over the append-only audit event store, with filtering and export. It is accessible only to Super Admin and Manager/Tech Lead, and reads the same `system_audit_logs` store that backs `systemAuditLogs` in §6.4.

#### Types

```graphql
type ModuleActivitySummary {
  moduleCode: String!
  moduleName: String!
  eventCount: Int!
  lastActivityAt: DateTime
}
```

`SystemAuditLog` and `SystemAuditLogConnection` are defined in §6.4 and reused here.

#### Inputs

```graphql
input ModuleAuditFilter {
  moduleCode: String
  userId: ID
  action: String
  resourceType: String
  resourceId: String
  fromDate: DateTime
  toDate: DateTime
}
```

#### Operations

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `auditLogs` | query | `(filter: ModuleAuditFilter, offset, limit): SystemAuditLogConnection!` | SA, TL | `ALL`; system-wide activity stream |
| `moduleActivity` | query | `(filter: ModuleAuditFilter): [ModuleActivitySummary!]!` | SA, TL | `ALL`; per-module activity summary |
| `exportAuditLogs` | mutation | `(filter: ModuleAuditFilter, format: ExportFormat = XLSX): ExportResult!` | SA, TL | `ALL`; `.xlsx` / `.csv` |

```graphql
extend type Query {
  auditLogs(filter: ModuleAuditFilter, offset: Int = 0, limit: Int = 20): SystemAuditLogConnection!
  moduleActivity(filter: ModuleAuditFilter): [ModuleActivitySummary!]!
}

extend type Mutation {
  exportAuditLogs(filter: ModuleAuditFilter, format: ExportFormat = XLSX): ExportResult!
}
```

Access rules: the app is fully hidden from HR Manager, Department Head, and Employee; only Super Admin and Manager/Tech Lead can read the stream, view per-module activity, or export. The app is read-only over an append-only store — no operation edits or deletes a recorded audit event. `moduleCode` filtering and per-module grouping use the registered module codes (`jobs`, `planning`, `performance`, `settings`, `audit-log`); events with no module are treated as unattributed.

---

### 6.6 Telegram (the viewer's own accounts)

The multi-account Telegram module: a signed-in viewer links their own Telegram
accounts inside the web app and uses several at once, the chat surface being
the embedded Telegram Web client (telegram-tt) running in their browser and
wrapped by MES's account rail and session backup. It is distinct from the
inbound bot of §6.4 — the bot speaks the Bot API with a bot token from the
server; this module speaks MTProto with viewer sessions from the browser, and
the two share no state.

Every operation is scoped to the authenticated viewer: the returned
`sessionString` and `webSlot` restore that viewer's own accounts and are
never produced for any other viewer. A `sessionString` is the embedded
client's session material for a Telegram account (its per-data-center auth
keys and server salts) — a bearer credential, stored server-side only as
AES-256-GCM ciphertext and never appearing in error payloads or logs.

#### Types

```graphql
type TelegramAccount {
  id: ID!
  telegramUserId: String!
  phoneNumber: String
  username: String
  firstName: String!
  lastName: String
  avatarUrl: String
  isActive: Boolean!
  createdAt: DateTime!
  updatedAt: DateTime!
  deviceFingerprint: JSON
  sessionString: String
  webSlot: Int
}
```

#### Inputs

```graphql
input TelegramProfileInput {
  telegramUserId: String!
  phoneNumber: String!
  username: String
  firstName: String!
  lastName: String
  avatarUrl: String
}

input TelegramDeviceFingerprintInput {
  deviceModel: String!
  systemVersion: String!
  appVersion: String!
}

input SaveTelegramAccountInput {
  sessionString: String!
  profile: TelegramProfileInput!
  deviceFingerprint: TelegramDeviceFingerprintInput!
}
```

#### Operations

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `telegramAccounts` | query | `: [TelegramAccount!]!` | every authenticated role | `PERSONAL`; the viewer's linked accounts, with sessions for reconnect |
| `saveTelegramAccount` | mutation | `(input: SaveTelegramAccountInput!): TelegramAccount!` | every authenticated role | `PERSONAL`; upserts the viewer's account for a Telegram identity |
| `removeTelegramAccount` | mutation | `(accountId: ID!): Boolean!` | every authenticated role | `PERSONAL`; removes the viewer's own account |

```graphql
extend type Query {
  telegramAccounts: [TelegramAccount!]!
}

extend type Mutation {
  saveTelegramAccount(input: SaveTelegramAccountInput!): TelegramAccount!
  removeTelegramAccount(accountId: ID!): Boolean!
}
```

Access rules: every authenticated role manages its own accounts; no role gate
beyond authentication applies, because the data is viewer-personal by
construction. Re-linking the same Telegram identity updates the viewer's
existing record instead of creating a second one. Removing an account the
viewer does not own fails with the same `NOT_FOUND` a nonexistent id produces.
When the deployment has no session-encryption key configured, linking fails
with an actionable configuration message surfaced as `INTERNAL` (the catalog's
code for a server-side misconfiguration) and no session is stored in any
form; input shape failures use `VALIDATION_FAILED`. Neither payload ever
carries the session string, the phone number's unmasked digits, or any key
material. Link and
remove write audit events attributed to the viewer under no module code (the
registered module codes do not include this private surface), carrying the
Telegram identity and never the session material.

---

### 6.7 Shopify Commerce (`shoptify` app)

Multi-store operations: connect Shopify stores (OAuth or Custom App offline tokens), ingest orders/products through webhooks, fulfill orders in bulk, synchronize inventory across stores via `master_sku`, aggregate customers, track payouts and net profit, and run minimal v1 automation rules. Store access tokens exist encrypted at rest and never appear in any response.

Money is carried as integer minor units in the row's currency (`100` = 1.00 unit); dates are `DateTime`.

The module is a multi-store console: every connected store manages every commerce domain (`ORDERS`, `CATALOG`, `CUSTOMERS`, `DISCOUNTS`, `ANALYTICS`, `FINANCE`, `AUTOMATION`). The stored `managedGroups` set reports that fact; it is not user-editable and never hides a store from a surface. Listings return data from every active store, and webhook ingestion keeps every active store's history. Archive (`shoptifyDeactivateStore`) stops webhooks and hides the store without deleting data; `shoptifyRestoreStore` re-proves the stored token before reactivating; `shoptifyDeleteStore` is permanent and requires the exact shop domain.

Connection upkeep is explicit. `shoptifyStores` returns the shop profile recorded at connect time (name, currency, timezone, country, primary domain, plan, contact email) and the last webhook inspection. `shoptifyRefreshStore` re-reads that profile and the granted scopes from Shopify, which repairs stores connected before the profile was read (their name was the domain and their currency the default `USD`). `shoptifyStoreHealth` proves the token still answers and compares the subscriptions Shopify actually holds with the topics this module needs, returning the granted scopes, the missing ones, the expected callback URL, missing topics, and the count of stale/duplicate subscriptions. `shoptifyRepairStoreWebhooks` deletes subscriptions left on a previous callback host and creates the missing topics, reporting per-topic failures instead of throwing. `app/uninstalled` archives the store immediately.

The management surfaces are **live reads** through the Admin API with a 30-second cache: drafts, abandoned checkouts, collections, inventory, purchase orders, transfers, gift cards, segments, companies, and discounts are Shopify's data, not local mirrors. Paged lists return `pageInfo { hasNextPage endCursor }` (the vendor owns the cursor); the local order/catalog/customer boards keep their offset shape. Writes are Shopify-first — a rejected write returns `VALIDATION_FAILED` with Shopify's `field` paths and leaves MES unchanged, then the cache is invalidated and the audit event written.

Known limits, stated rather than hidden:

- **Shipping-label purchase is not offered.** The Admin API does not sell labels; the order board displays existing tracking numbers and URLs only.
- **Orders older than 60 days need the `read_all_orders` scope.** Observed on `waymelo` (176 granted scopes, no `read_all_orders`): the Admin API returns only the last 60 days. The MES board keeps serving its mirror, and the detail read reports the scope failure instead of pretending the order is missing.
- **Purchase orders are read-only** at the pinned `2026-10` version: `inventoryPurchaseOrderCreate/Update` exist only in `unstable`.
- **Growth (attribution, campaigns) is deferred** to a later phase; the dashboard covers revenue, orders by status, AOV, top products, discount usage, customer growth, inventory risk, and abandoned value.
- Gift cards, B2B companies, and protected customer data need the matching Shopify plan or app approval; the operation returns an actionable `VALIDATION_FAILED` instead of hiding the feature.

#### Orders admin surface

An order carries four independent status dimensions, mirroring the admin: **order status** (`OPEN`, `ARCHIVED`, `CANCELED`), **payment status** (`OrderDisplayFinancialStatus`: `PENDING`, `AUTHORIZED`, `PARTIALLY_PAID`, `PARTIALLY_REFUNDED`, `VOIDED`, `PAID`, `REFUNDED`, `EXPIRED`), **fulfillment status** (`OrderDisplayFulfillmentStatus`: `UNFULFILLED`, `PARTIALLY_FULFILLED`, `FULFILLED`, `RESTOCKED`, `PENDING_FULFILLMENT`, `OPEN`, `IN_PROGRESS`, `ON_HOLD`, `SCHEDULED`, `REQUEST_DECLINED`, `FULFILLMENT_NOT_REQUIRED`), and **return status** (`OrderReturnStatus`: `IN_PROGRESS`, `INSPECTION_COMPLETE`, `NO_RETURN`, `RETURNED`, `RETURN_FAILED`, `RETURN_REQUESTED`). The `Unpaid` view is `AUTHORIZED`, `PENDING`, and `PARTIALLY_PAID`; `EXPIRED` is excluded. MES stores the tokens and renders localized phrases.

`shoptifyOrderDetail` is one live read (30-second cache) per order, returning line items at the prices captured when the order was placed, the money breakdown in shop and presentment currency, customer and both addresses, fulfillments with tracking, refunds, returns, the risk recommendation (`CANCEL`, `INVESTIGATE`, `ACCEPT`, `NONE`), tags, notes, and the newest timeline events.

Lifecycle writes are Shopify-first: `shoptifyOrderArchive`, `shoptifyOrderUnarchive`, `shoptifyOrderCancel` (reason mandatory, **never refunds from MES**), `shoptifyOrderMarkPaid`, `shoptifyOrderHold`, and `shoptifyOrderRelease`; each re-reads the order afterwards and audits the change. Fulfilment accepts a whole order or chosen line-item quantities and reports per-order failures. Drafts add calculation, invoice delivery, payment terms with a deposit, duplicate, and checkout conversion.

Operation and field names confirmed against the live `2026-10` schema on `waymelo` (they differ from older versions):

| Intent | Confirmed operation |
| --- | --- |
| Archive / unarchive | `orderClose(input)` / `orderOpen(input)` — `orderArchive`/`orderUnarchive` no longer exist |
| Cancel without refund | `orderCancel(orderId, reason, restock, notifyCustomer, staffNote)`, omitting `refundMethod` (an input with `originalPaymentMethodsRefund` / `storeCreditRefund`, not a boolean) |
| Mark paid | `orderMarkAsPaid(input: { id })` |
| Hold / release | `fulfillmentOrderHold(id, fulfillmentHold)` / `fulfillmentOrderReleaseHold(id, holdIds, externalId)` |
| Partial fulfilment | `fulfillmentCreate(fulfillment: FulfillmentInput)` with `lineItemsByFulfillmentOrder` and per-item quantities |
| Draft totals | `draftOrderCalculate(input)` |
| Draft invoice | `draftOrderInvoiceSend(id, email)` |
| Draft duplicate | `draftOrderDuplicate(id)` |
| Draft marked paid | `draftOrderComplete(id, paymentGatewayId, sourceName)` followed by `orderMarkAsPaid` — `draftOrderMarkAsPaid` no longer exists |
| Payment terms | `paymentTermsTemplates(paymentTermsType:)` → `{ id, dueInDays }`, then `DraftOrderInput.paymentTerms { paymentTermsTemplateId, paymentSchedules { issuedAt, dueAt } }` (a bare schedule is rejected); `DraftOrderInput.deposit { percentage }` needs a plan that offers deposits; `reserveInventoryUntil` accepted |

#### Types

```graphql
type ShoptifyStore {
  id: ID!
  name: String!
  shopDomain: String!
  currency: String!
  scopes: [String!]
  # Commerce domains this store manages; reads only surface matching data.
  managedGroups: [ShoptifyStoreGroup!]!
  # Shop profile read from the Admin API at connect time and on refresh.
  ianaTimezone: String
  countryCode: String
  primaryDomain: String
  contactEmail: String
  planName: String
  profileSyncedAt: DateTime
  # Last webhook inspection stored on the store; null until first checked.
  webhookCheckedAt: DateTime
  webhookCallbackUrl: String
  webhookMissingTopics: [String!]!
  webhookStaleCount: Int!
  isActive: Boolean!
  lastSyncAt: DateTime
  createdAt: DateTime!
  updatedAt: DateTime!
}

type ShoptifyStoreHealth {
  storeId: ID!
  checkedAt: DateTime!
  # The token still answers; every other field is a live Shopify read.
  tokenValid: Boolean!
  shopName: String
  currency: String
  grantedScopes: [String!]!
  missingScopes: [String!]!
  callbackUrl: String
  registeredTopics: [String!]!
  missingTopics: [String!]!
  staleCount: Int!
  duplicateCount: Int!
  lastSyncAt: DateTime
}

type ShoptifyWebhookFailure {
  topic: String!
  message: String!
}

type ShoptifyWebhookRepairResult {
  storeId: ID!
  created: [String!]!
  removed: Int!
  failed: [ShoptifyWebhookFailure!]!
  health: ShoptifyStoreHealth!
}

type ShoptifyStoreRemovedRows {
  orders: Int!
  fulfillments: Int!
  refunds: Int!
  products: Int!
  variants: Int!
  payouts: Int!
  orderExpenses: Int!
  rules: Int!
  sessions: Int!
  customerProfiles: Int!
}

type ShoptifyStoreDeleteResult {
  storeId: ID!
  shopDomain: String!
  removed: ShoptifyStoreRemovedRows!
  webhookCleanupFailed: Boolean!
}

  updatedAt: DateTime!
}

type ShoptifyOrder {
  id: ID!
  storeId: ID!
  storeName: String
  shopifyOrderId: String!
  orderNumber: String
  customerEmail: String
  customerPhone: String
  shippingAddress: JSON
  financialStatus: String
  fulfillmentStatus: String
  # OPEN | ARCHIVED | CANCELED
  orderStatus: String!
  paymentStatus: String
  returnStatus: String
  # Minor units in `currency`.
  totalPrice: Int!
  currency: String!
  # Presentment money when the customer paid in another currency.
  presentmentCurrency: String
  presentmentTotal: Int
  cancelledAt: DateTime
  closedAt: DateTime
  tags: [String!]
  note: String
  hasException: Boolean!
  exceptionReason: ShoptifyExceptionReason
  # `revenue - cogs - shipping - gateway_fee - ad_spend`, once recorded.
  netProfit: Int
  fulfillments: [ShoptifyFulfillment!]!
  refunds: [ShoptifyRefund!]!
  shopifyCreatedAt: DateTime
  createdAt: DateTime!
  updatedAt: DateTime!
}

type ShoptifyOrderConnection {
  nodes: [ShoptifyOrder!]!
  pageInfo: OffsetPageInfo!
}

type ShoptifyFulfillment {
  id: ID!
  orderId: ID!
  shopifyFulfillmentId: String
  trackingCompany: String
  trackingNumber: String
  trackingUrl: String
  shipmentStatus: String
  createdAt: DateTime!
}

type ShoptifyRefund {
  id: ID!
  orderId: ID!
  shopifyRefundId: String!
  # Minor units.
  amount: Int!
  currency: String!
  reason: String
  createdAt: DateTime!
}

type ShoptifyProduct {
  id: ID!
  storeId: ID!
  shopifyProductId: String!
  title: String!
  status: String
  variants: [ShoptifyVariant!]!
  updatedAt: DateTime!
}

type ShoptifyVariant {
  id: ID!
  productId: ID!
  storeId: ID!
  storeName: String
  shopifyVariantId: String!
  sku: String
  masterSku: String
  price: Int
  costOfGoods: Int
  availableQuantity: Int!
  minStockLevel: Int
  isLowStock: Boolean!
}

type ShoptifyCustomer {
    id: ID!
    email: String
    phone: String
    displayName: String
    locale: String
    state: String
    lastOrderAt: DateTime
    totalOrdersCount: Int!
    # Minor units.
    totalSpent: Int!
    isBlacklisted: Boolean!
    isHighRisk: Boolean!
    notes: String
}

type ShoptifyPayout {
  id: ID!
  storeId: ID!
  storeName: String
  shopifyPayoutId: String!
  # Minor units.
  amount: Int!
  currency: String!
  status: ShoptifyPayoutStatus!
  payoutDate: DateTime
  createdAt: DateTime!
}

type ShoptifyAutomationRule {
  id: ID!
  name: String!
  storeId: ID
  storeName: String
  triggerEvent: ShoptifyAutomationTrigger!
  # Predicate list on the event row, e.g. [{"field":"total_price","operator":"gt","value":1000}].
  conditions: JSON
  # Action list; v1 supports flag_exception, annotate, notify.
  actions: JSON
  isActive: Boolean!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type ShoptifyBulkFulfillResult {
  succeeded: [ShoptifyFulfillment!]!
  failed: [ShoptifyOperationError!]!
}

type ShoptifyOperationError {
  orderId: ID
  message: String!
}

type ShoptifyOAuthBegin {
  redirectUrl: String!
}

input ShoptifyOrderFilter {
  storeId: ID
  # ALL | OPEN | UNFULFILLED | UNPAID | ARCHIVED
  view: String
  financialStatus: String
  fulfillmentStatus: String
  orderStatus: String
  paymentStatus: String
  returnStatus: String
  hasException: Boolean
  createdAfter: DateTime
  createdBefore: DateTime
  search: String
}

input ShoptifyProductFilter {
  storeId: ID
  masterSku: String
  lowStockOnly: Boolean
}

input ShoptifyCustomerFilter {
  isBlacklisted: Boolean
  isHighRisk: Boolean
  search: String
}

input ShoptifyConnectStoreInput {
  shopDomain: String!
  accessToken: String!
}

input ShoptifyDeleteStoreInput {
  storeId: ID!
  confirmShopDomain: String!
}

input ShoptifyOrderFlagsInput {
  orderId: ID!
  tags: [String!]
  note: String
  hasException: Boolean
  exceptionReason: ShoptifyExceptionReason
}

input ShoptifyFulfillmentInput {
  orderId: ID!
  trackingCompany: String!
  trackingNumber: String!
  trackingUrl: String
}

input ShoptifyBulkFulfillInput {
  items: [ShoptifyFulfillmentInput!]!
}

input ShoptifyInventoryUpdateInput {
  variantId: ID!
  availableQuantity: Int
  price: Int
  status: String
}

input ShoptifyCustomerFlagInput {
  customerId: ID!
  isBlacklisted: Boolean
  isHighRisk: Boolean
  notes: String
}

input ShoptifyOrderExpensesInput {
  orderId: ID!
  revenue: Int!
  cogs: Int
  shipping: Int
  gatewayFee: Int
  adSpend: Int
}

input ShoptifyPayoutInput {
  storeId: ID!
  shopifyPayoutId: String!
  amount: Int!
  currency: String!
  status: ShoptifyPayoutStatus
  payoutDate: DateTime
}

input ShoptifySaveRuleInput {
  id: ID
  name: String!
  storeId: ID
  triggerEvent: ShoptifyAutomationTrigger!
  conditions: JSON
  actions: JSON
  isActive: Boolean
}

enum ShoptifyPayoutStatus {
  SCHEDULED
  IN_TRANSIT
  PAID
  FAILED
}

enum ShoptifyStoreGroup {
  ORDERS
  CATALOG
  CUSTOMERS
  DISCOUNTS
  ANALYTICS
  FINANCE
  AUTOMATION
}

enum ShoptifyExceptionReason {
  ADDRESS_INVALID
  PAYMENT_HELD
  OUT_OF_STOCK
  FRAUD_RISK
  CUSTOMER_EDIT
  OTHER
}

enum ShoptifyAutomationTrigger {
  ORDER_CREATED
  ORDER_UPDATED
  ORDER_EXCEPTION
  STOCK_LOW
  REFUND_CREATED
  PAYOUT_FAILED
}
```


The commerce management types, inputs, and enums:

```graphql
# ---- Commerce management surfaces (live reads from Shopify) -------- #

enum ShoptifyDiscountKind {
  CODE_BASIC
  AUTOMATIC_BASIC
  CODE_FREE_SHIPPING
  AUTOMATIC_FREE_SHIPPING
  CODE_BXGY
  AUTOMATIC_BXGY
}

enum ShoptifyDiscountMethod {
  CODE
  AUTOMATIC
}

enum ShoptifyDiscountType {
  AMOUNT_OFF_PRODUCTS
  AMOUNT_OFF_ORDER
  BUY_X_GET_Y
  FREE_SHIPPING
}

enum ShoptifyDiscountClass {
  PRODUCT
  ORDER
  SHIPPING
}

enum ShoptifyDiscountSource {
  SHOPIFY
  APP
}

enum ShoptifyDiscountView {
  ALL
  ACTIVE
  SCHEDULED
  EXPIRED
}

enum ShoptifyDiscountSortKey {
  TITLE
  STARTS_AT
  ENDS_AT
  CREATED_AT
  UPDATED_AT
  USED
}

enum ShoptifyDiscountBulkAction {
  ACTIVATE
  DEACTIVATE
  DELETE
}

enum ShoptifyDiscountTagMode {
  ADD
  REMOVE
}

enum ShoptifyGiftCardAdjustMode {
  CREDIT
  DEBIT
}

enum ShoptifyCollectionProductMode {
  ADD
  REMOVE
}

# Cursor page info for a live Shopify list: Shopify owns the cursor, so the
# shape does not pretend the data is local.
type ShoptifyPageInfo {
  hasNextPage: Boolean!
  endCursor: String
}

type ShoptifyDraftLineItem {
  title: String!
  quantity: Int!
}

type ShoptifyDraftOrder {
  id: String!
  name: String!
  email: String
  status: String!
  # Minor units in "currency".
  total: Int!
  currency: String!
  customerName: String
  lineItems: [ShoptifyDraftLineItem!]!
  orderId: String
  orderName: String
  invoiceUrl: String
  invoiceSentAt: DateTime
  # RECEIPT | NET | FIXED, as the store reports it.
  paymentTermsType: String
  dueInDays: Int
  # Shopify's paymentTerms.due flag: a schedule is due now.
  dueNow: Boolean!
  # The first scheduled payment's due date.
  dueAt: DateTime
  depositPercentage: Float
  createdAt: DateTime
  updatedAt: DateTime
}

type ShoptifyDraftOrderConnection {
  nodes: [ShoptifyDraftOrder!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifyAbandonedCheckout {
  id: String!
  name: String!
  # Minor units in "currency".
  total: Int!
  currency: String!
  customerName: String
  customerEmail: String
  recoveryUrl: String
  lineItemCount: Int!
  lineItems: [ShoptifyDraftLineItem!]!
  createdAt: DateTime
}

type ShoptifyAbandonedCheckoutConnection {
  nodes: [ShoptifyAbandonedCheckout!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifyCollectionProductRef {
  id: String!
  title: String!
}

type ShoptifyCollection {
  id: String!
  title: String!
  handle: String!
  descriptionHtml: String
  sortOrder: String
  productCount: Int!
  products: [ShoptifyCollectionProductRef!]!
  sources: [ShoptifyCollectionSource!]!
  # MANUAL when the product source has no conditions, AUTOMATED otherwise.
  sourceType: String
  updatedAt: DateTime
}

type ShoptifyCollectionConnection {
  nodes: [ShoptifyCollection!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifyLocation {
  id: String!
  name: String!
  isActive: Boolean!
}

type ShoptifyInventoryLevel {
  id: String!
  locationId: String!
  locationName: String!
  available: Int!
  incoming: Int!
  committed: Int!
}

type ShoptifyVariantInventory {
  inventoryItemId: String
  levels: [ShoptifyInventoryLevel!]!
}

type ShoptifyPurchaseOrderLineItem {
  id: String!
  title: String!
  totalQuantity: Int!
}

# Read-only at the pinned API version: writes exist only in unstable.
type ShoptifyPurchaseOrder {
  id: String!
  name: String!
  status: String!
  currency: String!
  orderedAt: DateTime
  createdAt: DateTime
  originName: String
  destinationName: String
  lineItems: [ShoptifyPurchaseOrderLineItem!]!
  # Transfers the store links to the order, by name and status.
  transfers: [ShoptifyPurchaseOrderTransfer!]!
}

type ShoptifyPurchaseOrderConnection {
  nodes: [ShoptifyPurchaseOrder!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifyTransferLineItem {
  id: String!
  title: String!
  inventoryItemId: String
  totalQuantity: Int!
  # Units still available to add to a shipment.
  shippableQuantity: Int!
  # Units already shipped on this transfer.
  shippedQuantity: Int!
}

type ShoptifyTransfer {
  id: String!
  name: String!
  status: String!
  totalQuantity: Int!
  receivedQuantity: Int!
  createdAt: DateTime
  originName: String
  destinationName: String
  note: String
  tags: [String!]!
  referenceName: String
  shipments: [ShoptifyTransferShipment!]!
  lineItems: [ShoptifyTransferLineItem!]!
}

type ShoptifyTransferConnection {
  nodes: [ShoptifyTransfer!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifyGiftCardTransaction {
  id: String!
  # Minor units in "currency".
  amount: Int!
  currency: String!
  processedAt: DateTime
  note: String
}

type ShoptifyGiftCard {
  id: String!
  maskedCode: String!
  lastCharacters: String!
  enabled: Boolean!
  isRedeemable: Boolean!
  # Minor units in "currency".
  balance: Int!
  initialValue: Int!
  currency: String!
  expiresOn: String
  note: String
  customer: ShoptifyGiftCardCustomer
  createdAt: DateTime
  transactions: [ShoptifyGiftCardTransaction!]!
}

type ShoptifyGiftCardConnection {
  nodes: [ShoptifyGiftCard!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifySegment {
  id: String!
  name: String!
  query: String!
  createdAt: DateTime
  lastEditDate: DateTime
}

type ShoptifySegmentConnection {
  nodes: [ShoptifySegment!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifySegmentMember {
  id: String!
  displayName: String!
  email: String
  # Minor units in "currency".
  amountSpent: Int!
  currency: String!
  numberOfOrders: Int!
}

type ShoptifySegmentMemberConnection {
  nodes: [ShoptifySegmentMember!]!
  pageInfo: ShoptifyPageInfo!
  totalCount: Int
}

type ShoptifyCompanyLocation {
    id: String!
    name: String!
    phone: String
    city: String
    province: String
    country: String
    address1: String
    zip: String
    taxExempt: Boolean!
}

type ShoptifyCompany {
    id: String!
    name: String!
    note: String
    customerSince: DateTime
    locations: [ShoptifyCompanyLocation!]!
    contacts: [ShoptifyCompanyContact!]!
    contactsCount: Int!
    locationsCount: Int!
    ordersCount: Int!
    # Minor units in "currency".
    totalSpent: Int!
    currency: String
}

type ShoptifyCompanyConnection {
  nodes: [ShoptifyCompany!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifyDiscount {
  id: String!
  kind: ShoptifyDiscountKind!
  method: ShoptifyDiscountMethod!
  type: ShoptifyDiscountType!
  class: ShoptifyDiscountClass
  source: ShoptifyDiscountSource!
  readOnly: Boolean!
  # APP_OWNED or EXPIRED when readOnly is true.
  readOnlyReason: String
  title: String!
  status: String!
  startsAt: DateTime
  endsAt: DateTime
  createdAt: DateTime
  summary: String
  code: String
  codeCount: Int
  codes: [ShoptifyDiscountCode!]!
  getQuantity: Int
  # Whole percent (10 = 10%).
  percentage: Int
  # Minor units in "currency".
  amount: Int
  currency: String
  appliesOnEachItem: Boolean!
  usageLimit: Int
  usageCount: Int
  appliesOncePerCustomer: Boolean!
  usesPerOrderLimit: Int
  minimum: ShoptifyDiscountMinimum!
  eligibility: ShoptifyDiscountEligibility!
  combinations: ShoptifyDiscountCombinations!
  items: ShoptifyDiscountItemSelection
  customerBuys: ShoptifyDiscountCustomerBuys
  tags: [String!]!
  performance: ShoptifyDiscountPerformance!
  destination: ShoptifyDiscountDestination
  # Minor units in "currency".
  maximumShippingPrice: Int
  appliesOnOneTimePurchase: Boolean!
  appliesOnSubscription: Boolean!
  shareableUrls: [ShoptifyDiscountShareableUrl!]!
}

type ShoptifyDiscountRef {
  id: String!
  title: String!
}

type ShoptifyDiscountEligibility {
  all: Boolean!
  markets: [ShoptifyDiscountRef!]!
  customerSegments: [ShoptifyDiscountRef!]!
  customers: [ShoptifyDiscountRef!]!
}

type ShoptifyDiscountCombinations {
  productDiscounts: Boolean!
  orderDiscounts: Boolean!
  shippingDiscounts: Boolean!
}

type ShoptifyDiscountMinimum {
  kind: String!
  # Minor units in "currency".
  amount: Int
  currency: String
  quantity: Int
}

type ShoptifyDiscountItemSelection {
  all: Boolean!
  products: [ShoptifyDiscountRef!]!
  variants: [ShoptifyDiscountRef!]!
  collections: [ShoptifyDiscountRef!]!
}

type ShoptifyDiscountCode {
  id: ID!
  code: String!
  usageCount: Int!
  createdAt: DateTime
}

type ShoptifyDiscountShareableUrl {
  url: String!
  targetType: String!
  title: String
}

type ShoptifyDiscountPerformance {
  used: Int!
  # Minor units in "currency".
  totalSales: Int!
  currency: String
}

type ShoptifyDiscountDestination {
  all: Boolean!
  countries: [String!]!
}

type ShoptifyDiscountCustomerBuys {
  quantity: Int
  # Minor units in "currency".
  amount: Int
  oneTimePurchase: Boolean!
  subscription: Boolean!
  items: ShoptifyDiscountItemSelection
}

type ShoptifyDiscountConnection {
  nodes: [ShoptifyDiscount!]!
  pageInfo: ShoptifyPageInfo!
  totalCount: Int
  # True when the requested sort orders the fetched page only.
  usedSortInPage: Boolean!
}

type ShoptifyDiscountCodeConnection {
  nodes: [ShoptifyDiscountCode!]!
  pageInfo: ShoptifyPageInfo!
  totalCount: Int
}

type ShoptifyDiscountBulkResult {
  id: ID!
  ok: Boolean!
  message: String
}

type ShoptifyDiscountBulkPayload {
  results: [ShoptifyDiscountBulkResult!]!
  jobId: ID
}

type ShoptifyDiscountJobStatus {
  id: ID!
  done: Boolean!
}

type ShoptifyDiscountCodeBulkProblem {
  code: String!
  message: String!
}

type ShoptifyDiscountCodeBulkCreation {
  id: ID!
  done: Boolean!
  importedCount: Int!
  failedCount: Int!
  codes: [ShoptifyDiscountCodeBulkProblem!]!
}

type ShoptifyDiscountCodeBulkStart {
  id: ID!
}

type ShoptifyAnalyticsStatusRow {
  status: String!
  count: Int!
  # Minor units in the store currency.
  revenue: Int!
}

type ShoptifyAnalyticsProductRow {
  title: String!
  sku: String
  units: Int!
  revenue: Int!
}

type ShoptifyAnalyticsDiscountRow {
  code: String!
  orders: Int!
  amount: Int!
}

type ShoptifyAnalyticsGrowthRow {
  period: String!
  count: Int!
}

type ShoptifyAnalyticsInventoryRisk {
  variantId: ID!
  storeId: ID!
  storeName: String!
  sku: String
  available: Int!
  minimum: Int!
}

type ShoptifyAnalyticsAbandoned {
  count: Int!
  value: Int!
}

type ShoptifyCommerceAnalytics {
  # Stores managing both ANALYTICS and an active connection.
  eligibleStores: Int!
  # Minor units, refunded orders excluded.
  revenue: Int!
  orderCount: Int!
  averageOrderValue: Int!
  ordersByStatus: [ShoptifyAnalyticsStatusRow!]!
  topProducts: [ShoptifyAnalyticsProductRow!]!
  discountUsage: [ShoptifyAnalyticsDiscountRow!]!
  customerGrowth: [ShoptifyAnalyticsGrowthRow!]!
  inventoryRisk: [ShoptifyAnalyticsInventoryRisk!]!
  abandoned: ShoptifyAnalyticsAbandoned!
}

type ShoptifyBackfillResult {
  imported: Int!
  pages: Int!
}

input ShoptifyDraftLineInput {
  variantId: ID
  title: String
  quantity: Int!
  # Minor units; only used for a custom (non-variant) line.
  originalUnitPrice: Int
}

input ShoptifyDraftCreateInput {
  storeId: ID!
  customerEmail: String
  note: String
  tags: [String!]
  lineItems: [ShoptifyDraftLineInput!]!
  paymentTerms: ShoptifyDraftPaymentTermsInput
  depositPercentage: Float
  reserveInventoryUntil: DateTime
}

input ShoptifyDraftUpdateInput {
  storeId: ID!
  id: ID!
  customerEmail: String
  note: String
  tags: [String!]
  lineItems: [ShoptifyDraftLineInput!]!
  paymentTerms: ShoptifyDraftPaymentTermsInput
  depositPercentage: Float
  reserveInventoryUntil: DateTime
}

input ShoptifyStoreEntityInput {
  storeId: ID!
  id: ID!
}

input ShoptifyCollectionInput {
  storeId: ID!
  title: String!
  handle: String
  descriptionHtml: String
  sortOrder: String
  # Manual selection: the products the collection holds.
  productIds: [ID!]
  # Automated conditions; when present they replace the manual selection.
  conditions: [ShoptifyCollectionConditionInput!]
  matchType: String
}

input ShoptifyCollectionUpdateInput {
  storeId: ID!
  id: ID!
  title: String!
  handle: String
  descriptionHtml: String
  sortOrder: String
  productIds: [ID!]
  conditions: [ShoptifyCollectionConditionInput!]
  matchType: String
}

input ShoptifyCollectionProductsInput {
  storeId: ID!
  id: ID!
  productIds: [ID!]!
  mode: ShoptifyCollectionProductMode!
}

input ShoptifyProductCreateInput {
  storeId: ID!
  title: String!
  handle: String
  descriptionHtml: String
  # ACTIVE, DRAFT, ARCHIVED, or UNLISTED; defaults to DRAFT.
  status: String
  vendor: String
  productType: String
  tags: [String!]
  options: [ShoptifyProductOptionInput!]
  variants: [ShoptifyProductVariantInput!]
  media: [ShoptifyProductImageInput!]
  locationId: ID
}

input ShoptifyProductUpdateInput {
  storeId: ID!
  # Shopify product GID, as returned by the catalog board.
  id: ID!
  title: String!
  handle: String
  descriptionHtml: String
  status: String
  vendor: String
  productType: String
  tags: [String!]
  options: [ShoptifyProductOptionInput!]
  variants: [ShoptifyProductVariantInput!]
  media: [ShoptifyProductImageInput!]
  removeMediaIds: [ID!]
  locationId: ID
}

input ShoptifyProductDeleteInput {
  storeId: ID!
  id: ID!
}

input ShoptifyInventoryAdjustInput {
  storeId: ID!
  variantId: ID!
  locationId: ID!
  delta: Int!
  reason: String
}

input ShoptifyTransferLineInput {
  inventoryItemId: ID!
  quantity: Int!
}

input ShoptifyTransferCreateInput {
  storeId: ID!
  originLocationId: ID!
  destinationLocationId: ID!
  lineItems: [ShoptifyTransferLineInput!]!
  note: String
  referenceName: String
  # Client-supplied idempotency key; a retry reuses it.
  idempotencyKey: String
}

input ShoptifyTransferItemsInput {
  storeId: ID!
  id: ID!
  lineItems: [ShoptifyTransferLineInput!]!
}

input ShoptifyTransferEditInput {
  storeId: ID!
  id: ID!
  note: String
  referenceName: String
}

input ShoptifyGiftCardIssueInput {
  storeId: ID!
  # Minor units in "currency".
  amount: Int!
  currency: String!
  code: String
  note: String
  # YYYY-MM-DD, as Shopify expects.
  expiresOn: String
  # The customer's email; the store resolves it to the customer.
  customerEmail: String
}

input ShoptifyGiftCardAdjustInput {
  storeId: ID!
  id: ID!
  # Minor units in "currency".
  amount: Int!
  currency: String!
  mode: ShoptifyGiftCardAdjustMode!
  note: String
}

input ShoptifySegmentInput {
  storeId: ID!
  name: String!
  query: String!
}

input ShoptifySegmentUpdateInput {
  storeId: ID!
  id: ID!
  name: String
  query: String
}

input ShoptifyCompanyInput {
  storeId: ID!
  name: String!
  note: String
  locationName: String
}

input ShoptifyCompanyUpdateInput {
  storeId: ID!
  id: ID!
  name: String
  note: String
}

input ShoptifyDiscountEligibilityInput {
  all: Boolean
  segmentIds: [ID!]
  customerIds: [ID!]
  marketIds: [ID!]
}

input ShoptifyDiscountItemsInput {
  all: Boolean
  productIds: [ID!]
  variantIds: [ID!]
  collectionIds: [ID!]
}

input ShoptifyDiscountMinimumInput {
  # NONE, AMOUNT, or QUANTITY.
  kind: String!
  # Minor units in "currency".
  amount: Int
  quantity: Int
}

input ShoptifyDiscountCombinationsInput {
  productDiscounts: Boolean
  orderDiscounts: Boolean
  shippingDiscounts: Boolean
}

input ShoptifyDiscountCustomerBuysInput {
  quantity: Int
  # Minor units in "currency".
  amount: Int
  items: ShoptifyDiscountItemsInput
  oneTimePurchase: Boolean
  subscription: Boolean
}

input ShoptifyDiscountCustomerGetsInput {
  quantity: Int
  percentage: Int
  # Minor units in "currency".
  amount: Int
  free: Boolean
  items: ShoptifyDiscountItemsInput
}

input ShoptifyDiscountDestinationInput {
  all: Boolean
  countryCodes: [String!]
  # Minor units in "currency".
  maximumRate: Int
  oneTimePurchase: Boolean
  subscription: Boolean
}

input ShoptifyDiscountInput {
  storeId: ID!
  kind: ShoptifyDiscountKind
  method: ShoptifyDiscountMethod
  type: ShoptifyDiscountType
  title: String!
  code: String
  startsAt: DateTime!
  endsAt: DateTime
  # Whole percent (10 = 10%).
  percentage: Int
  # Minor units in "currency".
  amount: Int
  currency: String
  appliesOnEachItem: Boolean
  minimum: ShoptifyDiscountMinimumInput
  eligibility: ShoptifyDiscountEligibilityInput
  items: ShoptifyDiscountItemsInput
  usageLimit: Int
  appliesOncePerCustomer: Boolean
  usesPerOrderLimit: Int
  combinations: ShoptifyDiscountCombinationsInput
  customerBuys: ShoptifyDiscountCustomerBuysInput
  customerGets: ShoptifyDiscountCustomerGetsInput
  destination: ShoptifyDiscountDestinationInput
  tags: [String!]
}

input ShoptifyDiscountUpdateInput {
  storeId: ID!
  id: ID!
  kind: ShoptifyDiscountKind
  method: ShoptifyDiscountMethod
  type: ShoptifyDiscountType
  title: String!
  code: String
  startsAt: DateTime!
  endsAt: DateTime
  percentage: Int
  amount: Int
  currency: String
  appliesOnEachItem: Boolean
  minimum: ShoptifyDiscountMinimumInput
  eligibility: ShoptifyDiscountEligibilityInput
  items: ShoptifyDiscountItemsInput
  usageLimit: Int
  appliesOncePerCustomer: Boolean
  usesPerOrderLimit: Int
  combinations: ShoptifyDiscountCombinationsInput
  customerBuys: ShoptifyDiscountCustomerBuysInput
  customerGets: ShoptifyDiscountCustomerGetsInput
  destination: ShoptifyDiscountDestinationInput
  tags: [String!]
}

input ShoptifyDiscountStateInput {
  storeId: ID!
  id: ID!
  kind: ShoptifyDiscountKind
  method: ShoptifyDiscountMethod
}

input ShoptifyDiscountBulkInput {
  storeId: ID!
  ids: [ID!]!
  action: ShoptifyDiscountBulkAction!
}

input ShoptifyDiscountTagsInput {
  storeId: ID!
  ids: [ID!]!
  tags: [String!]!
  mode: ShoptifyDiscountTagMode!
}

input ShoptifyDiscountCodeAddInput {
  storeId: ID!
  discountId: ID!
  codes: [String!]!
}

input ShoptifyDiscountCodeDeleteInput {
  storeId: ID!
  discountId: ID!
  codeIds: [ID!]!
}

input ShoptifyDiscountExportInput {
  storeId: ID!
  view: ShoptifyDiscountView
  search: String
  sortKey: ShoptifyDiscountSortKey
  direction: String
  format: ExportFormat = XLSX
  columns: [String!]
}

input ShoptifyAnalyticsFilter {
  # Omit to aggregate every eligible store.
  storeId: ID
  from: DateTime
  to: DateTime
}

input ShoptifyBackfillInput {
  storeId: ID!
  # Clamped to 1..60 days by the domain.
  days: Int
  # Clamped to 1..10 pages by the domain.
  maxPages: Int
}

type ShoptifyStore {
  id: ID!
  name: String!
  shopDomain: String!
  currency: String!
  scopes: [String!]
  # Commerce domains this store manages; reads only surface matching data.
  managedGroups: [ShoptifyStoreGroup!]!
  # Shop profile read from the Admin API at connect time and on refresh.
  ianaTimezone: String
  countryCode: String
  primaryDomain: String
  contactEmail: String
  planName: String
  profileSyncedAt: DateTime
  # Last webhook inspection stored on the store; null until first checked.
  webhookCheckedAt: DateTime
  webhookCallbackUrl: String
  webhookMissingTopics: [String!]!
  webhookStaleCount: Int!
  isActive: Boolean!
  lastSyncAt: DateTime
  createdAt: DateTime!
  updatedAt: DateTime!
}

type ShoptifyOrder {
  id: ID!
  storeId: ID!
  storeName: String
  shopifyOrderId: String!
  orderNumber: String
  customerEmail: String
  customerPhone: String
  shippingAddress: JSON
  financialStatus: String
  fulfillmentStatus: String
  # OPEN | ARCHIVED | CANCELED
  orderStatus: String!
  paymentStatus: String
  returnStatus: String
  # Minor units in the order's currency.
  totalPrice: Int!
  currency: String!
  # Presentment money when the customer paid in another currency.
  presentmentCurrency: String
  presentmentTotal: Int
  cancelledAt: DateTime
  closedAt: DateTime
  tags: [String!]
  note: String
  hasException: Boolean!
  exceptionReason: ShoptifyExceptionReason
  netProfit: Int
  fulfillments: [ShoptifyFulfillment!]!
  refunds: [ShoptifyRefund!]!
  shopifyCreatedAt: DateTime
  createdAt: DateTime!
  updatedAt: DateTime!
}

type ShoptifyOrderConnection {
  nodes: [ShoptifyOrder!]!
  pageInfo: OffsetPageInfo!
}

type ShoptifyOrderDetail {
  # The MES order id; the Shopify gid stays in shopifyOrderId.
  id: ID!
  storeId: ID!
  shopifyOrderId: String!
  orderNumber: String
  # OPEN | ARCHIVED | CANCELED
  orderStatus: String!
  paymentStatus: String
  fulfillmentStatus: String
  returnStatus: String
  currency: String!
  presentmentCurrency: String
  # All money is minor units in the order's currency.
  subtotal: Int!
  discountTotal: Int!
  shipping: Int!
  tax: Int!
  total: Int!
  refunded: Int!
  outstanding: Int!
  presentmentTotal: Int
  customerName: String
  customerEmail: String
  customerPhone: String
  shippingAddress: JSON
  billingAddress: JSON
  tags: [String!]!
  note: String
  lineItems: [ShoptifyOrderLineItemDetail!]!
  fulfillments: [ShoptifyOrderFulfillment!]!
  refunds: [ShoptifyOrderRefund!]!
  returns: [ShoptifyOrderReturn!]!
  risk: ShoptifyOrderRisk
  events: [ShoptifyOrderEvent!]!
  fulfillmentGroups: [ShoptifyOrderFulfillmentGroup!]!
  shopifyCreatedAt: DateTime
  cancelledAt: DateTime
  closedAt: DateTime
}

type ShoptifyOrderLineItemDetail {
  id: ID!
  title: String!
  sku: String
  quantity: Int!
  # Unit price captured when the order was placed.
  originalUnitPrice: Int!
  discountedTotal: Int!
  currency: String!
}

type ShoptifyOrderFulfillment {
  id: ID!
  status: String
  displayStatus: String
  trackingCompany: String
  trackingNumber: String
  trackingUrl: String
  totalQuantity: Int
  createdAt: DateTime
}

type ShoptifyOrderRefund {
  id: ID!
  amount: Int!
  currency: String!
  note: String
  createdAt: DateTime
}

type ShoptifyOrderReturn {
  id: ID!
  name: String!
  status: String
  totalQuantity: Int
  createdAt: DateTime
}

type ShoptifyOrderRisk {
  recommendation: String
  level: String
}

type ShoptifyOrderEvent {
  id: ID!
  action: String
  message: String
  createdAt: DateTime
}

type ShoptifyOrderFulfillmentGroup {
  id: ID!
  status: String!
  lineItems: [ShoptifyOrderFulfillmentLine!]!
}

type ShoptifyOrderFulfillmentLine {
  id: ID!
  sku: String
  productTitle: String
  remainingQuantity: Int!
  totalQuantity: Int!
}

type ShoptifyOrderHoldResult {
  held: [ID!]!
  released: [ID!]!
  order: ShoptifyOrderDetail!
}

type ShoptifyFulfillQuantity {
  fulfillmentOrderId: ID!
  quantity: Int!
}

type ShoptifyOrderFulfillResult {
  fulfillmentId: ID!
  status: String
  quantities: [ShoptifyFulfillQuantity!]!
  order: ShoptifyOrderDetail!
}

type ShoptifyDraftTotals {
  currency: String!
  subtotal: Int!
  discountTotal: Int!
  shipping: Int!
  tax: Int!
  total: Int!
  amountDueNow: Int!
  amountDueLater: Int!
}

type ShoptifyFulfillment {
  id: ID!
  orderId: ID!
  shopifyFulfillmentId: String
  trackingCompany: String
  trackingNumber: String
  trackingUrl: String
  shipmentStatus: String
  createdAt: DateTime!
}

type ShoptifyRefund {
  id: ID!
  orderId: ID!
  shopifyRefundId: String!
  # Minor units.
  amount: Int!
  currency: String!
  reason: String
  createdAt: DateTime!
}

type ShoptifyProduct {
  id: ID!
  storeId: ID!
  shopifyProductId: String!
  title: String!
  status: String
  variants: [ShoptifyVariant!]!
  updatedAt: DateTime!
}

type ShoptifyVariant {
  id: ID!
  productId: ID!
  storeId: ID!
  storeName: String
  shopifyVariantId: String!
  sku: String
  # Cross-store mapping key: variants sharing it stock-sync together.
  masterSku: String
  # Minor units.
  price: Int
  costOfGoods: Int
  availableQuantity: Int!
  minStockLevel: Int
  isLowStock: Boolean!
}

type ShoptifyCustomer {
  id: ID!
  email: String
  phone: String
  totalOrdersCount: Int!
  # Minor units.
  totalSpent: Int!
  isBlacklisted: Boolean!
  isHighRisk: Boolean!
  notes: String
}

type ShoptifyPayout {
  id: ID!
  storeId: ID!
  storeName: String
  shopifyPayoutId: String!
  # Minor units.
  amount: Int!
  currency: String!
  status: ShoptifyPayoutStatus!
  payoutDate: DateTime
  createdAt: DateTime!
}

type ShoptifyAutomationRule {
  id: ID!
  name: String!
  storeId: ID
  storeName: String
  triggerEvent: ShoptifyAutomationTrigger!
  conditions: JSON
  actions: JSON
  isActive: Boolean!
  createdAt: DateTime!
  updatedAt: DateTime!
}

type ShoptifyBulkFulfillResult {
  succeeded: [ShoptifyFulfillment!]!
  failed: [ShoptifyOperationError!]!
}

type ShoptifyOperationError {
  orderId: ID
  message: String!
}

type ShoptifyOAuthBegin {
  redirectUrl: String!
}

type ShoptifyProductConnection {
  nodes: [ShoptifyProduct!]!
  pageInfo: OffsetPageInfo!
}

type ShoptifyCustomerConnection {
  nodes: [ShoptifyCustomer!]!
  pageInfo: OffsetPageInfo!
}

type ShoptifyPayoutConnection {
  nodes: [ShoptifyPayout!]!
  pageInfo: OffsetPageInfo!
}

type ShoptifyStoreHealth {
  storeId: ID!
  checkedAt: DateTime!
  # The token still answers; every other field is a live Shopify read.
  tokenValid: Boolean!
  shopName: String
  currency: String
  grantedScopes: [String!]!
  missingScopes: [String!]!
  callbackUrl: String
  registeredTopics: [String!]!
  missingTopics: [String!]!
  staleCount: Int!
  duplicateCount: Int!
  lastSyncAt: DateTime
}

type ShoptifyWebhookFailure {
  topic: String!
  message: String!
}

type ShoptifyWebhookRepairResult {
  storeId: ID!
  created: [String!]!
  removed: Int!
  failed: [ShoptifyWebhookFailure!]!
  health: ShoptifyStoreHealth!
}

type ShoptifyStoreRemovedRows {
  orders: Int!
  fulfillments: Int!
  refunds: Int!
  products: Int!
  variants: Int!
  payouts: Int!
  orderExpenses: Int!
  rules: Int!
  sessions: Int!
  customerProfiles: Int!
}

type ShoptifyStoreDeleteResult {
  storeId: ID!
  shopDomain: String!
  removed: ShoptifyStoreRemovedRows!
  webhookCleanupFailed: Boolean!
}

type ShoptifyCollectionSource {
  id: String!
  targetType: String!
  description: String
  matchType: String
  conditionCount: Int!
  productIds: [String!]!
  conditions: [ShoptifyCollectionCondition!]!
}

type ShoptifyProductSummary {
  id: String!
  title: String!
  handle: String!
  status: String!
  vendor: String
  productType: String
  tags: [String!]!
  totalInventory: Int!
  createdAt: DateTime
  updatedAt: DateTime
}

type ShoptifyProductSummaryConnection {
  nodes: [ShoptifyProductSummary!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifyOptionValue {
  name: String!
  value: String!
}

type ShoptifyProductOption {
  id: String!
  name: String!
  position: Int!
  values: [String!]!
}

type ShoptifyProductVariant {
  id: String!
  title: String!
  sku: String
  barcode: String
  # Minor units in "currency".
  price: Int!
  compareAtPrice: Int
  unitCost: Int
  tracked: Boolean!
  inventoryPolicy: String!
  inventoryQuantity: Int!
  inventoryItemId: String
  optionValues: [ShoptifyOptionValue!]!
}

type ShoptifyProductMedia {
  id: String!
  alt: String
  mediaContentType: String!
  url: String
}

type ShoptifyProductDetail {
  id: String!
  title: String!
  handle: String!
  status: String!
  vendor: String
  productType: String
  tags: [String!]!
  totalInventory: Int!
  createdAt: DateTime
  updatedAt: DateTime
  descriptionHtml: String
  options: [ShoptifyProductOption!]!
  variants: [ShoptifyProductVariant!]!
  media: [ShoptifyProductMedia!]!
  collections: [ShoptifyCollectionProductRef!]!
}

type ShoptifyInventoryGridRow {
  variantId: String!
  productId: String!
  productTitle: String!
  sku: String
  inventoryItemId: String
  tracked: Boolean!
  unitCost: Int
  available: Int!
  committed: Int!
  onHand: Int!
  incoming: Int!
  unavailable: Int!
}

type ShoptifyInventoryGridConnection {
  nodes: [ShoptifyInventoryGridRow!]!
  pageInfo: ShoptifyPageInfo!
}

type ShoptifyProductImportRowError {
  line: Int!
  message: String!
}

type ShoptifyProductImportStatus {
  id: String!
  status: String!
  errorCode: String
  objectCount: Int!
  succeeded: Int
  failed: [ShoptifyProductImportRowError!]!
}

type ShoptifyProductImportStart {
  operationId: String!
  rows: Int!
}

type ShoptifyCatalogSyncResult {
  products: Int!
  variants: Int!
}

type ShoptifyTransferShipmentLine {
  id: String!
  quantity: Int!
  acceptedQuantity: Int!
  rejectedQuantity: Int!
  unreceivedQuantity: Int!
}

type ShoptifyTransferShipment {
  id: String!
  status: String!
  dateReceived: DateTime
  totalQuantity: Int!
  receivedQuantity: Int!
  rejectedQuantity: Int!
  lineItems: [ShoptifyTransferShipmentLine!]!
}

type ShoptifyGiftCardCustomer {
  id: String!
  displayName: String
  email: String
}

input ShoptifyOrderFilter {
  storeId: ID
  # ALL | OPEN | UNFULFILLED | UNPAID | ARCHIVED
  view: String
  financialStatus: String
  fulfillmentStatus: String
  orderStatus: String
  paymentStatus: String
  returnStatus: String
  hasException: Boolean
  createdAfter: DateTime
  createdBefore: DateTime
  search: String
}

input ShoptifyProductFilter {
  storeId: ID
  masterSku: String
  lowStockOnly: Boolean
}

input ShoptifyCustomerFilter {
  isBlacklisted: Boolean
  isHighRisk: Boolean
  search: String
}

input ShoptifyConnectStoreInput {
  shopDomain: String!
  accessToken: String!
}

input ShoptifyOrderFlagsInput {
  orderId: ID!
  tags: [String!]
  note: String
  hasException: Boolean
  exceptionReason: ShoptifyExceptionReason
}

input ShoptifyFulfillmentInput {
  orderId: ID!
  trackingCompany: String!
  trackingNumber: String!
  trackingUrl: String
}

input ShoptifyBulkFulfillInput {
  # One tracking payload per order; each order is independent.
  items: [ShoptifyFulfillmentInput!]!
}

input ShoptifyInventoryUpdateInput {
  variantId: ID!
  availableQuantity: Int
  price: Int
  status: String
}

input ShoptifyCustomerFlagInput {
  customerId: ID!
  isBlacklisted: Boolean
  isHighRisk: Boolean
  notes: String
}

input ShoptifyOrderExpensesInput {
  orderId: ID!
  revenue: Int!
  cogs: Int
  shipping: Int
  gatewayFee: Int
  adSpend: Int
}

input ShoptifyPayoutInput {
  storeId: ID!
  shopifyPayoutId: String!
  amount: Int!
  currency: String!
  status: ShoptifyPayoutStatus
  payoutDate: DateTime
}

input ShoptifySaveRuleInput {
  id: ID
  name: String!
  storeId: ID
  triggerEvent: ShoptifyAutomationTrigger!
  conditions: JSON
  actions: JSON
  isActive: Boolean
}

input ShoptifyDeleteStoreInput {
  storeId: ID!
  confirmShopDomain: String!
}

input ShoptifyDraftPaymentTermsInput {
  # RECEIPT | NET | FIXED
  type: String!
  dueInDays: Int
  dueDate: String
}

input ShoptifyDraftInvoiceInput {
  storeId: ID!
  id: ID!
  email: String
  subject: String
  customMessage: String
}

input ShoptifyOrderActionInput {
  storeId: ID!
  orderId: ID!
}

input ShoptifyOrderCancelInput {
  storeId: ID!
  orderId: ID!
  reason: String!
  restock: Boolean!
  notifyCustomer: Boolean
  staffNote: String
}

input ShoptifyOrderHoldInput {
  storeId: ID!
  orderId: ID!
  reason: String!
  reasonNotes: String
  notifyMerchant: Boolean
}

input ShoptifyFulfillLineInput {
  # Fulfillment-order line-item id from the order detail read.
  lineItemId: ID!
  quantity: Int!
}

input ShoptifyOrderFulfillInput {
  storeId: ID!
  orderId: ID!
  # Omitted fulfils every remaining unit.
  items: [ShoptifyFulfillLineInput!]
  trackingCompany: String!
  trackingNumber: String!
  trackingUrl: String
  notifyCustomer: Boolean
}

input ShoptifyCollectionConditionInput {
  # productType | productTag | productVendor | productTitle | productStatus
  field: String!
  values: [String!]!
  relation: String
}

input ShoptifyCollectionReorderInput {
  storeId: ID!
  id: ID!
  moves: [ShoptifyMoveInput!]!
}

input ShoptifyMoveInput {
  id: ID!
  newPosition: Int!
}

input ShoptifyOptionValueInput {
  name: String!
  value: String!
}

input ShoptifyProductOptionInput {
  name: String!
  values: [String!]!
}

input ShoptifyProductVariantInput {
  id: ID
  optionValues: [ShoptifyOptionValueInput!]!
  # Minor units in "currency".
  price: Int!
  compareAtPrice: Int
  sku: String
  barcode: String
  unitCost: Int
  tracked: Boolean
  inventoryPolicy: String
  # Absolute available quantity at locationId; used on create.
  quantity: Int
}

input ShoptifyProductImageInput {
  url: String!
  alt: String
}

input ShoptifyProductDuplicateInput {
  storeId: ID!
  id: ID!
  newTitle: String
}

input ShoptifyProductImportInput {
  storeId: ID!
  csv: String!
}

input ShoptifyProductViewFilter {
  status: String
  productType: String
  vendor: String
  tag: String
  lowStock: Boolean
  search: String
}

input ShoptifyInventorySetInput {
  storeId: ID!
  inventoryItemId: ID!
  locationId: ID!
  quantity: Int!
  changeFromQuantity: Int
  reason: String
}

input ShoptifyInventoryItemInput {
  storeId: ID!
  inventoryItemId: ID!
  unitCost: Int
  tracked: Boolean
}

input ShoptifyTransferReceiveLineInput {
  shipmentLineItemId: ID!
  quantity: Int!
  # ACCEPTED, REJECTED, or CANCELED
  reason: String!
}

input ShoptifyTransferReceiveInput {
  storeId: ID!
  transferId: ID!
  shipmentId: ID!
  lines: [ShoptifyTransferReceiveLineInput!]!
  dateReceived: String
}

input ShoptifyGiftCardUpdateInput {
  storeId: ID!
  id: ID!
  note: String
  expiresOn: String
  # The customer's email; the store resolves it to the customer.
  customerEmail: String
}

type ShoptifyPurchaseOrderTransfer {
  id: String!
  name: String!
  status: String!
}

type ShoptifyCollectionCondition {
  id: String!
  # productType | productTag | productVendor | productTitle | productStatus
  field: String!
  relation: String!
  values: [String!]!
}

```

The order-admin types and inputs:

```graphql
type ShoptifyOrderDetail {
  # The MES order id; the Shopify gid stays in shopifyOrderId.
  id: ID!
  storeId: ID!
  shopifyOrderId: String!
  orderNumber: String
  # OPEN | ARCHIVED | CANCELED
  orderStatus: String!
  paymentStatus: String
  fulfillmentStatus: String
  returnStatus: String
  currency: String!
  presentmentCurrency: String
  # All money is minor units in the order's currency.
  subtotal: Int!
  discountTotal: Int!
  shipping: Int!
  tax: Int!
  total: Int!
  refunded: Int!
  outstanding: Int!
  presentmentTotal: Int
  customerName: String
  customerEmail: String
  customerPhone: String
  shippingAddress: JSON
  billingAddress: JSON
  tags: [String!]!
  note: String
  lineItems: [ShoptifyOrderLineItemDetail!]!
  fulfillments: [ShoptifyOrderFulfillment!]!
  refunds: [ShoptifyOrderRefund!]!
  returns: [ShoptifyOrderReturn!]!
  risk: ShoptifyOrderRisk
  events: [ShoptifyOrderEvent!]!
  fulfillmentGroups: [ShoptifyOrderFulfillmentGroup!]!
  shopifyCreatedAt: DateTime
  cancelledAt: DateTime
  closedAt: DateTime
}

type ShoptifyOrderLineItemDetail {
  id: ID!
  title: String!
  sku: String
  quantity: Int!
  # Unit price captured when the order was placed.
  originalUnitPrice: Int!
  discountedTotal: Int!
  currency: String!
}

type ShoptifyOrderFulfillment {
  id: ID!
  status: String
  displayStatus: String
  trackingCompany: String
  trackingNumber: String
  trackingUrl: String
  totalQuantity: Int
  createdAt: DateTime
}

type ShoptifyOrderRefund {
  id: ID!
  amount: Int!
  currency: String!
  note: String
  createdAt: DateTime
}

type ShoptifyOrderReturn {
  id: ID!
  name: String!
  status: String
  totalQuantity: Int
  createdAt: DateTime
}

type ShoptifyOrderRisk {
  recommendation: String
  level: String
}

type ShoptifyOrderEvent {
  id: ID!
  action: String
  message: String
  createdAt: DateTime
}

type ShoptifyOrderFulfillmentGroup {
  id: ID!
  status: String!
  lineItems: [ShoptifyOrderFulfillmentLine!]!
}

type ShoptifyOrderFulfillmentLine {
  id: ID!
  sku: String
  productTitle: String
  remainingQuantity: Int!
  totalQuantity: Int!
}

type ShoptifyOrderHoldResult {
  held: [ID!]!
  released: [ID!]!
  order: ShoptifyOrderDetail!
}

type ShoptifyFulfillQuantity {
  fulfillmentOrderId: ID!
  quantity: Int!
}

type ShoptifyOrderFulfillResult {
  fulfillmentId: ID!
  status: String
  quantities: [ShoptifyFulfillQuantity!]!
  order: ShoptifyOrderDetail!
}

type ShoptifyDraftTotals {
  currency: String!
  subtotal: Int!
  discountTotal: Int!
  shipping: Int!
  tax: Int!
  total: Int!
  amountDueNow: Int!
  amountDueLater: Int!
}

input ShoptifyOrderActionInput {
  storeId: ID!
  orderId: ID!
}

input ShoptifyOrderCancelInput {
  storeId: ID!
  orderId: ID!
  reason: String!
  restock: Boolean!
  notifyCustomer: Boolean
  staffNote: String
}

input ShoptifyOrderHoldInput {
  storeId: ID!
  orderId: ID!
  reason: String!
  reasonNotes: String
  notifyMerchant: Boolean
}

input ShoptifyFulfillLineInput {
  # Fulfillment-order line-item id from the order detail read.
  lineItemId: ID!
  quantity: Int!
}

input ShoptifyOrderFulfillInput {
  storeId: ID!
  orderId: ID!
  # Omitted fulfils every remaining unit.
  items: [ShoptifyFulfillLineInput!]
  trackingCompany: String!
  trackingNumber: String!
  trackingUrl: String
  notifyCustomer: Boolean
}

input ShoptifyDraftInvoiceInput {
  storeId: ID!
  id: ID!
  email: String
  subject: String
  customMessage: String
}

input ShoptifyDraftPaymentTermsInput {
  # RECEIPT | NET | FIXED
  type: String!
  dueInDays: Int
  dueDate: String
}
```

#### Operations

| Operation | Kind | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `shoptifyStores` | query | `: [ShoptifyStore!]!` | SA, TL | `ALL` |
| `shoptifyStoreHealth` | query | `(storeId: ID!): ShoptifyStoreHealth!` | SA, TL | `ALL` |
| `shoptifyOrders` | query | `(filter: ShoptifyOrderFilter, offset: Int = 0, limit: Int = 20): ShoptifyOrderConnection!` | SA, TL | `ALL` |
| `shoptifyOrder` | query | `(id: ID!): ShoptifyOrder` | SA, TL | `ALL` |
| `shoptifyOrderDetail` | query | `(orderId: ID!): ShoptifyOrderDetail!` | SA, TL | `ALL` |
| `shoptifyProducts` | query | `(filter: ShoptifyProductFilter, offset: Int = 0, limit: Int = 20): ShoptifyProductConnection!` | SA, TL | `ALL` |
| `shoptifyCustomers` | query | `(filter: ShoptifyCustomerFilter, offset: Int = 0, limit: Int = 20): ShoptifyCustomerConnection!` | SA, TL | `ALL` |
| `shoptifyPayouts` | query | `(storeId: ID, offset: Int = 0, limit: Int = 20): ShoptifyPayoutConnection!` | SA, TL | `ALL` |
| `shoptifyAutomationRules` | query | `(storeId: ID): [ShoptifyAutomationRule!]!` | SA, TL | `ALL` |
| `shoptifyBeginOAuth` | mutation | `(shopDomain: String!): ShoptifyOAuthBegin!` | SA, TL | `ALL` |
| `shoptifyConnectStore` | mutation | `(input: ShoptifyConnectStoreInput!): ShoptifyStore!` | SA, TL | `ALL` |
| `shoptifyDeactivateStore` | mutation | `(storeId: ID!): ShoptifyStore!` | SA, TL | `ALL` |
| `shoptifyRestoreStore` | mutation | `(storeId: ID!): ShoptifyStore!` | SA, TL | `ALL` |
| `shoptifyDeleteStore` | mutation | `(input: ShoptifyDeleteStoreInput!): ShoptifyStoreDeleteResult!` | SA, TL | `ALL` |
| `shoptifyRefreshStore` | mutation | `(storeId: ID!): ShoptifyStore!` | SA, TL | `ALL` |
| `shoptifyRepairStoreWebhooks` | mutation | `(storeId: ID!): ShoptifyWebhookRepairResult!` | SA, TL | `ALL` |
| `shoptifyUpdateOrderFlags` | mutation | `(input: ShoptifyOrderFlagsInput!): ShoptifyOrder!` | SA, TL | `ALL` |
| `shoptifyBulkFulfill` | mutation | `(input: ShoptifyBulkFulfillInput!): ShoptifyBulkFulfillResult!` | SA, TL | `ALL` |
| `shoptifyUpdateVariant` | mutation | `(input: ShoptifyInventoryUpdateInput!): ShoptifyVariant!` | SA, TL | `ALL` |
| `shoptifySyncInventory` | mutation | `(variantId: ID!): ShoptifyVariant!` | SA, TL | `ALL` |
| `shoptifySetCustomerFlags` | mutation | `(input: ShoptifyCustomerFlagInput!): ShoptifyCustomer!` | SA, TL | `ALL` |
| `shoptifySetOrderExpenses` | mutation | `(input: ShoptifyOrderExpensesInput!): ShoptifyOrder!` | SA, TL | `ALL` |
| `shoptifyRecordPayout` | mutation | `(input: ShoptifyPayoutInput!): ShoptifyPayout!` | SA, TL | `ALL` |
| `shoptifySaveRule` | mutation | `(input: ShoptifySaveRuleInput!): ShoptifyAutomationRule!` | SA, TL | `ALL` |
| `shoptifyDeleteRule` | mutation | `(ruleId: ID!): Boolean!` | SA, TL | `ALL` |
| `shoptifyExportOrders` | mutation | `(filter: ShoptifyOrderFilter, format: ExportFormat = XLSX): ExportResult!` | SA, TL | `ALL` |
| `shoptifyExportProducts` | mutation | `(filter: ShoptifyProductFilter, format: ExportFormat = XLSX): ExportResult!` | SA, TL | `ALL` |
| `shoptifyDraftOrders` | query | `(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyDraftOrderConnection!` | SA, TL | `ALL` |
| `shoptifyDraftOrder` | query | `(storeId: ID!, id: ID!): ShoptifyDraftOrder` | SA, TL | `ALL` |
| `shoptifyAbandonedCheckouts` | query | `(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyAbandonedCheckoutConnection!` | SA, TL | `ALL` |
| `shoptifyAbandonedCheckout` | query | `(storeId: ID!, id: ID!): ShoptifyAbandonedCheckout` | SA, TL | `ALL` |
| `shoptifyCollections` | query | `(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyCollectionConnection!` | SA, TL | `ALL` |
| `shoptifyCollection` | query | `(storeId: ID!, id: ID!): ShoptifyCollection` | SA, TL | `ALL` |
| `shoptifyLocations` | query | `(storeId: ID!): [ShoptifyLocation!]!` | SA, TL | `ALL` |
| `shoptifyVariantInventory` | query | `(storeId: ID!, variantId: ID!): ShoptifyVariantInventory!` | SA, TL | `ALL` |
| `shoptifyPurchaseOrders` | query | `(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyPurchaseOrderConnection!` | SA, TL | `ALL` |
| `shoptifyPurchaseOrder` | query | `(storeId: ID!, id: ID!): ShoptifyPurchaseOrder` | SA, TL | `ALL` |
| `shoptifyTransfers` | query | `(storeId: ID!, first: Int = 25, after: String): ShoptifyTransferConnection!` | SA, TL | `ALL` |
| `shoptifyTransfer` | query | `(storeId: ID!, id: ID!): ShoptifyTransfer` | SA, TL | `ALL` |
| `shoptifyGiftCards` | query | `(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyGiftCardConnection!` | SA, TL | `ALL` |
| `shoptifyGiftCard` | query | `(storeId: ID!, id: ID!): ShoptifyGiftCard` | SA, TL | `ALL` |
| `shoptifySegments` | query | `(storeId: ID!, first: Int = 25, after: String): ShoptifySegmentConnection!` | SA, TL | `ALL` |
| `shoptifySegmentMembers` | query | `(storeId: ID!, segmentId: ID!, first: Int = 25, after: String): ShoptifySegmentMemberConnection!` | SA, TL | `ALL` |
| `shoptifyCompanies` | query | `(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyCompanyConnection!` | SA, TL | `ALL` |
| `shoptifyDiscounts` | query | `(storeId: ID!, first: Int = 25, after: String, search: String, view: ShoptifyDiscountView, sortKey: ShoptifyDiscountSortKey, direction: String): ShoptifyDiscountConnection!` | SA, TL | `ALL` |
| `shoptifyDiscount` | query | `(storeId: ID!, id: ID!): ShoptifyDiscount` | SA, TL | `ALL` |
| `shoptifyDiscountCodes` | query | `(storeId: ID!, discountId: ID!, first: Int = 50, after: String, search: String): ShoptifyDiscountCodeConnection!` | SA, TL | `ALL` |
| `shoptifyDiscountCodeBulkStatus` | query | `(storeId: ID!, id: ID!): ShoptifyDiscountCodeBulkCreation!` | SA, TL | `ALL` |
| `shoptifyDiscountJobStatus` | query | `(storeId: ID!, id: ID!): ShoptifyDiscountJobStatus!` | SA, TL | `ALL` |
| `shoptifyCommerceAnalytics` | query | `(filter: ShoptifyAnalyticsFilter!): ShoptifyCommerceAnalytics!` | SA, TL | `ALL` |
| `shoptifyStoreProducts` | query | `(storeId: ID! filter: ShoptifyProductViewFilter first: Int = 25 after: String sortKey: String reverse: Boolean): ShoptifyProductSummaryConnection!` | SA, TL | `ALL` |
| `shoptifyProduct` | query | `(storeId: ID!, id: ID!): ShoptifyProductDetail` | SA, TL | `ALL` |
| `shoptifyInventoryGrid` | query | `(storeId: ID! locationId: ID! search: String lowStock: Boolean first: Int = 25 after: String): ShoptifyInventoryGridConnection!` | SA, TL | `ALL` |
| `shoptifyProductImportStatus` | query | `(storeId: ID! operationId: ID!): ShoptifyProductImportStatus!` | SA, TL | `ALL` |
| `shoptifyDraftCreate` | mutation | `(input: ShoptifyDraftCreateInput!): ShoptifyDraftOrder!` | SA, TL | `ALL` |
| `shoptifyDraftUpdate` | mutation | `(input: ShoptifyDraftUpdateInput!): ShoptifyDraftOrder!` | SA, TL | `ALL` |
| `shoptifyDraftComplete` | mutation | `(input: ShoptifyStoreEntityInput!): ShoptifyDraftOrder!` | SA, TL | `ALL` |
| `shoptifyDraftDelete` | mutation | `(input: ShoptifyStoreEntityInput!): Boolean!` | SA, TL | `ALL` |
| `shoptifyDraftCalculate` | mutation | `(input: ShoptifyDraftCreateInput!): ShoptifyDraftTotals!` | SA, TL | `ALL` |
| `shoptifyDraftInvoiceSend` | mutation | `(input: ShoptifyDraftInvoiceInput!): ShoptifyDraftOrder!` | SA, TL | `ALL` |
| `shoptifyDraftMarkPaid` | mutation | `(input: ShoptifyStoreEntityInput!): ShoptifyDraftOrder!` | SA, TL | `ALL` |
| `shoptifyDraftDuplicate` | mutation | `(input: ShoptifyStoreEntityInput!): ShoptifyDraftOrder!` | SA, TL | `ALL` |
| `shoptifyCheckoutToDraft` | mutation | `(input: ShoptifyStoreEntityInput!): ShoptifyDraftOrder!` | SA, TL | `ALL` |
| `shoptifyOrderArchive` | mutation | `(input: ShoptifyOrderActionInput!): ShoptifyOrderDetail!` | SA, TL | `ALL` |
| `shoptifyOrderUnarchive` | mutation | `(input: ShoptifyOrderActionInput!): ShoptifyOrderDetail!` | SA, TL | `ALL` |
| `shoptifyOrderMarkPaid` | mutation | `(input: ShoptifyOrderActionInput!): ShoptifyOrderDetail!` | SA, TL | `ALL` |
| `shoptifyOrderCancel` | mutation | `(input: ShoptifyOrderCancelInput!): ShoptifyOrderDetail!` | SA, TL | `ALL` |
| `shoptifyOrderHold` | mutation | `(input: ShoptifyOrderHoldInput!): ShoptifyOrderHoldResult!` | SA, TL | `ALL` |
| `shoptifyOrderRelease` | mutation | `(input: ShoptifyOrderActionInput!): ShoptifyOrderHoldResult!` | SA, TL | `ALL` |
| `shoptifyOrderFulfill` | mutation | `(input: ShoptifyOrderFulfillInput!): ShoptifyOrderFulfillResult!` | SA, TL | `ALL` |
| `shoptifyCollectionCreate` | mutation | `(input: ShoptifyCollectionInput!): ShoptifyCollection!` | SA, TL | `ALL` |
| `shoptifyCollectionUpdate` | mutation | `(input: ShoptifyCollectionUpdateInput!): ShoptifyCollection!` | SA, TL | `ALL` |
| `shoptifyCollectionDelete` | mutation | `(storeId: ID!, id: ID!): Boolean!` | SA, TL | `ALL` |
| `shoptifyCollectionSetProducts` | mutation | `(input: ShoptifyCollectionProductsInput!): ShoptifyCollection!` | SA, TL | `ALL` |
| `shoptifyProductCreate` | mutation | `(input: ShoptifyProductCreateInput!): ShoptifyProductDetail!` | SA, TL | `ALL` |
| `shoptifyProductUpdate` | mutation | `(input: ShoptifyProductUpdateInput!): ShoptifyProductDetail!` | SA, TL | `ALL` |
| `shoptifyProductDelete` | mutation | `(input: ShoptifyProductDeleteInput!): Boolean!` | SA, TL | `ALL` |
| `shoptifyAdjustInventory` | mutation | `(input: ShoptifyInventoryAdjustInput!): ShoptifyVariantInventory!` | SA, TL | `ALL` |
| `shoptifyTransferCreate` | mutation | `(input: ShoptifyTransferCreateInput!): ShoptifyTransfer!` | SA, TL | `ALL` |
| `shoptifyTransferSetItems` | mutation | `(input: ShoptifyTransferItemsInput!): ShoptifyTransfer!` | SA, TL | `ALL` |
| `shoptifyTransferEdit` | mutation | `(input: ShoptifyTransferEditInput!): ShoptifyTransfer!` | SA, TL | `ALL` |
| `shoptifyTransferReady` | mutation | `(storeId: ID!, id: ID!): ShoptifyTransfer!` | SA, TL | `ALL` |
| `shoptifyTransferCancel` | mutation | `(storeId: ID!, id: ID!): ShoptifyTransfer!` | SA, TL | `ALL` |
| `shoptifyGiftCardIssue` | mutation | `(input: ShoptifyGiftCardIssueInput!): ShoptifyGiftCard!` | SA, TL | `ALL` |
| `shoptifyGiftCardDeactivate` | mutation | `(storeId: ID!, id: ID!): ShoptifyGiftCard!` | SA, TL | `ALL` |
| `shoptifyGiftCardAdjust` | mutation | `(input: ShoptifyGiftCardAdjustInput!): ShoptifyGiftCard!` | SA, TL | `ALL` |
| `shoptifySegmentCreate` | mutation | `(input: ShoptifySegmentInput!): ShoptifySegment!` | SA, TL | `ALL` |
| `shoptifySegmentUpdate` | mutation | `(input: ShoptifySegmentUpdateInput!): ShoptifySegment!` | SA, TL | `ALL` |
| `shoptifySegmentDelete` | mutation | `(storeId: ID!, id: ID!): Boolean!` | SA, TL | `ALL` |
| `shoptifyCompanyCreate` | mutation | `(input: ShoptifyCompanyInput!): ShoptifyCompany!` | SA, TL | `ALL` |
| `shoptifyCompanyUpdate` | mutation | `(input: ShoptifyCompanyUpdateInput!): ShoptifyCompany!` | SA, TL | `ALL` |
| `shoptifyDiscountCreate` | mutation | `(input: ShoptifyDiscountInput!): ShoptifyDiscount!` | SA, TL | `ALL` |
| `shoptifyDiscountUpdate` | mutation | `(input: ShoptifyDiscountUpdateInput!): ShoptifyDiscount!` | SA, TL | `ALL` |
| `shoptifyDiscountActivate` | mutation | `(input: ShoptifyDiscountStateInput!): ShoptifyDiscount!` | SA, TL | `ALL` |
| `shoptifyDiscountDeactivate` | mutation | `(input: ShoptifyDiscountStateInput!): ShoptifyDiscount!` | SA, TL | `ALL` |
| `shoptifyDiscountDelete` | mutation | `(input: ShoptifyDiscountStateInput!): Boolean!` | SA, TL | `ALL` |
| `shoptifyDiscountDuplicate` | mutation | `(storeId: ID!, id: ID!): ShoptifyDiscount!` | SA, TL | `ALL` |
| `shoptifyDiscountBulk` | mutation | `(input: ShoptifyDiscountBulkInput!): ShoptifyDiscountBulkPayload!` | SA, TL | `ALL` |
| `shoptifyDiscountTags` | mutation | `(input: ShoptifyDiscountTagsInput!): ShoptifyDiscountBulkPayload!` | SA, TL | `ALL` |
| `shoptifyDiscountCodeAdd` | mutation | `(input: ShoptifyDiscountCodeAddInput!): ShoptifyDiscountCodeBulkStart!` | SA, TL | `ALL` |
| `shoptifyDiscountCodeDelete` | mutation | `(input: ShoptifyDiscountCodeDeleteInput!): Boolean!` | SA, TL | `ALL` |
| `shoptifyExportDiscounts` | mutation | `(input: ShoptifyDiscountExportInput!): ExportResult!` | SA, TL | `ALL` |
| `shoptifyBackfillRecentOrders` | mutation | `(input: ShoptifyBackfillInput!): ShoptifyBackfillResult!` | SA, TL | `ALL` |
| `shoptifyProductDuplicate` | mutation | `(input: ShoptifyProductDuplicateInput!): ShoptifyProductSummary!` | SA, TL | `ALL` |
| `shoptifyProductImport` | mutation | `(input: ShoptifyProductImportInput!): ShoptifyProductImportStart!` | SA, TL | `ALL` |
| `shoptifyCatalogSync` | mutation | `(storeId: ID!): ShoptifyCatalogSyncResult!` | SA, TL | `ALL` |
| `shoptifyCollectionDuplicate` | mutation | `(storeId: ID! id: ID! newTitle: String): ShoptifyCollection!` | SA, TL | `ALL` |
| `shoptifyCollectionReorder` | mutation | `(input: ShoptifyCollectionReorderInput!): Boolean!` | SA, TL | `ALL` |
| `shoptifyInventorySet` | mutation | `(input: ShoptifyInventorySetInput!): Boolean!` | SA, TL | `ALL` |
| `shoptifyInventoryItemUpdate` | mutation | `(input: ShoptifyInventoryItemInput!): Boolean!` | SA, TL | `ALL` |
| `shoptifyTransferDuplicate` | mutation | `(storeId: ID!, id: ID!): ShoptifyTransfer!` | SA, TL | `ALL` |
| `shoptifyTransferDelete` | mutation | `(storeId: ID!, id: ID!): Boolean!` | SA, TL | `ALL` |
| `shoptifyTransferReceive` | mutation | `(input: ShoptifyTransferReceiveInput!): ShoptifyTransfer!` | SA, TL | `ALL` |
| `shoptifyTransferShip` | mutation | `(storeId: ID!, id: ID!): ShoptifyTransfer!` | SA, TL | `ALL` |
| `shoptifyGiftCardUpdate` | mutation | `(input: ShoptifyGiftCardUpdateInput!): ShoptifyGiftCard!` | SA, TL | `ALL` |

Connection configuration is method-specific. Development and test manual-token
connections require only `SHOPIFY_TOKEN_ENCRYPTION_KEY`; after Shopify accepts
the token, MES stores it encrypted, skips localhost webhook registration, and
leaves the store without a webhook secret. Development OAuth additionally
requires `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, and an explicit public HTTPS
`SHOPIFY_OAUTH_CALLBACK_URL` ending in `/api/v1/shoptify/oauth/callback`.
Production retains the complete credential and public-callback requirements.
The connection operation signatures do not change; the store response carries
`managedGroups`, which is always the full set of commerce domains on connect.

Expected configuration, input, and Shopify rejection failures use a stable
non-`INTERNAL` code (normally `VALIDATION_FAILED`) with a safe corrective
message. Unexpected faults remain `INTERNAL` and may carry a correlation ref;
credentials, SQL, stack traces, and internal paths are never returned. The raw
OAuth callback at `GET /api/v1/shoptify/oauth/callback` redirects to
`/shoptify?connected=<shopDomain>` on success. Failure redirects use one of
`OAUTH_CONFIGURATION_INVALID`, `OAUTH_CALLBACK_REJECTED`,
`OAUTH_STATE_MISMATCH`, `OAUTH_STATE_EXPIRED`, `OAUTH_HMAC_INVALID`,
`OAUTH_TOKEN_EXCHANGE_FAILED`, or `OAUTH_CONNECTION_FAILED` as the `error`
value, never raw exception text. The Stores UI consumes and clears these
outcome parameters.

```graphql
type ShoptifyProductConnection {
  nodes: [ShoptifyProduct!]!
  pageInfo: OffsetPageInfo!
}

type ShoptifyCustomerConnection {
  nodes: [ShoptifyCustomer!]!
  pageInfo: OffsetPageInfo!
}

type ShoptifyPayoutConnection {
  nodes: [ShoptifyPayout!]!
  pageInfo: OffsetPageInfo!
}

type ShoptifyStoreCustomer {
    id: ID!
    displayName: String!
    firstName: String
    lastName: String
    email: String
    phone: String
    locale: String
    state: String
    note: String
    tags: [String!]!
    taxExempt: Boolean!
    numberOfOrders: Int!
    # Minor units in "currency".
    amountSpent: Int!
    currency: String!
    location: String
    emailMarketingState: String
    smsMarketingState: String
    createdAt: DateTime
    updatedAt: DateTime
    lastOrderAt: DateTime
    canDelete: Boolean!
    isMergeable: Boolean!
}

type ShoptifyStoreCustomerConnection {
    nodes: [ShoptifyStoreCustomer!]!
    pageInfo: ShoptifyPageInfo!
    # Only the unfiltered board; the store's count ignores filters.
    totalCount: Int
}

type ShoptifyCustomerConsent {
    state: String
    optInLevel: String
    updatedAt: DateTime
}

type ShoptifyCustomerAddress {
    id: ID!
    firstName: String
    lastName: String
    company: String
    address1: String
    address2: String
    city: String
    province: String
    provinceCode: String
    country: String
    countryCode: String
    zip: String
    phone: String
    isDefault: Boolean!
}

type ShoptifyStoreCreditTransaction {
    createdAt: DateTime
    # Minor units in "currency"; negative for debits.
    amount: Int!
    currency: String!
    balanceAfter: Int!
    event: String
}

type ShoptifyStoreCreditAccount {
    id: ID!
    # Minor units in "currency".
    balance: Int!
    currency: String!
    transactions: [ShoptifyStoreCreditTransaction!]!
}

type ShoptifyCustomerOrder {
    id: ID!
    name: String!
    createdAt: DateTime
    # Minor units in "currency".
    total: Int!
    currency: String!
    financialStatus: String
    fulfillmentStatus: String
}

type ShoptifyCustomerStatistics {
    rfmGroup: String
    predictedSpendTier: String
}

type ShoptifyCustomerCompany {
    id: ID!
    name: String!
    title: String
    isMainContact: Boolean!
}

type ShoptifyStoreCustomerDetail {
    id: ID!
    displayName: String!
    firstName: String
    lastName: String
    email: String
    phone: String
    locale: String
    state: String
    note: String
    tags: [String!]!
    taxExempt: Boolean!
    taxExemptions: [String!]!
    verifiedEmail: Boolean!
    numberOfOrders: Int!
    # Minor units in "currency".
    amountSpent: Int!
    currency: String!
    location: String
    emailMarketingState: String
    smsMarketingState: String
    createdAt: DateTime
    updatedAt: DateTime
    lastOrderAt: DateTime
    canDelete: Boolean!
    isMergeable: Boolean!
    addresses: [ShoptifyCustomerAddress!]!
    defaultAddressId: ID
    emailConsent: ShoptifyCustomerConsent!
    smsConsent: ShoptifyCustomerConsent!
    whatsAppConsent: ShoptifyCustomerConsent!
    storeCreditAccounts: [ShoptifyStoreCreditAccount!]!
    statistics: ShoptifyCustomerStatistics!
    orders: [ShoptifyCustomerOrder!]!
    companies: [ShoptifyCustomerCompany!]!
}

type ShoptifyCustomerBulkResult {
    customerId: ID!
    ok: Boolean!
    message: String
}

type ShoptifyCustomerImportProblem {
    line: Int!
    message: String!
}

type ShoptifyCustomerImportStart {
    operationId: String!
    rows: Int!
    problems: [ShoptifyCustomerImportProblem!]!
}

type ShoptifyCustomerImportStatus {
    id: String!
    status: String!
    errorCode: String
    objectCount: Int!
    succeeded: Int
    failed: [ShoptifyCustomerImportProblem!]!
}

type ShoptifyCompanyContact {
    id: String!
    firstName: String
    lastName: String
    displayName: String!
    email: String
    title: String
    isMainContact: Boolean!
    phone: String
}

input ShoptifyStoreCustomerFilter {
    search: String
    email: String
    firstName: String
    lastName: String
    tag: String
    country: String
    state: String
    emailMarketingState: String
    smsMarketingState: String
    ordersMin: Int
    ordersMax: Int
    # Minor units in the store's currency.
    spentMin: Int
    spentMax: Int
    createdAfter: DateTime
    createdBefore: DateTime
    updatedAfter: DateTime
    updatedBefore: DateTime
    # Raw Shopify customer query, combined with AND.
    query: String
}

input ShoptifyCustomerCreateInput {
    storeId: ID!
    email: String
    firstName: String
    lastName: String
    phone: String
    locale: String
    note: String
    tags: [String!]
    taxExempt: Boolean
}

input ShoptifyCustomerUpdateInput {
    storeId: ID!
    id: ID!
    email: String
    firstName: String
    lastName: String
    phone: String
    locale: String
    note: String
    tags: [String!]
    taxExempt: Boolean
}

input ShoptifyCustomerAddressInput {
    storeId: ID!
    customerId: ID!
    addressId: ID
    firstName: String
    lastName: String
    company: String
    address1: String
    address2: String
    city: String
    provinceCode: String
    countryCode: String
    zip: String
    phone: String
    setAsDefault: Boolean
}

input ShoptifyCustomerConsentInput {
    storeId: ID!
    customerId: ID!
    channel: ShoptifyCustomerConsentChannel!
    state: String!
    optInLevel: String
}

input ShoptifyCustomerTaxInput {
    storeId: ID!
    customerId: ID!
    taxExempt: Boolean
    addExemptions: [String!]
    removeExemptions: [String!]
}

input ShoptifyCustomerStoreCreditInput {
    storeId: ID!
    customerId: ID!
    accountId: ID!
    direction: ShoptifyCustomerCreditDirection!
    # Minor units in "currency".
    amount: Int!
    currency: String!
    note: String
    expiresAt: DateTime
    notify: Boolean
}

input ShoptifyCustomerMergeInput {
    storeId: ID!
    mergeId: ID!
    keepId: ID!
    keepFirstNameFrom: ID
    keepLastNameFrom: ID
    keepEmailFrom: ID
    keepPhoneFrom: ID
    keepAddressFrom: ID
    note: String
    tags: [String!]
}

input ShoptifyCustomerBulkInput {
    storeId: ID!
    customerIds: [ID!]!
    action: ShoptifyCustomerBulkAction!
    tags: [String!]
    marketingState: String
}

input ShoptifyCustomerImportInput {
    storeId: ID!
    csv: String!
}

input ShoptifyCustomerExportInput {
    storeId: ID!
    filter: ShoptifyStoreCustomerFilter
    format: ExportFormat = XLSX
    columns: [String!]
}

input ShoptifyCompanyLocationInput {
    storeId: ID!
    companyId: ID!
    locationId: ID
    name: String
    phone: String
    address1: String
    city: String
    provinceCode: String
    countryCode: String
    zip: String
    taxExempt: Boolean
}

input ShoptifyCompanyContactInput {
    storeId: ID!
    companyId: ID!
    contactId: ID
    firstName: String
    lastName: String
    email: String
    title: String
    phone: String
}

enum ShoptifyCustomerSortKey {
    NAME
    LOCATION
    CREATED_AT
    UPDATED_AT
    ORDERS_COUNT
    AMOUNT_SPENT
}

enum ShoptifyCustomerConsentChannel {
    EMAIL
    SMS
    WHATSAPP
}

enum ShoptifyCustomerBulkAction {
    ADD_TAGS
    REMOVE_TAGS
    SUBSCRIBE_EMAIL
    UNSUBSCRIBE_EMAIL
    DELETE
}

enum ShoptifyCustomerCreditDirection {
    CREDIT
    DEBIT
}

extend type Query {
  shoptifyStores: [ShoptifyStore!]!
  shoptifyStoreHealth(storeId: ID!): ShoptifyStoreHealth!
  shoptifyOrders(filter: ShoptifyOrderFilter, offset: Int = 0, limit: Int = 20): ShoptifyOrderConnection!
  shoptifyOrder(id: ID!): ShoptifyOrder
  shoptifyOrderDetail(orderId: ID!): ShoptifyOrderDetail!
  shoptifyProducts(filter: ShoptifyProductFilter, offset: Int = 0, limit: Int = 20): ShoptifyProductConnection!
  shoptifyCustomers(filter: ShoptifyCustomerFilter, offset: Int = 0, limit: Int = 20): ShoptifyCustomerConnection!
  shoptifyPayouts(storeId: ID, offset: Int = 0, limit: Int = 20): ShoptifyPayoutConnection!
  shoptifyAutomationRules(storeId: ID): [ShoptifyAutomationRule!]!
  shoptifyDraftOrders(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyDraftOrderConnection!
  shoptifyDraftOrder(storeId: ID!, id: ID!): ShoptifyDraftOrder
  shoptifyAbandonedCheckouts(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyAbandonedCheckoutConnection!
  shoptifyAbandonedCheckout(storeId: ID!, id: ID!): ShoptifyAbandonedCheckout
  shoptifyCollections(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyCollectionConnection!
  shoptifyCollection(storeId: ID!, id: ID!): ShoptifyCollection
  shoptifyLocations(storeId: ID!): [ShoptifyLocation!]!
  shoptifyVariantInventory(storeId: ID!, variantId: ID!): ShoptifyVariantInventory!
  shoptifyPurchaseOrders(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyPurchaseOrderConnection!
  shoptifyPurchaseOrder(storeId: ID!, id: ID!): ShoptifyPurchaseOrder
  shoptifyTransfers(storeId: ID!, first: Int = 25, after: String): ShoptifyTransferConnection!
  shoptifyTransfer(storeId: ID!, id: ID!): ShoptifyTransfer
  shoptifyGiftCards(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyGiftCardConnection!
  shoptifyGiftCard(storeId: ID!, id: ID!): ShoptifyGiftCard
  shoptifySegments(storeId: ID!, first: Int = 25, after: String): ShoptifySegmentConnection!
  shoptifySegmentMembers(storeId: ID!, segmentId: ID!, first: Int = 25, after: String): ShoptifySegmentMemberConnection!
  shoptifyCompanies(storeId: ID!, first: Int = 25, after: String, search: String): ShoptifyCompanyConnection!
  shoptifyDiscounts(storeId: ID!, first: Int = 25, after: String, search: String, view: ShoptifyDiscountView, sortKey: ShoptifyDiscountSortKey, direction: String): ShoptifyDiscountConnection!
  shoptifyDiscount(storeId: ID!, id: ID!): ShoptifyDiscount
  shoptifyDiscountCodes(storeId: ID!, discountId: ID!, first: Int = 50, after: String, search: String): ShoptifyDiscountCodeConnection!
  shoptifyDiscountCodeBulkStatus(storeId: ID!, id: ID!): ShoptifyDiscountCodeBulkCreation!
  shoptifyDiscountJobStatus(storeId: ID!, id: ID!): ShoptifyDiscountJobStatus!
  shoptifyCommerceAnalytics(filter: ShoptifyAnalyticsFilter!): ShoptifyCommerceAnalytics!
  shoptifyStoreProducts(storeId: ID! filter: ShoptifyProductViewFilter first: Int = 25 after: String sortKey: String reverse: Boolean): ShoptifyProductSummaryConnection!
  shoptifyProduct(storeId: ID!, id: ID!): ShoptifyProductDetail
  shoptifyInventoryGrid(storeId: ID! locationId: ID! search: String lowStock: Boolean first: Int = 25 after: String): ShoptifyInventoryGridConnection!
  shoptifyProductImportStatus(storeId: ID! operationId: ID!): ShoptifyProductImportStatus!
  shoptifyStoreCustomers(storeId: ID! filter: ShoptifyStoreCustomerFilter sortKey: ShoptifyCustomerSortKey = UPDATED_AT direction: String first: Int = 25 after: String): ShoptifyStoreCustomerConnection!
  shoptifyStoreCustomer(storeId: ID!, id: ID!): ShoptifyStoreCustomerDetail
  shoptifyStoreCustomerImportStatus(storeId: ID!, operationId: ID!): ShoptifyCustomerImportStatus!
  shoptifyCompany(storeId: ID!, id: ID!): ShoptifyCompany
}

extend type Mutation {
  shoptifyBeginOAuth(shopDomain: String!): ShoptifyOAuthBegin!
  shoptifyConnectStore(input: ShoptifyConnectStoreInput!): ShoptifyStore!
  shoptifyDeactivateStore(storeId: ID!): ShoptifyStore!
  shoptifyRestoreStore(storeId: ID!): ShoptifyStore!
  shoptifyDeleteStore(input: ShoptifyDeleteStoreInput!): ShoptifyStoreDeleteResult!
  shoptifyUpdateOrderFlags(input: ShoptifyOrderFlagsInput!): ShoptifyOrder!
  shoptifyBulkFulfill(input: ShoptifyBulkFulfillInput!): ShoptifyBulkFulfillResult!
  shoptifyUpdateVariant(input: ShoptifyInventoryUpdateInput!): ShoptifyVariant!
  shoptifySyncInventory(variantId: ID!): ShoptifyVariant!
  shoptifySetCustomerFlags(input: ShoptifyCustomerFlagInput!): ShoptifyCustomer!
  shoptifySetOrderExpenses(input: ShoptifyOrderExpensesInput!): ShoptifyOrder!
  shoptifyRecordPayout(input: ShoptifyPayoutInput!): ShoptifyPayout!
  shoptifySaveRule(input: ShoptifySaveRuleInput!): ShoptifyAutomationRule!
  shoptifyDeleteRule(ruleId: ID!): Boolean!
  shoptifyExportOrders(filter: ShoptifyOrderFilter, format: ExportFormat = XLSX): ExportResult!
  shoptifyExportProducts(filter: ShoptifyProductFilter, format: ExportFormat = XLSX): ExportResult!
  shoptifyDraftCreate(input: ShoptifyDraftCreateInput!): ShoptifyDraftOrder!
  shoptifyDraftUpdate(input: ShoptifyDraftUpdateInput!): ShoptifyDraftOrder!
  shoptifyDraftComplete(input: ShoptifyStoreEntityInput!): ShoptifyDraftOrder!
  shoptifyDraftDelete(input: ShoptifyStoreEntityInput!): Boolean!
  shoptifyDraftCalculate(input: ShoptifyDraftCreateInput!): ShoptifyDraftTotals!
  shoptifyDraftInvoiceSend(input: ShoptifyDraftInvoiceInput!): ShoptifyDraftOrder!
  shoptifyDraftMarkPaid(input: ShoptifyStoreEntityInput!): ShoptifyDraftOrder!
  shoptifyDraftDuplicate(input: ShoptifyStoreEntityInput!): ShoptifyDraftOrder!
  shoptifyCheckoutToDraft(input: ShoptifyStoreEntityInput!): ShoptifyDraftOrder!
  shoptifyOrderArchive(input: ShoptifyOrderActionInput!): ShoptifyOrderDetail!
  shoptifyOrderUnarchive(input: ShoptifyOrderActionInput!): ShoptifyOrderDetail!
  shoptifyOrderMarkPaid(input: ShoptifyOrderActionInput!): ShoptifyOrderDetail!
  shoptifyOrderCancel(input: ShoptifyOrderCancelInput!): ShoptifyOrderDetail!
  shoptifyOrderHold(input: ShoptifyOrderHoldInput!): ShoptifyOrderHoldResult!
  shoptifyOrderRelease(input: ShoptifyOrderActionInput!): ShoptifyOrderHoldResult!
  shoptifyOrderFulfill(input: ShoptifyOrderFulfillInput!): ShoptifyOrderFulfillResult!
  shoptifyCollectionCreate(input: ShoptifyCollectionInput!): ShoptifyCollection!
  shoptifyCollectionUpdate(input: ShoptifyCollectionUpdateInput!): ShoptifyCollection!
  shoptifyCollectionDelete(storeId: ID!, id: ID!): Boolean!
  shoptifyCollectionSetProducts(input: ShoptifyCollectionProductsInput!): ShoptifyCollection!
  shoptifyProductCreate(input: ShoptifyProductCreateInput!): ShoptifyProductDetail!
  shoptifyProductUpdate(input: ShoptifyProductUpdateInput!): ShoptifyProductDetail!
  shoptifyProductDelete(input: ShoptifyProductDeleteInput!): Boolean!
  shoptifyAdjustInventory(input: ShoptifyInventoryAdjustInput!): ShoptifyVariantInventory!
  shoptifyTransferCreate(input: ShoptifyTransferCreateInput!): ShoptifyTransfer!
  shoptifyTransferSetItems(input: ShoptifyTransferItemsInput!): ShoptifyTransfer!
  shoptifyTransferEdit(input: ShoptifyTransferEditInput!): ShoptifyTransfer!
  shoptifyTransferReady(storeId: ID!, id: ID!): ShoptifyTransfer!
  shoptifyTransferCancel(storeId: ID!, id: ID!): ShoptifyTransfer!
  shoptifyGiftCardIssue(input: ShoptifyGiftCardIssueInput!): ShoptifyGiftCard!
  shoptifyGiftCardDeactivate(storeId: ID!, id: ID!): ShoptifyGiftCard!
  shoptifyGiftCardAdjust(input: ShoptifyGiftCardAdjustInput!): ShoptifyGiftCard!
  shoptifySegmentCreate(input: ShoptifySegmentInput!): ShoptifySegment!
  shoptifySegmentUpdate(input: ShoptifySegmentUpdateInput!): ShoptifySegment!
  shoptifySegmentDelete(storeId: ID!, id: ID!): Boolean!
  shoptifyCompanyCreate(input: ShoptifyCompanyInput!): ShoptifyCompany!
  shoptifyCompanyUpdate(input: ShoptifyCompanyUpdateInput!): ShoptifyCompany!
  shoptifyDiscountCreate(input: ShoptifyDiscountInput!): ShoptifyDiscount!
  shoptifyDiscountUpdate(input: ShoptifyDiscountUpdateInput!): ShoptifyDiscount!
  shoptifyDiscountActivate(input: ShoptifyDiscountStateInput!): ShoptifyDiscount!
  shoptifyDiscountDeactivate(input: ShoptifyDiscountStateInput!): ShoptifyDiscount!
  shoptifyDiscountDelete(input: ShoptifyDiscountStateInput!): Boolean!
  shoptifyDiscountDuplicate(storeId: ID!, id: ID!): ShoptifyDiscount!
  shoptifyDiscountBulk(input: ShoptifyDiscountBulkInput!): ShoptifyDiscountBulkPayload!
  shoptifyDiscountTags(input: ShoptifyDiscountTagsInput!): ShoptifyDiscountBulkPayload!
  shoptifyDiscountCodeAdd(input: ShoptifyDiscountCodeAddInput!): ShoptifyDiscountCodeBulkStart!
  shoptifyDiscountCodeDelete(input: ShoptifyDiscountCodeDeleteInput!): Boolean!
  shoptifyExportDiscounts(input: ShoptifyDiscountExportInput!): ExportResult!
  shoptifyBackfillRecentOrders(input: ShoptifyBackfillInput!): ShoptifyBackfillResult!
  shoptifyProductDuplicate(input: ShoptifyProductDuplicateInput!): ShoptifyProductSummary!
  shoptifyProductImport(input: ShoptifyProductImportInput!): ShoptifyProductImportStart!
  shoptifyCatalogSync(storeId: ID!): ShoptifyCatalogSyncResult!
  shoptifyCollectionDuplicate(storeId: ID! id: ID! newTitle: String): ShoptifyCollection!
  shoptifyCollectionReorder(input: ShoptifyCollectionReorderInput!): Boolean!
  shoptifyInventorySet(input: ShoptifyInventorySetInput!): Boolean!
  shoptifyInventoryItemUpdate(input: ShoptifyInventoryItemInput!): Boolean!
  shoptifyTransferDuplicate(storeId: ID!, id: ID!): ShoptifyTransfer!
  shoptifyTransferDelete(storeId: ID!, id: ID!): Boolean!
  shoptifyTransferReceive(input: ShoptifyTransferReceiveInput!): ShoptifyTransfer!
  shoptifyTransferShip(storeId: ID!, id: ID!): ShoptifyTransfer!
  shoptifyGiftCardUpdate(input: ShoptifyGiftCardUpdateInput!): ShoptifyGiftCard!
  shoptifyRefreshStore(storeId: ID!): ShoptifyStore!
  shoptifyRepairStoreWebhooks(storeId: ID!): ShoptifyWebhookRepairResult!
  shoptifyStoreCustomerCreate(input: ShoptifyCustomerCreateInput!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerUpdate(input: ShoptifyCustomerUpdateInput!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerDelete(storeId: ID!, id: ID!): Boolean!
  shoptifyStoreCustomerAddressCreate(input: ShoptifyCustomerAddressInput!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerAddressUpdate(input: ShoptifyCustomerAddressInput!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerAddressDelete(storeId: ID!, customerId: ID!, addressId: ID!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerAddressDefault(storeId: ID!, customerId: ID!, addressId: ID!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerConsent(input: ShoptifyCustomerConsentInput!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerTax(input: ShoptifyCustomerTaxInput!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerStoreCredit(input: ShoptifyCustomerStoreCreditInput!): ShoptifyStoreCustomerDetail!
  shoptifyStoreCustomerMerge(input: ShoptifyCustomerMergeInput!): ID!
  shoptifyStoreCustomerInvite(storeId: ID!, customerId: ID!, email: String): Boolean!
  shoptifyStoreCustomerActivationUrl(storeId: ID!, customerId: ID!): String!
  shoptifyStoreCustomerErasure(storeId: ID!, customerId: ID!, cancel: Boolean): Boolean!
  shoptifyStoreCustomerBulk(input: ShoptifyCustomerBulkInput!): [ShoptifyCustomerBulkResult!]!
  shoptifyStoreCustomerImport(input: ShoptifyCustomerImportInput!): ShoptifyCustomerImportStart!
  shoptifyExportCustomers(input: ShoptifyCustomerExportInput!): ExportResult!
  shoptifySegmentDuplicate(storeId: ID!, id: ID!): ShoptifySegment!
  shoptifyCompanyDelete(storeId: ID!, id: ID!): Boolean!
  shoptifyCompanyLocationCreate(input: ShoptifyCompanyLocationInput!): ShoptifyCompany!
  shoptifyCompanyLocationUpdate(input: ShoptifyCompanyLocationInput!): ShoptifyCompany!
  shoptifyCompanyLocationDelete(storeId: ID!, companyId: ID!, locationId: ID!): ShoptifyCompany!
  shoptifyCompanyContactCreate(input: ShoptifyCompanyContactInput!): ShoptifyCompany!
  shoptifyCompanyContactUpdate(input: ShoptifyCompanyContactInput!): ShoptifyCompany!
  shoptifyCompanyContactDelete(storeId: ID!, companyId: ID!, contactId: ID!): ShoptifyCompany!
}
```

Raw HTTP surface (the module's only non-GraphQL routes, alongside Better Auth and the platform's existing file/export routes):

- `GET /api/v1/shoptify/oauth/callback` — completes the OAuth handshake: verifies the `state` nonce, exchanges the authorization code, stores the encrypted token, and registers webhook topics; redirects back to the app on success or failure.
- `POST /api/v1/shoptify/webhooks` — webhook receiver: validates `X-Shopify-Hmac-Sha256` over the raw body against the store's secret, acknowledges within 500 ms, and processes the payload off the request path; invalid signatures are rejected before any data change.

Access rules: the app is hidden from HR Manager, Department Head, and Employee; the seeded matrix grants commerce access to Super Admin and Manager/Tech Lead. Access is permission-matrix data, so widening it happens in Settings without a deployment. Ingestion happens through webhooks (HMAC-verified) rather than polling, and a store deactivated either from the dashboard or by Shopify's `app/uninstalled` webhook stops serving data while keeping its history.

---

### 6.8 In-app notification inbox

The receiving half of the platform's notification model: every documented
workflow event that already fires an outbound notification also writes one
in-app item per affected user, whether or not Telegram is enabled. Every
operation below acts on the **calling viewer's own items only** — the viewer
filter is enforced in the domain service, not by arguments — so a foreign or
unknown id fails with the standard not-found error without revealing whether
the item exists. The outbound delivery log keeps its own `notifications`
query (§6.4 Settings, the outbound delivery log), untouched by these operations.

The reader-language summary is composed on the client from `template` and
`payload`; the row stores the event, not one language's prose.

| Operation | Kind | Signature | Roles | Notes |
| --- | --- | --- | --- | --- |
| `inboxItems` | query | `(unreadOnly: Boolean, offset: Int = 0, limit: Int = 20): InboxItemConnection!` | any authenticated viewer | the caller's items, newest first; `unreadOnly` filters to unread |
| `unreadInboxCount` | query | `: Int!` | any authenticated viewer | the caller's unread count (the header badge's number) |
| `markInboxItemRead` | mutation | `(id: ID!): InboxItem!` | any authenticated viewer | idempotent: a repeat keeps the original read time; foreign/unknown id → not-found |
| `markAllInboxItemsRead` | mutation | `: Int!` | any authenticated viewer | marks the caller's unread items read; returns how many changed |

```graphql
type InboxItem {
  id: ID!
  template: String!
  payload: JSON
  relatedType: String
  relatedId: ID
  readAt: DateTime
  createdAt: DateTime!
}

type InboxItemConnection {
  nodes: [InboxItem!]!
  pageInfo: OffsetPageInfo!
}

extend type Query {
  inboxItems(unreadOnly: Boolean, offset: Int = 0, limit: Int = 20): InboxItemConnection!
  unreadInboxCount: Int!
}

extend type Mutation {
  markInboxItemRead(id: ID!): InboxItem!
  markAllInboxItemsRead: Int!
}
```

### 6.9 User bug reports

Every signed-in user files an error report — a title, where the error
occurred, and at least one image or video taken where it happened — and reads
back the reports they filed. Review of every report is reserved to the technical
roles (`TECH_LEAD`, `SUPER_ADMIN`): the all-reports read, claiming a report,
and resolving one are each refused with `FORBIDDEN` for anyone else, enforced
on the server. The detail read mixes both scopes: a reviewer reads any
report, a reporter only their own, and a report outside the caller's scope
fails with the standard not-found error without revealing that it exists.

A report walks `OPEN` → `IN_PROGRESS` → `FIXED`: a claim moves an `OPEN`
report to `IN_PROGRESS` with the claimant recorded, and a resolution moves it
to `FIXED` with the fixed title, the fixed content, and at least one
after-fix image — a resolution already recorded never changes, and a
transition the state does not allow fails with
`STATE_TRANSITION_INVALID`.

Evidence images and videos attach through the shared files route (§7): the
caller uploads to their own pending slot, then names the returned attachment
ids in the filing or the resolution, which adopts them under the report. A
filing or resolution naming no file, a foreign upload, or an already-owned
attachment fails with `VALIDATION_FAILED`. The files stream back only to the
report's reporter and reviewers; an image previews full-size and a video
plays in place through the shared attachment preview.

| Operation | Kind | Signature | Roles | Notes |
| --- | --- | --- | --- | --- |
| `fileBugReport` | mutation | `(input: FileBugReportInput!): BugReport!` | any authenticated viewer | creates the report in `OPEN`, attributed to the caller; ≥1 evidence image or video required |
| `myBugReports` | query | `(filter: BugReportFilter, offset: Int = 0, limit: Int = 20): BugReportConnection!` | any authenticated viewer | the caller's own reports, newest first |
| `bugReports` | query | `(filter: BugReportFilter, offset: Int = 0, limit: Int = 20): BugReportConnection!` | `TECH_LEAD`, `SUPER_ADMIN` | every report, newest first; `FORBIDDEN` otherwise |
| `bugReport` | query | `(id: ID!): BugReport!` | any authenticated viewer | own report for a reporter, any report for a reviewer; else not-found |
| `claimBugReport` | mutation | `(id: ID!): BugReport!` | `TECH_LEAD`, `SUPER_ADMIN` | `OPEN` → `IN_PROGRESS` with the claimant recorded |
| `resolveBugReport` | mutation | `(id: ID!, input: ResolveBugReportInput!): BugReport!` | `TECH_LEAD`, `SUPER_ADMIN` | `OPEN`/`IN_PROGRESS` → `FIXED` with the fix record and its after-fix images |

```graphql
enum BugReportState {
  OPEN
  IN_PROGRESS
  FIXED
}

type BugReportAttachment {
  id: ID!
  url: String!
  fileName: String
  mimeType: String
  sizeBytes: Int
}

type BugReport {
  id: ID!
  reporterId: ID!
  title: String!
  location: String!
  state: BugReportState!
  claimedBy: ID
  claimedAt: DateTime
  fixedTitle: String
  fixedContent: String
  resolvedBy: ID
  resolvedAt: DateTime
  createdAt: DateTime!
  evidence: [BugReportAttachment!]!
}

type BugReportConnection {
  nodes: [BugReport!]!
  pageInfo: OffsetPageInfo!
}

input FileBugReportInput {
  title: String!
  location: String!
  evidenceAttachmentIds: [ID!]!
}

input ResolveBugReportInput {
  fixedTitle: String!
  fixedContent: String!
  afterFixAttachmentIds: [ID!]!
}

input BugReportFilter {
  state: BugReportState
}

extend type Query {
  myBugReports(filter: BugReportFilter, offset: Int = 0, limit: Int = 20): BugReportConnection!
  bugReports(filter: BugReportFilter, offset: Int = 0, limit: Int = 20): BugReportConnection!
  bugReport(id: ID!): BugReport!
}

extend type Mutation {
  fileBugReport(input: FileBugReportInput!): BugReport!
  claimBugReport(id: ID!): BugReport!
  resolveBugReport(id: ID!, input: ResolveBugReportInput!): BugReport!
}
```

## 7. Shared & Core APIs

Shared, system-wide capabilities consumed by every app: the code registries, the notification log, and print/export.

### 7.1 Registry queries

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `ticketStates` | query | `: [TicketState!]!` | all authenticated | registry read |
| `leaveCodes` | query | `: [LeaveCodeInfo!]!` | all authenticated | registry read |

```graphql
extend type Query {
  ticketStates: [TicketState!]!
  leaveCodes: [LeaveCodeInfo!]!
}
```

### 7.2 Print / export operations

| Operation | Type | Signature | Roles | Scope |
| --- | --- | --- | --- | --- |
| `printTaskSlip` | mutation | `(taskId: ID!): ExportResult!` | all roles | PDF (assignment/acceptance slip) |
| `exportTasks` | mutation | `(filter: TaskFilter, format: ExportFormat = XLSX): ExportResult!` | all roles | `.xlsx` / `.csv` |
| `printLeaveRequest` | mutation | `(leaveRequestId: ID!): ExportResult!` | all roles | PDF, A4 |
| `printAttendanceCalendar` | mutation | `(input: MatrixCalendarInput!): ExportResult!` | all roles | PDF, A4 Landscape |
| `exportAttendance` | mutation | `(filter: AttendanceFilter, format: ExportFormat = XLSX): ExportResult!` | all roles | `.xlsx` (AL/TOIL balances) |
| `printKpiReport` | mutation | `(input: KpiPeriodSelectionInput!): ExportResult!` | all roles | PDF, A4 |
| `exportAuditWorkbook` | mutation | `(filter: KpiAuditFilter!): ExportResult!` | SA, TL, HR, DH | `.xlsx`, one sheet per audit level |
| `exportSchedule` | mutation | `(input: ScheduleInput!, format: ExportFormat = XLSX): ExportResult!` | all roles | Planning Schedule report; PDF A4 landscape, `.xlsx`, `.csv`; scoped as `scheduledTasks` |
| `taskImportTemplate` | mutation | `(format: ExportFormat = XLSX): ExportResult!` | SA, TL, HR, DH | `.xlsx` / `.csv` with header `title, category, priority, assigneeEmail, startDate, endDate, hourSlot, description` and one example row; dates `DD/MM/YYYY` |

Export scope follows the caller's scope for the corresponding read operation (for example an Employee exports only personal tasks; a Department Head exports only their department).

The Performance artifacts cover every month the request selects: `printKpiReport`
names the selected months in its period header, reports the period aggregate,
and lists the score events of all of them; `exportAuditWorkbook`'s audit tables
and performance ranking cover all of them.

```graphql
extend type Mutation {
  printTaskSlip(taskId: ID!): ExportResult!
  exportTasks(filter: TaskFilter, format: ExportFormat = XLSX): ExportResult!
  printLeaveRequest(leaveRequestId: ID!): ExportResult!
  printAttendanceCalendar(input: MatrixCalendarInput!): ExportResult!
  exportAttendance(filter: AttendanceFilter, format: ExportFormat = XLSX): ExportResult!
  printKpiReport(input: KpiPeriodSelectionInput!): ExportResult!
  exportAuditWorkbook(filter: KpiAuditFilter!): ExportResult!
  exportSchedule(input: ScheduleInput!, format: ExportFormat = XLSX): ExportResult!
  taskImportTemplate(format: ExportFormat = XLSX): ExportResult!
}
```

### 7.3 Live change channel

A non-GraphQL companion endpoint that tells open clients **when** to refetch; data is still read through GraphQL.

- **Endpoint:** `GET /api/v1/events`, `Authorization: Bearer <sessionToken>`. Missing or invalid session → HTTP `401`, no stream. Browsers reach it through a same-origin handler so the token never reaches client script.
- **Format:** Server-Sent Events (`text/event-stream`). Frames:
  - `event: connected` / `data: {"ok":true}` — sent once on open.
  - `event: change` / `data: {"area":"<area>"}` — one per successful mutation; `area` ∈ `tickets`, `leave`, `performance`, `users`, `audit`.
  - `: heartbeat` comment lines keep idle connections open.
- **Semantics:** events are invalidation signals only — no record payloads, so a refetch is authorized exactly like any other read. Failed or rolled-back mutations publish nothing. Events are not replayed: a client that reconnects refetches its open views. The server may close a stream at any time (e.g. a lifetime cap); clients reconnect.

---

## 8. Errors

GraphQL returns errors in the top-level `errors` array. Each error carries a human-readable `message` and a stable, machine-readable `extensions.code`.

```json
{
  "data": null,
  "errors": [
    {
      "message": "You do not have permission to assign the UAL leave code.",
      "path": ["assignPenaltyLeave"],
      "extensions": {
        "code": "FORBIDDEN",
        "details": { "requiredRoles": ["SUPER_ADMIN", "HR_MANAGER"] }
      }
    }
  ]
}
```

### Error catalog

| `extensions.code` | Meaning |
| --- | --- |
| `UNAUTHENTICATED` | No session, or an invalid/expired token. |
| `FORBIDDEN` | Authenticated but the role lacks access to the operation or scope. |
| `NOT_FOUND` | The referenced resource does not exist or is out of scope. |
| `VALIDATION_FAILED` | Input failed validation; `details` lists field errors. |
| `CONFLICT` | The request conflicts with current state (for example a duplicate code). |
| `STATE_TRANSITION_INVALID` | The requested ticket/leave transition is not allowed from the current state. |
| `RULE_VIOLATION` | A business rule was violated (for example cancelling without a reason). |
| `RATE_LIMITED` | Too many requests. |
| `INTERNAL` | An unexpected server error. |

`details` is an optional extra JSON object; its shape is code-specific. Partial success is expressed by returning `data` with the successful fields and `errors` with the failures.

---

## 9. Examples

### 9.1 Query with variables — a task list

Request:

```json
{
  "query": "query Tasks($filter: TaskFilter) { tasks(filter: $filter, orderBy: END_DATE_ASC, limit: 2) { nodes { id taskCode title state priority progressPercentage endDate assignedTo { id fullName } } pageInfo { offset limit totalCount hasNextPage } } }",
  "operationName": "Tasks",
  "variables": {
    "filter": { "state": "ACT", "isOverdue": false }
  }
}
```

Response:

```json
{
  "data": {
    "tasks": {
      "nodes": [
        {
          "id": "6f1c2b3a-0000-4000-8000-000000000001",
          "taskCode": "T-1024",
          "title": "Prepare weekly production report",
          "state": "ACT",
          "priority": "HIGH",
          "progressPercentage": 50,
          "endDate": "2026-10-16T17:00:00Z",
          "assignedTo": { "id": "9b7e0000-0000-4000-8000-0000000000aa", "fullName": "Nguyen Van A" }
        }
      ],
      "pageInfo": { "offset": 0, "limit": 2, "totalCount": 1, "hasNextPage": false }
    }
  }
}
```

### 9.2 Mutation with variables — register a leave request

Request:

```json
{
  "query": "mutation RegisterLeave($input: RegisterLeaveInput!) { registerLeave(input: $input) { id leaveCode startDate endDate totalDays status } }",
  "operationName": "RegisterLeave",
  "variables": {
    "input": {
      "leaveCode": "AL",
      "startDate": "2026-11-02T00:00:00Z",
      "endDate": "2026-11-03T00:00:00Z",
      "reason": "Annual leave",
      "handoverUserId": "9b7e0000-0000-4000-8000-0000000000bb"
    }
  }
}
```

Response:

```json
{
  "data": {
    "registerLeave": {
      "id": "aa11bb22-0000-4000-8000-0000000000cc",
      "leaveCode": "AL",
      "startDate": "2026-11-02T00:00:00Z",
      "endDate": "2026-11-03T00:00:00Z",
      "totalDays": 2,
      "status": "PENDING"
    }
  }
}
```

### 9.3 Mutation denied by authorization

Request:

```json
{
  "query": "mutation AssignPenalty($input: AssignPenaltyLeaveInput!) { assignPenaltyLeave(input: $input) { id } }",
  "operationName": "AssignPenalty",
  "variables": {
    "input": { "userId": "9b7e0000-0000-4000-8000-0000000000aa", "leaveCode": "UAL", "workDate": "2026-10-14T00:00:00Z" }
  }
}
```

Response (caller is a Department Head, who cannot assign `UAL`/`USL`):

```json
{
  "data": null,
  "errors": [
    {
      "message": "You do not have permission to assign the UAL leave code.",
      "path": ["assignPenaltyLeave"],
      "extensions": {
        "code": "FORBIDDEN",
        "details": { "requiredRoles": ["SUPER_ADMIN", "HR_MANAGER"] }
      }
    }
  ]
}
```

---

## 10. Traceability

| This document | Source |
| --- | --- |
| 1. Purpose & Scope | Document scope of all three sources; `SYSTEM_ARCHITECTURE.md` §1. |
| 2. API Conventions | `SYSTEM_ARCHITECTURE.md` §5 (layered view) and §11 (integration points) for the client-facing transport framing; `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` for naming/scalar mapping. |
| 3. Authentication & Session | `SYSTEM_ARCHITECTURE.md` §9.1 (RBAC & Permission Matrix Engine), §9.7 (Email Delivery Service), §2/§4 (User Directory); `SYSTEM_PROCESS_FLOW.md` RBAC section (login/access guard). |
| 4. Authorization Model | `SYSTEM_PROCESS_FLOW.md` "Authorization & UI Rendering Mechanism" + Detailed Access Control Matrix; `SYSTEM_ARCHITECTURE.md` §8; `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` seed roles (`SUPER_ADMIN`, `TECH_LEAD`, `HR_MANAGER`, `DEPT_HEAD`, `EMPLOYEE`) and `role_permissions`. |
| 5. Type System | `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` enums, `ticket_states`, `leave_codes`, `users`, `departments`, `roles`, `permissions`, `user_roles`, `role_permissions`; `SYSTEM_ARCHITECTURE.md` §7 (shared domain model). |
| 6.1 Jobs & Projects | `SYSTEM_PROCESS_FLOW.md` App 1; `SYSTEM_ARCHITECTURE.md` §6.1, §7.1–7.2, §9.4; `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` `projects`, `tasks`, `task_state_transitions`, `task_progress_logs`, `task_requests`, `attachments`. |
| 6.2 Planning & Attendance | `SYSTEM_PROCESS_FLOW.md` App 2 + leave-state codes; `SYSTEM_ARCHITECTURE.md` §6.2, §10 (attendance rules); `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` `attendance_records`, `leave_requests`, `leave_balance_entries`, `overtime_records`, `v_user_leave_balances`. |
| 6.3 Performance & Audit | `SYSTEM_PROCESS_FLOW.md` App 3 (scoring algorithm, Tables 1–3); `SYSTEM_ARCHITECTURE.md` §6.3, §9.3; `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` `kpi_point_rules`, `kpi_score_events`, `kpi_monthly_summaries`, `v_kpi_audit_level1_company`, `v_kpi_audit_level2_department`, `v_kpi_audit_level3_employee`. |
| 6.4 Settings & IAM | `SYSTEM_PROCESS_FLOW.md` App 4; `SYSTEM_ARCHITECTURE.md` §6.4, §10 (auditability, notification); `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` `system_audit_logs`, `app_settings`, `notifications`, `roles`, `permissions`, `role_permissions`, `modules`. |
| 6.5 Audit Log | `SYSTEM_PROCESS_FLOW.md` App 5; `SYSTEM_ARCHITECTURE.md` §6.5, §10 (auditability); `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` `system_audit_logs` (`module_code`), `modules`. |
| 7. Shared & Core APIs | `SYSTEM_ARCHITECTURE.md` §9.5 (Print/Export Engine), §9.6 (Global State & Leave Code Registry), §9.2 (Telegram Webhook Notification Engine), §9.8 (Live Change Channel), §11; `SYSTEM_PROCESS_FLOW.md` Print/Export per app; `DATABASE_SCHEMA_EXAMPLE_OPTIMIZED.sql` `ticket_states`, `leave_codes`, `notifications`. |
| 8. Errors | Design D7; `SYSTEM_ARCHITECTURE.md` §8 (authorization outcomes). |
| 9. Examples | Illustrative of §2–§7; no new behavior. |
