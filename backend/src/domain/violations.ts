/**
 * Violation ticket domain service.
 *
 * Owns the Performance app's disciplinary-violation behavior: a manager files
 * a ticket against an employee, a strictly-higher role confirms it, and the
 * confirmation prices a KPI deduction and forfeits that month's salary bonus.
 * Authorization and record scoping are enforced here, before any read is
 * returned or any write is committed, so a direct API call cannot bypass the
 * rules the UI applies.
 *
 * Business rules encoded here:
 * - `DEPT_HEAD`, `HR_MANAGER` and `SUPER_ADMIN` file; a `DEPT_HEAD` names only
 *   employees of their own department.
 * - Confirmation and rejection need a role strictly above the issuer's
 *   (`SUPER_ADMIN` > `HR_MANAGER` > `DEPT_HEAD`), so a `DEPT_HEAD`'s ticket is
 *   decided by an `HR_MANAGER` or a `SUPER_ADMIN`, an `HR_MANAGER`'s only by a
 *   `SUPER_ADMIN`, and a `SUPER_ADMIN`'s is confirmed at creation.
 * - A confirmed ticket records one `KPI_VIOLATION_TICKET` score event in the
 *   violation's month — the ticket's creation month, the month the penalty
 *   document is dated in — which deducts the rule's points and forfeits that
 *   month's bonus.
 * - States are the shared ticket codes: `REQ`, `APP`, `REJ` (and `CAN`, the
 *   reserved withdrawal state).
 */

import { and, count, desc, eq, inArray, like, ne, or, type SQL } from "drizzle-orm";
import type { RoleCode } from "../db/enums";
import {
	attachments as attachmentsTable,
	departments as departmentsTable,
	roles as rolesTable,
	user as userTable,
	userRoles as userRolesTable,
	violationTickets,
} from "../db/schema";
import {
	authorize,
	hasRole,
	requireViewer,
	scopedDepartmentId,
	scopedUserId,
	type DataScope,
} from "../graphql/access";
import type { ViewerContext } from "../graphql/context";
import { DomainError } from "../graphql/errors";
import { recordAuditEvent } from "./audit";
import { KPI_VIOLATION_TICKET, recordKpiEvent } from "./kpi";
import {
	inboxRecipient,
	inboxRecipients,
	NOTIFICATION_TEMPLATES,
	notify,
} from "./notifications";

/* ------------------------------------------------------------------ */
/* Documented values                                                   */
/* ------------------------------------------------------------------ */

/** The lifecycle this change walks: draft, pending, confirmed, rejected, reserved. */
export const VIOLATION_STATE_CODES = [
	"DRAFT",
	"REQ",
	"APP",
	"REJ",
	"CAN",
] as const;
export type ViolationState = (typeof VIOLATION_STATE_CODES)[number];

/** Privilege order between the three filing roles. */
const ROLE_RANK: Partial<Record<RoleCode, number>> = {
	DEPT_HEAD: 1,
	HR_MANAGER: 2,
	SUPER_ADMIN: 3,
};

