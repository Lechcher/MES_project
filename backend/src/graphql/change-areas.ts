/**
 * Mutation → change-area mapping.
 *
 * One central hook turns a successful mutation into bus publications: the
 * mapping table below decides which domain areas each mutation field
 * invalidates, and the GraphQL layer publishes the unique set after execution
 * (see `./index`). Editing resolvers or domain services is deliberately not
 * required — the table is the single place a new mutation declares what it
 * changed.
 *
 * `null` marks a mutation that changes no displayed domain data: the auth
 * session mutations alter the caller's own session only, so no open view has
 * anything to refetch.
 */

import {
	type DocumentNode,
	type ExecutionResult,
	type FragmentDefinitionNode,
	Kind,
	type OperationDefinitionNode,
	type SelectionNode,
} from "graphql";
import type { ChangeArea } from "../events/event-bus";

/**
 * Every field of `type Mutation` in `./schema.ts`, mapped to the areas it
 * invalidates — or `null` when it changes no displayed domain data.
 *
 * The mapping is guarded by a coverage test (see `./change-areas.test.ts`):
 * a new schema mutation fails the suite until it is decided here.
 *
 * A mutation whose domain event fires an in-app notification also lists
 * `notifications`: the header badge and an open inbox follow that area on the
 * live channel. Only the mutations that actually write inbox items carry it —
 * the mapping stays a statement about what changed, not a broadcast.
 */
