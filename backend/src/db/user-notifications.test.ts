/**
 * In-app inbox table guards.
 *
 * The inbox is the receiving half of the platform's notification model: its
 * rows must read back complete, refuse an event kind outside the documented
 * template set, and disappear together with the recipient's account. These
 * lock in the persistence behaviors the change's persistence delta specifies.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { user, userNotifications } from "./schema";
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

/** A bare account row, so items have a recipient to name. */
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

describe("user_notifications", () => {
	test("an item reads back complete, unread until read", async () => {
		const userId = await createAccount("un-readback");
		await testDb.db.insert(userNotifications).values({
			id: "un-readback-1",
			userId,
			template: "TASK_RETURNED",
			payload: JSON.stringify({
				taskId: "task-t-0101",
				taskCode: "T-0101",
				actorId: "un-readback",
			}),
			relatedType: "task",
			relatedId: "task-t-0101",
		});

		const [row] = await testDb.db
			.select()
			.from(userNotifications)
			.where(eq(userNotifications.id, "un-readback-1"));

		expect(row?.userId).toBe(userId);
		expect(row?.template).toBe("TASK_RETURNED");
		expect(JSON.parse(row?.payload ?? "{}")).toEqual({
			taskId: "task-t-0101",
			taskCode: "T-0101",
			actorId: "un-readback",
		});
		expect(row?.relatedType).toBe("task");
		expect(row?.relatedId).toBe("task-t-0101");
		expect(row?.readAt).toBeNull();
		expect(row?.createdAt).toBeInstanceOf(Date);

		// Reading it stamps the read time and leaves the rest untouched.
		await testDb.db
			.update(userNotifications)
			.set({ readAt: new Date() })
			.where(eq(userNotifications.id, "un-readback-1"));
		const [after] = await testDb.db
			.select()
			.from(userNotifications)
			.where(eq(userNotifications.id, "un-readback-1"));
		expect(after?.readAt).toBeInstanceOf(Date);
		expect(after?.relatedId).toBe("task-t-0101");
	});

	test("an event kind outside the documented set is refused", async () => {
		const userId = await createAccount("un-bad-template");
		// The database's check constraint refuses it, not only application
		// validation.
		await expect(
			testDb.db.$client.query(
				`insert into user_notifications (id, user_id, template)
				 values ('un-bad-template-1', $1, 'NOT_A_DOCUMENTED_EVENT')`,
				[userId],
			),
		).rejects.toThrow();

		const rows = await testDb.db
			.select()
			.from(userNotifications)
			.where(eq(userNotifications.userId, userId));
		expect(rows).toHaveLength(0);
	});

	test("a removed account takes its inbox items", async () => {
		const keepId = await createAccount("un-keep");
		const dropId = await createAccount("un-drop");
		await testDb.db.insert(userNotifications).values([
			{
				id: "un-keep-1",
				userId: keepId,
				template: "LEAVE_APPROVED",
				relatedType: "leave_request",
				relatedId: "leave-toil-employee",
			},
			{
				id: "un-drop-1",
				userId: dropId,
				template: "LEAVE_REGISTERED",
				relatedType: "leave_request",
				relatedId: "leave-al-staff1",
			},
		]);

		await testDb.db.delete(user).where(eq(user.id, dropId));

		const rows = await testDb.db
			.select()
			.from(userNotifications)
			.where(eq(userNotifications.userId, keepId));
		expect(rows.map((row) => row.id)).toEqual(["un-keep-1"]);
		const dropped = await testDb.db
			.select()
			.from(userNotifications)
			.where(eq(userNotifications.userId, dropId));
		expect(dropped).toHaveLength(0);
	});
});