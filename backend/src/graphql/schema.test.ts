/**
 * Contract conformance for the GraphQL schema.
 *
 * The SDL is the API surface clients depend on, so this test asserts that every
 * documented operation and enum token is present and unchanged. It is the
 * automated half of "run the API contract checks".
 */

import { describe, expect, test } from "bun:test";
import {
	buildSchema,
	GraphQLEnumType,
	type GraphQLField,
	GraphQLObjectType,
	validateSchema,
} from "graphql";
import { typeDefs } from "./schema";

const schema = buildSchema(typeDefs);

const DOCUMENTED_QUERIES = [
	"viewer",
	"myPasskeys",
	"mySsoIdentities",
	"authMethods",
	"ticketStates",
	"leaveCodes",
	"projects",
	"project",
	"tasks",
	"task",
	"matrixCalendar",
	"scheduledTasks",
	"attendanceRecords",
	"leaveRequests",
	"leaveBalances",
	"overtimeRecords",
	"personalKpiDashboard",
	"kpiScoreEvents",
	"kpiPointRules",
	"kpiAuditLevel1Company",
	"kpiAuditLevel2Department",
	"kpiAuditLevel3Employee",
	"violationTickets",
	"violationTicket",
	"users",
	"user",
	"departments",
	"roles",
	"permissions",
	"systemAuditLogs",
	"appSettings",
	"telegramWebhookConfig",
	"telegramBotSettings",
	"telegramLinkCode",
	"telegramLinks",
	"telegramAiModels",
	"telegramAccounts",
	"notifications",
	"inboxItems",
	"unreadInboxCount",
	"myBugReports",
	"bugReports",
	"bugReport",
	"auditLogs",
	"moduleActivity",
	"shoptifyStores",
	"shoptifyStoreHealth",
	"shoptifyOrders",
	"shoptifyOrder",
	"shoptifyOrderDetail",
	"shoptifyProducts",
	"shoptifyCustomers",
	"shoptifyPayouts",
	"shoptifyAutomationRules",
	"shoptifyDraftOrders",
	"shoptifyDraftOrder",
	"shoptifyAbandonedCheckouts",
	"shoptifyAbandonedCheckout",
	"shoptifyCollections",
	"shoptifyCollection",
	"shoptifyLocations",
	"shoptifyVariantInventory",
	"shoptifyPurchaseOrders",
	"shoptifyPurchaseOrder",
	"shoptifyTransfers",
	"shoptifyTransfer",
	"shoptifyGiftCards",
	"shoptifyGiftCard",
	"shoptifySegments",
	"shoptifySegmentMembers",
	"shoptifyCompanies",
	"shoptifyCompany",
	"shoptifyStoreCustomers",
	"shoptifyStoreCustomer",
	"shoptifyStoreCustomerImportStatus",
	"shoptifyDiscounts",
	"shoptifyDiscount",
	"shoptifyDiscountCodes",
	"shoptifyDiscountCodeBulkStatus",
	"shoptifyDiscountJobStatus",
	"shoptifyStoreProducts",
	"shoptifyProduct",
	"shoptifyInventoryGrid",
	"shoptifyProductImportStatus",
	"shoptifyCommerceAnalytics",
	"userPermissions",
	"rbacDepartments",
	"rbacPeople",
	"departmentPermissions",
] as const;

