/**
 * Durable authentication throttling.
 *
 * Tracks failed credential attempts per identity (email, user code, or
 * Telegram chat id) and source IP. When the failure budget is exceeded within
 * a window, further attempts are rejected with `RATE_LIMITED` until the lock
 * expires. State lives in PostgreSQL so it survives restarts and works across
 * service instances.
 *
 * The throttle is checked *before* any credential is verified, and failure
 * is recorded *after* a rejected attempt. A successful attempt resets the
 * counter for that identity + IP.
 */

import { and, eq, gt, lt } from "drizzle-orm";
import type { DatabaseHandle } from "../db";
import { authAttempts } from "../db/schema";
import { DomainError } from "../graphql/errors";

/** How many failures before the identity+IP is locked. */
const MAX_FAILURES = 5;

/** How long the lock lasts after the budget is exceeded. */
const LOCK_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

/** How long a row is kept before it is considered stale (no lock possible). */
const STALE_AFTER_MS = 24 * 60 * 60 * 1000; // 24 hours

/**
 * Normalize a throttle identity so case/whitespace variants of the same
 * account share one counter (2026-12 audit N1).
 */
function normalizeIdentity(identity: string): string {
	return identity.trim().toLowerCase();
}

/**
 * Check whether `identity` from `ipAddress` is currently throttled.
 *
 * Returns `null` when the caller may proceed, or a `DomainError` with
 * `RATE_LIMITED` when the budget is exhausted.
 */
export async function checkThrottle(
	db: DatabaseHandle,
	identity: string,
	ipAddress: string,
): Promise<DomainError | null> {
	const normalized = normalizeIdentity(identity);
	const now = Date.now();
	const [row] = await db
		.select()
		.from(authAttempts)
		.where(
			and(
				eq(authAttempts.identity, normalized),
				eq(authAttempts.ipAddress, ipAddress),
			),
		)
		.limit(1);

	if (!row) return null;

	// A row whose first failure is older than the stale window can never be
	// locked again; treat it as absent.
	if (
		row.firstFailureAt &&
		now - row.firstFailureAt.getTime() > STALE_AFTER_MS
	) {
		return null;
	}

	if (row.lockedUntil && now < row.lockedUntil.getTime()) {
		return new DomainError(
			"RATE_LIMITED",
			"Too many failed attempts. Try again later.",
		);
	}

	// An expired lock (`lockedUntil <= now`) is over: reset the counter so
	// fresh failures can lock the identity again instead of the stale
	// `lockedUntil` leaving it permanently unlocked (or permanently locked).
	if (row.lockedUntil && row.lockedUntil.getTime() <= now) {
		await db
			.update(authAttempts)
			.set({
				failureCount: 0,
				lockedUntil: null,
				firstFailureAt: null,
				updatedAt: new Date(now),
			})
			.where(eq(authAttempts.id, row.id));
		return null;
	}

	// If we've reached the budget but are not yet locked, lock now.
	if (row.failureCount >= MAX_FAILURES && !row.lockedUntil) {
		await db
			.update(authAttempts)
			.set({ lockedUntil: new Date(now + LOCK_WINDOW_MS) })
			.where(eq(authAttempts.id, row.id));
		return new DomainError(
			"RATE_LIMITED",
			"Too many failed attempts. Try again later.",
		);
	}

	return null;
}

/**
 * Record a failed attempt for `identity` from `ipAddress`.
 *
 * Increments the failure count and sets `firstFailureAt` on the first
 * failure. Returns the updated row.
 */
export async function recordFailure(
	db: DatabaseHandle,
	identity: string,
	ipAddress: string,
): Promise<void> {
	const normalized = normalizeIdentity(identity);
	const now = Date.now();
	const [row] = await db
		.select()
		.from(authAttempts)
		.where(
			and(
				eq(authAttempts.identity, normalized),
				eq(authAttempts.ipAddress, ipAddress),
			),
		)
		.limit(1);

	if (row) {
		// A failure after an expired lock starts a fresh window, so the
		// identity can be locked again once the budget is spent anew.
		const lockExpired =
			row.lockedUntil !== null && row.lockedUntil.getTime() <= now;
		await db
			.update(authAttempts)
			.set({
				failureCount: (lockExpired ? 0 : row.failureCount) + 1,
				lockedUntil: lockExpired ? null : row.lockedUntil,
				firstFailureAt: lockExpired
					? new Date(now)
					: (row.firstFailureAt ?? new Date(now)),
				lastAttemptAt: new Date(now),
				updatedAt: new Date(now),
			})
			.where(eq(authAttempts.id, row.id));
	} else {
		await db.insert(authAttempts).values({
			id: crypto.randomUUID(),
			identity: normalized,
			ipAddress,
			failureCount: 1,
			firstFailureAt: new Date(now),
			lastAttemptAt: new Date(now),
			createdAt: new Date(now),
			updatedAt: new Date(now),
		});
	}
}

/**
 * Record a successful attempt for `identity` from `ipAddress`, resetting
 * the failure counter and clearing any lock.
 */
export async function recordSuccess(
	db: DatabaseHandle,
	identity: string,
	ipAddress: string,
): Promise<void> {
	await db
		.delete(authAttempts)
		.where(
			and(
				eq(authAttempts.identity, normalizeIdentity(identity)),
				eq(authAttempts.ipAddress, ipAddress),
			),
		);
}