export const MUTATION_AREAS: Record<string, readonly ChangeArea[] | null> = {
	// Auth — own-session changes only.
	login: null,
	logout: null,
	requestPasswordReset: null,
	resetPassword: null,
	changePassword: null,
	requestEmailChange: null,
	confirmEmailChange: null,
	// Security factors (add-account-2fa-passkey-sso): own-session/own-account
	// state only — no domain view displays another user's factors, and the
	// Account tab reads its own operations' results directly.
	completeTotpLogin: null,
	setupTotp: null,
	verifyTotpSetup: null,
	disableTotp: null,
	passkeyRegistrationOptions: null,
	verifyPasskeyRegistration: null,
	updatePasskey: null,
	deletePasskey: null,
	passkeyAuthenticationOptions: null,
	verifyPasskeyAuthentication: null,
	ssoAuthorizationUrl: null,
	completeSsoLogin: null,
	unlinkSsoIdentity: null,

	// Jobs & Projects.
	createTask: ["tickets"],
	acceptTask: ["tickets", "notifications"],
	logTaskProgress: ["tickets"],
	submitTaskReport: ["tickets", "notifications"],
	approveTask: ["tickets", "notifications"],
	returnTask: ["tickets", "notifications"],
	cancelTask: ["tickets", "notifications"],
	requestExtension: ["tickets", "notifications"],
	explainLateSubmission: ["tickets", "notifications"],
	reviewTaskRequest: ["tickets"],
	submitTaskCompletionRequest: ["tickets", "notifications"],
	reviewTaskCompletionRequest: ["tickets", "notifications"],
	moveTaskBoardPosition: ["tickets"],

	// Planning & Attendance.
	registerLeave: ["leave", "notifications"],
	reviewLeave: ["leave", "notifications"],
	assignPenaltyLeave: ["leave", "notifications"],
	recordOvertime: ["leave"],
	reviewOvertime: ["leave"],
	updateTask: ["tickets"],
	deleteTask: ["tickets"],
	duplicateTask: ["tickets"],
	previewTaskImport: null,
	commitTaskImport: ["tickets"],

	// Bug reports — every write changes the reviewer's history and, for a
	// filing, the reporter's own list.
	fileBugReport: ["bugReports"],
	claimBugReport: ["bugReports"],
	resolveBugReport: ["bugReports"],

	// Settings & IAM.
	createUser: ["users"],
	updateUser: ["users"],
	resetUserPassword: ["users"],
	deactivateUser: ["users"],
	createDepartment: ["users"],
	updateDepartment: ["users"],
	updateRolePermissions: ["users"],
	// RBAC management: the matrix, custom roles, and per-user overrides all
	// change what the Settings surfaces show, so open sessions follow.
	createRole: ["users"],
	updateRole: ["users"],
	deleteRole: ["users"],
	updateUserPermissions: ["users"],
	updateDepartmentPermissions: ["users"],
	updateAppSetting: ["users"],
	updateTelegramWebhookConfig: ["users"],
	// The bot configuration is settings-editor data: a change invalidates the
	// settings view, not the domain modules.
	saveTelegramBotSettings: ["users"],
	refreshTelegramAiModels: ["users"],
	revokeTelegramLink: ["users"],
	// The viewer's own Telegram accounts change nothing the domain views
	// display: the module's live state comes from the browser clients, so
	// there is no area to invalidate.
	saveTelegramAccount: null,
	removeTelegramAccount: null,

	// Audit Log app.
	exportAuditLogs: ["audit"],

	// Shopify commerce.
	shoptifyBeginOAuth: null,
	shoptifyConnectStore: ["shoptify"],
	shoptifyDeactivateStore: ["shoptify"],
	shoptifyRestoreStore: ["shoptify"],
	shoptifyDeleteStore: ["shoptify"],
	shoptifyRefreshStore: ["shoptify"],
	shoptifyRepairStoreWebhooks: ["shoptify"],
	shoptifyUpdateOrderFlags: ["shoptify"],
	shoptifyBulkFulfill: ["shoptify"],
	shoptifyUpdateVariant: ["shoptify"],
	shoptifySyncInventory: ["shoptify"],
	shoptifySetCustomerFlags: ["shoptify"],
	shoptifySetOrderExpenses: ["shoptify"],
	shoptifyRecordPayout: ["shoptify"],
	shoptifySaveRule: ["shoptify"],
	shoptifyDeleteRule: ["shoptify"],
	shoptifyExportOrders: ["shoptify"],
	shoptifyExportProducts: ["shoptify"],
	// Management-surface writes: Shopify-first, so a view refetches after the
	// write succeeds and never shows a row the store refused.
	shoptifyDraftCreate: ["shoptify"],
	shoptifyDraftUpdate: ["shoptify"],
	shoptifyDraftComplete: ["shoptify"],
	shoptifyDraftDelete: ["shoptify"],
	shoptifyDraftCalculate: null,
	shoptifyDraftInvoiceSend: ["shoptify"],
	shoptifyDraftMarkPaid: ["shoptify"],
	shoptifyDraftDuplicate: ["shoptify"],
	shoptifyCheckoutToDraft: ["shoptify"],
	// Order lifecycle: the store accepted the change, so every commerce view
	// refetches; the notification itself arrives with the store's webhook.
	shoptifyOrderArchive: ["shoptify"],
	shoptifyOrderUnarchive: ["shoptify"],
	shoptifyOrderMarkPaid: ["shoptify"],
	shoptifyOrderCancel: ["shoptify"],
	shoptifyOrderHold: ["shoptify"],
	shoptifyOrderRelease: ["shoptify"],
	shoptifyOrderFulfill: ["shoptify"],
	shoptifyProductCreate: ["shoptify"],
	shoptifyProductUpdate: ["shoptify"],
	shoptifyProductDelete: ["shoptify"],
	shoptifyProductDuplicate: ["shoptify"],
	shoptifyProductImport: ["shoptify"],
	shoptifyCatalogSync: ["shoptify"],
	shoptifyCollectionDuplicate: ["shoptify"],
	shoptifyCollectionReorder: ["shoptify"],
	shoptifyInventorySet: ["shoptify"],
	shoptifyInventoryItemUpdate: ["shoptify"],
	shoptifyTransferDuplicate: ["shoptify"],
	shoptifyTransferDelete: ["shoptify"],
	shoptifyTransferReceive: ["shoptify"],
	shoptifyTransferShip: ["shoptify"],
	shoptifyGiftCardUpdate: ["shoptify"],
	shoptifyCollectionCreate: ["shoptify"],
	shoptifyCollectionUpdate: ["shoptify"],
	shoptifyCollectionDelete: ["shoptify"],
	shoptifyCollectionSetProducts: ["shoptify"],
	shoptifyAdjustInventory: ["shoptify"],
	shoptifyTransferCreate: ["shoptify"],
	shoptifyTransferSetItems: ["shoptify"],
	shoptifyTransferEdit: ["shoptify"],
	shoptifyTransferReady: ["shoptify"],
	shoptifyTransferCancel: ["shoptify"],
	shoptifyGiftCardIssue: ["shoptify", "notifications"],
	shoptifyGiftCardDeactivate: ["shoptify"],
	shoptifyGiftCardAdjust: ["shoptify"],
	shoptifySegmentCreate: ["shoptify"],
	shoptifySegmentUpdate: ["shoptify"],
	shoptifySegmentDelete: ["shoptify"],
	shoptifyCompanyCreate: ["shoptify"],
	shoptifyCompanyUpdate: ["shoptify"],
	shoptifyStoreCustomers: ["shoptify"],
	shoptifyStoreCustomer: ["shoptify"],
	shoptifyCompany: ["shoptify"],
	shoptifyStoreCustomerCreate: ["shoptify"],
	shoptifyStoreCustomerUpdate: ["shoptify"],
	shoptifyStoreCustomerDelete: ["shoptify"],
	shoptifyStoreCustomerAddressCreate: ["shoptify"],
	shoptifyStoreCustomerAddressUpdate: ["shoptify"],
	shoptifyStoreCustomerAddressDelete: ["shoptify"],
	shoptifyStoreCustomerAddressDefault: ["shoptify"],
	shoptifyStoreCustomerConsent: ["shoptify"],
	shoptifyStoreCustomerTax: ["shoptify"],
	shoptifyStoreCustomerStoreCredit: ["shoptify"],
	shoptifyStoreCustomerMerge: ["shoptify"],
	shoptifyStoreCustomerInvite: ["shoptify"],
	shoptifyStoreCustomerActivationUrl: ["shoptify"],
	shoptifyStoreCustomerErasure: ["shoptify"],
	shoptifyStoreCustomerBulk: ["shoptify"],
	shoptifyStoreCustomerImport: ["shoptify"],
	shoptifyStoreCustomerImportStatus: ["shoptify"],
	shoptifyExportCustomers: ["shoptify"],
	shoptifySegmentDuplicate: ["shoptify"],
	shoptifyCompanyDelete: ["shoptify"],
	shoptifyCompanyLocationCreate: ["shoptify"],
	shoptifyCompanyLocationUpdate: ["shoptify"],
	shoptifyCompanyLocationDelete: ["shoptify"],
	shoptifyCompanyContactCreate: ["shoptify"],
	shoptifyCompanyContactUpdate: ["shoptify"],
	shoptifyCompanyContactDelete: ["shoptify"],
	shoptifyDiscountCreate: ["shoptify"],
	shoptifyDiscountUpdate: ["shoptify"],
	shoptifyDiscountActivate: ["shoptify"],
	shoptifyDiscountDeactivate: ["shoptify"],
	shoptifyDiscountDelete: ["shoptify"],
	shoptifyDiscountDuplicate: ["shoptify"],
	shoptifyDiscountBulk: ["shoptify"],
	shoptifyDiscountTags: ["shoptify"],
	shoptifyDiscountCodeAdd: ["shoptify"],
	shoptifyDiscountCodeDelete: ["shoptify"],
	shoptifyExportDiscounts: ["shoptify"],
	shoptifyBackfillRecentOrders: ["shoptify"],

	// Print / export — reports scoped to one module's data.
	printTaskSlip: ["tickets"],
	exportTasks: ["tickets"],
	exportSchedule: ["tickets"],
	taskImportTemplate: ["tickets"],
	printLeaveRequest: ["leave"],
	printAttendanceCalendar: ["leave"],
	exportAttendance: ["leave"],
	printKpiReport: ["performance"],
	exportAuditWorkbook: ["performance"],
	createViolationTicket: ["performance"],
	submitViolationTicket: ["performance", "notifications"],
	confirmViolationTicket: ["performance", "notifications"],
	rejectViolationTicket: ["performance", "notifications"],
	printViolationTicket: ["performance"],
	// Reading the caller's own inbox changes the header badge's count, and
	// nothing else a domain view displays.
	markInboxItemRead: ["notifications"],
	markAllInboxItemsRead: ["notifications"],
};

