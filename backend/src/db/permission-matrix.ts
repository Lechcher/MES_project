/**
 * The permission catalog and the reviewed default role matrix.
 *
 * This module is the shared source of truth for:
 * - the seed (`./seed`) writes these catalog rows and default grants, and
 * - the authorization layer (`../graphql/access`) falls back to the default
 *   grants for a viewer constructed without an explicit effective set, so the
 *   documented defaults and the seeded rows can never drift apart.
 *
 * Every protected operation in `OPERATIONS` names exactly one of these codes;
 * the codes below cover the seven modules.
 */

export interface PermissionSeed {
	readonly code: string;
	readonly moduleCode: string;
	readonly description: string;
}

export const PERMISSION_SEED: readonly PermissionSeed[] = [
	{
		code: "jobs.ticket.create",
		moduleCode: "jobs",
		description: "Create / allocate a ticket (REQ).",
	},
	{
		code: "jobs.ticket.view",
		moduleCode: "jobs",
		description: "Read the ticket board and work queue.",
	},
	{
		code: "jobs.ticket.accept_report",
		moduleCode: "jobs",
		description: "Accept a task (ACT) and report (PEN).",
	},
	{
		code: "jobs.ticket.approve_return",
		moduleCode: "jobs",
		description: "Approve (APP) or return (REJ) a report.",
	},
	{
		code: "jobs.ticket.cancel",
		moduleCode: "jobs",
		description: "Cancel a ticket (CAN).",
	},
	{
		code: "jobs.ticket.reschedule",
		moduleCode: "jobs",
		description: "Move a ticket's dates on the schedule board.",
	},
	{
		code: "jobs.ticket.request_extension",
		moduleCode: "jobs",
		description: "Request an extension or explain a late submission.",
	},
	{
		code: "jobs.ticket.print_export",
		moduleCode: "jobs",
		description: "Print ticket slips / export task data.",
	},
	{
		code: "jobs.project.view",
		moduleCode: "jobs",
		description: "Read the project registry.",
	},
	{
		code: "jobs.ticket.manage",
		moduleCode: "jobs",
		description: "Edit, delete, duplicate, or import tickets.",
	},
	{
		code: "planning.calendar.view",
		moduleCode: "planning",
		description: "View the attendance matrix calendar and planning records.",
	},
	{
		code: "planning.leave.register",
		moduleCode: "planning",
		description: "Register a leave request.",
	},
	{
		code: "planning.leave.approve",
		moduleCode: "planning",
		description: "Approve leave requests / work.",
	},
	{
		code: "planning.leave.assign_penalty",
		moduleCode: "planning",
		description: "Assign penalty leave codes (UAL, USL).",
	},
	{
		code: "planning.print_export",
		moduleCode: "planning",
		description: "Print leave requests / export attendance data.",
	},
	{
		code: "performance.kpi.view_personal",
		moduleCode: "performance",
		description: "View the personal KPI dashboard.",
	},
	{
		code: "performance.audit.level3_view",
		moduleCode: "performance",
		description: "View Audit Level 3 (employees in a department).",
	},
	{
		code: "performance.audit.level1_2_view",
		moduleCode: "performance",
		description: "View Audit Levels 1 & 2 (company / department).",
	},
	{
		code: "performance.print_export",
		moduleCode: "performance",
		description: "Print / export KPI and audit reports.",
	},
	{
		code: "performance.violation.create",
		moduleCode: "performance",
		description: "File a violation ticket against an employee.",
	},
	{
		code: "performance.violation.approve",
		moduleCode: "performance",
		description: "Confirm or reject a violation ticket.",
	},
	{
		code: "settings.users.manage",
		moduleCode: "settings",
		description: "Manage accounts (create/edit/reset/lock).",
	},
	{
		code: "settings.rbac.manage",
		moduleCode: "settings",
		description: "Manage RBAC authorization.",
	},
	{
		code: "settings.webhook.manage",
		moduleCode: "settings",
		description: "Manage the Telegram webhook configuration.",
	},
	{
		code: "settings.telegram.manage",
		moduleCode: "settings",
		description: "Manage Telegram bot settings, AI models, and viewer links.",
	},
	{
		code: "settings.org.manage",
		moduleCode: "settings",
		description: "Manage the org structure and application settings.",
	},
	{
		code: "settings.department.view",
		moduleCode: "settings",
		description: "Read the department / division registry.",
	},
	{
		code: "settings.notifications.manage",
		moduleCode: "settings",
		description: "Administer system notifications.",
	},
	{
		code: "auditlog.view",
		moduleCode: "audit-log",
		description: "View the system-wide activity stream.",
	},
	{
		code: "auditlog.module.view",
		moduleCode: "audit-log",
		description: "View per-module activity.",
	},
	{
		code: "auditlog.export",
		moduleCode: "audit-log",
		description: "Export filtered audit events.",
	},
	{
		code: "shoptify.store.manage",
		moduleCode: "shoptify",
		description: "Connect / deactivate Shopify stores.",
	},
	{
		code: "shoptify.order.view",
		moduleCode: "shoptify",
		description: "View orders and order detail across stores.",
	},
	{
		code: "shoptify.order.manage",
		moduleCode: "shoptify",
		description: "Flag order exceptions and edit internal annotations.",
	},
	{
		code: "shoptify.fulfillment.create",
		moduleCode: "shoptify",
		description: "Fulfill orders in bulk with tracking details.",
	},
	{
		code: "shoptify.catalog.manage",
		moduleCode: "shoptify",
		description: "Sync catalog and update inventory / prices in bulk.",
	},
	{
		code: "shoptify.customer.manage",
		moduleCode: "shoptify",
		description: "Manage customer blacklist / high-risk flags.",
	},
	{
		code: "shoptify.finance.manage",
		moduleCode: "shoptify",
		description: "Record payouts and per-order expense components.",
	},
	{
		code: "shoptify.automation.manage",
		moduleCode: "shoptify",
		description: "Create / edit automation rules.",
	},
	{
		code: "shoptify.discount.manage",
		moduleCode: "shoptify",
		description: "Create, edit, activate, deactivate, and delete discounts.",
	},
	{
		code: "shoptify.analytics.view",
		moduleCode: "shoptify",
		description: "View the commerce analytics dashboard.",
	},
	{
		code: "shoptify.export",
		moduleCode: "shoptify",
		description: "Export order and catalog listings.",
	},
	{
		code: "bug-reports.report.create",
		moduleCode: "bug-reports",
		description: "File an error report with its evidence.",
	},
	{
		code: "bug-reports.review.read",
		moduleCode: "bug-reports",
		description: "Read every filed error report (review history).",
	},
	{
		code: "bug-reports.review.claim",
		moduleCode: "bug-reports",
		description: "Claim a report for fixing (IN_PROGRESS).",
	},
	{
		code: "bug-reports.review.resolve",
		moduleCode: "bug-reports",
		description: "Resolve a report with its fix record (FIXED).",
	},
] as const;

