/**
 * Two-layer authorization.
 *
 * Layer 1 gates app access and Layer 2 gates the individual operation. Both are
 * enforced on the server for every protected query and mutation — never only in
 * the client.
 *
 * Layer 2 is decided by the permission matrix: every operation names the
 * permission code it requires, and a caller whose *effective permission set*
 * (their roles' granted codes, plus per-user grants, minus per-user denies)
 * lacks that code is denied with `FORBIDDEN`. The matrix is data — a change in
 * Settings takes effect without a deployment — so the role lists below remain
 * only as the documented default grants and the scope-map keys.
 *
 * Each operation still declares the roles that may invoke it and the data scope
 * each of those roles resolves to: capabilities come from the matrix, reach
 * stays role-derived.
 */

import { ROLE_CODES, type RoleCode } from "../db/enums";
import { defaultPermissionsFor } from "../db/permission-matrix";
import type { ViewerContext } from "./context";
import { errors } from "./errors";

export const SCOPES = [
	"ALL",
	"COMPANY_WIDE",
	"DEPARTMENT_ONLY",
	"PERSONAL",
] as const;
export type DataScope = (typeof SCOPES)[number];

const SCOPE_RANK: Record<DataScope, number> = {
	PERSONAL: 0,
	DEPARTMENT_ONLY: 1,
	COMPANY_WIDE: 2,
	ALL: 3,
};

const ALL_ROLES: readonly RoleCode[] = [
	"SUPER_ADMIN",
	"TECH_LEAD",
	"HR_MANAGER",
	"DEPT_HEAD",
	"EMPLOYEE",
];

const APPROVERS: readonly RoleCode[] = [
	"SUPER_ADMIN",
	"TECH_LEAD",
	"HR_MANAGER",
	"DEPT_HEAD",
];

const TECHNICAL: readonly RoleCode[] = ["SUPER_ADMIN", "TECH_LEAD"];

const ACCOUNT_MANAGERS: readonly RoleCode[] = ["SUPER_ADMIN", "HR_MANAGER"];

/**
 * Roles that may file a violation ticket, and the higher roles that must
 * confirm one before it passes. A `DEPT_HEAD`'s ticket is confirmed by either
 * higher role, an `HR_MANAGER`'s only by `SUPER_ADMIN`.
 */
const VIOLATION_FILING_ROLES: readonly RoleCode[] = [
	"DEPT_HEAD",
	"HR_MANAGER",
	"SUPER_ADMIN",
];
const VIOLATION_APPROVING_ROLES: readonly RoleCode[] = [
	"HR_MANAGER",
	"SUPER_ADMIN",
];

/**
 * Per-operation policy.
 *
 * `roles`/`scope` keep the documented defaults: the roles a seeded matrix
 * grants the operation to, and the data scope each of those roles resolves to.
 * `permission` is the enforced capability — the one catalog code the operation
 * requires — or `null` for the operations carved out below, which stay
 * role-gated and session-scoped.
 */
export interface OperationPolicy {
	readonly roles: readonly RoleCode[];
	readonly scope: Partial<Record<RoleCode, DataScope>>;
	readonly permission: string | null;
}

/**
 * Operations that carry no permission code by contract.
 *
 * The self-service operations act only on the caller's own account or own
 * records, and the registries are shared reference data every authenticated
 * role reads. None of them gate a capability, so they keep their role-list
 * gate and carry no matrix code. (The public auth operations — login, the
 * password and email-change flows, `viewer` — sit outside the policy table
 * entirely: they are reachable without a session.)
 */
export const CARVE_OUT_OPERATIONS = new Set<string>([
	// The caller's own records.
	"telegramLinkCode",
	"telegramAccounts",
	"saveTelegramAccount",
	"removeTelegramAccount",
	// The caller's own security factors (add-account-2fa-passkey-sso).
	"setupTotp",
	"verifyTotpSetup",
	"disableTotp",
	"myPasskeys",
	"passkeyRegistrationOptions",
	"verifyPasskeyRegistration",
	"updatePasskey",
	"deletePasskey",
	"mySsoIdentities",
	"unlinkSsoIdentity",
	"inboxItems",
	"unreadInboxCount",
	"markInboxItemRead",
	"markAllInboxItemsRead",
	"myBugReports",
	// Shared reference reads.
	"ticketStates",
	"leaveCodes",
	"user",
]);