/** The root field names an operation selects, following fragment spreads. */
function rootFieldNames(
	document: DocumentNode,
	operation: OperationDefinitionNode,
): string[] {
	const fragments = new Map<string, FragmentDefinitionNode>();
	for (const definition of document.definitions) {
		if (definition.kind === Kind.FRAGMENT_DEFINITION) {
			fragments.set(definition.name.value, definition);
		}
	}

	const names: string[] = [];
	const collect = (selections: readonly SelectionNode[], seen: Set<string>) => {
		for (const selection of selections) {
			switch (selection.kind) {
				case Kind.FIELD:
					names.push(selection.name.value);
					break;
				case Kind.INLINE_FRAGMENT:
					collect(selection.selectionSet.selections, seen);
					break;
				case Kind.FRAGMENT_SPREAD: {
					const fragmentName = selection.name.value;
					// `seen` also guards a cyclic spread from recursing forever.
					if (seen.has(fragmentName)) break;
					const fragment = fragments.get(fragmentName);
					if (!fragment) break;
					seen.add(fragmentName);
					collect(fragment.selectionSet.selections, seen);
					break;
				}
			}
		}
	};

	collect(operation.selectionSet.selections, new Set());
	return names;
}

/**
 * The unique areas a successful mutation invalidates.
 *
 * Returns an empty list when the operation is not a mutation or the result
 * carries errors — a failed mutation has changed nothing a view should refetch.
 */
export function areasForMutation(
	document: DocumentNode,
	result: ExecutionResult,
	operationName?: string | null,
): ChangeArea[] {
	if (result.errors && result.errors.length > 0) return [];

	const areas = new Set<ChangeArea>();
	for (const definition of document.definitions) {
		if (definition.kind !== Kind.OPERATION_DEFINITION) continue;
		if (definition.operation !== "mutation") continue;
		if (
			operationName &&
			definition.name?.value &&
			definition.name.value !== operationName
		) {
			continue;
		}
		for (const field of rootFieldNames(document, definition)) {
			const areas_ = MUTATION_AREAS[field];
			if (areas_) for (const area of areas_) areas.add(area);
		}
	}
	return [...areas];
}

/** Publish the areas a successful mutation invalidated, if a bus is present. */
export function publishMutationAreas(
	result: ExecutionResult,
	input: {
		document: DocumentNode;
		operationName?: string | null;
		bus?: { publish(area: ChangeArea): void };
	},
): void {
	if (!input.bus) return;
	for (const area of areasForMutation(
		input.document,
		result,
		input.operationName,
	)) {
		input.bus.publish(area);
	}
}
