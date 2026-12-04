/**
 * Bug report domain service.
 *
 * Owns the bug-report module's behavior: any signed-in user files a report
 * with the images taken where the error occurred, a reviewer claims it, and
 * a reviewer resolves it with the record of the fix. Authorization and record
 * scoping are enforced here, before any read is returned or any write is
 * committed, so a direct API call cannot bypass the rules the UI applies.
 *
 * Business rules encoded here:
 * - Filing is open to every authenticated role; a report may not exist
 *   without its evidence — the filing names attachments uploaded to the
 *   caller's own pending slot, which the filing re-owns to the report.
 * - Review — reading every report, claiming, resolving — is reserved to
 *   `SUPER_ADMIN` and `TECH_LEAD`; anyone else reads only their own reports
 *   and a report outside their scope answers like one that does not exist.
 * - The lifecycle walks `OPEN` → `IN_PROGRESS` → `FIXED`: a claim moves an
 *   `OPEN` report to `IN_PROGRESS` with the claimant recorded, a resolution
 *   moves it to `FIXED` with the fix record and the after-fix images, and a
 *   report already `FIXED` never transitions again.
 * - Evidence attaches through the shared `attachments` store under the
 *   `BUG_REPORT` owner, readable by the report's reporter and reviewers.
 */

import { and, count, desc, eq, inArray, type SQL } from "drizzle-orm";
import {
	attachments as attachmentsTable,
	bugReports,
} from "../db/schema";
import { authorize, hasRole, requireViewer } from "../graphql/access";
import type { ViewerContext } from "../graphql/context";
import { DomainError } from "../graphql/errors";

/* ------------------------------------------------------------------ */
/* Documented values                                                   */
/* ------------------------------------------------------------------ */

/** The lifecycle this module walks: filed, claimed, resolved. */
export const BUG_REPORT_STATE_CODES = [
	"OPEN",
	"IN_PROGRESS",
	"FIXED",
] as const;
export type BugReportState = (typeof BUG_REPORT_STATE_CODES)[number];

/** The owner kind a pending upload carries before a mutation adopts it. */
const PENDING_OWNER_TYPE = "PENDING";
/** The owner kind a report's evidence carries. */
const BUG_REPORT_OWNER_TYPE = "BUG_REPORT";

/**
 * Most images one report may carry as evidence, and one resolution as
 * after-fix proof. Screenshots are large; a handful per report is already
 * more than a reproducible error needs.
 */
const MAX_IMAGES_PER_REPORT = 5;

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

/** One stored image a report owns. */
export interface BugReportAttachment {
	id: string;
	url: string;
	fileName: string | null;
	mimeType: string | null;
	sizeBytes: number | null;
}

/** One report as a permitted viewer reads it. */
export interface BugReportView {
	id: string;
	reporterId: string;
	title: string;
	location: string;
	state: BugReportState;
	claimedBy: string | null;
	claimedAt: Date | null;
	fixedTitle: string | null;
	fixedContent: string | null;
	resolvedBy: string | null;
	resolvedAt: Date | null;
	createdAt: Date;
	evidence: BugReportAttachment[];
}

export interface FileBugReportInput {
	title: string;
	location: string;
	/** Attachments from the caller's pending slot; at least one is required. */
	evidenceAttachmentIds: readonly string[];
}

export interface ResolveBugReportInput {
	fixedTitle: string;
	fixedContent: string;
	/** The reviewer's pending-slot uploads; at least one is required. */
	afterFixAttachmentIds: readonly string[];
}

export interface BugReportFilter {
	state?: BugReportState | null;
}

export interface BugReportListResult {
	nodes: BugReportView[];
	totalCount: number;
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

/** Whether the caller may read every report and act on any of them. */
function isReviewer(ctx: ViewerContext): boolean {
	return hasRole(ctx, "SUPER_ADMIN", "TECH_LEAD");
}

/** Assert the named image count is one a report may carry. */
function assertImageCount(attachmentIds: readonly string[]): void {
	if (attachmentIds.length === 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"At least one image is required.",
		);
	}
	if (attachmentIds.length > MAX_IMAGES_PER_REPORT) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`A report carries at most ${MAX_IMAGES_PER_REPORT} images.`,
		);
	}
}

/**
 * Assert every named attachment is the caller's own pending-slot upload, not
 * yet adopted — a foreign upload, an already-owned attachment, or an unknown
 * id fails, so a rejected mutation changes nothing.
 */
async function assertOwnedPendingImages(
	ctx: ViewerContext,
	attachmentIds: readonly string[],
): Promise<void> {
	const viewer = requireViewer(ctx);
	const rows = await ctx.db
		.select({ id: attachmentsTable.id })
		.from(attachmentsTable)
		.where(
			and(
				inArray(attachmentsTable.id, [...attachmentIds]),
				eq(attachmentsTable.ownerType, PENDING_OWNER_TYPE),
				eq(attachmentsTable.ownerId, viewer.id),
				eq(attachmentsTable.uploadedBy, viewer.id),
			),
		);
	if (rows.length !== attachmentIds.length) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Every image must be one you uploaded for this report.",
		);
	}
}