/** Scope lookup shared by the app-level read operations. */
const APP_SCOPE: Partial<Record<RoleCode, DataScope>> = {
	SUPER_ADMIN: "ALL",
	TECH_LEAD: "ALL",
	HR_MANAGER: "COMPANY_WIDE",
	DEPT_HEAD: "DEPARTMENT_ONLY",
	EMPLOYEE: "PERSONAL",
};

const TECHNICAL_SCOPE: Partial<Record<RoleCode, DataScope>> = {
	SUPER_ADMIN: "ALL",
	TECH_LEAD: "ALL",
};

const PERSONAL_SCOPE: Partial<Record<RoleCode, DataScope>> = {
	SUPER_ADMIN: "PERSONAL",
	TECH_LEAD: "PERSONAL",
	HR_MANAGER: "PERSONAL",
	DEPT_HEAD: "PERSONAL",
	EMPLOYEE: "PERSONAL",
};

export const OPERATIONS = {
	// Registries — every authenticated role, shared reference data.
	ticketStates: { roles: ALL_ROLES, scope: APP_SCOPE, permission: null },
	leaveCodes: { roles: ALL_ROLES, scope: APP_SCOPE, permission: null },

	// Jobs
	projects: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.project.view",
	},
	project: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.project.view",
	},
	tasks: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.view",
	},
	task: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.view",
	},
	createTask: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.create",
	},
	acceptTask: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.accept_report",
	},
	logTaskProgress: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.accept_report",
	},
	submitTaskReport: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.accept_report",
	},
	approveTask: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.approve_return",
	},
	returnTask: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.approve_return",
	},
	cancelTask: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.cancel",
	},
	requestExtension: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.request_extension",
	},
	explainLateSubmission: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.request_extension",
	},
	reviewTaskRequest: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.approve_return",
	},
	submitTaskCompletionRequest: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.accept_report",
	},
	reviewTaskCompletionRequest: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.approve_return",
	},
	moveTaskBoardPosition: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.reschedule",
	},

	// Planning
	matrixCalendar: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.calendar.view",
	},
	scheduledTasks: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.calendar.view",
	},
	updateTask: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.manage",
	},
	deleteTask: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.manage",
	},
	duplicateTask: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.manage",
	},
	previewTaskImport: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.manage",
	},
	commitTaskImport: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.manage",
	},
	attendanceRecords: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.calendar.view",
	},
	leaveRequests: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.calendar.view",
	},
	leaveBalances: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.calendar.view",
	},
	overtimeRecords: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.calendar.view",
	},
	registerLeave: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.leave.register",
	},
	reviewLeave: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "planning.leave.approve",
	},
	assignPenaltyLeave: {
		roles: ACCOUNT_MANAGERS,
		scope: APP_SCOPE,
		permission: "planning.leave.assign_penalty",
	},
	recordOvertime: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "planning.leave.approve",
	},
	reviewOvertime: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "planning.leave.approve",
	},

	// Performance
	personalKpiDashboard: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: "performance.kpi.view_personal",
	},
	kpiScoreEvents: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "performance.kpi.view_personal",
	},
	kpiPointRules: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "performance.kpi.view_personal",
	},
	// Violation tickets: the three manager roles file them; only HR and Super
	// Admin may confirm or reject; a Department Head stays confined to their
	// own department (APP_SCOPE), the company-wide roles to everything.
	violationTickets: {
		roles: VIOLATION_FILING_ROLES,
		scope: APP_SCOPE,
		permission: "performance.violation.create",
	},
	violationTicket: {
		roles: VIOLATION_FILING_ROLES,
		scope: APP_SCOPE,
		permission: "performance.violation.create",
	},
	createViolationTicket: {
		roles: VIOLATION_FILING_ROLES,
		scope: APP_SCOPE,
		permission: "performance.violation.create",
	},
	submitViolationTicket: {
		roles: VIOLATION_FILING_ROLES,
		scope: APP_SCOPE,
		permission: "performance.violation.create",
	},
	confirmViolationTicket: {
		roles: VIOLATION_APPROVING_ROLES,
		scope: APP_SCOPE,
		permission: "performance.violation.approve",
	},
	rejectViolationTicket: {
		roles: VIOLATION_APPROVING_ROLES,
		scope: APP_SCOPE,
		permission: "performance.violation.approve",
	},
	printViolationTicket: {
		roles: VIOLATION_FILING_ROLES,
		scope: APP_SCOPE,
		permission: "performance.print_export",
	},
	kpiAuditLevel1Company: {
		roles: ["SUPER_ADMIN", "TECH_LEAD", "HR_MANAGER"],
		scope: APP_SCOPE,
		permission: "performance.audit.level1_2_view",
	},
	kpiAuditLevel2Department: {
		roles: ["SUPER_ADMIN", "TECH_LEAD", "HR_MANAGER"],
		scope: APP_SCOPE,
		permission: "performance.audit.level1_2_view",
	},
	kpiAuditLevel3Employee: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "performance.audit.level3_view",
	},

	// Settings & IAM
	users: {
		roles: ["SUPER_ADMIN", "TECH_LEAD", "HR_MANAGER"],
		scope: APP_SCOPE,
		permission: "settings.users.manage",
	},
	user: { roles: ALL_ROLES, scope: APP_SCOPE, permission: null },
	departments: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "settings.department.view",
	},
	roles: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	permissions: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	createUser: {
		roles: ACCOUNT_MANAGERS,
		scope: APP_SCOPE,
		permission: "settings.users.manage",
	},
	updateUser: {
		roles: ACCOUNT_MANAGERS,
		scope: APP_SCOPE,
		permission: "settings.users.manage",
	},
	resetUserPassword: {
		roles: ACCOUNT_MANAGERS,
		scope: APP_SCOPE,
		permission: "settings.users.manage",
	},
	deactivateUser: {
		roles: ACCOUNT_MANAGERS,
		scope: APP_SCOPE,
		permission: "settings.users.manage",
	},
	createDepartment: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.org.manage",
	},
	updateDepartment: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.org.manage",
	},
	updateRolePermissions: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	createRole: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	updateRole: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	deleteRole: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	updateUserPermissions: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	userPermissions: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	rbacDepartments: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	rbacPeople: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	departmentPermissions: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	updateDepartmentPermissions: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.rbac.manage",
	},
	systemAuditLogs: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "auditlog.view",
	},
	appSettings: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.org.manage",
	},
	updateAppSetting: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.org.manage",
	},
	telegramWebhookConfig: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.webhook.manage",
	},
	updateTelegramWebhookConfig: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.webhook.manage",
	},
	// The inbound bot mirrors the webhook's gate: technical roles only. The
	// typed-graphql authorization tests enumerate every operation, so these
	// entries keep the new surface covered by the same checks.
	telegramBotSettings: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.telegram.manage",
	},
	telegramAiModels: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.telegram.manage",
	},
	saveTelegramBotSettings: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.telegram.manage",
	},
	refreshTelegramAiModels: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.telegram.manage",
	},
	// The link-code generator is the *sign-in path* for the bot, so it is
	// available to every authenticated role (a user links their own account),
	// while link management itself stays technical.
	telegramLinkCode: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	telegramLinks: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.telegram.manage",
	},
	// The viewer's own Telegram accounts: every authenticated role, strictly
	// personal scope — the session material belongs to the linking viewer.
	telegramAccounts: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	saveTelegramAccount: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	removeTelegramAccount: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	// The viewer's own security factors (add-account-2fa-passkey-sso):
	// every authenticated role, strictly personal scope — enrollment,
	// passkeys, and linked identities belong to the account holder alone.
	// (The public completions — completeTotpLogin, passkey authentication,
	// SSO — sit outside the policy table like login itself.)
	setupTotp: { roles: ALL_ROLES, scope: PERSONAL_SCOPE, permission: null },
	verifyTotpSetup: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	disableTotp: { roles: ALL_ROLES, scope: PERSONAL_SCOPE, permission: null },
	myPasskeys: { roles: ALL_ROLES, scope: PERSONAL_SCOPE, permission: null },
	passkeyRegistrationOptions: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	verifyPasskeyRegistration: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	updatePasskey: { roles: ALL_ROLES, scope: PERSONAL_SCOPE, permission: null },
	deletePasskey: { roles: ALL_ROLES, scope: PERSONAL_SCOPE, permission: null },
	mySsoIdentities: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	unlinkSsoIdentity: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	revokeTelegramLink: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "settings.telegram.manage",
	},
	notifications: {
		roles: ["SUPER_ADMIN", "TECH_LEAD", "HR_MANAGER"],
		scope: APP_SCOPE,
		permission: "settings.notifications.manage",
	},

	// In-app notification inbox — every authenticated role, strictly the
	// caller's own items: an inbox holds no other viewer's data to scope, and
	// every operation below filters by the session's own user id.
	inboxItems: { roles: ALL_ROLES, scope: PERSONAL_SCOPE, permission: null },
	unreadInboxCount: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	markInboxItemRead: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},
	markAllInboxItemsRead: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: null,
	},

	// Bug reports — every authenticated role files a report of its own;
	// review (reading every report, claiming, resolving) is reserved to the
	// technical roles. The detail read mixes both: a reviewer reads any
	// report, a reporter only their own, so the domain narrows the read and a
	// report outside the caller's scope answers like one that does not exist.
	fileBugReport: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: "bug-reports.report.create",
	},
	myBugReports: { roles: ALL_ROLES, scope: PERSONAL_SCOPE, permission: null },
	bugReports: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "bug-reports.review.read",
	},
	bugReport: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "bug-reports.report.create",
	},
	claimBugReport: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "bug-reports.review.claim",
	},
	resolveBugReport: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "bug-reports.review.resolve",
	},

	// Audit Log
	auditLogs: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "auditlog.view",
	},
	moduleActivity: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "auditlog.module.view",
	},
	exportAuditLogs: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "auditlog.export",
	},

	// Shopify commerce — store operations touch credentials and money, so the
	// seeded matrix grants the technical roles; the matrix is data, so this
	// list widens through Settings without a code change.
	shoptifyStores: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyStoreHealth: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyRefreshStore: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyRepairStoreWebhooks: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyOrders: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.view",
	},
	shoptifyOrder: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.view",
	},
	shoptifyProducts: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCustomers: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyPayouts: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.finance.manage",
	},
	shoptifyAutomationRules: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.automation.manage",
	},
	shoptifyBeginOAuth: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyConnectStore: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyDeactivateStore: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyRestoreStore: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyDeleteStore: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.store.manage",
	},
	shoptifyUpdateOrderFlags: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyBulkFulfill: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.fulfillment.create",
	},
	shoptifyUpdateVariant: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifySyncInventory: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifySetCustomerFlags: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifySetOrderExpenses: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.finance.manage",
	},
	shoptifyRecordPayout: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.finance.manage",
	},
	shoptifySaveRule: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.automation.manage",
	},
	shoptifyDeleteRule: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.automation.manage",
	},
	shoptifyExportOrders: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.export",
	},
	shoptifyExportProducts: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.export",
	},

	// Commerce management surfaces. Reads and writes share the domain's
	// permission: the surface is a workspace, so seeing it and acting in it are
	// the same grant.
	shoptifyDraftOrders: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.view",
	},
	shoptifyDraftOrder: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.view",
	},
	shoptifyAbandonedCheckouts: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.view",
	},
	shoptifyAbandonedCheckout: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.view",
	},
	shoptifyDraftCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyDraftUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyDraftComplete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyDraftDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyOrderDetail: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.view",
	},
	shoptifyDraftCalculate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.view",
	},
	shoptifyDraftInvoiceSend: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyDraftMarkPaid: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyDraftDuplicate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyCheckoutToDraft: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyOrderArchive: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyOrderUnarchive: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyOrderMarkPaid: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyOrderCancel: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyOrderHold: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyOrderRelease: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.order.manage",
	},
	shoptifyOrderFulfill: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.fulfillment.create",
	},
	shoptifyCollections: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCollection: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyLocations: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyVariantInventory: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyPurchaseOrders: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyPurchaseOrder: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransfers: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransfer: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyGiftCards: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyGiftCard: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyProductCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyProductUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyProductDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCollectionCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCollectionUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCollectionDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCollectionSetProducts: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyAdjustInventory: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferSetItems: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferEdit: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferReady: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferCancel: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyGiftCardIssue: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyGiftCardDeactivate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyGiftCardAdjust: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},

	shoptifyStoreProducts: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyProduct: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyInventoryGrid: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyProductImportStatus: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyProductDuplicate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyProductImport: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCatalogSync: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCollectionDuplicate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyCollectionReorder: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyInventorySet: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyInventoryItemUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferDuplicate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferReceive: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyTransferShip: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifyGiftCardUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.catalog.manage",
	},
	shoptifySegments: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifySegmentMembers: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanies: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifySegmentCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifySegmentUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifySegmentDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomers: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomer: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompany: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerAddressCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerAddressUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerAddressDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerAddressDefault: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerConsent: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerTax: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerStoreCredit: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerMerge: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerInvite: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerActivationUrl: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerErasure: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerBulk: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerImport: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyStoreCustomerImportStatus: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyExportCustomers: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifySegmentDuplicate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyLocationCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyLocationUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyLocationDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyContactCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyContactUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyCompanyContactDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.customer.manage",
	},
	shoptifyDiscounts: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscount: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountCreate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountUpdate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountActivate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountDeactivate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountCodes: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountCodeBulkStatus: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountJobStatus: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountDuplicate: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountBulk: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountTags: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountCodeAdd: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyDiscountCodeDelete: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyExportDiscounts: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.discount.manage",
	},
	shoptifyCommerceAnalytics: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.analytics.view",
	},
	shoptifyBackfillRecentOrders: {
		roles: TECHNICAL,
		scope: TECHNICAL_SCOPE,
		permission: "shoptify.analytics.view",
	},

	// Print / export
	printTaskSlip: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.print_export",
	},
	exportTasks: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "jobs.ticket.print_export",
	},
	exportSchedule: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.print_export",
	},
	taskImportTemplate: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "jobs.ticket.manage",
	},
	printLeaveRequest: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.print_export",
	},
	printAttendanceCalendar: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.print_export",
	},
	exportAttendance: {
		roles: ALL_ROLES,
		scope: APP_SCOPE,
		permission: "planning.print_export",
	},
	printKpiReport: {
		roles: ALL_ROLES,
		scope: PERSONAL_SCOPE,
		permission: "performance.print_export",
	},
	exportAuditWorkbook: {
		roles: APPROVERS,
		scope: APP_SCOPE,
		permission: "performance.audit.level3_view",
	},
} as const satisfies Record<string, OperationPolicy>;

