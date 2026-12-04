/**
 * Bug report domain service guards.
 *
 * Locks in the behaviors the change's `backend/bug-reports` and
 * `core/authorization` deltas specify: filing is open to every role and never
 * stores a report without its evidence, review is reserved to the technical
 * roles, the lifecycle walks OPEN → IN_PROGRESS → FIXED with conditional
 * claims and an immutable resolution, and reads are scoped to the caller
 * without disclosing a foreign report.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import {
	attachments as attachmentsTable,
	bugReports,
	departments,
	roles,
	user,
	userRoles,
} from "../db/schema";
import { createTestDatabase, type TestDatabase } from "../db/test-db";
import {
	createContext,
	type Viewer,
	type ViewerContext,
} from "../graphql/context";
import {
	bugReportById,
	claimBugReport,
	fileBugReport,
	listBugReports,
	listMyBugReports,
	resolveBugReport,
} from "./bugReports";

const testDbs: TestDatabase[] = [];

afterAll(async () => {
	// Closing the generated databases in parallel keeps the
	// teardown well inside the hook timeout under a loaded server.
	await Promise.all(testDbs.map((testDb) => testDb.close()));
});

/* ------------------------------------------------------------------ */
/* Isolated database + fixtures                                        */
/* ------------------------------------------------------------------ */

type ViewerKey = "employee" | "other" | "head" | "hr" | "super" | "techLead";

interface Fixture {
	db: DatabaseHandle;
	ctx: (key: ViewerKey) => ViewerContext;
	/** A pending-slot upload owned by the given account. */
	pendingImage: (key: ViewerKey, name: string) => Promise<string>;
	reportIds: () => Promise<string[]>;
}

async function createFixture(): Promise<Fixture> {
	const testDb = await createTestDatabase();
	testDbs.push(testDb);
	const db = testDb.db;
	const config = loadConfig({ NODE_ENV: "test" });

	await db
		.insert(departments)
		.values([
			{ id: "dept-eng", code: "ENG", name: "Engineering" },
			{ id: "dept-hq", code: "HQ", name: "Headquarters" },
		])
		.onConflictDoNothing();

	await db
		.insert(roles)
		.values([
			{ id: "role-SUPER_ADMIN", code: "SUPER_ADMIN", name: "Super Admin" },
			{ id: "role-TECH_LEAD", code: "TECH_LEAD", name: "Manager / Tech Lead" },
			{ id: "role-HR_MANAGER", code: "HR_MANAGER", name: "HR Manager" },
			{ id: "role-DEPT_HEAD", code: "DEPT_HEAD", name: "Department Head" },
			{ id: "role-EMPLOYEE", code: "EMPLOYEE", name: "Employee" },
		])
		.onConflictDoNothing();

	const accounts: Array<{
		id: string;
		name: string;
		email: string;
		userCode: string;
		departmentId: string;
		roleId: string;
		roleCode: string;
	}> = [
		{
			id: "u-employee",
			name: "Mina Park",
			email: "employee@mes.local",
			userCode: "EM-001",
			departmentId: "dept-eng",
			roleId: "role-EMPLOYEE",
			roleCode: "EMPLOYEE",
		},
		{
			id: "u-other",
			name: "Ola Other",
			email: "other@mes.local",
			userCode: "EM-002",
			departmentId: "dept-hq",
			roleId: "role-EMPLOYEE",
			roleCode: "EMPLOYEE",
		},
		{
			id: "u-head",
			name: "Diego Alvarez",
			email: "head@mes.local",
			userCode: "DH-001",
			departmentId: "dept-eng",
			roleId: "role-DEPT_HEAD",
			roleCode: "DEPT_HEAD",
		},
		{
			id: "u-hr",
			name: "Hana Suzuki",
			email: "hr@mes.local",
			userCode: "HR-001",
			departmentId: "dept-hq",
			roleId: "role-HR_MANAGER",
			roleCode: "HR_MANAGER",
		},
		{
			id: "u-super",
			name: "Alex Morgan",
			email: "super@mes.local",
			userCode: "SA-001",
			departmentId: "dept-hq",
			roleId: "role-SUPER_ADMIN",
			roleCode: "SUPER_ADMIN",
		},
		{
			id: "u-tech",
			name: "Priya Raman",
			email: "tech@mes.local",
			userCode: "TL-001",
			departmentId: "dept-hq",
			roleId: "role-TECH_LEAD",
			roleCode: "TECH_LEAD",
		},
	];

	await db
		.insert(user)
		.values(
			accounts.map((account) => ({
				id: account.id,
				name: account.name,
				email: account.email,
				userCode: account.userCode,
				departmentId: account.departmentId,
			})),
		)
		.onConflictDoNothing();
	await db
		.insert(userRoles)
		.values(
			accounts.map((account) => ({
				id: `ur-${account.id}`,
				userId: account.id,
				roleId: account.roleId,
			})),
		)
		.onConflictDoNothing();

	const userIdByKey = new Map<ViewerKey, string>([
		["employee", "u-employee"],
		["other", "u-other"],
		["head", "u-head"],
		["hr", "u-hr"],
		["super", "u-super"],
		["techLead", "u-tech"],
	]);
	const viewerByKey = new Map<ViewerKey, Viewer>(
		accounts.map((account) => [
			userIdByKey.entries().find(([, id]) => id === account.id)?.[0] as ViewerKey,
			{
				id: account.id,
				userCode: account.userCode,
				fullName: account.name,
				email: account.email,
				departmentId: account.departmentId,
				isActive: true,
				roleCodes: [account.roleCode as Viewer["roleCodes"][number]],
			},
		]),
	);

	const ctx = (key: ViewerKey): ViewerContext =>
		createContext({
			db,
			config,
			request: { ipAddress: null, userAgent: null },
			viewer: viewerByKey.get(key) as Viewer,
		});

	let imageSeq = 0;
	const pendingImage = async (
		key: ViewerKey,
		name: string,
	): Promise<string> => {
		const id = `attachment-pending-${++imageSeq}`;
		const ownerId = userIdByKey.get(key) as string;
		await db.insert(attachmentsTable).values({
			id,
			ownerType: "PENDING",
			ownerId,
			url: `pending/${id}/${name}`,
			fileName: name,
			mimeType: "image/png",
			sizeBytes: 1024,
			uploadedBy: ownerId,
		});
		return id;
	};

	const reportIds = async (): Promise<string[]> =>
		(await db.select({ id: bugReports.id }).from(bugReports)).map(
			(row) => row.id,
		);

	return { db, ctx, pendingImage, reportIds };
}