/** Re-own validated pending uploads to the report they belong to. */
async function adoptImages(
	ctx: ViewerContext,
	attachmentIds: readonly string[],
	reportId: string,
): Promise<void> {
	await ctx.db
		.update(attachmentsTable)
		.set({ ownerType: BUG_REPORT_OWNER_TYPE, ownerId: reportId })
		.where(inArray(attachmentsTable.id, [...attachmentIds]));
}

/** The evidence images each given report owns, grouped by report id. */
async function evidenceByReport(
	ctx: ViewerContext,
	reportIds: readonly string[],
): Promise<Map<string, BugReportAttachment[]>> {
	const grouped = new Map<string, BugReportAttachment[]>();
	if (reportIds.length === 0) return grouped;

	const rows = await ctx.db
		.select({
			id: attachmentsTable.id,
			ownerId: attachmentsTable.ownerId,
			url: attachmentsTable.url,
			fileName: attachmentsTable.fileName,
			mimeType: attachmentsTable.mimeType,
			sizeBytes: attachmentsTable.sizeBytes,
		})
		.from(attachmentsTable)
		.where(
			and(
				eq(attachmentsTable.ownerType, BUG_REPORT_OWNER_TYPE),
				inArray(attachmentsTable.ownerId, [...reportIds]),
			),
		);

	for (const row of rows) {
		const list = grouped.get(row.ownerId) ?? [];
		list.push({
			id: row.id,
			url: row.url,
			fileName: row.fileName,
			mimeType: row.mimeType,
			sizeBytes: row.sizeBytes,
		});
		grouped.set(row.ownerId, list);
	}
	return grouped;
}

/** The read shape of one row, with its evidence attached. */
async function toView(
	ctx: ViewerContext,
	row: typeof bugReports.$inferSelect,
): Promise<BugReportView> {
	const evidence = await evidenceByReport(ctx, [row.id]);
	return {
		id: row.id,
		reporterId: row.reporterId,
		title: row.title,
		location: row.location,
		state: row.state as BugReportState,
		claimedBy: row.claimedBy,
		claimedAt: row.claimedAt,
		fixedTitle: row.fixedTitle,
		fixedContent: row.fixedContent,
		resolvedBy: row.resolvedBy,
		resolvedAt: row.resolvedAt,
		createdAt: row.createdAt,
		evidence: evidence.get(row.id) ?? [],
	};
}

/** Newest first, with the id breaking ties so pages never repeat a row. */
function newestFirst(): SQL {
	return desc(bugReports.createdAt);
}

/** One page of reports under a filter, plus the total the filter matches. */
async function pageOf(
	ctx: ViewerContext,
	where: SQL | undefined,
	filter: BugReportFilter,
	offset: number,
	limit: number,
): Promise<BugReportListResult> {
	const conditions: (SQL | undefined)[] = [where];
	if (filter.state) {
		conditions.push(eq(bugReports.state, filter.state));
	}
	const filtered = and(...conditions);

	const [countRow] = await ctx.db
		.select({ value: count() })
		.from(bugReports)
		.where(filtered);
	const rows = await ctx.db
		.select()
		.from(bugReports)
		.where(filtered)
		.orderBy(newestFirst(), desc(bugReports.id))
		.limit(limit)
		.offset(offset);

	const grouped = await evidenceByReport(
		ctx,
		rows.map((row) => row.id),
	);
	return {
		nodes: rows.map((row) => ({
			id: row.id,
			reporterId: row.reporterId,
			title: row.title,
			location: row.location,
			state: row.state as BugReportState,
			claimedBy: row.claimedBy,
			claimedAt: row.claimedAt,
			fixedTitle: row.fixedTitle,
			fixedContent: row.fixedContent,
			resolvedBy: row.resolvedBy,
			resolvedAt: row.resolvedAt,
			createdAt: row.createdAt,
			evidence: grouped.get(row.id) ?? [],
		})),
		totalCount: countRow?.value ?? 0,
	};
}

/* ------------------------------------------------------------------ */
/* Writes                                                              */
/* ------------------------------------------------------------------ */

/**
 * File a report with its evidence.
 *
 * The report is created only once its images are named and validated, so no
 * report is ever stored without the evidence the filing requires.
 */
export async function fileBugReport(
	ctx: ViewerContext,
	input: FileBugReportInput,
): Promise<BugReportView> {
	authorize(ctx, "fileBugReport");
	const viewer = requireViewer(ctx);

	const title = requiredText(input.title, "The report's title");
	const location = requiredText(input.location, "Where the error occurred");

	const evidenceIds = [...input.evidenceAttachmentIds];
	assertImageCount(evidenceIds);

	// Validate every named image before the report exists, so a rejected
	// filing stores nothing at all.
	await assertOwnedPendingImages(ctx, evidenceIds);

	const id = crypto.randomUUID();
	await ctx.db.insert(bugReports).values({
		id,
		reporterId: viewer.id,
		title,
		location,
		state: "OPEN",
	});

	await adoptImages(ctx, evidenceIds, id);

	const [row] = await ctx.db
		.select()
		.from(bugReports)
		.where(eq(bugReports.id, id))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "The bug report was not found.");
	}
	return toView(ctx, row);
}

