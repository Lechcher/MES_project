/**
 * TOTP two-factor authentication (add-account-2fa-passkey-sso).
 *
 * Primitives follow RFC 6238 (HMAC-SHA1, 6 digits, 30-second steps) over
 * `node:crypto`; the library-shaped alternative (Better Auth's cookie-bound
 * two-factor plugin) does not fit the GraphQL bearer architecture — see the
 * change's design.md D1/D3. The shared secret is AES-256-GCM encrypted at
 * rest under a key derived from the app auth secret; backup codes are
 * scrypt-hashed with the same helper passwords use. Replay is prevented by
 * recording the highest accepted time step per account.
 *
 * Challenge tokens are short-lived HS256 JWTs (via `jose`) minted after a
 * correct password for a TOTP-enabled account: they are not sessions and
 * authenticate nothing by themselves.
 */

import {
	createDecipheriv,
	createCipheriv,
	createHash,
	createHmac,
	randomBytes,
	timingSafeEqual,
} from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import type { AppConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { account, user } from "../db/schema";
import { DomainError } from "../graphql/errors";
import {
	clearChallenge,
	peekChallenge,
	setChallenge,
	takeChallenge,
} from "./challenges";
import type { Viewer } from "../graphql/context";
import { loadViewer } from "./viewer";
import { mintSession } from "./sessions";
import { checkThrottle, recordFailure, recordSuccess } from "./throttle";

/* ------------------------------------------------------------------ */
/* Base32 (RFC 4648, no padding — the form authenticator apps expect)  */
/* ------------------------------------------------------------------ */

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32Encode(bytes: Uint8Array): string {
	let bits = 0;
	let value = 0;
	let output = "";
	for (const byte of bytes) {
		value = (value << 8) | byte;
		bits += 8;
		while (bits >= 5) {
			output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
			bits -= 5;
		}
	}
	if (bits > 0) {
		output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
	}
	return output;
}

export function base32Decode(text: string): Uint8Array {
	const clean = text.replace(/[\s-]/g, "").toUpperCase().replace(/=+$/, "");
	let bits = 0;
	let value = 0;
	const bytes: number[] = [];
	for (const char of clean) {
		const index = BASE32_ALPHABET.indexOf(char);
		if (index === -1) throw new Error("Invalid base32 character.");
		value = (value << 5) | index;
		bits += 5;
		if (bits >= 8) {
			bytes.push((value >>> (bits - 8)) & 0xff);
			bits -= 8;
		}
	}
	return Uint8Array.from(bytes);
}

/* ------------------------------------------------------------------ */
/* HOTP / TOTP primitives                                              */
/* ------------------------------------------------------------------ */

export const TOTP_STEP_SECONDS = 30;
export const TOTP_DIGITS = 6;

/** RFC 4226 dynamic truncation: the 31-bit value for one counter. */
export function hotpValue(secret: Uint8Array, counter: number): number {
	const message = new Uint8Array(8);
	new DataView(message.buffer).setBigUint64(0, BigInt(counter));
	const digest = createHmac("sha1", secret).update(message).digest();
	const offset = digest[19] & 0x0f;
	return (
		((digest[offset] & 0x7f) << 24) |
		((digest[offset + 1] & 0xff) << 16) |
		((digest[offset + 2] & 0xff) << 8) |
		(digest[offset + 3] & 0xff)
	);
}

export function totpCodeAt(
	secret: Uint8Array,
	timeMs: number,
): string {
	const step = Math.floor(timeMs / (TOTP_STEP_SECONDS * 1000));
	const value = hotpValue(secret, step) % 10 ** TOTP_DIGITS;
	return String(value).padStart(TOTP_DIGITS, "0");
}

export function totpStepAt(timeMs: number): number {
	return Math.floor(timeMs / (TOTP_STEP_SECONDS * 1000));
}

/**
 * Find the step (current ±1) a code matches, or `null`. Comparison is
 * timing-safe; malformed codes never match.
 */
export function matchTotpStep(
	secret: Uint8Array,
	code: string,
	nowMs: number,
): number | null {
	const normalized = code.replace(/[\s-]/g, "");
	if (!/^\d{6}$/.test(normalized)) return null;
	const current = totpStepAt(nowMs);
	for (const step of [current, current - 1, current + 1]) {
		if (step < 0) continue;
		const expected = String(hotpValue(secret, step) % 10 ** TOTP_DIGITS).padStart(
			TOTP_DIGITS,
			"0",
		);
		const a = new TextEncoder().encode(normalized);
		const b = new TextEncoder().encode(expected);
		if (a.length === b.length && timingSafeEqual(a, b)) return step;
	}
	return null;
}

/** Fresh 160-bit secret, base32-encoded for authenticator apps. */
export function generateTotpSecret(): string {
	return base32Encode(new Uint8Array(randomBytes(20)));
}

export function otpauthUri(secretBase32: string, accountEmail: string): string {
	const label = encodeURIComponent(`MES:${accountEmail.trim()}`);
	const query = new URLSearchParams({
		secret: secretBase32,
		issuer: "MES",
		algorithm: "SHA1",
		digits: String(TOTP_DIGITS),
		period: String(TOTP_STEP_SECONDS),
	});
	return `otpauth://totp/${label}?${query.toString()}`;
}

/* ------------------------------------------------------------------ */
/* Secret encryption at rest                                           */
/* ------------------------------------------------------------------ */

function encryptionKey(authSecret: string, purpose: string): Uint8Array {
	return new Uint8Array(
		createHash("sha256").update(`mes-totp:${purpose}:${authSecret}`).digest(),
	);
}

function toBase64Url(bytes: Uint8Array): string {
	return Buffer.from(bytes).toString("base64url");
}

export function encryptTotpSecret(
	secretBase32: string,
	authSecret: string,
): string {
	const iv = new Uint8Array(randomBytes(12));
	const cipher = createCipheriv(
		"aes-256-gcm",
		encryptionKey(authSecret, "secret"),
		iv,
	);
	const first = new Uint8Array(
		cipher.update(new TextEncoder().encode(secretBase32)),
	);
	const last = new Uint8Array(cipher.final());
	const ciphertext = new Uint8Array(first.length + last.length);
	ciphertext.set(first);
	ciphertext.set(last, first.length);
	const tag = new Uint8Array(cipher.getAuthTag());
	return [
		"v1",
		toBase64Url(iv),
		toBase64Url(tag),
		toBase64Url(ciphertext),
	].join(":");
}

export function decryptTotpSecret(
	encrypted: string,
	authSecret: string,
): string {
	const [version, ivB64, tagB64, ciphertextB64] = encrypted.split(":");
	if (version !== "v1" || !ivB64 || !tagB64 || !ciphertextB64) {
		throw new Error("Unsupported TOTP secret format.");
	}
	const decipher = createDecipheriv(
		"aes-256-gcm",
		encryptionKey(authSecret, "secret"),
		new Uint8Array(Buffer.from(ivB64, "base64url")),
	);
	decipher.setAuthTag(new Uint8Array(Buffer.from(tagB64, "base64url")));
	const first = new Uint8Array(
		decipher.update(new Uint8Array(Buffer.from(ciphertextB64, "base64url"))),
	);
	const last = new Uint8Array(decipher.final());
	const plain = new Uint8Array(first.length + last.length);
	plain.set(first);
	plain.set(last, first.length);
	return new TextDecoder().decode(plain);
}

/* ------------------------------------------------------------------ */
/* Backup codes                                                        */
/* ------------------------------------------------------------------ */

export const BACKUP_CODE_COUNT = 10;

function normalizeBackupCode(code: string): string {
	return code.replace(/[\s-]/g, "").toUpperCase();
}

export function generateBackupCodePlaintexts(
	count: number = BACKUP_CODE_COUNT,
): string[] {
	const codes: string[] = [];
	for (let i = 0; i < count; i += 1) {
		const hex = randomBytes(4).toString("hex").toUpperCase();
		codes.push(`${hex.slice(0, 4)}-${hex.slice(4)}`);
	}
	return codes;
}

export async function hashBackupCodes(plaintexts: string[]): Promise<string[]> {
	const hashes: string[] = [];
	for (const code of plaintexts) {
		hashes.push(await hashPassword(normalizeBackupCode(code)));
	}
	return hashes;
}

export function parseBackupCodeHashes(stored: string | null): string[] {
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

/**
 * Try a backup code against the stored hashes. Returns the remaining hashes
 * (matched code removed) on a hit, or `null` on a miss.
 */
export async function consumeBackupCode(
	code: string,
	hashes: string[],
): Promise<string[] | null> {
	const normalized = normalizeBackupCode(code);
	if (normalized === "") return null;
	for (let i = 0; i < hashes.length; i += 1) {
		if (await verifyPassword({ hash: hashes[i], password: normalized })) {
			return hashes.filter((_, index) => index !== i);
		}
	}
	return null;
}

/* ------------------------------------------------------------------ */
/* Sign-in challenges (JWT)                                            */
/* ------------------------------------------------------------------ */

const CHALLENGE_PURPOSE = "totp-login";
export const CHALLENGE_TTL_SECONDS = 5 * 60;

function challengeKey(authSecret: string): Uint8Array {
	return encryptionKey(authSecret, "challenge");
}

export async function createTotpChallenge(
	authSecret: string,
	userId: string,
): Promise<string> {
	return new SignJWT({ purpose: CHALLENGE_PURPOSE })
		.setProtectedHeader({ alg: "HS256" })
		.setSubject(userId)
		.setIssuedAt()
		.setExpirationTime(`${CHALLENGE_TTL_SECONDS}s`)
		.sign(challengeKey(authSecret));
}

/** Resolve a challenge token to its user id, or `null` when invalid/expired. */
export async function verifyTotpChallenge(
	authSecret: string,
	token: string,
): Promise<string | null> {
	try {
		const { payload } = await jwtVerify(token, challengeKey(authSecret), {
			algorithms: ["HS256"],
		});
		if (payload.purpose !== CHALLENGE_PURPOSE) return null;
		return typeof payload.sub === "string" && payload.sub !== ""
			? payload.sub
			: null;
	} catch {
		return null;
	}
}

/* ------------------------------------------------------------------ */
/* Operations (called from the GraphQL auth resolvers)                 */
/* ------------------------------------------------------------------ */

const SETUP_TTL_SECONDS = 10 * 60;

function setupIdentifier(userId: string): string {
	return `totp-setup:${userId}`;
}

export interface TotpSetupStart {
	secretBase32: string;
	otpauthUri: string;
	expiresAt: Date;
}

/** Begin (or restart) enrollment; the secret stays pending until verified. */
export async function setupTotp(
	db: DatabaseHandle,
	config: AppConfig,
	userId: string,
): Promise<TotpSetupStart> {
	const [row] = await db
		.select({ email: user.email })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!row) throw new DomainError("NOT_FOUND", "That account was not found.");
	const secretBase32 = generateTotpSecret();
	const encrypted = encryptTotpSecret(secretBase32, config.authSecret);
	const expiresAt = await setChallenge(
		db,
		setupIdentifier(userId),
		encrypted,
		SETUP_TTL_SECONDS,
	);
	return {
		secretBase32,
		otpauthUri: otpauthUri(secretBase32, row.email),
		expiresAt,
	};
}

export interface TotpSetupComplete {
	backupCodes: string[];
}

/** Prove possession of the pending secret; enables 2FA and issues backup codes. */
export async function verifyTotpSetup(
	db: DatabaseHandle,
	config: AppConfig,
	userId: string,
	code: string,
): Promise<TotpSetupComplete> {
	const pending = await peekChallenge(db, setupIdentifier(userId));
	if (!pending) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"This enrollment has expired. Start setup again.",
			{ reason: "SETUP_EXPIRED" },
		);
	}
	let secretBytes: Uint8Array;
	try {
		secretBytes = base32Decode(decryptTotpSecret(pending, config.authSecret));
	} catch {
		throw new DomainError(
			"VALIDATION_FAILED",
			"This enrollment has expired. Start setup again.",
			{ reason: "SETUP_EXPIRED" },
		);
	}
	const step = matchTotpStep(secretBytes, code, Date.now());
	if (step === null) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"That code is not valid. Check the time on your device and try again.",
			{ reason: "INVALID_CODE" },
		);
	}
	const backupCodes = generateBackupCodePlaintexts();
	const hashes = await hashBackupCodes(backupCodes);
	await db
		.update(user)
		.set({
			twoFactorEnabled: true,
			twoFactorSecretEncrypted: pending,
			twoFactorBackupCodes: JSON.stringify(hashes),
			twoFactorLastStep: step,
			updatedAt: new Date(),
		})
		.where(eq(user.id, userId));
	await clearChallenge(db, setupIdentifier(userId));
	return { backupCodes };
}

