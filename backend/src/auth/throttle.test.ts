/**
 * Durable throttle: identity normalization and expired-lock re-locking
 * (2026-12 security audit N1).
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type { DatabaseHandle } from "../db";
import { authAttempts } from "../db/schema";
import { createTestDatabase, type TestDatabase } from "../db/test-db";
import { checkThrottle, recordFailure, recordSuccess } from "./throttle";

let testDb: TestDatabase;
let db: DatabaseHandle;

const IP = "203.0.113.7";

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
});

afterAll(async () => {
	await testDb.close();
});

async function rowsFor(identity: string) {
	return db
		.select()
		.from(authAttempts)
		.where(eq(authAttempts.identity, identity));
}

describe("identity normalization", () => {
	test("case and whitespace variants share one counter", async () => {
		await recordFailure(db, "  Victim@Example.TEST ", IP);
		await recordFailure(db, "victim@example.test", IP);

		const rows = await rowsFor("victim@example.test");
		expect(rows).toHaveLength(1);
		expect(rows[0].failureCount).toBe(2);

		// A success recorded under another variant clears the same row.
		await recordSuccess(db, "VICTIM@example.test", IP);
		expect(await rowsFor("victim@example.test")).toHaveLength(0);
	});
});

describe("expired lock", () => {
	test("fresh failures after expiry lock the identity again", async () => {
		const identity = "relock@example.test";
		for (let i = 0; i < 5; i += 1) {
			await recordFailure(db, identity, IP);
		}
		const blocked = await checkThrottle(db, identity, IP);
		expect(blocked?.code).toBe("RATE_LIMITED");

		// Expire the lock: the next check must not stay locked forever, and
		// must not stay permanently unlocked either — new failures re-lock.
		const [row] = await db
			.select()
			.from(authAttempts)
			.where(eq(authAttempts.identity, identity));
		await db
			.update(authAttempts)
			.set({ lockedUntil: new Date(Date.now() - 1000) })
			.where(eq(authAttempts.id, row.id));

		expect(await checkThrottle(db, identity, IP)).toBeNull();

		for (let i = 0; i < 5; i += 1) {
			await recordFailure(db, identity, IP);
		}
		const blockedAgain = await checkThrottle(db, identity, IP);
		expect(blockedAgain?.code).toBe("RATE_LIMITED");
	});
});
