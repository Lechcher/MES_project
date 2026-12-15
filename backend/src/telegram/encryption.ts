/**
 * Telegram bot settings encryption.
 *
 * AES-256-GCM encryption for stored bot tokens and AI API keys, mirroring
 * the Shopify token custody pattern (`domain/shoptify/core.ts`). Plaintext
 * secrets exist only inside this module's boundary; stored values are
 * ciphertext and the key never leaves `AppConfig`.
 *
 * Payload layout: 12-byte IV ‖ 16-byte GCM tag ‖ ciphertext, base64-encoded
 * for storage in a text column.
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ConfigurationError } from "../config";

const IV_BYTES = 12;
const TAG_BYTES = 16;

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

function toBytes(value: Uint8Array | Buffer): Uint8Array {
	return new Uint8Array(value);
}

/** Decode the configured 64-hex (32-byte) encryption key. */
export function decodeTelegramEncryptionKey(key: string): Uint8Array {
	if (!/^[0-9a-fA-F]{64}$/.test(key)) {
		throw new ConfigurationError(
			"TELEGRAM_ENCRYPTION_KEY must be 64 hex characters (32 bytes); " +
				"generate one with `openssl rand -hex 32`.",
			["TELEGRAM_ENCRYPTION_KEY"],
		);
	}
	return Uint8Array.from(Buffer.from(key, "hex"));
}

/** Encrypt a secret for storage. Output is base64 text. */
export function encryptSecret(
	plaintext: string,
	key: Uint8Array,
): string {
	const iv = toBytes(randomBytes(IV_BYTES));
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	const ciphertext = concatBytes([
		toBytes(cipher.update(plaintext, "utf8")),
		toBytes(cipher.final()),
	]);
	return Buffer.from(
		concatBytes([iv, toBytes(cipher.getAuthTag()), ciphertext]),
	).toString("base64");
}

/** Decrypt a stored secret. Throws on malformed or tampered payloads. */
export function decryptSecret(payload: string, key: Uint8Array): string {
	const raw = Buffer.from(payload, "base64");
	if (raw.length <= IV_BYTES + TAG_BYTES) {
		throw new ConfigurationError("Stored Telegram secret is malformed.");
	}
	const decipher = createDecipheriv(
		"aes-256-gcm",
		key,
		toBytes(raw.subarray(0, IV_BYTES)),
	);
	decipher.setAuthTag(toBytes(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES)));
	return Buffer.from(
		concatBytes([
			toBytes(decipher.update(toBytes(raw.subarray(IV_BYTES + TAG_BYTES)))),
			toBytes(decipher.final()),
		]),
	).toString("utf8");
}

/** Detect whether a stored value looks like ciphertext produced by encryptSecret. */
export function isCiphertext(value: string): boolean {
	try {
		Buffer.from(value, "base64");
		return /^[A-Za-z0-9+/]{40,}={0,2}$/.test(value);
	} catch {
		return false;
	}
}
