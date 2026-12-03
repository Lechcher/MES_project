import { afterAll, describe, expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import {
	attachments as attachmentsTable,
	departments,
	kpiMonthlySummaries,
	kpiScoreEvents,
	notifications as notificationsTable,
	roles,
	systemAuditLogs,
	user,
	userNotifications,
	userRoles,
	violationTickets,
} from "../db/schema";
import { createTestDatabase, type TestDatabase } from "../db/test-db";
import {
	createContext,
	type Viewer,
	type ViewerContext,
} from "../graphql/context";
import { NOTIFICATION_TEMPLATES } from "./notifications";
import {
	confirmViolationTicket,
	createViolationTicket,
	listViolationTickets,
	rejectViolationTicket,
	submitViolationTicket,
	violationTicketById,
} from "./violations";

const testDbs: TestDatabase[] = [];

afterAll(async () => {
	// Closing the generated databases in parallel keeps the
	// teardown well inside the hook timeout under a loaded server.
	await Promise.all(testDbs.map((testDb) => testDb.close()));
});

/* ------------------------------------------------------------------ */
/* Isolated database + fixtures                                        */
/* ------------------------------------------------------------------ */

interface Fixture {
	db: DatabaseHandle;
	viewer: (key: ViewerKey) => Viewer;
	ctx: (viewer: Viewer) => ViewerContext;
	employeeId: string;
	otherEmployeeId: string;
}

type ViewerKey = "employee" | "head" | "hr" | "super" | "techLead";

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

	await db
		.insert(user)
		.values([
			{
				id: "u-employee",
				name: "Mina Park",
				email: "employee@mes.local",
				userCode: "EM-001",
				departmentId: "dept-eng",
			},
			{
				id: "u-other",
				name: "Ola Other",
				email: "other@mes.local",
				userCode: "EM-002",
				departmentId: "dept-hq",
			},
			{
				id: "u-head",
				name: "Diego Alvarez",
				email: "head@mes.local",
				userCode: "DH-001",
				departmentId: "dept-eng",
			},
			{
				id: "u-hr",
				name: "Hana Suzuki",
				email: "hr@mes.local",
				userCode: "HR-001",
				departmentId: "dept-hq",
			},
			{
				id: "u-super",
				name: "Alex Morgan",
				email: "super@mes.local",
				userCode: "SA-001",
				departmentId: "dept-hq",
			},
			{
				id: "u-tech",
				name: "Priya Raman",
				email: "tech@mes.local",
				userCode: "TL-001",
				departmentId: "dept-hq",
			},
		])
		.onConflictDoNothing();

	await db
		.insert(userRoles)
		.values([
			{ id: "ur-emp", userId: "u-employee", roleId: "role-EMPLOYEE" },
			{ id: "ur-other", userId: "u-other", roleId: "role-EMPLOYEE" },
			{ id: "ur-head", userId: "u-head", roleId: "role-DEPT_HEAD" },
			{ id: "ur-hr", userId: "u-hr", roleId: "role-HR_MANAGER" },
			{ id: "ur-super", userId: "u-super", roleId: "role-SUPER_ADMIN" },
			{ id: "ur-tech", userId: "u-tech", roleId: "role-TECH_LEAD" },
		])
		.onConflictDoNothing();

	const viewers: Record<ViewerKey, Viewer> = {
		employee: {
			id: "u-employee",
			userCode: "EM-001",
			fullName: "Mina Park",
			email: "employee@mes.local",
			departmentId: "dept-eng",
			isActive: true,
			roleCodes: ["EMPLOYEE"],
		},
		head: {
			id: "u-head",
			userCode: "DH-001",
			fullName: "Diego Alvarez",
			email: "head@mes.local",
			departmentId: "dept-eng",
			isActive: true,
			roleCodes: ["DEPT_HEAD"],
		},
		hr: {
			id: "u-hr",
			userCode: "HR-001",
			fullName: "Hana Suzuki",
			email: "hr@mes.local",
			departmentId: "dept-hq",
			isActive: true,
			roleCodes: ["HR_MANAGER"],
		},
		super: {
			id: "u-super",
			userCode: "SA-001",
			fullName: "Alex Morgan",
			email: "super@mes.local",
			departmentId: "dept-hq",
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
		techLead: {
			id: "u-tech",
			userCode: "TL-001",
			fullName: "Priya Raman",
			email: "tech@mes.local",
			departmentId: "dept-hq",
			isActive: true,
			roleCodes: ["TECH_LEAD"],
		},
	};

	return {
		db,
		viewer: (key) => viewers[key],
		ctx: (viewer) =>
			createContext({
				db,
				config,
				request: { ipAddress: null, userAgent: null },
				viewer,
			}),
		employeeId: "u-employee",
		otherEmployeeId: "u-other",
	};
}

/** A complete, valid filing input. */
function validInput(userId: string) {
	return {
		userId,
		province: "Ho Chi Minh City",
		reason: "Repeated failure to submit the daily report before the cutoff.",
		consequences: "Two downstream tickets missed their planning deadline.",
		commitment: "I will submit the daily report before 08:30 every working day.",
	};
}

interface CaughtError {
	code?: string;
	message: string;
}

/** Attach a signed penalty document to a draft, as the upload route would. */
async function attachSignedDocument(
	fixture: Fixture,
	violationTicketId: string,
	uploadedBy: string,
): Promise<void> {
	await fixture.db.insert(attachmentsTable).values({
		id: `attachment-${violationTicketId}`,
		ownerType: "VIOLATION_TICKET",
		ownerId: violationTicketId,
		url: `violations/${violationTicketId}/penalty-document.jpg`,
		fileName: "penalty-document.jpg",
		mimeType: "image/jpeg",
		sizeBytes: 1024,
		uploadedBy,
	});
}

/** File a draft, attach its signed document, and submit the request. */
async function fileAndSubmit(
	fixture: Fixture,
	issuerKey: ViewerKey,
	userId: string,
) {
	const draft = await createViolationTicket(
		fixture.ctx(fixture.viewer(issuerKey)),
		validInput(userId),
	);
	await attachSignedDocument(fixture, draft.id, draft.issuedById);
	return submitViolationTicket(fixture.ctx(fixture.viewer(issuerKey)), draft.id);
}

async function catchError(fn: () => Promise<unknown>): Promise<CaughtError> {
	try {
		await fn();
	} catch (error) {
		const candidate = error as {
			extensions?: { code?: string };
			code?: string;
			message?: string;
		};
		return {
			code: candidate.extensions?.code ?? candidate.code,
			message: candidate.message ?? String(error),
		};
	}
	throw new Error("Expected the operation to be rejected, but it succeeded.");
}

/* ------------------------------------------------------------------ */
/* Filing                                                              */
/* ------------------------------------------------------------------ */

describe("violation ticket filing", () => {
	test("filing creates a draft awaiting its document", async () => {
		const fixture = await createFixture();
		const ctx = fixture.ctx(fixture.viewer("head"));

		const ticket = await createViolationTicket(
			ctx,
			validInput(fixture.employeeId),
		);

		expect(ticket.state).toBe("DRAFT");
		expect(ticket.issuedById).toBe("u-head");
		expect(ticket.issuedByCode).toBe("DH-001");
		expect(ticket.issuedByName).toBe("Diego Alvarez");
		expect(ticket.userId).toBe(fixture.employeeId);
		expect(ticket.userCode).toBe("EM-001");
		expect(ticket.departmentId).toBe("dept-eng");
		expect(ticket.code).toMatch(/^V\d{6}-0001$/);
		expect(ticket.confirmedById).toBeNull();
		expect(ticket.attachments).toEqual([]);
	});

	test("a Department Head may not file outside their own department", async () => {
		const fixture = await createFixture();
		const ctx = fixture.ctx(fixture.viewer("head"));

		const failure = await catchError(() =>
			createViolationTicket(ctx, validInput(fixture.otherEmployeeId)),
		);

		expect(failure.code).toBe("FORBIDDEN");
		const rows = await fixture.db.select().from(violationTickets);
		expect(rows).toHaveLength(0);
	});

	test("an Employee may not file a violation", async () => {
		const fixture = await createFixture();
		const ctx = fixture.ctx(fixture.viewer("employee"));

		const failure = await catchError(() =>
			createViolationTicket(ctx, validInput(fixture.employeeId)),
		);

		expect(failure.code).toBe("FORBIDDEN");
	});

	test("an unknown employee is refused", async () => {
		const fixture = await createFixture();
		const ctx = fixture.ctx(fixture.viewer("head"));

		const failure = await catchError(() =>
			createViolationTicket(ctx, validInput("nobody")),
		);

		expect(failure.code).toBe("NOT_FOUND");
	});

	test("a Super Admin's ticket is confirmed at submission and priced", async () => {
		const fixture = await createFixture();
		const filed = await createViolationTicket(
			fixture.ctx(fixture.viewer("super")),
			validInput(fixture.employeeId),
		);
		await attachSignedDocument(fixture, filed.id, "u-super");

		const ticket = await submitViolationTicket(
			fixture.ctx(fixture.viewer("super")),
			filed.id,
		);

		expect(ticket.state).toBe("APP");
		expect(ticket.confirmedById).toBe("u-super");
		expect(ticket.confirmedAt).toBeInstanceOf(Date);

		const events = await fixture.db
			.select()
			.from(kpiScoreEvents)
			.where(eq(kpiScoreEvents.userId, fixture.employeeId));
		expect(
			events.filter((row) => row.ruleCode === "KPI_VIOLATION_TICKET"),
		).toHaveLength(1);

		const period = events[0];
		const [summary] = await fixture.db
			.select()
			.from(kpiMonthlySummaries)
			.where(eq(kpiMonthlySummaries.userId, fixture.employeeId));
		expect(summary?.periodYear).toBe(period.periodYear);
		expect(summary?.periodMonth).toBe(period.periodMonth);
		expect(summary?.bonusForfeited).toBe(true);
		expect(summary?.totalKpiScore).toBe(-10);
	});

	test("a Technical Lead may not file a violation", async () => {
		const fixture = await createFixture();
		const ctx = fixture.ctx(fixture.viewer("techLead"));

		const failure = await catchError(() =>
			createViolationTicket(ctx, validInput(fixture.employeeId)),
		);

		expect(failure.code).toBe("FORBIDDEN");
	});
});

/* ------------------------------------------------------------------ */
/* Confirmation and rejection                                          */
/* ------------------------------------------------------------------ */

describe("violation ticket decisions", () => {
	test("an HR Manager confirms a Department Head's ticket and prices it", async () => {
		const fixture = await createFixture();
		const filed = await fileAndSubmit(fixture, "head", fixture.employeeId);

		const confirmed = await confirmViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			filed.id,
		);

		expect(confirmed.state).toBe("APP");
		expect(confirmed.confirmedById).toBe("u-hr");
		expect(confirmed.confirmedByName).toBe("Hana Suzuki");

		const events = await fixture.db
			.select()
			.from(kpiScoreEvents)
			.where(
				eq(kpiScoreEvents.userId, fixture.employeeId),
			);
		const violationEvents = events.filter(
			(row) => row.ruleCode === "KPI_VIOLATION_TICKET",
		);
		expect(violationEvents).toHaveLength(1);
		const [summary] = await fixture.db
			.select()
			.from(kpiMonthlySummaries)
			.where(eq(kpiMonthlySummaries.userId, fixture.employeeId));
		expect(summary?.bonusForfeited).toBe(true);
	});

	test("a Super Admin confirms an HR Manager's ticket", async () => {
		const fixture = await createFixture();
		const filed = await fileAndSubmit(fixture, "hr", fixture.employeeId);

		const confirmed = await confirmViolationTicket(
			fixture.ctx(fixture.viewer("super")),
			filed.id,
		);

		expect(confirmed.state).toBe("APP");
		expect(confirmed.confirmedById).toBe("u-super");
	});

	test("a same-level or lower role may not confirm", async () => {
		const fixture = await createFixture();
		const filed = await fileAndSubmit(fixture, "hr", fixture.employeeId);

		const byIssuer = await catchError(() =>
			confirmViolationTicket(fixture.ctx(fixture.viewer("hr")), filed.id),
		);
		expect(byIssuer.code).toBe("FORBIDDEN");

		const byHead = await catchError(() =>
			confirmViolationTicket(fixture.ctx(fixture.viewer("head")), filed.id),
		);
		expect(byHead.code).toBe("FORBIDDEN");
	});

	test("only a pending ticket can be decided", async () => {
		const fixture = await createFixture();
		const filed = await fileAndSubmit(fixture, "head", fixture.employeeId);
		await confirmViolationTicket(fixture.ctx(fixture.viewer("hr")), filed.id);

		const secondConfirm = await catchError(() =>
			confirmViolationTicket(fixture.ctx(fixture.viewer("super")), filed.id),
		);
		expect(secondConfirm.code).toBe("STATE_TRANSITION_INVALID");

		const secondReject = await catchError(() =>
			rejectViolationTicket(
				fixture.ctx(fixture.viewer("super")),
				filed.id,
				"Too late.",
			),
		);
		expect(secondReject.code).toBe("STATE_TRANSITION_INVALID");
	});

	test("a rejection needs a reason and records nothing on the score", async () => {
		const fixture = await createFixture();
		const filed = await fileAndSubmit(fixture, "head", fixture.employeeId);

		const reasonless = await catchError(() =>
			rejectViolationTicket(fixture.ctx(fixture.viewer("hr")), filed.id, " "),
		);
		expect(reasonless.code).toBe("VALIDATION_FAILED");

		const rejected = await rejectViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			filed.id,
			"The report was submitted on time; the log is wrong.",
		);

		expect(rejected.state).toBe("REJ");
		expect(rejected.rejectedById).toBe("u-hr");
		expect(rejected.decisionReason).toBe(
			"The report was submitted on time; the log is wrong.",
		);

		const events = await fixture.db
			.select()
			.from(kpiScoreEvents)
			.where(eq(kpiScoreEvents.userId, fixture.employeeId));
		expect(events).toHaveLength(0);
	});

	test("an unknown ticket id is reported as not found", async () => {
		const fixture = await createFixture();
		const failure = await catchError(() =>
			violationTicketById(fixture.ctx(fixture.viewer("super")), "missing"),
		);
		expect(failure.code).toBe("NOT_FOUND");
	});

	test("every transition records its audit action and notification", async () => {
		const fixture = await createFixture();
		const filed = await fileAndSubmit(fixture, "head", fixture.employeeId);

		let audit = await fixture.db
			.select()
			.from(systemAuditLogs)
			.where(eq(systemAuditLogs.resourceId, filed.id));
		expect(audit.map((row) => row.action)).toEqual([
			"violation.create",
			"violation.submit",
		]);
		expect(audit[0].moduleCode).toBe("performance");
		expect(audit[0].resourceType).toBe("ViolationTicket");

		// A draft is a local save: filing notifies nobody.
		let notifications = await fixture.db
			.select()
			.from(notificationsTable)
			.where(eq(notificationsTable.relatedId, filed.id));
		expect(notifications.map((row) => row.template)).toEqual([
			"VIOLATION_TICKET_SUBMITTED",
		]);

		await confirmViolationTicket(fixture.ctx(fixture.viewer("hr")), filed.id);

		audit = await fixture.db
			.select()
			.from(systemAuditLogs)
			.where(eq(systemAuditLogs.resourceId, filed.id));
		expect(audit.map((row) => row.action)).toEqual([
			"violation.create",
			"violation.submit",
			"violation.confirm",
		]);

		notifications = await fixture.db
			.select()
			.from(notificationsTable)
			.where(eq(notificationsTable.relatedId, filed.id));
		expect(notifications.map((row) => row.template)).toEqual([
			"VIOLATION_TICKET_SUBMITTED",
			"VIOLATION_TICKET_CONFIRMED",
		]);

		const other = await fileAndSubmit(fixture, "head", fixture.employeeId);
		await rejectViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			other.id,
			"The report was submitted on time; the log is wrong.",
		);

		audit = await fixture.db
			.select()
			.from(systemAuditLogs)
			.where(eq(systemAuditLogs.resourceId, other.id));
		expect(audit.map((row) => row.action)).toEqual([
			"violation.create",
			"violation.submit",
			"violation.reject",
		]);
		notifications = await fixture.db
			.select()
			.from(notificationsTable)
			.where(eq(notificationsTable.relatedId, other.id));
		expect(notifications.map((row) => row.template)).toEqual([
			"VIOLATION_TICKET_SUBMITTED",
			"VIOLATION_TICKET_REJECTED",
		]);
	});
});