/** Disable 2FA after verifying the current password (throttled like email change). */
export async function disableTotp(
	db: DatabaseHandle,
	userId: string,
	currentPassword: string,
	ipAddress?: string | null,
): Promise<boolean> {
	const [row] = await db
		.select({ email: user.email })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!row) throw new DomainError("NOT_FOUND", "That account was not found.");

	if (ipAddress) {
		const blocked = await checkThrottle(db, row.email, ipAddress);
		if (blocked) throw blocked;
	}

	const [credential] = await db
		.select({ password: account.password })
		.from(account)
		.where(
			and(eq(account.userId, userId), eq(account.providerId, "credential")),
		)
		.limit(1);
	const ok =
		credential?.password !== null &&
		credential?.password !== undefined &&
		(await verifyPassword({
			hash: credential.password,
			password: currentPassword,
		}));
	if (!ok) {
		if (ipAddress) await recordFailure(db, row.email, ipAddress);
		throw new DomainError(
			"VALIDATION_FAILED",
			"That is not your current password.",
		);
	}
	if (ipAddress) await recordSuccess(db, row.email, ipAddress);

	await db
		.update(user)
		.set({
			twoFactorEnabled: false,
			twoFactorSecretEncrypted: null,
			twoFactorBackupCodes: null,
			twoFactorLastStep: null,
			updatedAt: new Date(),
		})
		.where(eq(user.id, userId));
	await clearChallenge(db, setupIdentifier(userId));
	return true;
}