/** File one complete report and return its id. */
async function fileComplete(
	fx: Fixture,
	key: ViewerKey,
	overrides: { title?: string; location?: string; evidence?: string[] } = {},
) {
	return fileBugReport(fx.ctx(key), {
		title: overrides.title ?? "Export returns an empty spreadsheet",
		location: overrides.location ?? "Planning → attendance export",
		evidenceAttachmentIds: overrides.evidence ?? [
			await fx.pendingImage(key, "evidence.png"),
		],
	});
}

/* ------------------------------------------------------------------ */
/* Filing                                                              */
/* ------------------------------------------------------------------ */

describe("fileBugReport", () => {
	test("a complete filing creates an OPEN report with its evidence", async () => {
		const fx = await createFixture();
		const evidenceId = await fx.pendingImage("employee", "evidence.png");

		const report = await fileBugReport(fx.ctx("employee"), {
			title: "Export returns an empty spreadsheet",
			location: "Planning → attendance export",
			evidenceAttachmentIds: [evidenceId],
		});

		expect(report.state).toBe("OPEN");
		expect(report.reporterId).toBe("u-employee");
		expect(report.claimedBy).toBeNull();
		expect(report.fixedTitle).toBeNull();
		expect(report.evidence).toHaveLength(1);
		expect(report.evidence[0]?.id).toBe(evidenceId);
		expect(report.createdAt).toBeInstanceOf(Date);

		// The named image is re-owned to the report.
		const [attachment] = await fx.db
			.select()
			.from(attachmentsTable)
			.where(eq(attachmentsTable.id, evidenceId));
		expect(attachment?.ownerType).toBe("BUG_REPORT");
		expect(attachment?.ownerId).toBe(report.id);
	});

	test("every authenticated role may file", async () => {
		const fx = await createFixture();
		for (const key of [
			"employee",
			"other",
			"head",
			"hr",
			"super",
			"techLead",
		] as const) {
			const report = await fileComplete(fx, key);
			expect(report.reporterId).toBe(
				{
					employee: "u-employee",
					other: "u-other",
					head: "u-head",
					hr: "u-hr",
					super: "u-super",
					techLead: "u-tech",
				}[key],
			);
		}
		expect(await fx.reportIds()).toHaveLength(6);
	});

	test("a filing without evidence is refused and stores nothing", async () => {
		const fx = await createFixture();
		await expect(
			fileBugReport(fx.ctx("employee"), {
				title: "Broken",
				location: "Somewhere",
				evidenceAttachmentIds: [],
			}),
		).rejects.toThrow("At least one image is required.");
		expect(await fx.reportIds()).toHaveLength(0);
	});

	test("a missing title or location is refused and stores nothing", async () => {
		const fx = await createFixture();
		const evidenceId = await fx.pendingImage("employee", "evidence.png");
		await expect(
			fileBugReport(fx.ctx("employee"), {
				title: "   ",
				location: "Somewhere",
				evidenceAttachmentIds: [evidenceId],
			}),
		).rejects.toThrow("The report's title is required.");
		await expect(
			fileBugReport(fx.ctx("employee"), {
				title: "Broken",
				location: "",
				evidenceAttachmentIds: [evidenceId],
			}),
		).rejects.toThrow("Where the error occurred is required.");
		expect(await fx.reportIds()).toHaveLength(0);

		// The refused filings left the image un-adopted.
		const [attachment] = await fx.db
			.select()
			.from(attachmentsTable)
			.where(eq(attachmentsTable.id, evidenceId));
		expect(attachment?.ownerType).toBe("PENDING");
	});

	test("a foreign or owned-elsewhere image is refused", async () => {
		const fx = await createFixture();
		const foreignId = await fx.pendingImage("other", "evidence.png");
		await expect(
			fileBugReport(fx.ctx("employee"), {
				title: "Broken",
				location: "Somewhere",
				evidenceAttachmentIds: [foreignId],
			}),
		).rejects.toThrow("Every image must be one you uploaded for this report.");
		expect(await fx.reportIds()).toHaveLength(0);

		// An already-adopted image cannot be filed a second time.
		const own = await fileComplete(fx, "employee");
		await expect(
			fileBugReport(fx.ctx("employee"), {
				title: "Broken again",
				location: "Somewhere",
				evidenceAttachmentIds: [own.evidence[0]?.id ?? ""],
			}),
		).rejects.toThrow("Every image must be one you uploaded for this report.");
		expect(await fx.reportIds()).toHaveLength(1);
	});
});