/* ------------------------------------------------------------------ */
/* Submission                                                           */
/* ------------------------------------------------------------------ */

describe("violation ticket submission", () => {
	test("the issuer submits a documented draft into the queue", async () => {
		const fixture = await createFixture();
		const draft = await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);
		await attachSignedDocument(fixture, draft.id, "u-head");

		const submitted = await submitViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			draft.id,
		);

		expect(submitted.state).toBe("REQ");
		expect(submitted.attachments).toHaveLength(1);
		expect(submitted.attachments[0].fileName).toBe("penalty-document.jpg");
		expect(submitted.attachments[0].mimeType).toBe("image/jpeg");
	});

	test("an undocumented draft is refused and stays a draft", async () => {
		const fixture = await createFixture();
		const draft = await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);

		const failure = await catchError(() =>
			submitViolationTicket(fixture.ctx(fixture.viewer("head")), draft.id),
		);

		expect(failure.code).toBe("RULE_VIOLATION");
		const [stored] = await fixture.db
			.select()
			.from(violationTickets)
			.where(eq(violationTickets.id, draft.id));
		expect(stored?.state).toBe("DRAFT");
	});

	test("a non-image attachment does not satisfy the rule", async () => {
		const fixture = await createFixture();
		const draft = await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);
		await fixture.db.insert(attachmentsTable).values({
			id: `attachment-${draft.id}`,
			ownerType: "VIOLATION_TICKET",
			ownerId: draft.id,
			url: `violations/${draft.id}/notes.pdf`,
			fileName: "notes.pdf",
			mimeType: "application/pdf",
			sizeBytes: 1024,
			uploadedBy: "u-head",
		});

		const failure = await catchError(() =>
			submitViolationTicket(fixture.ctx(fixture.viewer("head")), draft.id),
		);

		expect(failure.code).toBe("RULE_VIOLATION");
		const [stored] = await fixture.db
			.select()
			.from(violationTickets)
			.where(eq(violationTickets.id, draft.id));
		expect(stored?.state).toBe("DRAFT");
	});

	test("only the issuer may submit their draft", async () => {
		const fixture = await createFixture();
		const draft = await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);
		await attachSignedDocument(fixture, draft.id, "u-head");

		const byHr = await catchError(() =>
			submitViolationTicket(fixture.ctx(fixture.viewer("hr")), draft.id),
		);
		expect(byHr.code).toBe("FORBIDDEN");

		const bySuper = await catchError(() =>
			submitViolationTicket(fixture.ctx(fixture.viewer("super")), draft.id),
		);
		expect(bySuper.code).toBe("FORBIDDEN");

		const [stored] = await fixture.db
			.select()
			.from(violationTickets)
			.where(eq(violationTickets.id, draft.id));
		expect(stored?.state).toBe("DRAFT");
	});

	test("a submitted request cannot be submitted again", async () => {
		const fixture = await createFixture();
		const submitted = await fileAndSubmit(
			fixture,
			"head",
			fixture.employeeId,
		);

		const second = await catchError(() =>
			submitViolationTicket(fixture.ctx(fixture.viewer("head")), submitted.id),
		);
		expect(second.code).toBe("STATE_TRANSITION_INVALID");
	});

	test("a draft cannot be decided before it is submitted", async () => {
		const fixture = await createFixture();
		const draft = await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);
		await attachSignedDocument(fixture, draft.id, "u-head");

		const confirm = await catchError(() =>
			confirmViolationTicket(fixture.ctx(fixture.viewer("hr")), draft.id),
		);
		expect(confirm.code).toBe("STATE_TRANSITION_INVALID");
	});

	test("a Super Admin's submission confirms at once and prices it", async () => {
		const fixture = await createFixture();
		const draft = await createViolationTicket(
			fixture.ctx(fixture.viewer("super")),
			validInput(fixture.employeeId),
		);
		await attachSignedDocument(fixture, draft.id, "u-super");

		const submitted = await submitViolationTicket(
			fixture.ctx(fixture.viewer("super")),
			draft.id,
		);

		expect(submitted.state).toBe("APP");
		const events = await fixture.db
			.select()
			.from(kpiScoreEvents)
			.where(eq(kpiScoreEvents.userId, fixture.employeeId));
		expect(
			events.filter((row) => row.ruleCode === "KPI_VIOLATION_TICKET"),
		).toHaveLength(1);
	});
});