const DOCUMENTED_MUTATIONS = [
	"login",
	"logout",
	"requestPasswordReset",
	"resetPassword",
	"changePassword",
	"requestEmailChange",
	"confirmEmailChange",
	"completeTotpLogin",
	"setupTotp",
	"verifyTotpSetup",
	"disableTotp",
	"passkeyRegistrationOptions",
	"verifyPasskeyRegistration",
	"updatePasskey",
	"deletePasskey",
	"passkeyAuthenticationOptions",
	"verifyPasskeyAuthentication",
	"ssoAuthorizationUrl",
	"completeSsoLogin",
	"unlinkSsoIdentity",
	"createTask",
	"acceptTask",
	"logTaskProgress",
	"submitTaskReport",
	"approveTask",
	"returnTask",
	"cancelTask",
	"requestExtension",
	"explainLateSubmission",
	"reviewTaskRequest",
	"submitTaskCompletionRequest",
	"reviewTaskCompletionRequest",
	"moveTaskBoardPosition",
	"registerLeave",
	"reviewLeave",
	"assignPenaltyLeave",
	"recordOvertime",
	"reviewOvertime",
	"createViolationTicket",
	"submitViolationTicket",
	"confirmViolationTicket",
	"rejectViolationTicket",
	"updateTask",
	"deleteTask",
	"duplicateTask",
	"previewTaskImport",
	"commitTaskImport",
	"createUser",
	"updateUser",
	"resetUserPassword",
	"deactivateUser",
	"createDepartment",
	"updateDepartment",
	"updateRolePermissions",
	"createRole",
	"updateRole",
	"deleteRole",
	"updateUserPermissions",
	"updateDepartmentPermissions",
	"updateAppSetting",
	"updateTelegramWebhookConfig",
	"saveTelegramBotSettings",
	"refreshTelegramAiModels",
	"revokeTelegramLink",
	"saveTelegramAccount",
	"removeTelegramAccount",
	"exportAuditLogs",
	"printTaskSlip",
	"exportTasks",
	"printLeaveRequest",
	"printAttendanceCalendar",
	"printViolationTicket",
	"exportAttendance",
	"printKpiReport",
	"exportAuditWorkbook",
	"exportSchedule",
	"taskImportTemplate",
	"shoptifyBeginOAuth",
	"shoptifyConnectStore",
	"shoptifyDeactivateStore",
	"shoptifyRestoreStore",
	"shoptifyDeleteStore",
	"shoptifyRefreshStore",
	"shoptifyRepairStoreWebhooks",
	"shoptifyUpdateOrderFlags",
	"shoptifyBulkFulfill",
	"shoptifyUpdateVariant",
	"shoptifySyncInventory",
	"shoptifySetCustomerFlags",
	"shoptifySetOrderExpenses",
	"shoptifyRecordPayout",
	"shoptifySaveRule",
	"shoptifyDeleteRule",
	"shoptifyExportOrders",
	"shoptifyExportProducts",
	"shoptifyDraftCreate",
	"shoptifyDraftUpdate",
	"shoptifyDraftComplete",
	"shoptifyDraftDelete",
	"shoptifyDraftCalculate",
	"shoptifyDraftInvoiceSend",
	"shoptifyDraftMarkPaid",
	"shoptifyDraftDuplicate",
	"shoptifyCheckoutToDraft",
	"shoptifyOrderArchive",
	"shoptifyOrderUnarchive",
	"shoptifyOrderMarkPaid",
	"shoptifyOrderCancel",
	"shoptifyOrderHold",
	"shoptifyOrderRelease",
	"shoptifyOrderFulfill",
	"shoptifyProductCreate",
	"shoptifyProductUpdate",
	"shoptifyProductDelete",
	"shoptifyCollectionCreate",
	"shoptifyCollectionUpdate",
	"shoptifyCollectionDelete",
	"shoptifyCollectionSetProducts",
	"shoptifyAdjustInventory",
	"shoptifyTransferCreate",
	"shoptifyTransferSetItems",
	"shoptifyTransferEdit",
	"shoptifyTransferReady",
	"shoptifyTransferCancel",
	"shoptifyGiftCardIssue",
	"shoptifyGiftCardDeactivate",
	"shoptifyGiftCardAdjust",
	"shoptifyProductDuplicate",
	"shoptifyProductImport",
	"shoptifyCatalogSync",
	"shoptifyCollectionDuplicate",
	"shoptifyCollectionReorder",
	"shoptifyInventorySet",
	"shoptifyInventoryItemUpdate",
	"shoptifyTransferDuplicate",
	"shoptifyTransferDelete",
	"shoptifyTransferReceive",
	"shoptifyTransferShip",
	"shoptifyGiftCardUpdate",
	"shoptifySegmentCreate",
	"shoptifySegmentUpdate",
	"shoptifySegmentDelete",
	"shoptifyCompanyCreate",
	"shoptifyCompanyUpdate",
	"shoptifyStoreCustomerCreate",
	"shoptifyStoreCustomerUpdate",
	"shoptifyStoreCustomerDelete",
	"shoptifyStoreCustomerAddressCreate",
	"shoptifyStoreCustomerAddressUpdate",
	"shoptifyStoreCustomerAddressDelete",
	"shoptifyStoreCustomerAddressDefault",
	"shoptifyStoreCustomerConsent",
	"shoptifyStoreCustomerTax",
	"shoptifyStoreCustomerStoreCredit",
	"shoptifyStoreCustomerMerge",
	"shoptifyStoreCustomerInvite",
	"shoptifyStoreCustomerActivationUrl",
	"shoptifyStoreCustomerErasure",
	"shoptifyStoreCustomerBulk",
	"shoptifyStoreCustomerImport",
	"shoptifyExportCustomers",
	"shoptifySegmentDuplicate",
	"shoptifyCompanyDelete",
	"shoptifyCompanyLocationCreate",
	"shoptifyCompanyLocationUpdate",
	"shoptifyCompanyLocationDelete",
	"shoptifyCompanyContactCreate",
	"shoptifyCompanyContactUpdate",
	"shoptifyCompanyContactDelete",
	"shoptifyDiscountCreate",
	"shoptifyDiscountUpdate",
	"shoptifyDiscountActivate",
	"shoptifyDiscountDeactivate",
	"shoptifyDiscountDelete",
	"shoptifyDiscountDuplicate",
	"shoptifyDiscountBulk",
	"shoptifyDiscountTags",
	"shoptifyDiscountCodeAdd",
	"shoptifyDiscountCodeDelete",
	"shoptifyExportDiscounts",
	"shoptifyBackfillRecentOrders",
	"markInboxItemRead",
	"markAllInboxItemsRead",
	"fileBugReport",
	"claimBugReport",
	"resolveBugReport",
] as const;

