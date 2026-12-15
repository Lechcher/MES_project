/**
 * GraphQL schema definition.
 *
 * Transcribed from `API_CONTACT_SPECIFICATION.md`. The contract presents the
 * schema as per-app `extend type Query/Mutation` blocks; this file merges them
 * into one document. Operation names and type/field names are stable API
 * surface and must match the contract exactly.
 */

export const typeDefs = /* GraphQL */ `
  scalar DateTime
  scalar JSON
  scalar Decimal

  # ---------------------------------------------------------------- #
  # Enums                                                            #
  # ---------------------------------------------------------------- #

  enum RoleCode {
    SUPER_ADMIN
    TECH_LEAD
    HR_MANAGER
    DEPT_HEAD
    EMPLOYEE
  }

  enum Scope {
    ALL
    COMPANY_WIDE
    DEPARTMENT_ONLY
    PERSONAL
  }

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

  enum TaskStateBadge {
    URGENT_PROCESSING
    PROGRESS_UPDATE
    AWAITING_EXTENSION_APPROVAL
    AWAITING_PROGRESS_VERIFICATION
  }

  enum ShoptifyPayoutStatus {
    SCHEDULED
    IN_TRANSIT
    PAID
    FAILED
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

  enum ProjectOrderBy {
    NAME_ASC
    NAME_DESC
    CREATED_AT_DESC
  }

  enum TaskOrderBy {
    CREATED_AT_DESC
    END_DATE_ASC
    PRIORITY_DESC
    STATE_ASC
    BOARD_POSITION_ASC
  }

  enum KpiAuditOrderBy {
    TOTAL_KPI_SCORE_DESC
    TOTAL_KPI_SCORE_ASC
    ATTENDANCE_RATE_DESC
  }

  # ---------------------------------------------------------------- #
  # Auth & session                                                   #
  # ---------------------------------------------------------------- #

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
    # The caller's effective permission codes — role grants plus per-user
    # grants minus per-user denies — the same set the server enforces.
    permissionCodes: [String!]!
  }

  input LoginInput {
    email: String
    userCode: String
    password: String!
  }

  # Session is null while a second factor is still owed: login then
  # returns twoFactorRequired: true with a short-lived challengeToken
  # and no session/viewer (add-account-2fa-passkey-sso).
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

  # Ceremony options travel as JSON strings (WebAuthn option shapes are
  # owned by the authenticator libraries, not mirrored in this contract).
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

  # ---------------------------------------------------------------- #
  # Shared                                                           #
  # ---------------------------------------------------------------- #

  type OffsetPageInfo {
    offset: Int!
    limit: Int!
    totalCount: Int!
    hasNextPage: Boolean!
  }

  type ExportResult {
    id: ID!
    fileName: String!
    mimeType: String!
    format: ExportFormat!
    url: String!
    createdAt: DateTime!
  }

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

  # ---------------------------------------------------------------- #
  # Identity, organization, RBAC                                     #
  # ---------------------------------------------------------------- #

  type User {
    id: ID!
    userCode: String!
    fullName: String!
    email: String!
    department: Department
    isActive: Boolean!
    twoFactorEnabled: Boolean!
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
    autoForkingEnabled: Boolean!
    isActive: Boolean!
    createdAt: DateTime!
    updatedAt: DateTime!
  }

  type Role {
    id: ID!
    # The five system codes, or a custom role's code, created in Settings.
    code: String!
    name: String!
    description: String
    # True for the five seeded system roles: never deletable, fixed identity.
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

  # One user's permissions: what their roles grant, what their department
  # grants, the per-user overrides, and the effective set the server enforces.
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

  input CreateRoleInput {
    code: String!
    name: String!
    description: String
    dataScope: Scope!
    permissionCodes: [String!]!
  }

  input UpdateRoleInput {
    id: ID!
    name: String
    description: String
    dataScope: Scope
    permissionCodes: [String!]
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

  # ---------------------------------------------------------------- #
  # Jobs & Projects                                                  #
  # ---------------------------------------------------------------- #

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
    boardPosition: Float!
    isUrgentHourly: Boolean!
    isExtensionRequested: Boolean!
    isOverdue: Boolean!
    badges: [TaskStateBadge!]!
    approvedBy: User
    approvedAt: DateTime
    reviewedBy: User
    reviewedAt: DateTime
    plannedStageCount: Int
    progressLogs: [TaskProgressLog!]!
    stateTransitions: [TaskStateTransition!]!
    requests: [TaskRequest!]!
    journey: [TaskCompletionRequest!]!
    attachments: [Attachment!]!
    createdAt: DateTime!
    updatedAt: DateTime!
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
    scope: String!
    title: String!
    description: String
    declaredProgress: Int
    plannedStageCount: Int
    state: TicketStateCode!
    reviewedBy: User
    reviewComment: String
    reviewedAt: DateTime
    attachments: [Attachment!]!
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

  input ProjectFilter {
    departmentId: ID
    isActive: Boolean
    search: String
  }

  input TaskFilter {
    projectId: ID
    departmentId: ID
    assignedToId: ID
    state: TicketStateCode
    stateIn: [TicketStateCode!]
    completedAfter: DateTime
    taskType: TaskType
    priority: Priority
    isOverdue: Boolean
    isUrgentHourly: Boolean
    endDateBefore: DateTime
    endDateAfter: DateTime
    search: String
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
    scope: String!
    title: String!
    description: String
    declaredProgress: Int
    plannedStageCount: Int
    attachmentIds: [ID!]
  }

  input ReviewTaskCompletionRequestInput {
    requestId: ID!
    decision: ApprovalStatus!
    reviewComment: String
    attachmentIds: [ID!]
  }

  input CancelTaskInput {
    taskId: ID!
    reason: String!
  }

  # ---------------------------------------------------------------- #
  # Planning & Attendance                                            #
  # ---------------------------------------------------------------- #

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
    fileName: String!
    contentBase64: String!
  }

  type TaskImportRow {
    line: Int!
    values: JSON!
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

  # ---------------------------------------------------------------- #
  # Performance & Audit                                              #
  # ---------------------------------------------------------------- #

  type KpiPointRule {
    code: String!
    event: String!
    points: Int!
    description: String
    isActive: Boolean!
    sortOrder: Int!
  }

  type ViolationTicket {
    id: ID!
    code: String!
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

  # ---------------------------------------------------------------- #
  # Settings & IAM                                                   #
  # ---------------------------------------------------------------- #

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

  # Inbound bot configuration (openspec/changes/add-telegram-bot). Secrets are
  # always returned masked; the settings editor is the only surface that can
  # change them.
  type TelegramBotSettings {
    isEnabled: Boolean!
    botToken: String
    botTokenSet: Boolean!
    aiBaseUrl: String
    aiApiKey: String
    aiApiKeySet: Boolean!
    aiDefaultModel: String
    pushAlertsEnabled: Boolean!
    # The AI chat bot's own token and switch (split-telegram-bot-ai-and-menu).
    aiBotToken: String
    aiBotTokenSet: Boolean!
    aiBotEnabled: Boolean!
  }

  input SaveTelegramBotSettingsInput {
    isEnabled: Boolean
    botToken: String
    clearBotToken: Boolean
    aiBaseUrl: String
    aiApiKey: String
    clearAiApiKey: Boolean
    aiDefaultModel: String
    pushAlertsEnabled: Boolean
    aiBotToken: String
    clearAiBotToken: Boolean
    aiBotEnabled: Boolean
  }

  type TelegramLinkCode {
    code: String!
    expiresAt: DateTime!
  }

  type TelegramLink {
    id: ID!
    telegramUserId: String!
    telegramChatId: String!
    telegramUsername: String
    isActive: Boolean!
    lastSeenAt: DateTime
    createdAt: DateTime!
    userId: ID!
    userCode: String
    fullName: String
  }

  type TelegramAiModel {
    modelId: String!
    displayName: String
    fetchedAt: DateTime!
  }

  # One of the viewer's own Telegram accounts, linked through the browser
  # MTProto module (openspec/changes/add-telegram-multi-account-client).
  # sessionString and deviceFingerprint reconnect the account in the
  # viewer's own browser; both are returned only to the owning viewer.
  # webSlot is the stable slot the embedded Telegram Web client keeps the
  # account under (its ?account=N scheme).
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

  # One in-app inbox item for one recipient. The reader-language summary is
  # composed from the template and payload on the client.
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

  # The bug-report lifecycle: filed, claimed by a reviewer, resolved.
  enum BugReportState {
    OPEN
    IN_PROGRESS
    FIXED
  }

  # One stored file a report owns — its evidence, or a resolution's
  # after-fix image or video. The file itself streams through the files route.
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
    reporter: User!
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

  input CreateUserInput {
    userCode: String!
    fullName: String!
    email: String!
    password: String!
    departmentId: ID!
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
    autoForkingEnabled: Boolean = true
  }

  input UpdateDepartmentInput {
    id: ID!
    name: String
    parentId: ID
    managerId: ID
    autoForkingEnabled: Boolean
    isActive: Boolean
  }

  input UpdateRolePermissionsInput {
    roleId: ID!
    permissionCodes: [String!]!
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

  # ---------------------------------------------------------------- #
  # Audit Log (app 5)                                                #
  # ---------------------------------------------------------------- #

  type ModuleActivitySummary {
    moduleCode: String!
    moduleName: String!
    eventCount: Int!
    lastActivityAt: DateTime
  }

  input ModuleAuditFilter {
    moduleCode: String
    userId: ID
    action: String
    resourceType: String
    resourceId: String
    fromDate: DateTime
    toDate: DateTime
  }

  # ---------------------------------------------------------------- #
  # Shopify commerce (shoptify app)                                  #
  # ---------------------------------------------------------------- #

  enum ShoptifyStoreGroup {
    ORDERS
    CATALOG
    CUSTOMERS
    DISCOUNTS
    ANALYTICS
    FINANCE
    AUTOMATION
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

  type ShoptifyProductConnection {
    nodes: [ShoptifyProduct!]!
    pageInfo: OffsetPageInfo!
  }

  type ShoptifyCustomerConnection {
    nodes: [ShoptifyCustomer!]!
    pageInfo: OffsetPageInfo!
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


  type ShoptifyPayoutConnection {
    nodes: [ShoptifyPayout!]!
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
    conditions: JSON
    actions: JSON
    isActive: Boolean!
    createdAt: DateTime!
    updatedAt: DateTime!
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

  type ShoptifyOAuthBegin {
    redirectUrl: String!
  }

  type ShoptifyBulkFulfillResult {
    succeeded: [ShoptifyFulfillment!]!
    failed: [ShoptifyOperationError!]!
  }

  type ShoptifyOperationError {
    orderId: ID
    message: String!
  }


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

  type ShoptifyCollectionProductRef {
    id: String!
    title: String!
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

  type ShoptifyCollectionCondition {
    id: String!
    # productType | productTag | productVendor | productTitle | productStatus
    field: String!
    relation: String!
    values: [String!]!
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

  type ShoptifyPurchaseOrderTransfer {
    id: String!
    name: String!
    status: String!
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

  type ShoptifyGiftCardCustomer {
    id: String!
    displayName: String
    email: String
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

  input ShoptifyCollectionConditionInput {
    # productType | productTag | productVendor | productTitle | productStatus
    field: String!
    values: [String!]!
    relation: String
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

  input ShoptifyCollectionReorderInput {
    storeId: ID!
    id: ID!
    moves: [ShoptifyMoveInput!]!
  }

  input ShoptifyMoveInput {
    id: ID!
    newPosition: Int!
  }

  input ShoptifyCollectionProductsInput {
    storeId: ID!
    id: ID!
    productIds: [ID!]!
    mode: ShoptifyCollectionProductMode!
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

  # ---------------------------------------------------------------- #
  # Root types                                                       #
  # ---------------------------------------------------------------- #

  type Query {
    # Auth
    viewer: Viewer
    myPasskeys: [PasskeyInfo!]!
    mySsoIdentities: [SsoIdentityInfo!]!
    authMethods: AuthMethodsInfo!

    # Registries
    ticketStates: [TicketState!]!
    leaveCodes: [LeaveCodeInfo!]!

    # Jobs & Projects
    projects(
      filter: ProjectFilter
      orderBy: ProjectOrderBy
      offset: Int = 0
      limit: Int = 20
    ): ProjectConnection!
    project(id: ID!): Project
    tasks(
      filter: TaskFilter
      orderBy: TaskOrderBy
      offset: Int = 0
      limit: Int = 20
    ): TaskConnection!
    task(id: ID!): Task

    # Planning & Attendance
    matrixCalendar(input: MatrixCalendarInput!): MatrixCalendar!
    scheduledTasks(input: ScheduleInput!): [Task!]!
    attendanceRecords(
      filter: AttendanceFilter
      offset: Int = 0
      limit: Int = 20
    ): AttendanceRecordConnection!
    leaveRequests(
      filter: LeaveRequestFilter
      offset: Int = 0
      limit: Int = 20
    ): LeaveRequestConnection!
    leaveBalances(userId: ID): [LeaveBalance!]!
    overtimeRecords(offset: Int = 0, limit: Int = 20): OvertimeRecordConnection!

    # Performance & Audit
    personalKpiDashboard(input: KpiPeriodSelectionInput!): PersonalKpiDashboard!
    kpiScoreEvents(
      input: KpiPeriodSelectionInput!
      offset: Int = 0
      limit: Int = 20
    ): KpiScoreEventConnection!
    kpiPointRules: [KpiPointRule!]!
    kpiAuditLevel1Company(
      filter: KpiAuditFilter!
      offset: Int = 0
      limit: Int = 20
    ): KpiAuditLevel1Connection!
    kpiAuditLevel2Department(filter: KpiAuditFilter!): KpiAuditLevel2Connection!
    kpiAuditLevel3Employee(
      filter: KpiAuditFilter!
      orderBy: KpiAuditOrderBy
      offset: Int = 0
      limit: Int = 20
    ): KpiAuditLevel3Connection!
    violationTickets(filter: ViolationTicketFilter): [ViolationTicket!]!
    violationTicket(id: ID!): ViolationTicket

    # Settings & IAM
    users(filter: UserFilter, offset: Int = 0, limit: Int = 20): UserConnection!
    user(id: ID!): User
    departments: [Department!]!
    roles: [Role!]!
    permissions: [Permission!]!
    userPermissions(userId: ID!): UserPermissions!
    rbacDepartments: [RbacDepartment!]!
    rbacPeople(
      filter: UserFilter
      offset: Int = 0
      limit: Int = 20
    ): RbacPersonConnection!
    departmentPermissions(departmentId: ID!): DepartmentPermissions!
    systemAuditLogs(
      filter: AuditLogFilter
      offset: Int = 0
      limit: Int = 20
    ): SystemAuditLogConnection!
    appSettings(moduleCode: String): [AppSetting!]!
    telegramWebhookConfig: TelegramWebhookConfig!
    telegramBotSettings: TelegramBotSettings!
    telegramLinkCode: TelegramLinkCode!
    telegramLinks: [TelegramLink!]!
    telegramAiModels: [TelegramAiModel!]!
    telegramAccounts: [TelegramAccount!]!
    notifications(
      filter: NotificationFilter
      offset: Int = 0
      limit: Int = 20
    ): NotificationConnection!

    # Audit Log app
    auditLogs(
      filter: ModuleAuditFilter
      offset: Int = 0
      limit: Int = 20
    ): SystemAuditLogConnection!
    moduleActivity(filter: ModuleAuditFilter): [ModuleActivitySummary!]!

    # Shopify commerce
    shoptifyStores: [ShoptifyStore!]!
    shoptifyStoreHealth(storeId: ID!): ShoptifyStoreHealth!
    shoptifyOrders(
      filter: ShoptifyOrderFilter
      offset: Int = 0
      limit: Int = 20
    ): ShoptifyOrderConnection!
    shoptifyOrder(id: ID!): ShoptifyOrder
    # One live read of the order's admin detail (30s cache).
    shoptifyOrderDetail(orderId: ID!): ShoptifyOrderDetail!
    shoptifyProducts(
      filter: ShoptifyProductFilter
      offset: Int = 0
      limit: Int = 20
    ): ShoptifyProductConnection!
    # Live reads scoped to one store (the admin views).
    shoptifyStoreProducts(
      storeId: ID!
      filter: ShoptifyProductViewFilter
      first: Int = 25
      after: String
      sortKey: String
      reverse: Boolean
    ): ShoptifyProductSummaryConnection!
    shoptifyProduct(storeId: ID!, id: ID!): ShoptifyProductDetail
    shoptifyInventoryGrid(
      storeId: ID!
      locationId: ID!
      search: String
      lowStock: Boolean
      first: Int = 25
      after: String
    ): ShoptifyInventoryGridConnection!
    shoptifyProductImportStatus(
      storeId: ID!
      operationId: ID!
    ): ShoptifyProductImportStatus!
    shoptifyCustomers(
      filter: ShoptifyCustomerFilter
      offset: Int = 0
      limit: Int = 20
    ): ShoptifyCustomerConnection!
    shoptifyStoreCustomers(
      storeId: ID!
      filter: ShoptifyStoreCustomerFilter
      sortKey: ShoptifyCustomerSortKey = UPDATED_AT
      direction: String
      first: Int = 25
      after: String
    ): ShoptifyStoreCustomerConnection!
    shoptifyStoreCustomer(storeId: ID!, id: ID!): ShoptifyStoreCustomerDetail
    shoptifyStoreCustomerImportStatus(
      storeId: ID!
      operationId: ID!
    ): ShoptifyCustomerImportStatus!
    shoptifyCompany(storeId: ID!, id: ID!): ShoptifyCompany
    shoptifyPayouts(storeId: ID, offset: Int = 0, limit: Int = 20): ShoptifyPayoutConnection!
    shoptifyAutomationRules(storeId: ID): [ShoptifyAutomationRule!]!
    # Management surfaces — live reads, cursor-paginated by Shopify.
    shoptifyDraftOrders(
      storeId: ID!
      first: Int = 25
      after: String
      search: String
    ): ShoptifyDraftOrderConnection!
    shoptifyDraftOrder(storeId: ID!, id: ID!): ShoptifyDraftOrder
    shoptifyAbandonedCheckouts(
      storeId: ID!
      first: Int = 25
      after: String
      search: String
    ): ShoptifyAbandonedCheckoutConnection!
    shoptifyAbandonedCheckout(storeId: ID!, id: ID!): ShoptifyAbandonedCheckout
    shoptifyCollections(
      storeId: ID!
      first: Int = 25
      after: String
      search: String
    ): ShoptifyCollectionConnection!
    shoptifyCollection(storeId: ID!, id: ID!): ShoptifyCollection
    shoptifyLocations(storeId: ID!): [ShoptifyLocation!]!
    shoptifyVariantInventory(storeId: ID!, variantId: ID!): ShoptifyVariantInventory!
    shoptifyPurchaseOrders(
      storeId: ID!
      first: Int = 25
      after: String
      search: String
    ): ShoptifyPurchaseOrderConnection!
    shoptifyPurchaseOrder(storeId: ID!, id: ID!): ShoptifyPurchaseOrder
    shoptifyTransfers(
      storeId: ID!
      first: Int = 25
      after: String
    ): ShoptifyTransferConnection!
    shoptifyTransfer(storeId: ID!, id: ID!): ShoptifyTransfer
    shoptifyGiftCards(
      storeId: ID!
      first: Int = 25
      after: String
      search: String
    ): ShoptifyGiftCardConnection!
    shoptifyGiftCard(storeId: ID!, id: ID!): ShoptifyGiftCard
    shoptifySegments(
      storeId: ID!
      first: Int = 25
      after: String
    ): ShoptifySegmentConnection!
    shoptifySegmentMembers(
      storeId: ID!
      segmentId: ID!
      first: Int = 25
      after: String
    ): ShoptifySegmentMemberConnection!
    shoptifyCompanies(
      storeId: ID!
      first: Int = 25
      after: String
      search: String
    ): ShoptifyCompanyConnection!
    shoptifyDiscounts(
      storeId: ID!
      first: Int = 25
      after: String
      search: String
      view: ShoptifyDiscountView
      sortKey: ShoptifyDiscountSortKey
      direction: String
    ): ShoptifyDiscountConnection!
    shoptifyDiscount(storeId: ID!, id: ID!): ShoptifyDiscount
    shoptifyDiscountCodes(
      storeId: ID!
      discountId: ID!
      first: Int = 50
      after: String
      search: String
    ): ShoptifyDiscountCodeConnection!
    shoptifyDiscountCodeBulkStatus(
      storeId: ID!
      id: ID!
    ): ShoptifyDiscountCodeBulkCreation!
    shoptifyDiscountJobStatus(
      storeId: ID!
      id: ID!
    ): ShoptifyDiscountJobStatus!
    shoptifyCommerceAnalytics(
      filter: ShoptifyAnalyticsFilter!
    ): ShoptifyCommerceAnalytics!

    # In-app notification inbox — the calling viewer's own items only.
    inboxItems(
      unreadOnly: Boolean
      offset: Int = 0
      limit: Int = 20
    ): InboxItemConnection!
    unreadInboxCount: Int!

    # Bug reports — the calling viewer's own reports, and for reviewers
    # every report, newest first.
    myBugReports(
      filter: BugReportFilter
      offset: Int = 0
      limit: Int = 20
    ): BugReportConnection!
    bugReports(
      filter: BugReportFilter
      offset: Int = 0
      limit: Int = 20
    ): BugReportConnection!
    bugReport(id: ID!): BugReport!
  }

  type Mutation {
    # Auth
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
    verifyPasskeyRegistration(
      input: VerifyPasskeyRegistrationInput!
    ): PasskeyInfo!
    updatePasskey(input: UpdatePasskeyInput!): PasskeyInfo!
    deletePasskey(input: DeletePasskeyInput!): Boolean!
    passkeyAuthenticationOptions: PasskeyAuthenticationOptionsPayload!
    verifyPasskeyAuthentication(
      input: VerifyPasskeyAuthenticationInput!
    ): AuthPayload!
    ssoAuthorizationUrl(
      input: SsoAuthorizationUrlInput!
    ): SsoAuthorizationUrlPayload!
    completeSsoLogin(input: CompleteSsoLoginInput!): AuthPayload!
    unlinkSsoIdentity(input: UnlinkSsoIdentityInput!): Boolean!

    # Jobs & Projects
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
    submitTaskCompletionRequest(
      input: SubmitTaskCompletionRequestInput!
    ): TaskCompletionRequest!
    reviewTaskCompletionRequest(
      input: ReviewTaskCompletionRequestInput!
    ): TaskCompletionRequest!
    moveTaskBoardPosition(
      taskId: ID!
      beforeTaskId: ID
      afterTaskId: ID
    ): Task!

    # Planning & Attendance
    registerLeave(input: RegisterLeaveInput!): LeaveRequest!
    reviewLeave(input: ReviewLeaveInput!): LeaveRequest!
    assignPenaltyLeave(input: AssignPenaltyLeaveInput!): AttendanceRecord!
    recordOvertime(input: RecordOvertimeInput!): OvertimeRecord!
    reviewOvertime(input: ReviewOvertimeInput!): OvertimeRecord!

    # Performance & Audit
    createViolationTicket(input: CreateViolationTicketInput!): ViolationTicket!
    submitViolationTicket(id: ID!): ViolationTicket!
    confirmViolationTicket(id: ID!): ViolationTicket!
    rejectViolationTicket(id: ID!, reason: String!): ViolationTicket!
    updateTask(input: UpdateTaskInput!): Task!
    deleteTask(taskId: ID!): Boolean!
    duplicateTask(input: DuplicateTaskInput!): Task!
    previewTaskImport(file: ImportFileInput!): TaskImportPreview!
    commitTaskImport(file: ImportFileInput!): [Task!]!

    # Settings & IAM
    createUser(input: CreateUserInput!): User!
    updateUser(input: UpdateUserInput!): User!
    resetUserPassword(userId: ID!, newPassword: String!): Boolean!
    deactivateUser(userId: ID!): User!
    createDepartment(input: CreateDepartmentInput!): Department!
    updateDepartment(input: UpdateDepartmentInput!): Department!
    updateRolePermissions(input: UpdateRolePermissionsInput!): Role!
    createRole(input: CreateRoleInput!): Role!
    updateRole(input: UpdateRoleInput!): Role!
    deleteRole(id: ID!): Boolean!
    updateUserPermissions(input: UpdateUserPermissionsInput!): UserPermissions!
    updateDepartmentPermissions(
      input: UpdateDepartmentPermissionsInput!
    ): DepartmentPermissions!
    updateAppSetting(input: UpdateAppSettingInput!): AppSetting!
    updateTelegramWebhookConfig(
      input: UpdateTelegramWebhookConfigInput!
    ): TelegramWebhookConfig!
    saveTelegramBotSettings(
      input: SaveTelegramBotSettingsInput!
    ): TelegramBotSettings!
    refreshTelegramAiModels: [TelegramAiModel!]!
    revokeTelegramLink(linkId: ID!): Boolean!
    saveTelegramAccount(input: SaveTelegramAccountInput!): TelegramAccount!
    removeTelegramAccount(accountId: ID!): Boolean!

    # Audit Log app
    exportAuditLogs(
      filter: ModuleAuditFilter
      format: ExportFormat = XLSX
    ): ExportResult!

    # Shopify commerce
    shoptifyBeginOAuth(shopDomain: String!): ShoptifyOAuthBegin!
    shoptifyConnectStore(input: ShoptifyConnectStoreInput!): ShoptifyStore!
    shoptifyDeactivateStore(storeId: ID!): ShoptifyStore!
    shoptifyRestoreStore(storeId: ID!): ShoptifyStore!
    shoptifyDeleteStore(input: ShoptifyDeleteStoreInput!): ShoptifyStoreDeleteResult!
    shoptifyRefreshStore(storeId: ID!): ShoptifyStore!
    shoptifyRepairStoreWebhooks(storeId: ID!): ShoptifyWebhookRepairResult!
    shoptifyUpdateOrderFlags(input: ShoptifyOrderFlagsInput!): ShoptifyOrder!
    shoptifyBulkFulfill(input: ShoptifyBulkFulfillInput!): ShoptifyBulkFulfillResult!
    shoptifyUpdateVariant(input: ShoptifyInventoryUpdateInput!): ShoptifyVariant!
    shoptifySyncInventory(variantId: ID!): ShoptifyVariant!
    shoptifySetCustomerFlags(input: ShoptifyCustomerFlagInput!): ShoptifyCustomer!
    shoptifySetOrderExpenses(input: ShoptifyOrderExpensesInput!): ShoptifyOrder!
    shoptifyRecordPayout(input: ShoptifyPayoutInput!): ShoptifyPayout!
    shoptifySaveRule(input: ShoptifySaveRuleInput!): ShoptifyAutomationRule!
    shoptifyDeleteRule(ruleId: ID!): Boolean!
    shoptifyExportOrders(
      filter: ShoptifyOrderFilter
      format: ExportFormat = XLSX
    ): ExportResult!
    shoptifyExportProducts(
      filter: ShoptifyProductFilter
      format: ExportFormat = XLSX
    ): ExportResult!
    # Management-surface writes — Shopify-first, then cache invalidation, then audit.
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
    shoptifyCollectionUpdate(
      input: ShoptifyCollectionUpdateInput!
    ): ShoptifyCollection!
    shoptifyCollectionDelete(storeId: ID!, id: ID!): Boolean!
    shoptifyCollectionSetProducts(
      input: ShoptifyCollectionProductsInput!
    ): ShoptifyCollection!
    shoptifyCollectionDuplicate(
      storeId: ID!
      id: ID!
      newTitle: String
    ): ShoptifyCollection!
    shoptifyCollectionReorder(
      input: ShoptifyCollectionReorderInput!
    ): Boolean!
    shoptifyProductCreate(input: ShoptifyProductCreateInput!): ShoptifyProductDetail!
    shoptifyProductUpdate(input: ShoptifyProductUpdateInput!): ShoptifyProductDetail!
    shoptifyProductDelete(input: ShoptifyProductDeleteInput!): Boolean!
    shoptifyProductDuplicate(
      input: ShoptifyProductDuplicateInput!
    ): ShoptifyProductSummary!
    shoptifyProductImport(input: ShoptifyProductImportInput!): ShoptifyProductImportStart!
    shoptifyCatalogSync(storeId: ID!): ShoptifyCatalogSyncResult!
    shoptifyAdjustInventory(
      input: ShoptifyInventoryAdjustInput!
    ): ShoptifyVariantInventory!
    shoptifyInventorySet(input: ShoptifyInventorySetInput!): Boolean!
    shoptifyInventoryItemUpdate(input: ShoptifyInventoryItemInput!): Boolean!
    shoptifyTransferCreate(input: ShoptifyTransferCreateInput!): ShoptifyTransfer!
    shoptifyTransferSetItems(input: ShoptifyTransferItemsInput!): ShoptifyTransfer!
    shoptifyTransferEdit(input: ShoptifyTransferEditInput!): ShoptifyTransfer!
    shoptifyTransferReady(storeId: ID!, id: ID!): ShoptifyTransfer!
    # Creates the transfer's shipment and marks it in transit.
    shoptifyTransferShip(storeId: ID!, id: ID!): ShoptifyTransfer!
    shoptifyTransferCancel(storeId: ID!, id: ID!): ShoptifyTransfer!
    shoptifyTransferDuplicate(storeId: ID!, id: ID!): ShoptifyTransfer!
    shoptifyTransferDelete(storeId: ID!, id: ID!): Boolean!
    shoptifyTransferReceive(input: ShoptifyTransferReceiveInput!): ShoptifyTransfer!
    shoptifyGiftCardIssue(input: ShoptifyGiftCardIssueInput!): ShoptifyGiftCard!
    shoptifyGiftCardDeactivate(storeId: ID!, id: ID!): ShoptifyGiftCard!
    shoptifyGiftCardAdjust(input: ShoptifyGiftCardAdjustInput!): ShoptifyGiftCard!
    shoptifyGiftCardUpdate(input: ShoptifyGiftCardUpdateInput!): ShoptifyGiftCard!
    shoptifyStoreCustomerCreate(
      input: ShoptifyCustomerCreateInput!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerUpdate(
      input: ShoptifyCustomerUpdateInput!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerDelete(storeId: ID!, id: ID!): Boolean!
    shoptifyStoreCustomerAddressCreate(
      input: ShoptifyCustomerAddressInput!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerAddressUpdate(
      input: ShoptifyCustomerAddressInput!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerAddressDelete(
      storeId: ID!
      customerId: ID!
      addressId: ID!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerAddressDefault(
      storeId: ID!
      customerId: ID!
      addressId: ID!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerConsent(
      input: ShoptifyCustomerConsentInput!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerTax(
      input: ShoptifyCustomerTaxInput!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerStoreCredit(
      input: ShoptifyCustomerStoreCreditInput!
    ): ShoptifyStoreCustomerDetail!
    shoptifyStoreCustomerMerge(input: ShoptifyCustomerMergeInput!): ID!
    shoptifyStoreCustomerInvite(
      storeId: ID!
      customerId: ID!
      email: String
    ): Boolean!
    shoptifyStoreCustomerActivationUrl(storeId: ID!, customerId: ID!): String!
    shoptifyStoreCustomerErasure(
      storeId: ID!
      customerId: ID!
      cancel: Boolean
    ): Boolean!
    shoptifyStoreCustomerBulk(
      input: ShoptifyCustomerBulkInput!
    ): [ShoptifyCustomerBulkResult!]!
    shoptifyStoreCustomerImport(
      input: ShoptifyCustomerImportInput!
    ): ShoptifyCustomerImportStart!
    shoptifyExportCustomers(input: ShoptifyCustomerExportInput!): ExportResult!
    shoptifySegmentDuplicate(storeId: ID!, id: ID!): ShoptifySegment!
    shoptifyCompanyDelete(storeId: ID!, id: ID!): Boolean!
    shoptifyCompanyLocationCreate(
      input: ShoptifyCompanyLocationInput!
    ): ShoptifyCompany!
    shoptifyCompanyLocationUpdate(
      input: ShoptifyCompanyLocationInput!
    ): ShoptifyCompany!
    shoptifyCompanyLocationDelete(
      storeId: ID!
      companyId: ID!
      locationId: ID!
    ): ShoptifyCompany!
    shoptifyCompanyContactCreate(
      input: ShoptifyCompanyContactInput!
    ): ShoptifyCompany!
    shoptifyCompanyContactUpdate(
      input: ShoptifyCompanyContactInput!
    ): ShoptifyCompany!
    shoptifyCompanyContactDelete(
      storeId: ID!
      companyId: ID!
      contactId: ID!
    ): ShoptifyCompany!
    shoptifySegmentCreate(input: ShoptifySegmentInput!): ShoptifySegment!
    shoptifySegmentUpdate(input: ShoptifySegmentUpdateInput!): ShoptifySegment!
    shoptifySegmentDelete(storeId: ID!, id: ID!): Boolean!
    shoptifyCompanyCreate(input: ShoptifyCompanyInput!): ShoptifyCompany!
    shoptifyCompanyUpdate(input: ShoptifyCompanyUpdateInput!): ShoptifyCompany!
    shoptifyDiscountCreate(input: ShoptifyDiscountInput!): ShoptifyDiscount!
    shoptifyDiscountUpdate(input: ShoptifyDiscountUpdateInput!): ShoptifyDiscount!
    shoptifyDiscountActivate(
      input: ShoptifyDiscountStateInput!
    ): ShoptifyDiscount!
    shoptifyDiscountDeactivate(
      input: ShoptifyDiscountStateInput!
    ): ShoptifyDiscount!
    shoptifyDiscountDelete(input: ShoptifyDiscountStateInput!): Boolean!
    shoptifyDiscountDuplicate(storeId: ID!, id: ID!): ShoptifyDiscount!
    shoptifyDiscountBulk(
      input: ShoptifyDiscountBulkInput!
    ): ShoptifyDiscountBulkPayload!
    shoptifyDiscountTags(
      input: ShoptifyDiscountTagsInput!
    ): ShoptifyDiscountBulkPayload!
    shoptifyDiscountCodeAdd(
      input: ShoptifyDiscountCodeAddInput!
    ): ShoptifyDiscountCodeBulkStart!
    shoptifyDiscountCodeDelete(
      input: ShoptifyDiscountCodeDeleteInput!
    ): Boolean!
    shoptifyExportDiscounts(
      input: ShoptifyDiscountExportInput!
    ): ExportResult!
    shoptifyBackfillRecentOrders(
      input: ShoptifyBackfillInput!
    ): ShoptifyBackfillResult!

    # Print / export
    printTaskSlip(taskId: ID!): ExportResult!
    exportTasks(filter: TaskFilter, format: ExportFormat = XLSX): ExportResult!
    printLeaveRequest(leaveRequestId: ID!): ExportResult!
    printAttendanceCalendar(input: MatrixCalendarInput!): ExportResult!
    printViolationTicket(id: ID!): ExportResult!

    # In-app notification inbox — every operation acts on the calling
    # viewer's own items.
    markInboxItemRead(id: ID!): InboxItem!
    markAllInboxItemsRead: Int!

    # Bug reports — filing is open to every authenticated role; the review
    # operations (claim, resolve, and the all-reports read) are reserved to
    # the technical roles, enforced on the server.
    fileBugReport(input: FileBugReportInput!): BugReport!
    claimBugReport(id: ID!): BugReport!
    resolveBugReport(id: ID!, input: ResolveBugReportInput!): BugReport!
    exportAttendance(
      filter: AttendanceFilter
      format: ExportFormat = XLSX
    ): ExportResult!
    printKpiReport(input: KpiPeriodSelectionInput!): ExportResult!
    exportAuditWorkbook(filter: KpiAuditFilter!): ExportResult!
    exportSchedule(input: ScheduleInput!, format: ExportFormat = XLSX): ExportResult!
    taskImportTemplate(format: ExportFormat = XLSX): ExportResult!
  }
`;