/* ------------------------------------------------------------------ */
/* Lifecycle                                                            */
/* ------------------------------------------------------------------ */

describe("bug report lifecycle", () => {
	test("a claim moves an OPEN report to IN_PROGRESS with its claimant", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "employee");

		const claimed = await claimBugReport(fx.ctx("techLead"), report.id);
		expect(claimed.state).toBe("IN_PROGRESS");
		expect(claimed.claimedBy).toBe("u-tech");
		expect(claimed.claimedAt).toBeInstanceOf(Date);
	});

	test("only an OPEN report can be claimed; a second claim fails", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "employee");
		await claimBugReport(fx.ctx("techLead"), report.id);

		// A second claim — by the same or another reviewer — is an invalid
		// transition that leaves the first claimant recorded.
		await expect(
			claimBugReport(fx.ctx("super"), report.id),
		).rejects.toThrow("Only an open report can be claimed.");
		const [row] = await fx.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.id, report.id));
		expect(row?.claimedBy).toBe("u-tech");
	});

	test("a fixed report cannot be claimed", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "employee");
		const afterFixId = await fx.pendingImage("techLead", "after-fix.png");
		await resolveBugReport(fx.ctx("techLead"), report.id, {
			fixedTitle: "Empty export",
			fixedContent: "The export ignored the date filter; it now applies it.",
			afterFixAttachmentIds: [afterFixId],
		});

		await expect(
			claimBugReport(fx.ctx("techLead"), report.id),
		).rejects.toThrow("Only an open report can be claimed.");
	});

	test("a resolution records the fix and its after-fix images", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "employee");
		await claimBugReport(fx.ctx("techLead"), report.id);

		const afterFixId = await fx.pendingImage("techLead", "after-fix.png");
		const resolved = await resolveBugReport(fx.ctx("techLead"), report.id, {
			fixedTitle: "Empty export",
			fixedContent: "The export ignored the date filter; it now applies it.",
			afterFixAttachmentIds: [afterFixId],
		});

		expect(resolved.state).toBe("FIXED");
		expect(resolved.fixedTitle).toBe("Empty export");
		expect(resolved.fixedContent).toContain("date filter");
		expect(resolved.resolvedBy).toBe("u-tech");
		expect(resolved.resolvedAt).toBeInstanceOf(Date);
		expect(
			resolved.evidence.some((attachment) => attachment.id === afterFixId),
		).toBe(true);

		const [attachment] = await fx.db
			.select()
			.from(attachmentsTable)
			.where(eq(attachmentsTable.id, afterFixId));
		expect(attachment?.ownerType).toBe("BUG_REPORT");
		expect(attachment?.ownerId).toBe(report.id);
	});

	test("an incomplete fix record is refused and changes nothing", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "employee");
		const afterFixId = await fx.pendingImage("techLead", "after-fix.png");

		await expect(
			resolveBugReport(fx.ctx("techLead"), report.id, {
				fixedTitle: "Empty export",
				fixedContent: "  ",
				afterFixAttachmentIds: [afterFixId],
			}),
		).rejects.toThrow("What was fixed is required.");
		await expect(
			resolveBugReport(fx.ctx("techLead"), report.id, {
				fixedTitle: "Empty export",
				fixedContent: "Fixed the filter.",
				afterFixAttachmentIds: [],
			}),
		).rejects.toThrow("At least one image is required.");

		const [row] = await fx.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.id, report.id));
		expect(row?.state).toBe("OPEN");
		expect(row?.resolvedBy).toBeNull();
	});

	test("a fixed report's resolution is immutable", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "employee");
		const afterFixId = await fx.pendingImage("techLead", "after-fix.png");
		const resolved = await resolveBugReport(fx.ctx("techLead"), report.id, {
			fixedTitle: "Empty export",
			fixedContent: "The export ignored the date filter; it now applies it.",
			afterFixAttachmentIds: [afterFixId],
		});

		await expect(
			resolveBugReport(fx.ctx("super"), report.id, {
				fixedTitle: "Another fix",
				fixedContent: "Rewrote everything.",
				afterFixAttachmentIds: [
					await fx.pendingImage("super", "after-fix.png"),
				],
			}),
		).rejects.toThrow("A fixed report cannot be resolved again.");

		const again = await bugReportById(fx.ctx("techLead"), report.id);
		expect(again.state).toBe("FIXED");
		expect(again.fixedTitle).toBe(resolved.fixedTitle);
		expect(again.fixedContent).toBe(resolved.fixedContent);
		expect(again.resolvedBy).toBe(resolved.resolvedBy);
		expect(again.resolvedAt).toEqual(resolved.resolvedAt);
	});
});

