/**
 * Session minting for the non-password sign-in paths
 * (add-account-2fa-passkey-sso).
 *
 * Password sign-in keeps using Better Auth's own session creation. The
 * second-factor completions (TOTP challenge, passkey assertion, SSO
 * callback) have already proven the credential by the time they run, so
 * they insert the same `session` row shape `resolveSession` reads — one
 * session mechanism, three ways of earning it.
 */

import { randomBytes } from "node:crypto";
import type { DatabaseHandle } from "../db";
import { session } from "../db/schema";

/** Matches Better Auth's default seven-day session lifetime. */
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface MintedSession {
	token: string;
	expiresAt: Date;
}

export async function mintSession(
	db: DatabaseHandle,
	userId: string,
	options: { ipAddress?: string | null; userAgent?: string | null } = {},
): Promise<MintedSession> {
	const now = new Date();
	const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
	const token = randomBytes(32).toString("base64url");
	await db.insert(session).values({
		id: crypto.randomUUID(),
		token,
		userId,
		expiresAt,
		ipAddress: options.ipAddress ?? null,
		userAgent: options.userAgent ?? null,
		createdAt: now,
		updatedAt: now,
	});
	return { token, expiresAt };
}
