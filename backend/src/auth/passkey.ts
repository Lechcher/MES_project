/**
 * Passkey (WebAuthn) credentials (add-account-2fa-passkey-sso).
 *
 * Registration requires a session and verifies attestation server-side
 * before anything is stored; authentication is usernameless — fresh options
 * are issued, the assertion is verified (challenge, RP ID, origin,
 * signature, sign-count), and only then is a session minted through the
 * shared session path. Challenges live server-side in the `verification`
 * table (see ./challenges). The SimpleWebAuthn verify functions sit behind
 * a small injectable seam so repository tests can drive the storage and
 * counter logic without a physical authenticator; the real ceremonies are
 * exercised end-to-end with a virtual authenticator in verification.
 */

import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse,
	type AuthenticationResponseJSON,
	type RegistrationResponseJSON,
	type VerifiedAuthenticationResponse,
	type VerifiedRegistrationResponse,
} from "@simplewebauthn/server";
import { and, desc, eq } from "drizzle-orm";
import type { AppConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { passkeyCredentials, user } from "../db/schema";
import type { Viewer } from "../graphql/context";
import { DomainError } from "../graphql/errors";
import { setChallenge, takeChallenge } from "./challenges";
import { mintSession } from "./sessions";
import { loadViewer } from "./viewer";

export interface PasskeyDeps {
	verifyRegistration: (
		options: Parameters<typeof verifyRegistrationResponse>[0],
	) => Promise<VerifiedRegistrationResponse>;
	verifyAuthentication: (
		options: Parameters<typeof verifyAuthenticationResponse>[0],
	) => Promise<VerifiedAuthenticationResponse>;
}

const defaultDeps: PasskeyDeps = {
	verifyRegistration: verifyRegistrationResponse,
	verifyAuthentication: verifyAuthenticationResponse,
};

const CHALLENGE_TTL_SECONDS = 5 * 60;
const GENERIC_FAILURE = "Passkey sign-in failed. Please try again.";

function toBase64Url(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString("base64url");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
	return Uint8Array.from(Buffer.from(text, "base64url"));
}

function parseTransports(stored: string | null): string[] {
	if (!stored) return [];
	try {
		const parsed = JSON.parse(stored) as unknown;
		return Array.isArray(parsed)
			? parsed.filter((v): v is string => typeof v === "string")
			: [];
	} catch {
		return [];
	}
}

export interface PasskeyInfo {
	id: string;
	name: string;
	createdAt: Date;
	lastUsedAt: Date | null;
	deviceType: string | null;
	backedUp: boolean;
	transports: string[];
}

function toPasskeyInfo(
	row: typeof passkeyCredentials.$inferSelect,
): PasskeyInfo {
	return {
		id: row.id,
		name: row.name,
		createdAt: row.createdAt,
		lastUsedAt: row.lastUsedAt,
		deviceType: row.deviceType,
		backedUp: row.backedUp,
		transports: parseTransports(row.transports),
	};
}

/** Options JSON (as an object) for registering a passkey to a signed-in user. */
export async function passkeyRegistrationOptions(
	db: DatabaseHandle,
	config: AppConfig,
	userId: string,
): Promise<Record<string, unknown>> {
	const [row] = await db
		.select({ email: user.email, name: user.name })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!row) throw new DomainError("NOT_FOUND", "That account was not found.");

	const existing = await db
		.select({ credentialId: passkeyCredentials.credentialId })
		.from(passkeyCredentials)
		.where(eq(passkeyCredentials.userId, userId));

	const options = await generateRegistrationOptions({
		rpName: config.passkeyRpName,
		rpID: config.passkeyRpId,
		userName: row.email,
		userDisplayName: row.name,
		userID: Uint8Array.from(new TextEncoder().encode(userId)),
		attestationType: "none",
		authenticatorSelection: {
			residentKey: "preferred",
			userVerification: "preferred",
		},
		excludeCredentials: existing.map((c) => ({ id: c.credentialId })),
	});
	await setChallenge(
		db,
		`passkey-reg:${userId}`,
		options.challenge,
		CHALLENGE_TTL_SECONDS,
	);
	return options as unknown as Record<string, unknown>;
}