/* ------------------------------------------------------------------ */
/* Visibility and authorization                                        */
/* ------------------------------------------------------------------ */

describe("bug report visibility", () => {
	test("a reporter's list holds only their own reports", async () => {
		const fx = await createFixture();
		await fileComplete(fx, "employee", { title: "Mine" });
		await fileComplete(fx, "employee", { title: "Mine too" });
		await fileComplete(fx, "other", { title: "Theirs" });

		const page = await listMyBugReports(fx.ctx("employee"), {}, 0, 20);
		expect(page.totalCount).toBe(2);
		expect(page.nodes.map((row) => row.title)).toEqual(["Mine too", "Mine"]);
	});

	test("a reviewer's list holds every report, newest first, paginated", async () => {
		const fx = await createFixture();
		for (const title of ["First", "Second", "Third", "Fourth"]) {
			await fileComplete(fx, "employee", { title });
			// A distinct creation time keeps the newest-first order stable.
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		await fileComplete(fx, "other", { title: "Their own" });

		const page = await listBugReports(fx.ctx("techLead"), {}, 0, 2);
		expect(page.totalCount).toBe(5);
		expect(page.nodes.map((row) => row.title)).toEqual([
			"Their own",
			"Fourth",
		]);

		const second = await listBugReports(fx.ctx("techLead"), {}, 2, 2);
		expect(second.nodes.map((row) => row.title)).toEqual(["Third", "Second"]);
	});

	test("a foreign report answers like one that does not exist", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "other");

		await expect(
			bugReportById(fx.ctx("employee"), report.id),
		).rejects.toThrow("The bug report was not found.");
		await expect(
			bugReportById(fx.ctx("employee"), "no-such-report"),
		).rejects.toThrow("The bug report was not found.");
	});

	test("a reviewer reads any report; its reporter reads their own", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "other");

		const byReviewer = await bugReportById(fx.ctx("super"), report.id);
		expect(byReviewer.id).toBe(report.id);
		const byReporter = await bugReportById(fx.ctx("other"), report.id);
		expect(byReporter.id).toBe(report.id);
	});

	test("review operations are refused for non-reviewers", async () => {
		const fx = await createFixture();
		const report = await fileComplete(fx, "employee");
		const afterFixId = await fx.pendingImage("employee", "after-fix.png");

		for (const key of ["employee", "other", "head", "hr"] as const) {
			await expect(listBugReports(fx.ctx(key))).rejects.toThrow(
				"You do not have permission",
			);
			await expect(
				claimBugReport(fx.ctx(key), report.id),
			).rejects.toThrow("You do not have permission");
			await expect(
				resolveBugReport(fx.ctx(key), report.id, {
					fixedTitle: "Fixed",
					fixedContent: "Fixed it.",
					afterFixAttachmentIds: [afterFixId],
				}),
			).rejects.toThrow("You do not have permission");
		}

		const [row] = await fx.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.id, report.id));
		expect(row?.state).toBe("OPEN");
		expect(row?.resolvedBy).toBeNull();
	});
});