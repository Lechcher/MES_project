/**
 * Short-lived server-side challenge state (add-account-2fa-passkey-sso).
 *
 * Ceremonies that span two requests — TOTP enrollment, passkey registration
 * and authentication, SSO authorization transactions — keep their pending
 * state here instead of in the browser: the challenge never leaves the
 * server except as an opaque id, and a stolen options response cannot be
 * replayed from another client. Storage is the existing `verification`
 * table; identifiers are namespaced per ceremony (`totp-setup:<userId>`,
 * `passkey-reg:<userId>`, `passkey-auth:<id>`, `sso-txn:<state>`).
 */

import { eq } from "drizzle-orm";
import type { DatabaseHandle } from "../db";
import { verification } from "../db/schema";

const CHALLENGE_TTL_DEFAULT_SECONDS = 5 * 60;

/** Store (replacing) the pending value for a challenge identifier. */
export async function setChallenge(
	db: DatabaseHandle,
	identifier: string,
	value: string,
	ttlSeconds: number = CHALLENGE_TTL_DEFAULT_SECONDS,
): Promise<Date> {
	const now = new Date();
	const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
	await db.delete(verification).where(eq(verification.identifier, identifier));
	await db.insert(verification).values({
		id: crypto.randomUUID(),
		identifier,
		value,
		expiresAt,
		createdAt: now,
		updatedAt: now,
	});
	return expiresAt;
}

/** Read a challenge without consuming it; expired rows are deleted. */
export async function peekChallenge(
	db: DatabaseHandle,
	identifier: string,
): Promise<string | null> {
	const [row] = await db
		.select()
		.from(verification)
		.where(eq(verification.identifier, identifier))
		.limit(1);
	if (!row) return null;
	if (row.expiresAt.getTime() <= Date.now()) {
		await db
			.delete(verification)
			.where(eq(verification.identifier, identifier));
		return null;
	}
	return row.value;
}

/** Read and consume a challenge (single-use); expired rows return `null`. */
export async function takeChallenge(
	db: DatabaseHandle,
	identifier: string,
): Promise<string | null> {
	const value = await peekChallenge(db, identifier);
	await db
		.delete(verification)
		.where(eq(verification.identifier, identifier));
	return value;
}

/** Drop any pending challenge for an identifier. */
export async function clearChallenge(
	db: DatabaseHandle,
	identifier: string,
): Promise<void> {
	await db
		.delete(verification)
		.where(eq(verification.identifier, identifier));
}