/** The highest violation rank a set of roles carries. */
function highestRank(roleCodes: readonly string[]): number {
	return roleCodes.reduce(
		(best, code) => Math.max(best, ROLE_RANK[code as RoleCode] ?? 0),
		0,
	);
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

function requiredText(value: string, field: string): string {
	const trimmed = value.trim();
	if (trimmed === "") {
		throw new DomainError("VALIDATION_FAILED", `${field} is required.`);
	}
	return trimmed;
}

/**
 * The department an operation must be scoped to, mirroring the planning
 * service's guard: a department-scoped caller may never widen their view.
 */
async function assertEmployeeInScope(
	ctx: ViewerContext,
	scope: DataScope,
	targetUserId: string,
): Promise<void> {
	const [target] = await ctx.db
		.select({ id: userTable.id, departmentId: userTable.departmentId })
		.from(userTable)
		.where(eq(userTable.id, targetUserId))
		.limit(1);
	if (!target) {
		throw new DomainError("NOT_FOUND", "The penalized employee was not found.");
	}

	const personalId = scopedUserId(ctx, scope);
	if (personalId && personalId !== targetUserId) {
		throw new DomainError(
			"FORBIDDEN",
			"You may only file a violation for an employee in your own department.",
		);
	}

	const scopedDept = scopedDepartmentId(ctx, scope);
	if (scopedDept && target.departmentId !== scopedDept) {
		throw new DomainError(
			"FORBIDDEN",
			"You may only file a violation for an employee in your own department.",
		);
	}
}

/** Roles that may decide a ticket: strictly above the issuer's rank. */
async function assertApproverAboveIssuer(
	ctx: ViewerContext,
	issuerId: string,
): Promise<void> {
	const [issuer] = await ctx.db
		.select({ id: userTable.id })
		.from(userTable)
		.where(eq(userTable.id, issuerId))
		.limit(1);
	if (!issuer) {
		throw new DomainError("NOT_FOUND", "The violation ticket was not found.");
	}

	const viewer = requireViewer(ctx);
	const issuerRank = highestRank(await roleCodesOf(ctx, issuerId));
	const approverRank = highestRank(viewer.roleCodes);

	if (issuerId === viewer.id || approverRank <= issuerRank) {
		throw new DomainError(
			"FORBIDDEN",
			"Only a role above the issuer's may confirm or reject this violation ticket.",
		);
	}
}

/** Every role code an account holds, read from the RBAC tables. */
async function roleCodesOf(
	ctx: ViewerContext,
	userId: string,
): Promise<RoleCode[]> {
	const rows = await ctx.db
		.select({ code: rolesTable.code })
		.from(userRolesTable)
		.innerJoin(rolesTable, eq(userRolesTable.roleId, rolesTable.id))
		.where(eq(userRolesTable.userId, userId));
	return rows.map((row) => row.code as RoleCode);
}

/** The filing roles whose privilege rank sits above `rank`. */
function roleCodesAbove(rank: number): RoleCode[] {
	return (Object.keys(ROLE_RANK) as RoleCode[]).filter(
		(code) => (ROLE_RANK[code] ?? 0) > rank,
	);
}

/**
 * The accounts a submitted ticket waits for: every holder of a role strictly
 * above the issuer's — the same approval order `assertApproverAboveIssuer`
 * enforces on the confirming side. A `SUPER_ADMIN`'s ticket is confirmed at
 * submission, so it waits for nobody and resolves no recipients.
 */
async function approverUserIdsAbove(
	ctx: ViewerContext,
	issuerId: string,
): Promise<string[]> {
	const issuerRank = highestRank(await roleCodesOf(ctx, issuerId));
	const codes = roleCodesAbove(issuerRank);
	if (codes.length === 0) return [];

	const rows = await ctx.db
		.select({ userId: userRolesTable.userId })
		.from(userRolesTable)
		.innerJoin(rolesTable, eq(userRolesTable.roleId, rolesTable.id))
		.where(inArray(rolesTable.code, codes));
	return [...new Set(rows.map((row) => row.userId))];
}

/** The month a confirmed ticket prices its deduction in. */
function periodOf(value: Date): { year: number; month: number } {
	return { year: value.getUTCFullYear(), month: value.getUTCMonth() + 1 };
}

export interface ViolationAttachment {
	id: string;
	url: string;
	fileName: string | null;
	mimeType: string | null;
	sizeBytes: number | null;
	uploadedById: string | null;
	createdAt: Date;
}

/** One violation ticket as the UI, the print and the tests read it. */
export interface ViolationTicketView {
	id: string;
	code: string;
	state: ViolationState;
	decisionReason: string | null;
	userId: string;
	userName: string;
	userCode: string;
	departmentId: string | null;
	departmentName: string | null;
	issuedById: string;
	issuedByName: string;
	issuedByCode: string;
	confirmedById: string | null;
	confirmedByName: string | null;
	confirmedAt: Date | null;
	rejectedById: string | null;
	rejectedByName: string | null;
	rejectedAt: Date | null;
	createdAt: Date;
	updatedAt: Date;
	attachments: ViolationAttachment[];
}

export interface CreateViolationTicketInput {
	userId: string;
}

export interface ViolationTicketFilter {
	state?: ViolationState | null;
	userId?: string | null;
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** The tickets the caller may act on or filed, newest first. */
export async function listViolationTickets(
	ctx: ViewerContext,
	filter: ViolationTicketFilter = {},
): Promise<ViolationTicketView[]> {
	const scope = authorize(ctx, "violationTickets");
	const viewer = requireViewer(ctx);

	const conditions: (SQL | undefined)[] = [];
	// A draft stays private to its issuer at every scope: nobody else's
	// unsent request is listed, not even to a company-wide role.
	conditions.push(
		or(
			ne(violationTickets.state, "DRAFT"),
			eq(violationTickets.issuedBy, viewer.id),
		),
	);
	if (scope === "DEPARTMENT_ONLY") {
		// A Department Head sees exactly the tickets they filed.
		conditions.push(eq(violationTickets.issuedBy, viewer.id));
	} else if (scope === "COMPANY_WIDE") {
		// HR sees the queue awaiting their decision and their own filings.
		conditions.push(
			or(
				eq(violationTickets.state, "REQ"),
				eq(violationTickets.issuedBy, viewer.id),
			),
		);
	}
	if (filter.state) {
		conditions.push(eq(violationTickets.state, filter.state));
	}
	if (filter.userId) {
		conditions.push(eq(violationTickets.userId, filter.userId));
	}

	const rows = await ctx.db
		.select()
		.from(violationTickets)
		.where(conditions.length > 0 ? and(...conditions) : undefined)
		.orderBy(desc(violationTickets.createdAt));

	return Promise.all(rows.map((row) => toView(ctx, row)));
}

/** One ticket the caller may read, with its people and attachments. */
export async function violationTicketById(
	ctx: ViewerContext,
	id: string,
): Promise<ViolationTicketView> {
	const scope = authorize(ctx, "violationTicket");
	const viewer = requireViewer(ctx);

	const [row] = await ctx.db
		.select()
		.from(violationTickets)
		.where(eq(violationTickets.id, id))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "The violation ticket was not found.");
	}

	if (scope === "DEPARTMENT_ONLY" && row.issuedBy !== viewer.id) {
		throw new DomainError(
			"FORBIDDEN",
			"This violation ticket is outside your authorized scope.",
		);
	}
	// A draft is private to its issuer: nobody else may read it, not even a
	// company-wide role, until the request is submitted.
	if (row.state === "DRAFT" && row.issuedBy !== viewer.id) {
		throw new DomainError(
			"FORBIDDEN",
			"This violation ticket is outside your authorized scope.",
		);
	}

	return toView(ctx, row);
}

