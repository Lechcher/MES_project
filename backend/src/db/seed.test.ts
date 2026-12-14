import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { and, asc, count, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { loadConfig } from "../config";
import { recomputeMonthlySummary } from "../domain/kpi";
import { createContext, type Viewer } from "../graphql/context";
import type { DatabaseHandle } from "./index";
import {
	attachments as attachmentsTable,
	attendanceRecords,
	bugReports,
	departments,
	kpiMonthlySummaries,
	kpiScoreEvents,
	leaveBalanceEntries,
	leaveRequests,
	overtimeRecords,
	permissions,
	rolePermissions,
	roles,
	systemAuditLogs,
	taskCompletionRequests,
	taskProgressLogs,
	taskRequests,
	taskStateTransitions,
	tasks,
	ticketStates,
	user,
	userNotifications,
	userRoles,
	violationTickets,
} from "./schema";
import {
	DEMO_USERS,
	DEV_SEED_PASSWORD,
	STAFF_USERS,
	seedDatabase,
} from "./seed";
import { createTestDatabase, type TestDatabase } from "./test-db";

const testDbs: TestDatabase[] = [];

afterAll(async () => {
	// Closing the generated databases in parallel keeps the
	// teardown well inside the hook timeout under a loaded server.
	await Promise.all(testDbs.map((testDb) => testDb.close()));
});

async function createSeededDatabase(): Promise<DatabaseHandle> {
	const testDb = await createTestDatabase();
	testDbs.push(testDb);
	return testDb.db;
}

/** One frozen "today" shared by the read-only assertions below. */
const now = new Date();

function dayKey(value: Date): string {
	const y = value.getFullYear();
	const m = String(value.getMonth() + 1).padStart(2, "0");
	const d = String(value.getDate()).padStart(2, "0");
	return `${y}-${m}-${d}`;
}

/** Weekdays between the first of the month and today, inclusive. */
function expectedMonthWeekdays(): number {
	let total = 0;
	const cursor = new Date(now.getFullYear(), now.getMonth(), 1);
	const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
	while (cursor <= today) {
		const weekday = cursor.getDay();
		if (weekday !== 0 && weekday !== 6) total += 1;
		cursor.setDate(cursor.getDate() + 1);
	}
	return total;
}

const config = loadConfig({ NODE_ENV: "test" });

/** Shared read-only database; seeded once for the coverage assertions. */
let db: DatabaseHandle;

beforeAll(async () => {
	db = await createSeededDatabase();
	await seedDatabase({ db, config, now });
});

describe("seedDatabase", () => {
	test("registries load the documented code tables", async () => {
		const states = await db.select().from(ticketStates);
		expect(states.map((state) => state.code).sort()).toEqual([
			"ACT",
			"APP",
			"CAN",
			"OVERDUE",
			"PEN",
			"REJ",
			"REQ",
		]);
		// Each state carries the documented display name, colour and sort order.
		const requested = states.find((state) => state.code === "REQ");
		expect(requested?.name).toBe("Requested");
		expect(requested?.color).toBe("White");
		expect(requested?.sortOrder).toBe(1);
		const cancelled = states.find((state) => state.code === "CAN");
		expect(cancelled?.isTerminal).toBe(true);

		const [counts] = await db.select({ value: count() }).from(userRoles);
		expect(counts?.value).toBe(15);
	});

	test("seeding twice is repeatable with identical row counts", async () => {
		const fresh = await createSeededDatabase();
		const first = await seedDatabase({ db: fresh, config, now });
		const second = await seedDatabase({ db: fresh, config, now });

		expect(first.counts).toEqual(second.counts);
		expect(second.counts.users).toBe(15);
		expect(second.counts.ticketStates).toBe(7);
		expect(second.counts.leaveCodes).toBe(11);
		expect(second.counts.modules).toBe(7);
		expect(second.counts.roles).toBe(5);
		expect(second.counts.permissions).toBe(46);
		expect(second.counts.kpiPointRules).toBe(9);
		expect(second.counts.rolePermissions).toBe(145);
		expect(second.counts.tasks).toBeGreaterThanOrEqual(55);
		expect(second.counts.userNotifications).toBe(7);
		expect(second.counts.bugReports).toBe(3);
	});

	test("the five demo accounts stay intact and staff supplement them", async () => {
		const users = await db.select().from(user);
		expect(users).toHaveLength(15);

		const roleRows = await db.select().from(roles);
		const roleCodeById = new Map(roleRows.map((row) => [row.id, row.code]));

		for (const spec of DEMO_USERS) {
			const row = users.find((item) => item.email === spec.email);
			expect(row).toBeDefined();
			expect(row?.userCode).toBe(spec.userCode);
			expect(row?.name).toBe(spec.name);
			expect(row?.departmentId).toBe(spec.departmentId);
			expect(row?.isActive).toBe(true);

			const links = await db
				.select()
				.from(userRoles)
				.where(eq(userRoles.userId, row?.id ?? ""));
			expect(links).toHaveLength(1);
			expect(roleCodeById.get(links[0]?.roleId ?? "")).toBe(spec.role);
		}

		// The added accounts hold the EMPLOYEE role only: no second manager,
		// HR or admin account appears in the seeded directory.
		const staffRoleCodes: string[] = [];
		for (const spec of STAFF_USERS) {
			const row = users.find((item) => item.email === spec.email);
			expect(row?.userCode).toBe(spec.userCode);
			const links = await db
				.select()
				.from(userRoles)
				.where(eq(userRoles.userId, row?.id ?? ""));
			expect(links).toHaveLength(1);
			staffRoleCodes.push(roleCodeById.get(links[0]?.roleId ?? "") ?? "");
		}
		expect(staffRoleCodes.every((code) => code === "EMPLOYEE")).toBe(true);
	});

	test("every seeded account carries a department", async () => {
		const users = await db.select().from(user);
		expect(users.length).toBeGreaterThan(0);

		for (const spec of DEMO_USERS) {
			const row = users.find((item) => item.email === spec.email);
			// `NOT NULL` plus the delete-restricted foreign key guarantee the
			// invariant: no account may be stored without a department.
			expect(row?.departmentId).toBeTruthy();
			expect(row?.departmentId).toBe(spec.departmentId);
		}

		for (const spec of STAFF_USERS) {
			const row = users.find((item) => item.email === spec.email);
			expect(row?.departmentId).toBeTruthy();
		}
	});

	test("every department root holds multiple staff and one account is inactive", async () => {
		const users = await db.select().from(user);

		const activeIn = async (ids: readonly string[]) =>
			(
				await db
					.select({ value: count() })
					.from(user)
					.where(inArray(user.departmentId, ids as string[]))
			)[0]?.value ?? 0;

		const engineering = await activeIn([
			"dept-eng",
			"dept-eng-core",
			"dept-eng-qa",
			"dept-eng-fab",
		]);
		const headquarters = await activeIn(["dept-hq", "dept-hq-ops"]);
		expect(engineering).toBeGreaterThanOrEqual(3);
		expect(headquarters).toBeGreaterThanOrEqual(3);

		const departmentsSeeded = await db.select().from(departments);
		expect(departmentsSeeded.length).toBeGreaterThanOrEqual(6);

		// Exactly one deactivated account exercises activation-state filtering.
		const inactive = users.filter((row) => !row.isActive);
		expect(inactive).toHaveLength(1);
		expect(inactive[0]?.email).toBe("minh.ngo@mes.local");
	});

	test("the schedule covers every state and task type around today", async () => {
		const taskRows = await db.select().from(tasks);
		expect(taskRows.length).toBeGreaterThanOrEqual(55);

		const stateCounts = new Map<string, number>();
		const typeCounts = new Map<string, number>();
		for (const row of taskRows) {
			stateCounts.set(row.state, (stateCounts.get(row.state) ?? 0) + 1);
			typeCounts.set(row.taskType, (typeCounts.get(row.taskType) ?? 0) + 1);
		}
		for (const state of ["REQ", "ACT", "PEN", "APP", "REJ", "CAN", "OVERDUE"]) {
			expect(stateCounts.get(state) ?? 0).toBeGreaterThanOrEqual(2);
		}
		for (const type of ["HOURLY", "DAILY", "MULTI_DAY"]) {
			expect(typeCounts.get(type) ?? 0).toBeGreaterThanOrEqual(2);
		}

		// Tickets start before today and after today, so the schedule bars and
		// the tomorrow view always have content.
		const starts = taskRows
			.map((row) => row.startDate?.getTime() ?? 0)
			.filter((value) => value > 0);
		expect(Math.min(...starts)).toBeLessThan(now.getTime());
		expect(Math.max(...starts)).toBeGreaterThan(now.getTime());
	});

	test("workflow records accompany the seeded tickets", async () => {
		const transitions = await db.select().from(taskProgressLogs);
		expect(transitions.length).toBeGreaterThanOrEqual(20);

		// Every multi-day ticket with progress carries a progress log.
		const multiDayWithProgress = (
			await db
				.select({ id: tasks.id })
				.from(tasks)
				.where(eq(tasks.taskType, "MULTI_DAY"))
		).length;
		expect(multiDayWithProgress).toBeGreaterThanOrEqual(2);
		const logs = await db
			.select({ taskId: taskProgressLogs.taskId })
			.from(taskProgressLogs);
		const loggedTaskIds = new Set(logs.map((row) => row.taskId));
		const multiDayTaskIds = (
			await db
				.select({ id: tasks.id, progressPercentage: tasks.progressPercentage })
				.from(tasks)
				.where(eq(tasks.taskType, "MULTI_DAY"))
		).filter((row) => row.progressPercentage > 0);
		for (const row of multiDayTaskIds) {
			expect(loggedTaskIds.has(row.id)).toBe(true);
		}

		const requests = await db.select().from(taskRequests);
		for (const type of ["EXTENSION", "LATE_EXPLANATION"]) {
			for (const status of ["PENDING", "APPROVED", "REJECTED"]) {
				expect(
					requests.filter(
						(row) => row.requestType === type && row.status === status,
					).length,
				).toBeGreaterThanOrEqual(1);
			}
		}

		const completions = await db.select().from(taskCompletionRequests);
		for (const state of ["PEN", "APP", "REJ"]) {
			expect(
				completions.filter((row) => row.state === state).length,
			).toBeGreaterThanOrEqual(1);
		}
		for (const scope of ["MILESTONE", "FULL_JOB"]) {
			expect(
				completions.filter((row) => row.scope === scope).length,
			).toBeGreaterThanOrEqual(1);
		}
		// Rejected decisions always explain what has to change.
		for (const row of completions.filter((item) => item.state === "REJ")) {
			expect(row.decisionReason).toBeTruthy();
		}
		// Only one pending submission per ticket.
		const pendingByTask = new Map<string, number>();
		for (const row of completions.filter((item) => item.state === "PEN")) {
			pendingByTask.set(row.taskId, (pendingByTask.get(row.taskId) ?? 0) + 1);
		}
		for (const value of pendingByTask.values()) {
			expect(value).toBe(1);
		}
	});

	test("the seeded journeys cover every work stage", async () => {
		const cases = [
			{
				id: "task-t-0151",
				code: "T-0151",
				state: "PEN",
				progress: 50,
				planned: 4,
				entryStates: ["APP", "REJ", "PEN"],
				requestStatus: "PENDING",
				emptyLogWindow: null,
				lastScope: "MILESTONE",
			},
			{
				id: "task-t-0152",
				code: "T-0152",
				state: "APP",
				progress: 100,
				planned: 3,
				entryStates: ["APP", "APP", "APP"],
				requestStatus: null,
				emptyLogWindow: null,
				lastScope: "FULL_JOB",
			},
			{
				id: "task-t-0153",
				code: "T-0153",
				state: "REJ",
				progress: 25,
				planned: 4,
				entryStates: ["APP", "REJ"],
				requestStatus: "APPROVED",
				emptyLogWindow: null,
				lastScope: "MILESTONE",
			},
			{
				id: "task-t-0154",
				code: "T-0154",
				state: "PEN",
				progress: 50,
				planned: 2,
				entryStates: ["REJ", "APP"],
				requestStatus: null,
				emptyLogWindow: 1,
				lastScope: "MILESTONE",
			},
		] as const;

		for (const expected of cases) {
			const [ticket] = await db
				.select()
				.from(tasks)
				.where(eq(tasks.id, expected.id));
			expect(ticket?.taskCode).toBe(expected.code);
			expect(ticket?.taskType).toBe("MULTI_DAY");
			expect(ticket?.state).toBe(expected.state);
			expect(ticket?.progressPercentage).toBe(expected.progress);
			expect(ticket?.plannedStageCount).toBe(expected.planned);

			const entries = await db
				.select()
				.from(taskCompletionRequests)
				.where(eq(taskCompletionRequests.taskId, expected.id))
				.orderBy(asc(taskCompletionRequests.createdAt));
			expect(entries.map((row) => row.state)).toEqual([
				...expected.entryStates,
			]);
			expect(entries.length).toBeGreaterThanOrEqual(2);
			expect(entries.at(-1)?.scope).toBe(expected.lastScope);
			expect(new Set(entries.map((row) => row.createdAt.getTime())).size).toBe(
				entries.length,
			);

			for (const rejection of entries.filter((row) => row.state === "REJ")) {
				expect(rejection.decisionReason).toBeTruthy();
			}

			const transitions = await db
				.select()
				.from(taskStateTransitions)
				.where(eq(taskStateTransitions.taskId, expected.id));
			const pairs = transitions.map(
				(row) => `${row.fromState ?? "null"}->${row.toState}`,
			);
			for (const pair of ["null->REQ", "REQ->ACT"]) {
				expect(pairs).toContain(pair);
			}
			expect(pairs.filter((pair) => pair === "PEN->APP")).toHaveLength(
				expected.entryStates.filter((state) => state === "APP").length,
			);
			expect(pairs.filter((pair) => pair === "PEN->REJ")).toHaveLength(
				expected.entryStates.filter((state) => state === "REJ").length,
			);

			const logs = await db
				.select()
				.from(taskProgressLogs)
				.where(eq(taskProgressLogs.taskId, expected.id));
			const requests = await db
				.select()
				.from(taskRequests)
				.where(eq(taskRequests.taskId, expected.id));

			// Each ticket-level row belongs to exactly one stage window: the
			// first window opens at the beginning of time, later windows start at
			// the previous submission, and rows after the last submission fold
			// into the last stage.
			const windows = entries.map((entry, index) => ({
				from:
					index === 0
						? Number.NEGATIVE_INFINITY
						: (entries[index - 1]?.createdAt.getTime() ??
							Number.NEGATIVE_INFINITY),
				to: entry.createdAt.getTime(),
			}));
			const lastSubmission = entries.at(-1)?.createdAt.getTime() ?? 0;
			const rows = [...transitions, ...logs, ...requests].map((row) => ({
				id: row.id,
				at: row.createdAt.getTime(),
			}));
			for (const row of rows) {
				const hits =
					windows.filter(
						(window) => row.at >= window.from && row.at < window.to,
					).length + (row.at >= lastSubmission ? 1 : 0);
				expect(hits).toBe(1);
			}

			// The last window stays open so rows after its submission render
			// there; at least one demo leaves a window without a progress log.
			const logsByWindow = entries.map((_, index) => {
				const from =
					index === 0
						? Number.NEGATIVE_INFINITY
						: (entries[index - 1]?.createdAt.getTime() ??
							Number.NEGATIVE_INFINITY);
				const to =
					index === entries.length - 1
						? Number.POSITIVE_INFINITY
						: (entries[index]?.createdAt.getTime() ??
							Number.POSITIVE_INFINITY);
				return logs.filter(
					(log) => log.createdAt.getTime() >= from && log.createdAt.getTime() < to,
				);
			});
			if (expected.emptyLogWindow !== null) {
				expect(logsByWindow[expected.emptyLogWindow]).toHaveLength(0);
			}

			const extension = requests.find(
				(row) => row.requestType === "EXTENSION",
			);
			if (expected.requestStatus) {
				expect(extension?.status).toBe(expected.requestStatus);
				const secondWindow = {
					from: entries[0]?.createdAt.getTime() ?? 0,
					to: entries[1]?.createdAt.getTime() ?? 0,
				};
				expect(extension?.createdAt.getTime()).toBeGreaterThanOrEqual(
					secondWindow.from,
				);
				expect(extension?.createdAt.getTime()).toBeLessThan(secondWindow.to);
			} else {
				expect(extension).toBeUndefined();
			}

			const journeyAttachments = await db
				.select()
				.from(attachmentsTable)
				.where(
					inArray(
						attachmentsTable.ownerId,
						entries.map((row) => row.id),
					),
				);
			expect(journeyAttachments.length).toBeGreaterThan(0);
			// Every seeded file sits under the key layout an upload writes, so
			// the browser proxy's owner allowlist accepts it.
			for (const attachment of journeyAttachments) {
				expect(attachment.url.startsWith(`tasks/${expected.id}/`)).toBe(
					true,
				);
			}
			if (
				(expected.entryStates as readonly string[]).includes("REJ")
			) {
				expect(
					journeyAttachments.some(
						(row) => row.ownerType === "TASK_COMPLETION_DECISION",
					),
				).toBe(true);
			}
		}
	});

	test("attendance covers the current month for every active account", async () => {
		const expected = expectedMonthWeekdays();
		expect(expected).toBeGreaterThan(0);

		const users = await db.select().from(user);
		const activeUsers = users.filter((row) => row.isActive);
		expect(activeUsers).toHaveLength(14);

		const monthKey = dayKey(new Date(now.getFullYear(), now.getMonth(), 1));
		const byUser = new Map<string, string[]>();
		for (const row of await db.select().from(attendanceRecords)) {
			const bucket = byUser.get(row.userId) ?? [];
			bucket.push(row.workDate);
			byUser.set(row.userId, bucket);
		}

		for (const user of activeUsers) {
			const monthDays = (byUser.get(user.id) ?? []).filter(
				(day) => day >= monthKey && day <= dayKey(now),
			);
			expect(monthDays.length).toBeGreaterThanOrEqual(expected);
		}

		// Penalty leave appears for the employee and two staff accounts.
		const penaltyDays = (await db.select().from(attendanceRecords)).filter(
			(row) => row.leaveCode === "UAL" || row.leaveCode === "USL",
		);
		expect(penaltyDays.length).toBeGreaterThanOrEqual(3);
	});

	test("leave, overtime and balance ledgers are populated", async () => {
		const leaves = await db.select().from(leaveRequests);
		expect(leaves.length).toBeGreaterThanOrEqual(15);
		for (const status of ["APPROVED", "PENDING", "REJECTED"]) {
			expect(
				leaves.filter((row) => row.status === status).length,
			).toBeGreaterThanOrEqual(2);
		}

		const balances = await db.select().from(leaveBalanceEntries);
		for (const entryType of [
			"ACCRUAL",
			"USAGE",
			"ADJUSTMENT",
			"EXPIRY",
			"CARRY_OVER",
		]) {
			expect(
				balances.filter((row) => row.entryType === entryType).length,
			).toBeGreaterThanOrEqual(1);
		}

		const overtime = await db.select().from(overtimeRecords);
		expect(overtime.length).toBeGreaterThanOrEqual(10);
		expect(
			overtime.filter((row) => row.isApproved).length,
		).toBeGreaterThanOrEqual(1);

		// Every approved 8-hour overtime record feeds exactly one TOIL day.
		for (const record of overtime.filter(
			(row) => row.isApproved && row.hours === 8,
		)) {
			const accrual = balances.filter(
				(row) =>
					row.leaveCode === "TOIL" &&
					row.entryType === "ACCRUAL" &&
					row.referenceId === record.id,
			);
			expect(accrual).toHaveLength(1);
			expect(accrual[0]?.deltaDays).toBe(1);
		}
	});

	test("KPI events and derived summaries are populated", async () => {
		const events = await db.select().from(kpiScoreEvents);
		expect(events.length).toBeGreaterThanOrEqual(40);

		const ruleCodes = new Set(events.map((row) => row.ruleCode));
		for (const code of [
			"KPI_ON_TIME_TICKET",
			"KPI_ON_TIME_URGENT",
			"KPI_FIRST_TIME_APPROVAL",
			"KPI_PERFECT_ATTENDANCE",
			"KPI_OVERDUE_TICKET",
			"KPI_RETURNED_TICKET",
			"KPI_EXTENSION_REQUEST",
			"KPI_UNAPPROVED_LEAVE",
		]) {
			expect(ruleCodes.has(code)).toBe(true);
		}

		const periods = new Set(
			events.map((row) => `${row.periodYear}-${row.periodMonth}`),
		);
		expect(periods.size).toBeGreaterThanOrEqual(2);

		const summaries = await db.select().from(kpiMonthlySummaries);
		expect(summaries.length).toBeGreaterThanOrEqual(30);
		expect(
			summaries.filter((row) => row.totalKpiScore !== 0).length,
		).toBeGreaterThanOrEqual(1);
	});

	test("monthly summaries equal the application's own recomputation", async () => {
		const users = await db.select().from(user);
		const employee = users.find((row) => row.email === "employee@mes.local");
		expect(employee).toBeDefined();

		const admin = DEMO_USERS.find((spec) => spec.role === "SUPER_ADMIN");
		const adminRow = users.find((row) => row.email === admin?.email);
		const viewer: Viewer = {
			id: adminRow?.id ?? "",
			userCode: admin?.userCode ?? "",
			fullName: admin?.name ?? "",
			email: admin?.email ?? "",
			departmentId: admin?.departmentId ?? null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		};
		const ctx = createContext({
			db,
			config,
			request: { ipAddress: null, userAgent: null },
			viewer,
		});

		const recomputed = await recomputeMonthlySummary(
			ctx,
			employee?.id ?? "",
			now.getFullYear(),
			now.getMonth() + 1,
		);

		const [stored] = await db
			.select()
			.from(kpiMonthlySummaries)
			.where(
				and(
					eq(kpiMonthlySummaries.userId, employee?.id ?? ""),
					eq(kpiMonthlySummaries.periodYear, now.getFullYear()),
					eq(kpiMonthlySummaries.periodMonth, now.getMonth() + 1),
				),
			);

		expect(stored?.totalKpiScore).toBe(recomputed.totalKpiScore);
		expect(stored?.totalTasksAssigned).toBe(recomputed.totalTasksAssigned);
		expect(stored?.attendanceRate).toBe(recomputed.attendanceRate);
		expect(stored?.unapprovedLeaveCount).toBe(recomputed.unapprovedLeaveCount);
	});

	test("violation tickets cover each filing role, draft to confirmation", async () => {
		const users = await db.select().from(user);
		const head = users.find((row) => row.email === "dept.head@mes.local");
		const hr = users.find((row) => row.email === "hr.manager@mes.local");
		const adminRow = users.find(
			(row) => row.email === "super.admin@mes.local",
		);
		const employee = users.find((row) => row.email === "employee@mes.local");
		const staff6 = users.find((row) => row.email === "hoa.do@mes.local");
		expect(head && hr && adminRow && employee && staff6).toBeTruthy();

		const tickets = await db.select().from(violationTickets);
		expect(tickets).toHaveLength(3);

		// The Department Head's ticket is still a draft awaiting its signed
		// document, and names only an employee of their own department.
		const headTicket = tickets.find((row) => row.issuedBy === head?.id);
		expect(headTicket?.state).toBe("DRAFT");
		expect(headTicket?.userId).toBe(employee?.id);
		expect(headTicket?.departmentId).toBe(employee?.departmentId);

		// HR Manager's ticket awaits the Super Admin's confirmation.
		const hrTicket = tickets.find((row) => row.issuedBy === hr?.id);
		expect(hrTicket?.state).toBe("REQ");

		// The Super Admin's ticket is confirmed at submission and priced: its
		// KPI event lands in the violation's month and forfeits that month's
		// bonus.
		const adminTicket = tickets.find((row) => row.issuedBy === adminRow?.id);
		expect(adminTicket?.state).toBe("APP");
		expect(adminTicket?.userId).toBe(staff6?.id);
		expect(adminTicket?.confirmedBy).toBe(adminRow?.id);

		// A submitted request carries its signed penalty document; the draft,
		// whose request was never sent, has none.
		const documents = await db
			.select()
			.from(attachmentsTable)
			.where(eq(attachmentsTable.ownerType, "VIOLATION_TICKET"));
		const documentedIds = new Set(documents.map((row) => row.ownerId));
		expect(documentedIds.has(hrTicket?.id ?? "")).toBe(true);
		expect(documentedIds.has(adminTicket?.id ?? "")).toBe(true);
		expect(documentedIds.has(headTicket?.id ?? "")).toBe(false);
		for (const row of documents) {
			expect(row.fileName).toBe("penalty-document.jpg");
			expect(row.mimeType).toBe("image/jpeg");
		}

		const [violationEvent] = await db
			.select()
			.from(kpiScoreEvents)
			.where(
				and(
					eq(kpiScoreEvents.userId, staff6?.id ?? ""),
					eq(kpiScoreEvents.ruleCode, "KPI_VIOLATION_TICKET"),
				),
			);
		expect(violationEvent?.points).toBe(-10);

		const [summary] = await db
			.select()
			.from(kpiMonthlySummaries)
			.where(
				and(
					eq(kpiMonthlySummaries.userId, staff6?.id ?? ""),
					eq(kpiMonthlySummaries.periodYear, violationEvent?.periodYear ?? 0),
					eq(
						kpiMonthlySummaries.periodMonth,
						violationEvent?.periodMonth ?? 0,
					),
				),
			);
		expect(summary?.bonusForfeited).toBe(true);
	});

	test("bug reports cover each lifecycle state with their evidence", async () => {
		const users = await db.select().from(user);
		const employee = users.find((row) => row.email === "employee@mes.local");
		const head = users.find((row) => row.email === "dept.head@mes.local");
		const techLead = users.find(
			(row) => row.email === "tech.lead@mes.local",
		);
		const staff4 = users.find((row) => row.email === "mai.le@mes.local");
		expect(employee && head && techLead && staff4).toBeTruthy();

		const reports = await db.select().from(bugReports);
		expect(reports).toHaveLength(3);

		// One report per lifecycle state: an employee's unclaimed report, a
		// staff member's report a tech lead is fixing, and a department
		// head's resolved report carrying its full fix record.
		const open = reports.find((row) => row.state === "OPEN");
		const inProgress = reports.find((row) => row.state === "IN_PROGRESS");
		const fixed = reports.find((row) => row.state === "FIXED");
		expect(open?.reporterId).toBe(employee?.id);
		expect(open?.claimedBy).toBeNull();
		expect(open?.fixedTitle).toBeNull();

		expect(inProgress?.reporterId).toBe(staff4?.id);
		expect(inProgress?.claimedBy).toBe(techLead?.id);
		expect(inProgress?.claimedAt).toBeInstanceOf(Date);
		expect(inProgress?.resolvedBy).toBeNull();

		expect(fixed?.reporterId).toBe(head?.id);
		expect(fixed?.claimedBy).toBe(techLead?.id);
		expect(fixed?.resolvedBy).toBe(techLead?.id);
		expect(fixed?.fixedTitle).toBe("Dragging a schedule bar jumps to the wrong week");
		expect(fixed?.fixedContent).toContain("drag handler");
		expect(fixed?.resolvedAt).toBeInstanceOf(Date);

		// Every report owns its evidence image, and the fixed one also owns
		// the after-fix image its resolution records.
		const evidence = await db
			.select()
			.from(attachmentsTable)
			.where(eq(attachmentsTable.ownerType, "BUG_REPORT"));
		for (const report of reports) {
			const own = evidence.filter((row) => row.ownerId === report.id);
			expect(own.length).toBeGreaterThanOrEqual(1);
		}
		const afterFix = evidence.filter(
			(row) => row.fileName === "after-fix.png",
		);
		expect(afterFix).toHaveLength(1);
		expect(afterFix[0]?.ownerId).toBe(fixed?.id ?? "");
	});

	test("bug-report permissions follow the documented role matrix", async () => {
		const roleRows = await db.select().from(roles);
		const permissionRows = await db.select().from(permissions);
		const grants = await db.select().from(rolePermissions);
		const codeByPermissionId = new Map(
			permissionRows.map((row) => [row.id, row.code]),
		);
		const grantCodes = (roleCode: string): Set<string> => {
			const role = roleRows.find((row) => row.code === roleCode);
			return new Set(
				grants
					.filter((row) => row.roleId === role?.id)
					.map((row) => codeByPermissionId.get(row.permissionId) ?? ""),
			);
		};

		// Every role may file a report.
		for (const roleCode of [
			"SUPER_ADMIN",
			"TECH_LEAD",
			"HR_MANAGER",
			"DEPT_HEAD",
			"EMPLOYEE",
		]) {
			expect(grantCodes(roleCode).has("bug-reports.report.create")).toBe(true);
		}

		// Review is reserved to the technical roles.
		for (const roleCode of ["SUPER_ADMIN", "TECH_LEAD"]) {
			expect(grantCodes(roleCode).has("bug-reports.review.read")).toBe(true);
			expect(grantCodes(roleCode).has("bug-reports.review.claim")).toBe(true);
			expect(grantCodes(roleCode).has("bug-reports.review.resolve")).toBe(
				true,
			);
		}
		for (const roleCode of ["HR_MANAGER", "DEPT_HEAD", "EMPLOYEE"]) {
			expect(grantCodes(roleCode).has("bug-reports.review.read")).toBe(false);
			expect(grantCodes(roleCode).has("bug-reports.review.claim")).toBe(false);
			expect(grantCodes(roleCode).has("bug-reports.review.resolve")).toBe(
				false,
			);
		}
	});

	test("the reviewed default matrix matches the documented role table", async () => {
		const roleRows = await db.select().from(roles);
		const permissionRows = await db.select().from(permissions);
		const grants = await db.select().from(rolePermissions);
		const codeByPermissionId = new Map(
			permissionRows.map((row) => [row.id, row.code]),
		);
		const roleIdByCode = new Map(roleRows.map((row) => [row.code, row.id]));
		const grantCodes = (roleCode: string): Set<string> =>
			new Set(
				grants
					.filter((row) => row.roleId === roleIdByCode.get(roleCode))
					.map((row) => codeByPermissionId.get(row.permissionId) ?? ""),
			);
		const allCodes = permissionRows.map((row) => row.code);

		// Super Admin holds the whole catalog.
		expect([...grantCodes("SUPER_ADMIN")].sort()).toEqual([...allCodes].sort());

		// Manager / Tech Lead: everything except account management, the
		// violation-ticket powers, and penalty-leave assignment.
		const techLead = grantCodes("TECH_LEAD");
		for (const code of allCodes) {
			const excluded =
				code === "settings.users.manage" ||
				code === "planning.leave.assign_penalty" ||
				code === "performance.violation.create" ||
				code === "performance.violation.approve";
			expect(techLead.has(code)).toBe(!excluded);
		}

		// HR Manager: all app functions, user directory in Settings only —
		// no RBAC, webhook, bot settings, audit log, commerce, or review.
		const hr = grantCodes("HR_MANAGER");
		for (const code of [
			"settings.rbac.manage",
			"settings.webhook.manage",
			"settings.telegram.manage",
			"auditlog.view",
			"auditlog.module.view",
			"auditlog.export",
			"shoptify.store.manage",
			"shoptify.order.view",
			"bug-reports.review.read",
			"bug-reports.review.claim",
			"bug-reports.review.resolve",
		]) {
			expect(hr.has(code)).toBe(false);
		}
		for (const code of [
			"settings.users.manage",
			"planning.leave.assign_penalty",
			"performance.audit.level1_2_view",
			"jobs.ticket.approve_return",
			// HR files reports like every other role.
			"bug-reports.report.create",
		]) {
			expect(hr.has(code)).toBe(true);
		}

		// Department Head: the documented department-scoped set, exactly.
		expect([...grantCodes("DEPT_HEAD")].sort()).toEqual(
			[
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
				"settings.department.view",
			].sort(),
		);

		// Employee: the personal workspace set, exactly — including the
		// reviewed own-ticket cancel grant and the workspace read codes.
		expect([...grantCodes("EMPLOYEE")].sort()).toEqual(
			[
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
			].sort(),
		);
	});

	test("the in-app inbox seeds read and unread items for the demo accounts", async () => {
		const users = await db.select().from(user);
		const employee = users.find((row) => row.email === "employee@mes.local");
		const head = users.find((row) => row.email === "dept.head@mes.local");
		const techLead = users.find(
			(row) => row.email === "tech.lead@mes.local",
		);
		const adminRow = users.find(
			(row) => row.email === "super.admin@mes.local",
		);
		const staff6 = users.find((row) => row.email === "hoa.do@mes.local");
		expect(
			employee && head && techLead && adminRow && staff6,
		).toBeTruthy();

		const items = await db.select().from(userNotifications);
		expect(items).toHaveLength(7);

		// Every item is either fully read or fully unread — no half state.
		for (const row of items) {
			if (row.readAt === null) {
				expect(row.readAt).toBeNull();
			} else {
				expect(row.readAt).toBeInstanceOf(Date);
			}
		}
		const unread = await db
			.select()
			.from(userNotifications)
			.where(isNull(userNotifications.readAt));
		const read = await db
			.select()
			.from(userNotifications)
			.where(isNotNull(userNotifications.readAt));
		expect(unread).toHaveLength(4);
		expect(read).toHaveLength(3);

		// The employee's only item is their approved leave, already read.
		const employeeItems = items.filter((row) => row.userId === employee?.id);
		expect(employeeItems).toHaveLength(1);
		expect(employeeItems[0]?.template).toBe("LEAVE_APPROVED");
		expect(employeeItems[0]?.relatedType).toBe("leave_request");
		expect(employeeItems[0]?.readAt).not.toBeNull();

		// Each unread event concerns exactly its recipient: the Super Admin's
		// submitted ticket awaits their confirmation, and the confirmed
		// ticket reached both the penalized employee and its issuer.
		const submittedItems = items.filter(
			(row) => row.template === "VIOLATION_TICKET_SUBMITTED",
		);
		expect(submittedItems).toHaveLength(1);
		expect(submittedItems[0]?.userId).toBe(adminRow?.id ?? "");
		expect(submittedItems[0]?.readAt).toBeNull();

		const confirmedItems = items.filter(
			(row) => row.template === "VIOLATION_TICKET_CONFIRMED",
		);
		expect(confirmedItems).toHaveLength(2);
		expect(new Set(confirmedItems.map((row) => row.userId)).size).toBe(2);
		expect(
			confirmedItems.some((row) => row.userId === staff6?.id),
		).toBe(true);
		expect(
			confirmedItems.some((row) => row.userId === adminRow?.id),
		).toBe(true);

		// The remaining seeded events reach their own single recipient.
		expect(
			items.filter((row) => row.userId === head?.id).map((row) => row.template),
		).toEqual(["LEAVE_REGISTERED"]);
		expect(
			items.filter((row) => row.userId === techLead?.id)[0]?.template,
		).toBe("TASK_SUBMITTED");
	});

	test("audit activity spans several modules", async () => {
		const rows = await db.select().from(systemAuditLogs);
		expect(rows.length).toBeGreaterThanOrEqual(30);
		const modules = new Set(rows.map((row) => row.moduleCode));
		expect(modules.size).toBeGreaterThanOrEqual(3);
		for (const row of rows) {
			if (row.oldData !== null) {
				const payload = row.oldData;
				expect(() => JSON.parse(payload)).not.toThrow();
			}
			if (row.newData !== null) {
				const payload = row.newData;
				expect(() => JSON.parse(payload)).not.toThrow();
			}
		}
	});

	test("a production configuration refuses to seed", async () => {
		const fresh = await createSeededDatabase();
		const productionConfig = { ...config, isProduction: true };

		await expect(
			seedDatabase({ db: fresh, config: productionConfig }),
		).rejects.toThrow(/production/i);

		// Nothing was loaded.
		const users = await fresh.select({ value: count() }).from(user);
		expect(users[0]?.value).toBe(0);
		const states = await fresh.select({ value: count() }).from(ticketStates);
		expect(states[0]?.value).toBe(0);
	});

	test("exports a documented development-only password constant", () => {
		expect(typeof DEV_SEED_PASSWORD).toBe("string");
		expect(DEV_SEED_PASSWORD.length).toBeGreaterThanOrEqual(8);
	});
});