export type OperationName = keyof typeof OPERATIONS;

export function operationPolicy(operation: OperationName): OperationPolicy {
	return OPERATIONS[operation];
}

/**
 * Whether some operation gated by `code` documents department reach. The
 * department grant surface refuses administrative codes without one, so a
 * department can never be handed a capability whose only documented reach
 * is company-wide (2026-12 audit N10).
 */
export function permissionAllowsDepartmentScope(code: string): boolean {
	return Object.values(OPERATIONS).some(
		(policy) =>
			policy.permission === code &&
			Object.values(policy.scope).includes("DEPARTMENT_ONLY"),
	);
}

/** Require an authenticated viewer. */
export function requireViewer(
	ctx: ViewerContext,
): NonNullable<ViewerContext["viewer"]> {
	if (!ctx.viewer) {
		throw errors.unauthenticated();
	}
	return ctx.viewer;
}

/** Broader of two scopes, or the only one present. */
function broader(current: DataScope | null, candidate: DataScope): DataScope {
	if (current === null || SCOPE_RANK[candidate] > SCOPE_RANK[current]) {
		return candidate;
	}
	return current;
}

/** The broadest scope any role in the map resolves to. */
function broadestScope(
	scope: Partial<Record<RoleCode, DataScope>>,
): DataScope | null {
	let best: DataScope | null = null;
	for (const value of Object.values(scope)) {
		if (value) best = broader(best, value);
	}
	return best;
}