function parseJsonObject(text: string, what: string): Record<string, unknown> {
	try {
		const parsed = JSON.parse(text) as unknown;
		if (typeof parsed !== "object" || parsed === null) throw new Error("bad");
		return parsed as Record<string, unknown>;
	} catch {
		throw new DomainError(
			"VALIDATION_FAILED",
			`The ${what} response is malformed.`,
		);
	}
}

/** Verify a registration attestation and store the credential for the user. */
export async function verifyPasskeyRegistration(
	db: DatabaseHandle,
	config: AppConfig,
	userId: string,
	input: { responseJson: string; name?: string | null },
	deps: PasskeyDeps = defaultDeps,
): Promise<PasskeyInfo> {
	const challenge = await takeChallenge(db, `passkey-reg:${userId}`);
	if (!challenge) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"This registration has expired. Start again.",
			{ reason: "CHALLENGE_EXPIRED" },
		);
	}
	const response = parseJsonObject(
		input.responseJson,
		"passkey registration",
	) as unknown as RegistrationResponseJSON;

	let verification: VerifiedRegistrationResponse;
	try {
		verification = await deps.verifyRegistration({
			response,
			expectedChallenge: challenge,
			expectedOrigin: [...config.passkeyExpectedOrigins],
			expectedRPID: config.passkeyRpId,
			requireUserVerification: false,
		});
	} catch {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Passkey registration was not verified. Try again with the same device.",
		);
	}
	if (!verification.verified || !verification.registrationInfo) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"Passkey registration was not verified. Try again with the same device.",
		);
	}

	const info = verification.registrationInfo;
	const credential = info.credential;
	const [clash] = await db
		.select({ id: passkeyCredentials.id })
		.from(passkeyCredentials)
		.where(eq(passkeyCredentials.credentialId, credential.id))
		.limit(1);
	if (clash) {
		throw new DomainError(
			"CONFLICT",
			"That passkey is already registered to an account.",
		);
	}

	const name = (input.name?.trim() || "Passkey").slice(0, 64);
	const now = new Date();
	const id = crypto.randomUUID();
	await db.insert(passkeyCredentials).values({
		id,
		userId,
		credentialId: credential.id,
		publicKey: toBase64Url(new Uint8Array(credential.publicKey)),
		counter: credential.counter,
		transports: JSON.stringify(credential.transports ?? []),
		deviceType: info.credentialDeviceType,
		backedUp: info.credentialBackedUp,
		name,
		lastUsedAt: null,
		createdAt: now,
		updatedAt: now,
	});
	return {
		id,
		name,
		createdAt: now,
		lastUsedAt: null,
		deviceType: info.credentialDeviceType,
		backedUp: info.credentialBackedUp,
		transports: credential.transports ?? [],
	};
}

export interface PasskeyAuthenticationStart {
	options: Record<string, unknown>;
	challengeId: string;
}

/** Fresh usernameless authentication options plus their challenge id. */
export async function passkeyAuthenticationOptions(
	db: DatabaseHandle,
	config: AppConfig,
): Promise<PasskeyAuthenticationStart> {
	const challengeId = crypto.randomUUID();
	const options = await generateAuthenticationOptions({
		rpID: config.passkeyRpId,
		userVerification: "preferred",
	});
	await setChallenge(
		db,
		`passkey-auth:${challengeId}`,
		options.challenge,
		CHALLENGE_TTL_SECONDS,
	);
	return {
		options: options as unknown as Record<string, unknown>,
		challengeId,
	};
}

export interface PasskeyCompletion {
	token: string;
	expiresAt: Date;
	viewer: Viewer;
}