function enumValues(name: string): string[] {
	const type = schema.getType(name);
	if (!(type instanceof GraphQLEnumType)) {
		throw new Error(`${name} is not an enum`);
	}
	return type.getValues().map((value) => value.name);
}

describe("versioned GraphQL transport", () => {
	test("declares the documented custom scalars", () => {
		for (const scalar of ["DateTime", "JSON", "Decimal"]) {
			expect(schema.getType(scalar)).toBeDefined();
		}
	});

	test("exposes every documented query", () => {
		const fields = Object.keys(schema.getQueryType()?.getFields() ?? {});
		for (const query of DOCUMENTED_QUERIES) {
			expect(fields).toContain(query);
		}
		expect(fields).toHaveLength(DOCUMENTED_QUERIES.length);
	});

	test("exposes every documented mutation", () => {
		const fields = Object.keys(schema.getMutationType()?.getFields() ?? {});
		for (const mutation of DOCUMENTED_MUTATIONS) {
			expect(fields).toContain(mutation);
		}
		expect(fields).toHaveLength(DOCUMENTED_MUTATIONS.length);
	});

	test("omits non-contractual apps", () => {
		const typeNames = Object.keys(schema.getTypeMap());
		for (const excluded of [
			"Recruitment",
			"Payroll",
			"Asset",
			"JobPosting",
			"Payslip",
		]) {
			expect(typeNames).not.toContain(excluded);
		}
	});
});