/**
 * The scope one held role contributes for an operation.
 *
 * A system role resolves through the operation's scope map — or, when the
 * matrix grants it outside that map, through the operation's default
 * privileged scope, so the grant can act. A custom role resolves through its
 * own selected scope, narrowest (`PERSONAL`) when none is selected.
 */
function scopeFor(
	viewer: NonNullable<ViewerContext["viewer"]>,
	roleCode: string,
	policy: OperationPolicy,
	customScope: DataScope | null,
): DataScope | null {
	const documented = policy.scope[roleCode as RoleCode];
	if (documented) return documented;
	if (ROLE_CODES.includes(roleCode as RoleCode)) {
		return broadestScope(policy.scope) ?? "PERSONAL";
	}
	return customScope ?? "PERSONAL";
}

/**
 * Resolve the data scope an operation runs in for this viewer.
 *
 * Capability comes from the matrix; reach stays role-derived:
 * - among the viewer's roles, the broadest scope of those whose grants carry
 *   the operation's code — a system role resolves through the operation's
 *   own scope map (or the operation's default privileged scope when the
 *   matrix grants it outside that map), a custom role through its own
 *   selected scope, narrowest by default,
 * - otherwise — the capability arrived as a per-user override or through the
 *   department layer — a department grant acts at `DEPARTMENT_ONLY` when the
 *   operation documents that reach, and a personal override keeps the
 *   operation's default privileged scope, so the grant can act,
 * - the carve-out operations and viewers built without the matrix fall back
 *   to the documented role lists.
 */