/**
 * Claim an `OPEN` report for fixing.
 *
 * The transition is a conditional update on `state = 'OPEN'`, so two
 * simultaneous claims cannot both succeed: the loser is told the transition
 * is invalid and the first claimant's row is untouched.
 */
export async function claimBugReport(
	ctx: ViewerContext,
	id: string,
): Promise<BugReportView> {
	authorize(ctx, "claimBugReport");
	const viewer = requireViewer(ctx);

	const claimedAt = new Date();
	const updated = await ctx.db
		.update(bugReports)
		.set({ state: "IN_PROGRESS", claimedBy: viewer.id, claimedAt })
		.where(and(eq(bugReports.id, id), eq(bugReports.state, "OPEN")))
		.returning();

	const row = updated[0];
	if (!row) {
		// Distinguish a missing report from an invalid transition, without
		// disclosing a report outside the caller's scope.
		const [existing] = await ctx.db
			.select({ id: bugReports.id })
			.from(bugReports)
			.where(eq(bugReports.id, id))
			.limit(1);
		if (!existing) {
			throw new DomainError("NOT_FOUND", "The bug report was not found.");
		}
		throw new DomainError(
			"STATE_TRANSITION_INVALID",
			"Only an open report can be claimed.",
		);
	}
	return toView(ctx, row);
}

/**
 * Resolve a report with its fix record.
 *
 * A report in `OPEN` or `IN_PROGRESS` may be resolved; one already `FIXED`
 * may not transition again. The after-fix images are the reviewer's own
 * pending-slot uploads, adopted by the resolution.
 */
export async function resolveBugReport(
	ctx: ViewerContext,
	id: string,
	input: ResolveBugReportInput,
): Promise<BugReportView> {
	authorize(ctx, "resolveBugReport");
	const viewer = requireViewer(ctx);

	const fixedTitle = requiredText(input.fixedTitle, "The fixed record's title");
	const fixedContent = requiredText(
		input.fixedContent,
		"What was fixed",
	);
	const afterFixIds = [...input.afterFixAttachmentIds];
	assertImageCount(afterFixIds);

	const [row] = await ctx.db
		.select()
		.from(bugReports)
		.where(eq(bugReports.id, id))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "The bug report was not found.");
	}
	if (row.state === "FIXED") {
		throw new DomainError(
			"STATE_TRANSITION_INVALID",
			"A fixed report cannot be resolved again.",
		);
	}

	// Validate the images before anything is written, so a rejected
	// resolution changes nothing.
	await assertOwnedPendingImages(ctx, afterFixIds);

	const resolvedAt = new Date();
	await ctx.db
		.update(bugReports)
		.set({
			state: "FIXED",
			fixedTitle,
			fixedContent,
			resolvedBy: viewer.id,
			resolvedAt,
		})
		.where(eq(bugReports.id, id));

	await adoptImages(ctx, afterFixIds, id);

	const [resolved] = await ctx.db
		.select()
		.from(bugReports)
		.where(eq(bugReports.id, id))
		.limit(1);
	if (!resolved) {
		throw new DomainError("NOT_FOUND", "The bug report was not found.");
	}
	return toView(ctx, resolved);
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

/** The caller's own reports, newest first, paginated. */
export async function listMyBugReports(
	ctx: ViewerContext,
	filter: BugReportFilter = {},
	offset = 0,
	limit = 20,
): Promise<BugReportListResult> {
	authorize(ctx, "myBugReports");
	const viewer = requireViewer(ctx);
	return pageOf(
		ctx,
		eq(bugReports.reporterId, viewer.id),
		filter,
		offset,
		limit,
	);
}

/** Every report, for reviewers only, newest first, paginated. */
export async function listBugReports(
	ctx: ViewerContext,
	filter: BugReportFilter = {},
	offset = 0,
	limit = 20,
): Promise<BugReportListResult> {
	authorize(ctx, "bugReports");
	return pageOf(ctx, undefined, filter, offset, limit);
}

/**
 * One report the caller may read: a reviewer reads any, a reporter reads
 * their own, and anyone else is refused like the report does not exist.
 */
export async function bugReportById(
	ctx: ViewerContext,
	id: string,
): Promise<BugReportView> {
	authorize(ctx, "bugReport");

	const [row] = await ctx.db
		.select()
		.from(bugReports)
		.where(eq(bugReports.id, id))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "The bug report was not found.");
	}
	if (!isReviewer(ctx) && row.reporterId !== requireViewer(ctx).id) {
		throw new DomainError("NOT_FOUND", "The bug report was not found.");
	}
	return toView(ctx, row);
}