/* ------------------------------------------------------------------ */
/* Draft privacy                                                         */
/* ------------------------------------------------------------------ */

describe("violation ticket draft privacy", () => {
	test("a draft is invisible to everyone but its issuer", async () => {
		const fixture = await createFixture();
		const draft = await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);

		for (const key of ["hr", "super", "employee"] as const) {
			const byId = await catchError(() =>
				violationTicketById(fixture.ctx(fixture.viewer(key)), draft.id),
			);
			expect(byId.code, `${key} reads the draft`).toBe("FORBIDDEN");
		}

		// The issuer reads their own draft.
		const own = await violationTicketById(
			fixture.ctx(fixture.viewer("head")),
			draft.id,
		);
		expect(own.state).toBe("DRAFT");
	});

	test("lists show a viewer their own drafts and nobody else's", async () => {
		const fixture = await createFixture();
		const headDraft = await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);
		await createViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			validInput(fixture.employeeId),
		);

		// Nobody else's draft is listed — not even to a company-wide role.
		const asSuper = await listViolationTickets(
			fixture.ctx(fixture.viewer("super")),
		);
		expect(asSuper).toHaveLength(0);

		const asHr = await listViolationTickets(fixture.ctx(fixture.viewer("hr")));
		expect(asHr.map((row) => row.issuedById)).toEqual(["u-hr"]);

		const asHead = await listViolationTickets(
			fixture.ctx(fixture.viewer("head")),
		);
		expect(asHead.map((row) => row.id)).toEqual([headDraft.id]);

		// Once the draft is submitted it appears for the higher roles.
		await attachSignedDocument(fixture, headDraft.id, "u-head");
		await submitViolationTicket(fixture.ctx(fixture.viewer("head")), headDraft.id);
		const afterSubmit = await listViolationTickets(
			fixture.ctx(fixture.viewer("super")),
		);
		expect(afterSubmit.map((row) => row.id)).toEqual([headDraft.id]);
	});
});