export interface TotpCompletion {
	token: string;
	expiresAt: Date;
	viewer: Viewer;
	/** True when a backup code (not a TOTP code) completed sign-in. */
	usedBackupCode: boolean;
}

const INVALID_CODE_MESSAGE =
	"That code is invalid or has expired. Sign in again to get a new code.";

/**
 * Exchange a post-password challenge + code for a session. Every failure is
 * the same generic validation error; attempts count against throttling.
 */
export async function completeTotpLogin(
	db: DatabaseHandle,
	config: AppConfig,
	input: { challengeToken: string; code: string },
	options: { ipAddress?: string | null; userAgent?: string | null } = {},
): Promise<TotpCompletion> {
	const userId = await verifyTotpChallenge(
		config.authSecret,
		input.challengeToken,
	);
	if (!userId) {
		throw new DomainError("VALIDATION_FAILED", INVALID_CODE_MESSAGE, {
			reason: "INVALID_CHALLENGE",
		});
	}

	const [row] = await db.select().from(user).where(eq(user.id, userId)).limit(1);
	if (
		!row ||
		row.deletedAt ||
		!row.twoFactorEnabled ||
		!row.twoFactorSecretEncrypted
	) {
		throw new DomainError("VALIDATION_FAILED", INVALID_CODE_MESSAGE, {
			reason: "INVALID_CHALLENGE",
		});
	}

	const ip = options.ipAddress ?? undefined;
	if (ip) {
		const blocked = await checkThrottle(db, row.email, ip);
		if (blocked) throw blocked;
	}
	const fail = async (): Promise<never> => {
		if (ip) await recordFailure(db, row.email, ip);
		throw new DomainError("VALIDATION_FAILED", INVALID_CODE_MESSAGE, {
			reason: "INVALID_CODE",
		});
	};

	const code = input.code.trim();
	let usedStep: number | null = null;
	let remainingHashes: string[] | null = null;

	if (/^\d{6}$/.test(code.replace(/[\s-]/g, ""))) {
		let secretBytes: Uint8Array;
		try {
			secretBytes = base32Decode(
				decryptTotpSecret(row.twoFactorSecretEncrypted, config.authSecret),
			);
		} catch {
			return fail();
		}
		const step = matchTotpStep(secretBytes, code, Date.now());
		if (step !== null && step > (row.twoFactorLastStep ?? -1)) {
			usedStep = step;
		}
	} else {
		remainingHashes = await consumeBackupCode(
			code,
			parseBackupCodeHashes(row.twoFactorBackupCodes),
		);
	}

	if (usedStep === null && remainingHashes === null) return fail();

	await db
		.update(user)
		.set({
			...(usedStep !== null ? { twoFactorLastStep: usedStep } : {}),
			...(remainingHashes !== null
				? { twoFactorBackupCodes: JSON.stringify(remainingHashes) }
				: {}),
			updatedAt: new Date(),
		})
		.where(eq(user.id, userId));

	const viewer = await loadViewer(db, userId);
	if (!viewer) {
		throw new DomainError(
			"FORBIDDEN",
			"This account is deactivated. Contact an administrator.",
		);
	}
	if (ip) await recordSuccess(db, row.email, ip);
	const minted = await mintSession(db, userId, options);
	return {
		token: minted.token,
		expiresAt: minted.expiresAt,
		viewer,
		usedBackupCode: remainingHashes !== null,
	};
}

/** Whether a pending enrollment exists for the account (UI state). */
export async function hasPendingTotpSetup(
	db: DatabaseHandle,
	userId: string,
): Promise<boolean> {
	return (await peekChallenge(db, setupIdentifier(userId))) !== null;
}

/** Consume a pending setup (used when enrollment is abandoned). */
export async function cancelTotpSetup(
	db: DatabaseHandle,
	userId: string,
): Promise<void> {
	await takeChallenge(db, setupIdentifier(userId));
	await clearChallenge(db, setupIdentifier(userId));
}