describe("enum codes are verbatim", () => {
	test("ticket states", () => {
		expect(enumValues("TicketStateCode")).toEqual([
			"REQ",
			"ACT",
			"PEN",
			"APP",
			"REJ",
			"CAN",
			"OVERDUE",
		]);
	});

	test("leave codes", () => {
		expect(enumValues("LeaveCode")).toEqual([
			"AL",
			"UAL",
			"SL",
			"USL",
			"PL",
			"ML",
			"CL",
			"EL",
			"LWP",
			"TOIL",
			"VTO",
		]);
	});

	test("roles, scopes and the remaining vocabularies", () => {
		expect(enumValues("RoleCode")).toEqual([
			"SUPER_ADMIN",
			"TECH_LEAD",
			"HR_MANAGER",
			"DEPT_HEAD",
			"EMPLOYEE",
		]);
		expect(enumValues("Scope")).toEqual([
			"ALL",
			"COMPANY_WIDE",
			"DEPARTMENT_ONLY",
			"PERSONAL",
		]);
		expect(enumValues("Priority")).toEqual(["LOW", "MEDIUM", "HIGH", "URGENT"]);
		expect(enumValues("TaskType")).toEqual(["HOURLY", "DAILY", "MULTI_DAY"]);
		expect(enumValues("ApprovalStatus")).toEqual([
			"PENDING",
			"APPROVED",
			"REJECTED",
		]);
		expect(enumValues("TaskRequestType")).toEqual([
			"EXTENSION",
			"LATE_EXPLANATION",
		]);
		expect(enumValues("NotificationStatus")).toEqual([
			"PENDING",
			"SENT",
			"FAILED",
		]);
		expect(enumValues("DepartmentType")).toEqual(["DEPARTMENT", "DIVISION"]);
		expect(enumValues("LeaveEntryType")).toEqual([
			"ACCRUAL",
			"USAGE",
			"ADJUSTMENT",
			"EXPIRY",
			"CARRY_OVER",
		]);
		expect(enumValues("LeaveCategory")).toEqual([
			"PAID",
			"UNPAID",
			"INSURANCE",
			"SPECIAL",
		]);
		expect(enumValues("ExportFormat")).toEqual(["PDF", "XLSX", "CSV"]);
		expect(enumValues("TaskStateBadge")).toEqual([
			"URGENT_PROCESSING",
			"PROGRESS_UPDATE",
			"AWAITING_EXTENSION_APPROVAL",
			"AWAITING_PROGRESS_VERIFICATION",
		]);
	});
});

describe("Performance period inputs", () => {
	function inputFields(name: string): string[] {
		const type = schema.getType(name);
		return type && "getFields" in type ? Object.keys(type.getFields()) : [];
	}

	test("the schema itself is valid", () => {
		expect(validateSchema(schema).map((error) => error.message)).toEqual([]);
	});

	test("the period is a list of months", () => {
		expect(inputFields("KpiMonthInput").sort()).toEqual([
			"periodMonth",
			"periodYear",
		]);
		expect(inputFields("KpiPeriodSelectionInput").sort()).toEqual(["months"]);
		expect(inputFields("KpiAuditFilter").sort()).toEqual([
			"departmentId",
			"months",
		]);
	});

	test("the single-month input is gone", () => {
		expect(schema.getType("KpiPeriodInput")).toBeUndefined();
	});

	test("the personal dashboard reports the selected period", () => {
		const type = schema.getType("PersonalKpiDashboard");
		const fields =
			type && "getFields" in type ? Object.keys(type.getFields()) : [];
		expect(fields.sort()).toEqual([
			"leaveBalances",
			"monthlyTotals",
			"months",
			"recentEvents",
			"summary",
			"totalKpiScore",
		]);
	});

	test("the Performance operations take the selection", () => {
		const queries = schema.getQueryType()?.getFields() ?? {};
		const mutations = schema.getMutationType()?.getFields() ?? {};
		const inputType = (
			field: GraphQLField<unknown, unknown> | undefined,
		): string =>
			field?.args.find((arg) => arg.name === "input")?.type.toString() ?? "";

		expect(inputType(queries.personalKpiDashboard)).toContain(
			"KpiPeriodSelectionInput!",
		);
		expect(inputType(queries.kpiScoreEvents)).toContain(
			"KpiPeriodSelectionInput!",
		);
		expect(inputType(mutations.printKpiReport)).toContain(
			"KpiPeriodSelectionInput!",
		);
	});
});