export function resolveScope(
	ctx: ViewerContext,
	operation: OperationName,
): DataScope {
	const viewer = requireViewer(ctx);
	const policy = operationPolicy(operation);
	const grants = viewer.roleGrants;

	if (grants && policy.permission !== null) {
		let best: DataScope | null = null;
		for (const roleCode of viewer.roleCodes) {
			const roleGrant = grants.get(roleCode);
			if (!roleGrant?.codes.has(policy.permission)) continue;
			const scope = scopeFor(viewer, roleCode, policy, roleGrant.dataScope);
			if (scope) best = broader(best, scope);
		}
		if (best) return best;
		// No held role carries the code: it arrived through the department
		// layer or a personal override. A capability supplied only by the
		// department layer acts at department reach — never broader — even
		// when the operation documents no department scope (2026-12 audit
		// N10). A personal grant outranks the department layer and keeps the
		// operation's default reach, so the grant can act.
		if (
			viewer.departmentGrants?.has(policy.permission) &&
			!viewer.personalGrants?.has(policy.permission)
		) {
			return "DEPARTMENT_ONLY";
		}
		return broadestScope(policy.scope) ?? "PERSONAL";
	}

	const matchedRole = viewer.roleCodes.find((role) =>
		policy.roles.includes(role as RoleCode),
	);
	return (
		(matchedRole ? policy.scope[matchedRole as RoleCode] : null) ??
		broadestScope(policy.scope) ??
		"PERSONAL"
	);
}

