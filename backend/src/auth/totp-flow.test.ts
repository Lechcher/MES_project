/**
 * TOTP enrollment and challenge-completed sign-in flows
 * (add-account-2fa-passkey-sso), against an isolated test database.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { departments, roles, session, user } from "../db/schema";
import {
	createTestDatabase,
	signUpWithDepartment,
	type TestDatabase,
} from "../db/test-db";
import {
	type Auth,
	createAuth,
	resolveSession,
	signIn,
	verifyCredentials,
} from "./index";
import {
	base32Decode,
	completeTotpLogin,
	disableTotp,
	setupTotp,
	totpCodeAt,
	verifyTotpSetup,
} from "./totp";

const PASSWORD = "dev-password-2026!";

let testDb: TestDatabase;
let db: DatabaseHandle;
let auth: Auth;
let config: AppConfig;
let departmentId: string;

let emailSeq = 0;
async function createAccount(): Promise<{ id: string; email: string }> {
	emailSeq += 1;
	const email = `totp${emailSeq}@example.test`;
	const result = await signUpWithDepartment(auth, {
		email,
		password: PASSWORD,
		name: `Totp User ${emailSeq}`,
	});
	await db
		.update(user)
		.set({ departmentId })
		.where(eq(user.id, result.user.id));
	return { id: result.user.id, email };
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
	});
	auth = createAuth(db, config);

	departmentId = crypto.randomUUID();
	await db.insert(departments).values({
		id: departmentId,
		code: "ENG",
		name: "Engineering",
	});
	await db.insert(roles).values({
		id: crypto.randomUUID(),
		code: "EMPLOYEE",
		name: "Employee",
	});
});

afterAll(async () => {
	await testDb.close();
});

async function enableTotp(userId: string) {
	const setup = await setupTotp(db, config, userId);
	const secret = base32Decode(setup.secretBase32);
	const code = totpCodeAt(secret, Date.now());
	const verified = await verifyTotpSetup(db, config, userId, code);
	return { setup, secret, backupCodes: verified.backupCodes };
}

describe("TOTP sign-in flow", () => {
	test("correct password yields a challenge and no session row", async () => {
		const { id, email } = await createAccount();
		await enableTotp(id);
		// Sign-up minted a session; clear it so the assertion below isolates
		// what the password-only step creates (nothing).
		await db.delete(session).where(eq(session.userId, id));

		const result = await signIn(
			auth,
			db,
			{ email, password: PASSWORD },
			undefined,
			config,
		);
		expect(result.twoFactorRequired).toBe(true);
		expect(result.token).toBeNull();
		expect(result.challengeToken).not.toBeNull();

		const sessions = await db
			.select()
			.from(session)
			.where(eq(session.userId, id));
		expect(sessions).toHaveLength(0);
	});

	test("valid code completes sign-in; replay in the same step is refused", async () => {
		const { id, email } = await createAccount();
		const { secret } = await enableTotp(id);

		const first = await signIn(auth, db, { email, password: PASSWORD }, undefined, config);
		// Next step's code: enrollment already consumed the current step.
		const code = totpCodeAt(secret, Date.now() + 30_000);
		const completed = await completeTotpLogin(db, config, {
			challengeToken: first.challengeToken!,
			code,
		});
		expect(completed.token.length).toBeGreaterThan(0);
		expect(await resolveSession(db, completed.token)).not.toBeNull();

		const second = await signIn(auth, db, { email, password: PASSWORD }, undefined, config);
		await expect(
			completeTotpLogin(db, config, {
				challengeToken: second.challengeToken!,
				code,
			}),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});

	test("wrong code does not complete sign-in", async () => {
		const { id, email } = await createAccount();
		await enableTotp(id);
		const result = await signIn(auth, db, { email, password: PASSWORD }, undefined, config);
		await expect(
			completeTotpLogin(db, config, {
				challengeToken: result.challengeToken!,
				code: "000000",
			}),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});

	test("backup code completes sign-in exactly once", async () => {
		const { id, email } = await createAccount();
		const { backupCodes } = await enableTotp(id);

		const first = await signIn(auth, db, { email, password: PASSWORD }, undefined, config);
		const completed = await completeTotpLogin(db, config, {
			challengeToken: first.challengeToken!,
			code: backupCodes[0],
		});
		expect(completed.token).not.toBeNull();

		const second = await signIn(auth, db, { email, password: PASSWORD }, undefined, config);
		await expect(
			completeTotpLogin(db, config, {
				challengeToken: second.challengeToken!,
				code: backupCodes[0],
			}),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});

	test("wrong password for a TOTP account issues no challenge", async () => {
		const { id, email } = await createAccount();
		await enableTotp(id);
		await expect(
			signIn(auth, db, { email, password: "nope-nope-nope" }, undefined, config),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
	});

	test("enrollment with a wrong code stays disabled", async () => {
		const { id } = await createAccount();
		await setupTotp(db, config, id);
		await expect(
			verifyTotpSetup(db, config, id, "000000"),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		const [row] = await db.select().from(user).where(eq(user.id, id));
		expect(row?.twoFactorEnabled).toBe(false);
	});

	test("password-only bot login is refused while 2FA is enabled", async () => {
		const { id, email } = await createAccount();
		// Before enrollment the bot fallback resolves the viewer.
		expect(await verifyCredentials(db, email, PASSWORD)).not.toBeNull();

		await enableTotp(id);
		// Correct password, but a second factor is owed: the bot must not
		// establish access (web login / link code remain the paths).
		expect(await verifyCredentials(db, email, PASSWORD)).toBeNull();

		await disableTotp(db, id, PASSWORD);
		expect(await verifyCredentials(db, email, PASSWORD)).not.toBeNull();
	});

	test("disable requires the current password and restores password-only sign-in", async () => {
		const { id, email } = await createAccount();
		await enableTotp(id);

		await expect(
			disableTotp(db, id, "not-the-password"),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		await disableTotp(db, id, PASSWORD);

		const [row] = await db.select().from(user).where(eq(user.id, id));
		expect(row?.twoFactorEnabled).toBe(false);
		expect(row?.twoFactorSecretEncrypted).toBeNull();

		const result = await signIn(
			auth,
			db,
			{ email, password: PASSWORD },
			undefined,
			config,
		);
		expect(result.twoFactorRequired).toBe(false);
		expect(result.token).not.toBeNull();
	});
});