describe("pagination and export shapes", () => {
	test("OffsetPageInfo carries the documented fields", () => {
		const type = schema.getType("OffsetPageInfo");
		const fields =
			type && "getFields" in type ? Object.keys(type.getFields()) : [];
		expect(fields.sort()).toEqual([
			"hasNextPage",
			"limit",
			"offset",
			"totalCount",
		]);
	});

	test("every connection exposes nodes and pageInfo", () => {
		for (const connection of [
			"TaskConnection",
			"ProjectConnection",
			"AttendanceRecordConnection",
			"LeaveRequestConnection",
			"OvertimeRecordConnection",
			"KpiScoreEventConnection",
			"KpiAuditLevel1Connection",
			"KpiAuditLevel2Connection",
			"KpiAuditLevel3Connection",
			"UserConnection",
			"SystemAuditLogConnection",
			"NotificationConnection",
		]) {
			const type = schema.getType(connection);
			const fields =
				type && "getFields" in type ? Object.keys(type.getFields()) : [];
			expect(fields.sort()).toEqual(["nodes", "pageInfo"]);
		}
	});

	test("ExportResult carries the documented fields", () => {
		const type = schema.getType("ExportResult");
		const fields =
			type && "getFields" in type ? Object.keys(type.getFields()) : [];
		expect(fields.sort()).toEqual([
			"createdAt",
			"fileName",
			"format",
			"id",
			"mimeType",
			"url",
		]);
	});

	test("list operations default to offset 0 and limit 20", () => {
		const tasksField = schema.getQueryType()?.getFields().tasks;
		const args = tasksField?.args ?? [];
		const byName = new Map(args.map((arg) => [arg.name, arg]));
		expect(byName.get("offset")?.defaultValue).toBe(0);
		expect(byName.get("limit")?.defaultValue).toBe(20);
	});
});

describe("telegram bot settings shapes", () => {
	function typeFields(name: string): string[] {
		const type = schema.getType(name);
		return type && "getFields" in type ? Object.keys(type.getFields()) : [];
	}

	// The exact field list, not presence checks: the domain view and the
	// frontend operations both request this set, so an under-declared type
	// here fails validation at the endpoint instead of in this suite.
	test("the settings type declares the full contract", () => {
		expect(typeFields("TelegramBotSettings").sort()).toEqual([
			"aiApiKey",
			"aiApiKeySet",
			"aiBaseUrl",
			"aiBotEnabled",
			"aiBotToken",
			"aiBotTokenSet",
			"aiDefaultModel",
			"botToken",
			"botTokenSet",
			"isEnabled",
			"pushAlertsEnabled",
		]);
	});

	test("the save input carries the AI bot's token and switch", () => {
		const fields = typeFields("SaveTelegramBotSettingsInput").sort();
		expect(fields).toContain("aiBotToken");
		expect(fields).toContain("clearAiBotToken");
		expect(fields).toContain("aiBotEnabled");
	});
});

describe("viewer and session shapes", () => {
	function typeFields(name: string): string[] {
		const type = schema.getType(name);
		return type && "getFields" in type ? Object.keys(type.getFields()) : [];
	}

	// The bearer token is issued once at login; viewer reads must not be
	// able to request it a second time (2026-12 audit N32).
	test("viewer reads expose ViewerSession without the bearer token", () => {
		const viewerType = schema.getType("Viewer");
		if (!(viewerType instanceof GraphQLObjectType)) {
			throw new Error("Viewer is not an object type");
		}
		expect(String(viewerType.getFields().session?.type)).toBe("ViewerSession!");
		expect(typeFields("ViewerSession").sort()).toEqual([
			"expiresAt",
			"id",
			"ipAddress",
			"userAgent",
		]);
		expect(typeFields("ViewerSession")).not.toContain("token");

		const authPayloadType = schema.getType("AuthPayload");
		if (!(authPayloadType instanceof GraphQLObjectType)) {
			throw new Error("AuthPayload is not an object type");
		}
		// Session is nullable: a login that still owes a second factor
		// returns a challenge instead (add-account-2fa-passkey-sso). The
		// token still appears only here — never on viewer reads (above).
		expect(String(authPayloadType.getFields().session?.type)).toBe("Session");
		expect(typeFields("Session").sort()).toEqual([
			"expiresAt",
			"id",
			"ipAddress",
			"token",
			"userAgent",
		]);
	});
});

describe("ShoptifyDraftOrder payment terms", () => {
	test("keeps Shopify's due flag and the scheduled date apart", () => {
		const type = schema.getType("ShoptifyDraftOrder");
		if (!(type instanceof GraphQLObjectType)) {
			throw new Error("ShoptifyDraftOrder is not an object type");
		}
		const fields = type.getFields();
		// `paymentTerms.due` is a Boolean in the Admin API. Declaring it as
		// DateTime made a `false` value fail leaf serialisation and replaced
		// the whole draft page with an internal error.
		expect(String(fields.dueNow?.type)).toBe("Boolean!");
		expect(String(fields.dueAt?.type)).toBe("DateTime");
		expect(fields.due).toBeUndefined();
	});
});