/** Verify an assertion and mint a session on success. All failures generic. */
export async function verifyPasskeyAuthentication(
	db: DatabaseHandle,
	config: AppConfig,
	input: { challengeId: string; responseJson: string },
	options: { ipAddress?: string | null; userAgent?: string | null } = {},
	deps: PasskeyDeps = defaultDeps,
): Promise<PasskeyCompletion> {
	const fail = (): never => {
		throw new DomainError("UNAUTHENTICATED", GENERIC_FAILURE);
	};
	const challenge = await takeChallenge(
		db,
		`passkey-auth:${input.challengeId}`,
	);
	if (!challenge) fail();

	const response = parseJsonObject(
		input.responseJson,
		"passkey",
	) as unknown as AuthenticationResponseJSON;
	const credentialId = (response as { id?: unknown }).id;
	if (typeof credentialId !== "string" || credentialId === "") fail();

	const [row] = await db
		.select()
		.from(passkeyCredentials)
		.where(eq(passkeyCredentials.credentialId, credentialId as string))
		.limit(1);
	if (!row) fail();

	let verification: VerifiedAuthenticationResponse;
	try {
		verification = await deps.verifyAuthentication({
			response,
			expectedChallenge: challenge as string,
			expectedOrigin: [...config.passkeyExpectedOrigins],
			expectedRPID: config.passkeyRpId,
			credential: {
				id: row.credentialId,
				publicKey: fromBase64Url(row.publicKey),
				counter: row.counter,
			},
			requireUserVerification: false,
		});
	} catch {
		fail();
	}
	if (!verification!.verified) fail();

	const newCounter = verification!.authenticationInfo.newCounter;
	// Clone detection: a non-zero stored counter must strictly increase.
	// Authenticators that always report 0 (stored 0) are exempt.
	if (row.counter !== 0 && newCounter <= row.counter) fail();

	await db
		.update(passkeyCredentials)
		.set({ counter: newCounter, lastUsedAt: new Date(), updatedAt: new Date() })
		.where(eq(passkeyCredentials.id, row.id));

	const viewer = await loadViewer(db, row.userId);
	if (!viewer) {
		throw new DomainError(
			"FORBIDDEN",
			"This account is deactivated. Contact an administrator.",
		);
	}
	const minted = await mintSession(db, row.userId, options);
	return { token: minted.token, expiresAt: minted.expiresAt, viewer };
}

/** The signed-in user's own passkeys, newest first. */
export async function listPasskeys(
	db: DatabaseHandle,
	userId: string,
): Promise<PasskeyInfo[]> {
	const rows = await db
		.select()
		.from(passkeyCredentials)
		.where(eq(passkeyCredentials.userId, userId))
		.orderBy(desc(passkeyCredentials.createdAt));
	return rows.map(toPasskeyInfo);
}

export async function updatePasskey(
	db: DatabaseHandle,
	userId: string,
	input: { id: string; name: string },
): Promise<PasskeyInfo> {
	const name = input.name.trim().slice(0, 64);
	if (name === "") {
		throw new DomainError("VALIDATION_FAILED", "A passkey name is required.");
	}
	const [row] = await db
		.select()
		.from(passkeyCredentials)
		.where(
			and(
				eq(passkeyCredentials.id, input.id),
				eq(passkeyCredentials.userId, userId),
			),
		)
		.limit(1);
	if (!row) throw new DomainError("NOT_FOUND", "That passkey was not found.");
	await db
		.update(passkeyCredentials)
		.set({ name, updatedAt: new Date() })
		.where(eq(passkeyCredentials.id, input.id));
	return { ...toPasskeyInfo(row), name };
}

export async function deletePasskey(
	db: DatabaseHandle,
	userId: string,
	id: string,
): Promise<boolean> {
	const deleted = await db
		.delete(passkeyCredentials)
		.where(
			and(
				eq(passkeyCredentials.id, id),
				eq(passkeyCredentials.userId, userId),
			),
		)
		.returning({ id: passkeyCredentials.id });
	if (deleted.length === 0) {
		throw new DomainError("NOT_FOUND", "That passkey was not found.");
	}
	return true;
}
