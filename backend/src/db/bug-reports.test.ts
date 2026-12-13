/**
 * Bug reports table guards.
 *
 * The bug-report module's persistence behaviors: rows read back complete with
 * their lifecycle columns, the state check constraint refuses an undocumented
 * lifecycle code, referential integrity refuses an unknown reporter, and a
 * removed account takes their filed reports. These lock in the behaviors the
 * change's persistence delta specifies.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { bugReports, user } from "./schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "./test-db";

let testDb: TestDatabase;

afterAll(async () => {
	await testDb?.close();
});

beforeAll(async () => {
	testDb = await createTestDatabase();
});

/** A bare account row, so reports have a reporter to name. */
async function createAccount(id: string): Promise<string> {
	await testDb.db
		.insert(user)
		.values({
			id,
			name: `Account ${id}`,
			email: `${id}@mes.local`,
			userCode: id,
			departmentId: TEST_DEPARTMENT_ID,
			emailVerified: true,
			isActive: true,
		})
		.onConflictDoNothing();
	return id;
}

describe("bug_reports", () => {
	test("a report reads back complete, open until claimed and resolved", async () => {
		const reporterId = await createAccount("br-readback");
		const reviewerId = await createAccount("br-reviewer");
		await testDb.db.insert(bugReports).values({
			id: "br-readback-1",
			reporterId,
			title: "Export returns an empty spreadsheet",
			location: "Planning → attendance export",
		});

		const [row] = await testDb.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.id, "br-readback-1"));

		expect(row?.reporterId).toBe(reporterId);
		expect(row?.title).toBe("Export returns an empty spreadsheet");
		expect(row?.location).toBe("Planning → attendance export");
		// Lifecycle columns start empty and the state defaults to OPEN.
		expect(row?.state).toBe("OPEN");
		expect(row?.claimedBy).toBeNull();
		expect(row?.claimedAt).toBeNull();
		expect(row?.fixedTitle).toBeNull();
		expect(row?.fixedContent).toBeNull();
		expect(row?.resolvedBy).toBeNull();
		expect(row?.resolvedAt).toBeNull();
		expect(row?.createdAt).toBeInstanceOf(Date);

		// Claiming and resolving fill the trail and leave the rest untouched.
		const claimedAt = new Date();
		await testDb.db
			.update(bugReports)
			.set({ state: "IN_PROGRESS", claimedBy: reviewerId, claimedAt })
			.where(eq(bugReports.id, "br-readback-1"));
		const resolvedAt = new Date();
		await testDb.db
			.update(bugReports)
			.set({
				state: "FIXED",
				fixedTitle: "Empty export",
				fixedContent: "The export ignored the date filter; it now applies it.",
				resolvedBy: reviewerId,
				resolvedAt,
			})
			.where(eq(bugReports.id, "br-readback-1"));
		const [after] = await testDb.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.id, "br-readback-1"));
		expect(after?.state).toBe("FIXED");
		expect(after?.claimedBy).toBe(reviewerId);
		expect(after?.fixedTitle).toBe("Empty export");
		expect(after?.resolvedBy).toBe(reviewerId);
		expect(after?.resolvedAt).toBeInstanceOf(Date);
	});

	test("a lifecycle code outside the documented set is refused", async () => {
		const reporterId = await createAccount("br-bad-state");
		// The database's check constraint refuses it, not only application
		// validation.
		await expect(
			testDb.db.$client.query(
				`insert into bug_reports (id, reporter_id, title, location, state)
				 values ('br-bad-state-1', $1, 'Broken', 'Somewhere', 'REOPENED')`,
				[reporterId],
			),
		).rejects.toThrow();

		const rows = await testDb.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.reporterId, reporterId));
		expect(rows).toHaveLength(0);
	});

	test("an unknown reporter is refused by referential integrity", async () => {
		// The database's foreign key refuses it, not only application
		// validation.
		await expect(
			testDb.db.$client.query(
				`insert into bug_reports (id, reporter_id, title, location)
				 values ('br-orphan-1', 'no-such-account', 'Broken', 'Somewhere')`,
			),
		).rejects.toThrow();

		const rows = await testDb.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.id, "br-orphan-1"));
		expect(rows).toHaveLength(0);
	});

	test("a removed account takes their filed reports", async () => {
		const keepId = await createAccount("br-keep");
		const dropId = await createAccount("br-drop");
		await testDb.db.insert(bugReports).values([
			{
				id: "br-keep-1",
				reporterId: keepId,
				title: "Keep",
				location: "Somewhere",
			},
			{
				id: "br-drop-1",
				reporterId: dropId,
				title: "Drop",
				location: "Somewhere",
			},
		]);

		await testDb.db.delete(user).where(eq(user.id, dropId));

		const rows = await testDb.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.reporterId, keepId));
		expect(rows.map((row) => row.id)).toEqual(["br-keep-1"]);
		const dropped = await testDb.db
			.select()
			.from(bugReports)
			.where(eq(bugReports.reporterId, dropId));
		expect(dropped).toHaveLength(0);
	});
});