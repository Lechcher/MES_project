/**
 * Passkey storage/counter/isolation logic (add-account-2fa-passkey-sso).
 * The SimpleWebAuthn verify functions are injected fakes; the real
 * attestation/assertion ceremonies are proven end-to-end against a
 * Chromium virtual authenticator during dev-stack verification.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import type {
	VerifiedAuthenticationResponse,
	VerifiedRegistrationResponse,
} from "@simplewebauthn/server";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { departments, passkeyCredentials, roles, user } from "../db/schema";
import {
	createTestDatabase,
	signUpWithDepartment,
	type TestDatabase,
} from "../db/test-db";
import { createAuth, resolveSession, type Auth } from "./index";
import {
	deletePasskey,
	listPasskeys,
	passkeyAuthenticationOptions,
	passkeyRegistrationOptions,
	updatePasskey,
	verifyPasskeyAuthentication,
	verifyPasskeyRegistration,
	type PasskeyDeps,
} from "./passkey";

const PASSWORD = "dev-password-2026!";

let testDb: TestDatabase;
let db: DatabaseHandle;
let auth: Auth;
let config: AppConfig;
let departmentId: string;
let seq = 0;

async function createAccount(): Promise<string> {
	seq += 1;
	const result = await signUpWithDepartment(auth, {
		email: `passkey${seq}@example.test`,
		password: PASSWORD,
		name: `Passkey User ${seq}`,
	});
	await db
		.update(user)
		.set({ departmentId })
		.where(eq(user.id, result.user.id));
	return result.user.id;
}

let credSeq = 0;
function nextCredId(): string {
	credSeq += 1;
	return `cred-${credSeq}`;
}

function fakeDeps(
	credentialId: string,
	overrides: Partial<PasskeyDeps> = {},
): PasskeyDeps {
	return {
		verifyRegistration: async (options) =>
			({
				verified: true,
				registrationInfo: {
					fmt: "none",
					aaguid: "00000000-0000-0000-0000-000000000000",
					credential: {
						id: credentialId,
						publicKey: Uint8Array.from([1, 2, 3, 4]),
						counter: 5,
						transports: ["internal"],
					},
					credentialType: "public-key",
					attestationObject: new Uint8Array(),
					userVerified: true,
					credentialDeviceType: "multi_device",
					credentialBackedUp: true,
					origin: "http://localhost:3000",
				},
				// The seam receives the server-stored challenge.
				...(options.expectedChallenge ? {} : {}),
			}) as unknown as VerifiedRegistrationResponse,
		verifyAuthentication: async () =>
			({
				verified: true,
				authenticationInfo: {
					credentialID: credentialId,
					newCounter: 6,
					credentialDeviceType: "multi_device",
					credentialBackedUp: true,
					origin: "http://localhost:3000",
					rpID: "localhost",
				},
			}) as unknown as VerifiedAuthenticationResponse,
		...overrides,
	};
}

async function register(userId: string) {
	const credentialId = nextCredId();
	const deps = fakeDeps(credentialId);
	await passkeyRegistrationOptions(db, config, userId);
	const info = await verifyPasskeyRegistration(
		db,
		config,
		userId,
		{ responseJson: JSON.stringify({ id: credentialId }), name: "Laptop" },
		deps,
	);
	return { info, credentialId };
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

describe("passkeys", () => {
	test("registration options carry the RP id and a challenge", async () => {
		const userId = await createAccount();
		const options = await passkeyRegistrationOptions(db, config, userId);
		expect((options.rp as { id: string }).id).toBe(config.passkeyRpId);
		expect(typeof options.challenge).toBe("string");
	});

	test("registration stores the credential for its owner only", async () => {
		const owner = await createAccount();
		const other = await createAccount();
		const { info, credentialId } = await register(owner);
		expect(info.name).toBe("Laptop");
		expect(info.backedUp).toBe(true);

		expect(await listPasskeys(db, owner)).toHaveLength(1);
		expect(await listPasskeys(db, other)).toHaveLength(0);

		const [row] = await db
			.select()
			.from(passkeyCredentials)
			.where(eq(passkeyCredentials.id, info.id));
		expect(row?.counter).toBe(5);
		expect(row?.publicKey).not.toBe("");
	});

	test("duplicate credential id is a conflict", async () => {
		const owner = await createAccount();
		const { credentialId } = await register(owner);
		const second = await createAccount();
		await passkeyRegistrationOptions(db, config, second);
		await expect(
			verifyPasskeyRegistration(
				db,
				config,
				second,
				{
					responseJson: JSON.stringify({ id: credentialId }),
					name: "Copy",
				},
				fakeDeps(credentialId),
			),
		).rejects.toMatchObject({ code: "CONFLICT" });
	});

	test("challenge is single-use", async () => {
		const owner = await createAccount();
		await register(owner);
		// No fresh options were generated, so the stored challenge is gone.
		await expect(
			verifyPasskeyRegistration(db, config, owner, {
				responseJson: JSON.stringify({ id: "cred-2" }),
				name: "Again",
			}),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});

	test("authentication mints a session and advances the counter", async () => {
		const owner = await createAccount();
		const { info, credentialId } = await register(owner);

		const start = await passkeyAuthenticationOptions(db, config);
		const completed = await verifyPasskeyAuthentication(
			db,
			config,
			{
				challengeId: start.challengeId,
				responseJson: JSON.stringify({ id: credentialId }),
			},
			{},
			fakeDeps(credentialId),
		);
		expect(completed.viewer.id).toBe(owner);
		expect(await resolveSession(db, completed.token)).not.toBeNull();

		const [row] = await db
			.select()
			.from(passkeyCredentials)
			.where(eq(passkeyCredentials.id, info.id));
		expect(row?.counter).toBe(6);
		expect(row?.lastUsedAt).not.toBeNull();
	});

	test("non-increasing counter is refused", async () => {
		const owner = await createAccount();
		const { credentialId } = await register(owner);
		const start = await passkeyAuthenticationOptions(db, config);
		await expect(
			verifyPasskeyAuthentication(
				db,
				config,
				{
					challengeId: start.challengeId,
					responseJson: JSON.stringify({ id: credentialId }),
				},
				{},
				fakeDeps(credentialId, {
					verifyAuthentication: async () =>
						({
							verified: true,
							authenticationInfo: {
								credentialID: credentialId,
								newCounter: 5, // equal to stored counter
							},
						}) as unknown as VerifiedAuthenticationResponse,
				}),
			),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
	});

	test("unknown credential id fails generically", async () => {
		await createAccount();
		const start = await passkeyAuthenticationOptions(db, config);
		await expect(
			verifyPasskeyAuthentication(
				db,
				config,
				{
					challengeId: start.challengeId,
					responseJson: JSON.stringify({ id: "no-such-credential" }),
				},
				{},
				fakeDeps("unused"),
			),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
	});

	test("rename/delete are owner-only and delete takes effect", async () => {
		const owner = await createAccount();
		const other = await createAccount();
		const { info, credentialId } = await register(owner);

		await expect(
			updatePasskey(db, other, { id: info.id, name: "Hijacked" }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		await expect(deletePasskey(db, other, info.id)).rejects.toMatchObject({
			code: "NOT_FOUND",
		});

		const renamed = await updatePasskey(db, owner, {
			id: info.id,
			name: "Work laptop",
		});
		expect(renamed.name).toBe("Work laptop");

		await deletePasskey(db, owner, info.id);
		expect(await listPasskeys(db, owner)).toHaveLength(0);

		const start = await passkeyAuthenticationOptions(db, config);
		await expect(
			verifyPasskeyAuthentication(
				db,
				config,
				{
					challengeId: start.challengeId,
					responseJson: JSON.stringify({ id: credentialId }),
				},
				{},
				fakeDeps(credentialId),
			),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
	});
});