/** Resolve the ticket's people and attachments into the read shape. */
async function toView(
	ctx: ViewerContext,
	row: typeof violationTickets.$inferSelect,
): Promise<ViolationTicketView> {
	const [violator, issuer, confirmer, rejecter, department, attachments] =
		await Promise.all([
			loadPerson(ctx, row.userId),
			loadPerson(ctx, row.issuedBy),
			row.confirmedBy ? loadPerson(ctx, row.confirmedBy) : null,
			row.rejectedBy ? loadPerson(ctx, row.rejectedBy) : null,
			row.departmentId
				? ctx.db
						.select({ name: departmentsTable.name })
						.from(departmentsTable)
						.where(eq(departmentsTable.id, row.departmentId))
						.limit(1)
						.then((rows) => rows[0] ?? null)
				: null,
			ctx.db
				.select({
					id: attachmentsTable.id,
					url: attachmentsTable.url,
					fileName: attachmentsTable.fileName,
					mimeType: attachmentsTable.mimeType,
					sizeBytes: attachmentsTable.sizeBytes,
					uploadedById: attachmentsTable.uploadedBy,
					createdAt: attachmentsTable.createdAt,
				})
				.from(attachmentsTable)
				.where(
					and(
						eq(attachmentsTable.ownerType, "VIOLATION_TICKET"),
						eq(attachmentsTable.ownerId, row.id),
					),
				),
		]);

	return {
		id: row.id,
		code: row.code,
		state: row.state as ViolationState,
		decisionReason: row.decisionReason,
		userId: row.userId,
		userName: violator?.name ?? "-",
		userCode: violator?.userCode ?? "-",
		departmentId: row.departmentId,
		departmentName: department?.name ?? null,
		issuedById: row.issuedBy,
		issuedByName: issuer?.name ?? "-",
		issuedByCode: issuer?.userCode ?? "-",
		confirmedById: row.confirmedBy,
		confirmedByName: confirmer?.name ?? null,
		confirmedAt: row.confirmedAt,
		rejectedById: row.rejectedBy,
		rejectedByName: rejecter?.name ?? null,
		rejectedAt: row.rejectedAt,
		createdAt: row.createdAt,
		updatedAt: row.updatedAt,
		attachments: attachments.map((attachment) => ({
			...attachment,
			createdAt: attachment.createdAt,
		})),
	};
}

