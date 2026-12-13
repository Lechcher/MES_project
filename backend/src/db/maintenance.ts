/**
 * Storage maintenance that keeps high-churn tables bounded.
 *
 * Runs on the startup path, never in the request hot path, and is idempotent.
 */

import { lt } from "drizzle-orm";
import type { DatabaseHandle } from "./index";
import { exportArtifacts, session } from "./schema";

/**
 * Delete expired authentication sessions so the session table does not grow
 * without bound across sign-ins. Sessions still valid (`expiresAt` in the
 * future) are retained. Safe to run on every startup.
 */
export async function pruneExpiredSessions(db: DatabaseHandle): Promise<void> {
	await db.delete(session).where(lt(session.expiresAt, new Date()));
}

/**
 * Delete export artifacts older than the configured TTL so generated reports
 * do not accumulate forever on disk. Default TTL is 7 days. Safe to run on
 * every startup; artifacts still within the TTL are retained.
 */
export async function pruneExpiredExports(
	db: DatabaseHandle,
	ttlDays: number = 7,
): Promise<void> {
	const cutoff = new Date(Date.now() - ttlDays * 24 * 60 * 60 * 1000);
	await db.delete(exportArtifacts).where(lt(exportArtifacts.createdAt, cutoff));
}