/** The viewer's effective permission codes, or the documented defaults. */
export function viewerPermissions(ctx: ViewerContext): ReadonlySet<string> {
	const viewer = requireViewer(ctx);
	return (
		viewer.permissions ??
		defaultPermissionsFor(viewer.roleCodes as readonly RoleCode[])
	);
}

/** True when the viewer's effective set holds the code. */
export function hasPermission(ctx: ViewerContext, permission: string): boolean {
	return viewerPermissions(ctx).has(permission);
}

/**
 * Enforce Layer 1 + Layer 2 access for an operation and return the caller's
 * effective data scope.
 */
export function authorize(
	ctx: ViewerContext,
	operation: OperationName,
): DataScope {
	const viewer = requireViewer(ctx);
	const policy = operationPolicy(operation);

	if (policy.permission !== null) {
		if (!viewerPermissions(ctx).has(policy.permission)) {
			throw errors.forbidden(
				`You do not have permission to perform ${operation}.`,
				{
					requiredPermission: policy.permission,
				},
			);
		}
		return resolveScope(ctx, operation);
	}

	// Carved-out operations keep the documented role-list gate.
	const matchedRole = viewer.roleCodes.find((role) =>
		policy.roles.includes(role as RoleCode),
	);
	if (!matchedRole) {
		throw errors.forbidden(
			`You do not have permission to perform ${operation}.`,
			{
				requiredRoles: policy.roles,
			},
		);
	}

	return resolveScope(ctx, operation);
}

/** All roles the viewer holds, in privilege order. */
export function viewerRoles(ctx: ViewerContext): readonly RoleCode[] {
	return requireViewer(ctx).roleCodes as readonly RoleCode[];
}

/**
 * True when a resolved viewer holds any of the given roles, without needing a
 * full request context — used by raw HTTP routes that resolve the session
 * themselves.
 */
export function hasViewerRole(
	viewer: Pick<NonNullable<ViewerContext["viewer"]>, "roleCodes">,
	...roles: RoleCode[]
): boolean {
	const held = viewer?.roleCodes ?? [];
	return roles.some((role) => held.includes(role));
}

/** True when the viewer holds any of the given roles. */
export function hasRole(ctx: ViewerContext, ...roles: RoleCode[]): boolean {
	return hasViewerRole(requireViewer(ctx), ...roles);
}

/**
 * Resolve the department an operation must be scoped to, or `null` for
 * unrestricted scopes. Throws when a department-scoped caller has no department.
 */
export function scopedDepartmentId(
	ctx: ViewerContext,
	scope: DataScope,
): string | null {
	if (scope === "ALL" || scope === "COMPANY_WIDE") return null;
	if (scope === "PERSONAL") return null;
	const viewer = requireViewer(ctx);
	if (!viewer.departmentId) {
		throw errors.forbidden(
			"Your account has no department, so department-scoped data is unavailable.",
		);
	}
	return viewer.departmentId;
}

/** Scope a user-id filter for PERSONAL callers. */
export function scopedUserId(
	ctx: ViewerContext,
	scope: DataScope,
): string | null {
	if (scope !== "PERSONAL") return null;
	return requireViewer(ctx).id;
}