interface PersonRef {
	name: string;
	userCode: string;
}

async function loadPerson(
	ctx: ViewerContext,
	userId: string,
): Promise<PersonRef | null> {
	const [row] = await ctx.db
		.select({ name: userTable.name, userCode: userTable.userCode })
		.from(userTable)
		.where(eq(userTable.id, userId))
		.limit(1);
	return row ?? null;
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

/** The next `V{YYYY}{MM}-{NNNN}` code, mirroring the task code generator. */
export async function nextViolationCode(ctx: ViewerContext): Promise<string> {
	const now = new Date();
	const prefix = `V${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
	const [row] = await ctx.db
		.select({ value: count() })
		.from(violationTickets)
		.where(like(violationTickets.code, `${prefix}%`));
	const sequence = (row?.value ?? 0) + 1;
	return `${prefix}-${String(sequence).padStart(4, "0")}`;
}

/**
 * File a violation ticket. A `SUPER_ADMIN`'s ticket is confirmed at creation,
 * so it carries its performance effect from the moment it exists.
 */
export async function createViolationTicket(
	ctx: ViewerContext,
	input: CreateViolationTicketInput,
): Promise<ViolationTicketView> {
	const scope = authorize(ctx, "createViolationTicket");
	const issuer = requireViewer(ctx);

	await assertEmployeeInScope(ctx, scope, input.userId);

	const [employee] = await ctx.db
		.select({
			id: userTable.id,
			departmentId: userTable.departmentId,
		})
		.from(userTable)
		.where(eq(userTable.id, input.userId))
		.limit(1);
	if (!employee) {
		throw new DomainError("NOT_FOUND", "The penalized employee was not found.");
	}

	const id = crypto.randomUUID();
	const code = await nextViolationCode(ctx);
	const now = new Date();

	// Filing creates a draft from the employee alone: the penalty document is
	// printed for the penalized employee to write on, and the request is a
	// separate submission carrying the image of the completed document.
	await ctx.db.insert(violationTickets).values({
		id,
		code,
		userId: employee.id,
		departmentId: employee.departmentId,
		issuedBy: issuer.id,
		state: "DRAFT",
		createdAt: now,
		updatedAt: now,
	});

	await recordAuditEvent(ctx, {
		action: "violation.create",
		moduleCode: "performance",
		resourceType: "ViolationTicket",
		resourceId: id,
		newData: {
			code,
			userId: employee.id,
			state: "DRAFT",
		},
	});

	// A draft is a local save: the approvers are notified when the request is
	// submitted (`submitViolationTicket`), not when the draft is created.
	return violationTicketById(ctx, id);
}

/**
 * Submit a draft's penalty request.
 *
 * Only the user who filed the draft may submit it, and only once an image of
 * the completed penalty document is attached — that image is the evidence the
 * decision is made on, so the request does not exist without it. A
 * `SUPER_ADMIN`'s submission confirms the ticket at once: their own tickets
 * never wait in the queue.
 */
export async function submitViolationTicket(
	ctx: ViewerContext,
	id: string,
): Promise<ViolationTicketView> {
	authorize(ctx, "submitViolationTicket");
	const issuer = requireViewer(ctx);

	const [row] = await ctx.db
		.select()
		.from(violationTickets)
		.where(eq(violationTickets.id, id))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "The violation ticket was not found.");
	}
	if (row.issuedBy !== issuer.id) {
		throw new DomainError(
			"FORBIDDEN",
			"Only the user who filed this violation ticket may submit it.",
		);
	}
	if (row.state !== "DRAFT") {
		throw new DomainError(
			"STATE_TRANSITION_INVALID",
			`Only a DRAFT violation ticket can be submitted (current: ${row.state}).`,
		);
	}

	const attachments = await ctx.db
		.select({ id: attachmentsTable.id, mimeType: attachmentsTable.mimeType })
		.from(attachmentsTable)
		.where(
			and(
				eq(attachmentsTable.ownerType, "VIOLATION_TICKET"),
				eq(attachmentsTable.ownerId, row.id),
			),
		);
	const hasDocumentImage = attachments.some((attachment) =>
		attachment.mimeType?.startsWith("image/"),
	);
	if (!hasDocumentImage) {
		throw new DomainError(
			"RULE_VIOLATION",
			"An image of the completed penalty document must be attached before the request is submitted.",
		);
	}

	const now = new Date();
	// The top filing role decides its own tickets at submission.
	const autoConfirmed = hasRole(ctx, "SUPER_ADMIN");

	await ctx.db
		.update(violationTickets)
		.set({
			state: autoConfirmed ? "APP" : "REQ",
			confirmedBy: autoConfirmed ? issuer.id : null,
			confirmedAt: autoConfirmed ? now : null,
			updatedAt: now,
		})
		.where(eq(violationTickets.id, row.id));

	if (autoConfirmed) {
		await applyConfirmedEffect(ctx, row.userId, row.code, row.createdAt);
	}

	await recordAuditEvent(ctx, {
		action: autoConfirmed ? "violation.submit_confirmed" : "violation.submit",
		moduleCode: "performance",
		resourceType: "ViolationTicket",
		resourceId: row.id,
		oldData: { state: row.state },
		newData: { state: autoConfirmed ? "APP" : "REQ" },
	});
	await notify(ctx, {
		template: NOTIFICATION_TEMPLATES.VIOLATION_TICKET_SUBMITTED,
		payload: {
			violationTicketId: row.id,
			violationTicketCode: row.code,
			userId: row.userId,
		},
		relatedType: "violation_ticket",
		relatedId: row.id,
		// The higher roles the approval order waits on for this issuer.
		recipientUserIds: inboxRecipients(
			await approverUserIdsAbove(ctx, row.issuedBy),
			issuer.id,
		),
	});

	return violationTicketById(ctx, row.id);
}

/** Confirm a pending ticket: only a role strictly above the issuer's may. */
export async function confirmViolationTicket(
	ctx: ViewerContext,
	id: string,
): Promise<ViolationTicketView> {
	const scope = authorize(ctx, "confirmViolationTicket");
	const approver = requireViewer(ctx);

	const [row] = await ctx.db
		.select()
		.from(violationTickets)
		.where(eq(violationTickets.id, id))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "The violation ticket was not found.");
	}
	if (scope === "DEPARTMENT_ONLY" && row.departmentId !== approver.departmentId) {
		throw new DomainError(
			"FORBIDDEN",
			"This violation ticket is outside your authorized scope.",
		);
	}
	if (row.state !== "REQ") {
		throw new DomainError(
			"STATE_TRANSITION_INVALID",
			`Only a REQ violation ticket can be confirmed (current: ${row.state}).`,
		);
	}
	await assertApproverAboveIssuer(ctx, row.issuedBy);

	const now = new Date();
	await ctx.db
		.update(violationTickets)
		.set({
			state: "APP",
			confirmedBy: approver.id,
			confirmedAt: now,
			updatedAt: now,
		})
		.where(eq(violationTickets.id, row.id));

	await applyConfirmedEffect(ctx, row.userId, row.code, row.createdAt);

	await recordAuditEvent(ctx, {
		action: "violation.confirm",
		moduleCode: "performance",
		resourceType: "ViolationTicket",
		resourceId: row.id,
		oldData: { state: row.state },
		newData: { state: "APP", confirmedBy: approver.id },
	});
	await notify(ctx, {
		template: NOTIFICATION_TEMPLATES.VIOLATION_TICKET_CONFIRMED,
		payload: {
			violationTicketId: row.id,
			violationTicketCode: row.code,
			userId: row.userId,
			issuedById: row.issuedBy,
		},
		relatedType: "violation_ticket",
		relatedId: row.id,
		// Both sides of the decision hear it: the penalized employee and the
		// issuer who filed the ticket.
		recipientUserIds: inboxRecipients(
			[row.userId, row.issuedBy],
			approver.id,
		),
	});

	return violationTicketById(ctx, row.id);
}

/** Reject a pending ticket, with the reason the issuer needs to act on. */
export async function rejectViolationTicket(
	ctx: ViewerContext,
	id: string,
	reason: string,
): Promise<ViolationTicketView> {
	const scope = authorize(ctx, "rejectViolationTicket");
	const approver = requireViewer(ctx);

	const decisionReason = requiredText(reason, "The rejection reason");

	const [row] = await ctx.db
		.select()
		.from(violationTickets)
		.where(eq(violationTickets.id, id))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "The violation ticket was not found.");
	}
	if (scope === "DEPARTMENT_ONLY" && row.departmentId !== approver.departmentId) {
		throw new DomainError(
			"FORBIDDEN",
			"This violation ticket is outside your authorized scope.",
		);
	}
	if (row.state !== "REQ") {
		throw new DomainError(
			"STATE_TRANSITION_INVALID",
			`Only a REQ violation ticket can be rejected (current: ${row.state}).`,
		);
	}
	await assertApproverAboveIssuer(ctx, row.issuedBy);

	const now = new Date();
	await ctx.db
		.update(violationTickets)
		.set({
			state: "REJ",
			rejectedBy: approver.id,
			rejectedAt: now,
			decisionReason,
			updatedAt: now,
		})
		.where(eq(violationTickets.id, row.id));

	await recordAuditEvent(ctx, {
		action: "violation.reject",
		moduleCode: "performance",
		resourceType: "ViolationTicket",
		resourceId: row.id,
		oldData: { state: row.state },
		newData: { state: "REJ", rejectedBy: approver.id, decisionReason },
	});
	await notify(ctx, {
		template: NOTIFICATION_TEMPLATES.VIOLATION_TICKET_REJECTED,
		payload: {
			violationTicketId: row.id,
			violationTicketCode: row.code,
			userId: row.userId,
			issuedById: row.issuedBy,
			decisionReason,
		},
		relatedType: "violation_ticket",
		relatedId: row.id,
		// The issuer hears why their ticket came back; the penalized employee
		// is not notified of a decision that changes nothing for them.
		recipientUserIds: inboxRecipients([row.issuedBy], approver.id),
	});

	return violationTicketById(ctx, row.id);
}

/**
 * Record the confirmed ticket's KPI effect: one deduction event in the
 * violation's month, after which the summary engine recomputes that month
 * (pricing the deduction and forfeiting its bonus).
 */
async function applyConfirmedEffect(
	ctx: ViewerContext,
	userId: string,
	ticketCode: string,
	violatedAt: Date,
): Promise<void> {
	const period = periodOf(violatedAt);
	await recordKpiEvent(ctx, {
		userId,
		ruleCode: KPI_VIOLATION_TICKET,
		periodYear: period.year,
		periodMonth: period.month,
		note: `Violation ticket ${ticketCode} confirmed.`,
	});
}