/* ------------------------------------------------------------------ */
/* Visibility                                                           */
/* ------------------------------------------------------------------ */

describe("violation ticket visibility", () => {
	test("a Department Head sees only their own filings", async () => {
		const fixture = await createFixture();
		await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);
		await createViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			validInput(fixture.employeeId),
		);

		const rows = await listViolationTickets(fixture.ctx(fixture.viewer("head")));

		expect(rows).toHaveLength(1);
		expect(rows[0].issuedById).toBe("u-head");
	});

	test("an HR Manager sees the queue and their own filings", async () => {
		const fixture = await createFixture();
		const headTicket = await fileAndSubmit(
			fixture,
			"head",
			fixture.employeeId,
		);
		const hrDraft = await createViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			validInput(fixture.otherEmployeeId),
		);

		const rows = await listViolationTickets(fixture.ctx(fixture.viewer("hr")));

		expect(rows).toHaveLength(2);
		expect(rows.map((row) => row.id).sort()).toEqual(
			[headTicket.id, hrDraft.id].sort(),
		);
	});

	test("a Super Admin sees every submitted ticket", async () => {
		const fixture = await createFixture();
		const headTicket = await fileAndSubmit(
			fixture,
			"head",
			fixture.employeeId,
		);
		const hrTicket = await fileAndSubmit(
			fixture,
			"hr",
			fixture.otherEmployeeId,
		);
		// A draft that was never submitted stays private to its issuer.
		await createViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			validInput(fixture.otherEmployeeId),
		);

		const rows = await listViolationTickets(
			fixture.ctx(fixture.viewer("super")),
		);

		expect(rows).toHaveLength(2);
		expect(rows.map((row) => row.id).sort()).toEqual(
			[headTicket.id, hrTicket.id].sort(),
		);
	});

	test("an Employee reads no violation ticket", async () => {
		const fixture = await createFixture();
		const filed = await createViolationTicket(
			fixture.ctx(fixture.viewer("head")),
			validInput(fixture.employeeId),
		);

		const failure = await catchError(() =>
			violationTicketById(fixture.ctx(fixture.viewer("employee")), filed.id),
		);
		expect(failure.code).toBe("FORBIDDEN");

		const listFailure = await catchError(() =>
			listViolationTickets(fixture.ctx(fixture.viewer("employee"))),
		);
		expect(listFailure.code).toBe("FORBIDDEN");
	});
});
describe("violation ticket inbox recipients", () => {
	/** The users holding an inbox item of one template on one record. */
	async function recipientsOf(
		db: DatabaseHandle,
		relatedId: string,
		template: string,
	): Promise<string[]> {
		const rows = await db
			.select({ userId: userNotifications.userId })
			.from(userNotifications)
			.where(
				and(
					eq(userNotifications.relatedId, relatedId),
					eq(userNotifications.template, template),
				),
			);
		return rows.map((row) => row.userId).sort();
	}

	test("a submitted ticket waits on the roles above its issuer", async () => {
		const fixture = await createFixture();
		const submitted = await fileAndSubmit(fixture, "head", fixture.employeeId);

		// The Department Head's ticket waits for HR and the Super Admin — the
		// roles the approval order permits to confirm it — not for itself.
		expect(
			await recipientsOf(
				fixture.db,
				submitted.id,
				NOTIFICATION_TEMPLATES.VIOLATION_TICKET_SUBMITTED,
			),
		).toEqual(["u-hr", "u-super"]);
	});

	test("a confirmed ticket reaches the penalized employee and the issuer", async () => {
		const fixture = await createFixture();
		const submitted = await fileAndSubmit(fixture, "head", fixture.employeeId);
		await confirmViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			submitted.id,
		);

		// Both sides of the decision hear it; the confirming HR Manager, the
		// acting user, does not.
		expect(
			await recipientsOf(
				fixture.db,
				submitted.id,
				NOTIFICATION_TEMPLATES.VIOLATION_TICKET_CONFIRMED,
			),
		).toEqual(["u-employee", "u-head"]);
	});

	test("a rejected ticket reaches only its issuer", async () => {
		const fixture = await createFixture();
		const submitted = await fileAndSubmit(fixture, "head", fixture.employeeId);
		await rejectViolationTicket(
			fixture.ctx(fixture.viewer("hr")),
			submitted.id,
			"The document is missing a signature.",
		);

		expect(
			await recipientsOf(
				fixture.db,
				submitted.id,
				NOTIFICATION_TEMPLATES.VIOLATION_TICKET_REJECTED,
			),
		).toEqual(["u-head"]);
	});
});
