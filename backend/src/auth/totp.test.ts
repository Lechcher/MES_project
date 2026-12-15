import { describe, expect, test } from "bun:test";
import {
	base32Decode,
	base32Encode,
	consumeBackupCode,
	createTotpChallenge,
	decryptTotpSecret,
	encryptTotpSecret,
	generateBackupCodePlaintexts,
	hashBackupCodes,
	hotpValue,
	matchTotpStep,
	parseBackupCodeHashes,
	verifyTotpChallenge,
} from "./totp";

const RFC_SECRET_B32 = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"; // "12345678901234567890"

describe("base32", () => {
	test("encodes the RFC 4648 vector without padding", () => {
		const bytes = new TextEncoder().encode("Hello!");
		expect(base32Encode(bytes)).toBe("JBSWY3DPEE");
		expect(base32Decode("JBSWY3DPEE")).toEqual(bytes);
		expect(base32Decode("JBSWY3DPEE======")).toEqual(bytes);
	});

	test("round-trips the RFC 4226 seed", () => {
		const bytes = base32Decode(RFC_SECRET_B32);
		expect(new TextDecoder().decode(bytes)).toBe("12345678901234567890");
		expect(base32Encode(bytes)).toBe(RFC_SECRET_B32);
	});
});

describe("hotp RFC 4226 vectors", () => {
	// RFC 4226 Appendix D truncated values (mod 10^6), cross-checked
	// against an independent implementation.
	const expected = [
		755224, 287082, 359152, 969429, 338314, 254676, 287922, 162583, 399871,
		520489,
	];
	test("truncated values mod 10^6 match the appendix", () => {
		const secret = base32Decode(RFC_SECRET_B32);
		expected.forEach((code, counter) => {
			expect(hotpValue(secret, counter) % 1_000_000).toBe(code);
		});
	});
});

describe("matchTotpStep window", () => {
	const secret = base32Decode(RFC_SECRET_B32);
	const stepMs = 10 * 30_000; // step 10

	test("accepts current and adjacent steps, rejects others", () => {
		const codeAt = (step: number) =>
			String(hotpValue(secret, step) % 1_000_000).padStart(6, "0");
		expect(matchTotpStep(secret, codeAt(10), stepMs)).toBe(10);
		expect(matchTotpStep(secret, codeAt(9), stepMs)).toBe(9);
		expect(matchTotpStep(secret, codeAt(11), stepMs)).toBe(11);
		expect(matchTotpStep(secret, codeAt(12), stepMs)).toBeNull();
		expect(matchTotpStep(secret, codeAt(8), stepMs)).toBeNull();
	});

	test("malformed codes never match", () => {
		expect(matchTotpStep(secret, "12x456", stepMs)).toBeNull();
		expect(matchTotpStep(secret, "12345", stepMs)).toBeNull();
		expect(matchTotpStep(secret, "", stepMs)).toBeNull();
	});
});

describe("secret encryption at rest", () => {
	test("round-trips and is not the plaintext", () => {
		const encrypted = encryptTotpSecret(RFC_SECRET_B32, "test-auth-secret");
		expect(encrypted.startsWith("v1:")).toBe(true);
		expect(encrypted.includes(RFC_SECRET_B32)).toBe(false);
		expect(decryptTotpSecret(encrypted, "test-auth-secret")).toBe(
			RFC_SECRET_B32,
		);
	});

	test("wrong key and tampering fail", () => {
		const encrypted = encryptTotpSecret(RFC_SECRET_B32, "test-auth-secret");
		expect(() => decryptTotpSecret(encrypted, "other-secret")).toThrow();
		const tampered = encrypted.replace(/.$/, (c) => (c === "A" ? "B" : "A"));
		expect(() => decryptTotpSecret(tampered, "test-auth-secret")).toThrow();
	});
});

describe("backup codes", () => {
	test("generate 10 formatted codes; each consumes exactly once", async () => {
		const plaintexts = generateBackupCodePlaintexts();
		expect(plaintexts).toHaveLength(10);
		for (const code of plaintexts) expect(code).toMatch(/^[0-9A-F]{4}-[0-9A-F]{4}$/);
		const hashes = await hashBackupCodes(plaintexts);
		expect(hashes).toHaveLength(10);
		expect(hashes.join("")).not.toContain(plaintexts[0].replace("-", ""));

		const afterFirst = await consumeBackupCode(plaintexts[0], hashes);
		expect(afterFirst).toHaveLength(9);
		// Replay of the consumed code against the remaining hashes fails.
		expect(await consumeBackupCode(plaintexts[0], afterFirst ?? [])).toBeNull();
		// Wrong code fails; lowercase + missing dash still matches a live code.
		expect(await consumeBackupCode("0000-0000", hashes)).toBeNull();
		const self = plaintexts[1].replace("-", "").toLowerCase();
		expect(await consumeBackupCode(self, hashes)).toHaveLength(9);
	});

	test("parseBackupCodeHashes tolerates null/garbage", () => {
		expect(parseBackupCodeHashes(null)).toEqual([]);
		expect(parseBackupCodeHashes("not json")).toEqual([]);
		expect(parseBackupCodeHashes(JSON.stringify(["a", 1, "b"]))).toEqual([
			"a",
			"b",
		]);
	});
});

describe("sign-in challenge JWT", () => {
	test("round-trips the user id", async () => {
		const token = await createTotpChallenge("test-auth-secret", "user-1");
		expect(await verifyTotpChallenge("test-auth-secret", token)).toBe("user-1");
	});

	test("wrong secret and tampering are rejected", async () => {
		const token = await createTotpChallenge("test-auth-secret", "user-1");
		expect(await verifyTotpChallenge("other-secret", token)).toBeNull();
		expect(
			await verifyTotpChallenge("test-auth-secret", `${token}x`),
		).toBeNull();
		expect(await verifyTotpChallenge("test-auth-secret", "garbage")).toBeNull();
	});
});