/** The five system codes the seeded roles carry. */
import type { RoleCode } from "./enums";

const DEPT_HEAD_PERMISSIONS = [
	"jobs.ticket.create",
	"jobs.ticket.view",
	"jobs.ticket.accept_report",
	"jobs.ticket.approve_return",
	"jobs.ticket.cancel",
	"jobs.ticket.reschedule",
	"jobs.ticket.request_extension",
	"jobs.ticket.print_export",
	"jobs.project.view",
	"jobs.ticket.manage",
	"planning.calendar.view",
	"planning.leave.register",
	"planning.leave.approve",
	"planning.print_export",
	"performance.kpi.view_personal",
	"performance.audit.level3_view",
	"performance.print_export",
	"performance.violation.create",
	"bug-reports.report.create",
	// Org reads serve the department-scoped screens (assignee pickers).
	"settings.department.view",
] as const;

const EMPLOYEE_PERMISSIONS = [
	"jobs.ticket.view",
	"jobs.ticket.accept_report",
	"jobs.ticket.cancel",
	"jobs.ticket.reschedule",
	"jobs.ticket.request_extension",
	"jobs.ticket.print_export",
	"planning.calendar.view",
	"planning.leave.register",
	"planning.print_export",
	"performance.kpi.view_personal",
	"performance.print_export",
	"bug-reports.report.create",
] as const;

/** Mirrors the documented role → permission matrix (the seeded defaults). */
export function permissionsForRole(roleCode: string): string[] {
	switch (roleCode) {
		case "SUPER_ADMIN":
			return PERMISSION_SEED.map((permission) => permission.code);
		case "TECH_LEAD":
			return PERMISSION_SEED.filter(
				(permission) =>
					permission.code !== "settings.users.manage" &&
					// Penalty-leave assignment belongs to HR and Super Admin;
					// a Tech Lead manages work, not attendance discipline.
					permission.code !== "planning.leave.assign_penalty" &&
					permission.code !== "performance.violation.create" &&
					permission.code !== "performance.violation.approve",
			).map((permission) => permission.code);
		case "HR_MANAGER":
			return PERMISSION_SEED.filter(
				(permission) =>
					permission.code !== "settings.rbac.manage" &&
					permission.code !== "settings.webhook.manage" &&
					permission.code !== "settings.telegram.manage" &&
					permission.code !== "settings.org.manage" &&
					permission.moduleCode !== "audit-log" &&
					permission.moduleCode !== "shoptify" &&
					// Review is reserved to the technical roles; HR files reports
					// like every other role but does not review them.
					!permission.code.startsWith("bug-reports.review."),
			).map((permission) => permission.code);
		case "DEPT_HEAD":
			return [...DEPT_HEAD_PERMISSIONS];
		case "EMPLOYEE":
			return [...EMPLOYEE_PERMISSIONS];
		default:
			// A custom role's grants come from its own matrix rows.
			return [];
	}
}

/** The union of the documented defaults for a viewer's roles. */
export function defaultPermissionsFor(
	roleCodes: readonly RoleCode[],
): ReadonlySet<string> {
	const codes = new Set<string>();
	for (const roleCode of roleCodes) {
		for (const code of permissionsForRole(roleCode)) codes.add(code);
	}
	return codes;
}
