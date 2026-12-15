/**
 * Security-factor audit events through the GraphQL surface
 * (add-account-2fa-passkey-sso): TOTP enable/disable and completion record
 * events carrying ids/counts/method labels — never secrets or codes.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { type Auth, createAuth, signIn } from "../auth";
import { base32Decode, totpCodeAt } from "../auth/totp";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { roles, systemAuditLogs, userRoles } from "../db/schema";
import {
	createTestDatabase,
	signUpWithDepartment,
	type TestDatabase,
} from "../db/test-db";
import { executeGraphQL } from "./index";

const PASSWORD = "dev-password-2026!";

let testDb: TestDatabase;
let db: DatabaseHandle;
let config: AppConfig;
let auth: Auth;

function request(body: unknown, bearer?: string): Request {
	return new Request("http://localhost:3001/api/v1/graphql", {
		method: "POST",
		headers: {
			"content-type": "application/json",
			...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
		},
		body: JSON.stringify(body),
	});
}

async function execute(body: unknown, bearer?: string) {
	return executeGraphQL(body as never, {
		db,
		config,
		request: request(body, bearer),
		auth,
		clientIp: null,
	});
}

async function tokenFor(email: string): Promise<string> {
	const { token } = await signIn(auth, db, { email, password: PASSWORD });
	return token!;
}

async function eventsFor(userId: string) {
	const rows = await db
		.select()
		.from(systemAuditLogs)
		.where(eq(systemAuditLogs.resourceId, userId));
	return rows;
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
	});
	auth = createAuth(db, config);
});

afterAll(async () => {
	await testDb.close();
});

describe("security-factor audit events", () => {
	test("TOTP enable, login completion, and disable are audited without secrets", async () => {
		const email = "audit-totp@example.test";
		const created = await signUpWithDepartment(auth, {
			email,
			password: PASSWORD,
			name: "Audit Totp",
		});
		const userId = created.user.id;
		// The self-service security operations sit behind the role-list
		// policy like every other authenticated operation, so the account
		// needs a role (real MES accounts always carry one).
		const [employeeRole] = await db
			.select()
			.from(roles)
			.where(eq(roles.code, "EMPLOYEE"))
			.limit(1);
		const roleId =
			employeeRole?.id ??
			(await db
				.insert(roles)
				.values({ id: crypto.randomUUID(), code: "EMPLOYEE", name: "Employee" })
				.returning({ id: roles.id }))[0].id;
		await db.insert(userRoles).values({
			id: crypto.randomUUID(),
			userId,
			roleId,
		});
		const token = await tokenFor(email);

		const setup = await execute(
			{
				query: `mutation { setupTotp { secretBase32 otpauthUri expiresAt } }`,
			},
			token,
		);
		expect(setup.errors).toBeUndefined();
		const setupData = setup.data as {
			setupTotp: { secretBase32: string; otpauthUri: string };
		};
		const secret = setupData.setupTotp.secretBase32;
		const code = totpCodeAt(base32Decode(secret), Date.now() + 30_000);

		const verified = await execute(
			{
				query: `mutation Verify($input: VerifyTotpSetupInput!) {
					verifyTotpSetup(input: $input) { backupCodes }
				}`,
				variables: { input: { code } },
			},
			token,
		);
		expect(verified.errors).toBeUndefined();
		const backupCodes = (
			verified.data as { verifyTotpSetup: { backupCodes: string[] } }
		).verifyTotpSetup.backupCodes;
		expect(backupCodes).toHaveLength(10);

		// Password sign-in now owes a second factor; complete with a
		// backup code (next-step TOTP code was consumed at enrollment).
		const login = await executeGraphQL(
			{
				query: `mutation Login($input: LoginInput!) {
					login(input: $input) {
						twoFactorRequired
						challengeToken
						session { token }
					}
				}`,
				variables: { input: { email, password: PASSWORD } },
			} as never,
			{ db, config, request: request({}), auth, clientIp: null },
		);
		const loginData = login.data as {
			login: {
				twoFactorRequired: boolean;
				challengeToken: string;
				session: unknown;
			};
		};
		expect(loginData.login.twoFactorRequired).toBe(true);
		expect(loginData.login.session).toBeNull();

		const completed = await execute(
			{
				query: `mutation Complete($input: CompleteTotpLoginInput!) {
					completeTotpLogin(input: $input) {
						session { token }
						viewer { user { email twoFactorEnabled } }
					}
				}`,
				variables: {
					input: {
						challengeToken: loginData.login.challengeToken,
						code: backupCodes[0],
					},
				},
			},
		);
		expect(completed.errors).toBeUndefined();

		const disabled = await execute(
			{
				query: `mutation Disable($input: DisableTotpInput!) {
					disableTotp(input: $input)
				}`,
				variables: { input: { currentPassword: PASSWORD } },
			},
			(completed.data as { completeTotpLogin: { session: { token: string } } })
				.completeTotpLogin.session.token,
		);
		expect(disabled.errors).toBeUndefined();

		const events = await eventsFor(userId);
		const actions = events.map((e) => e.action).sort();
		expect(actions).toEqual([
			"user.totp_disabled",
			"user.totp_enabled",
			"user.totp_login",
		]);
		const payloadAll = events
			.map((e) => `${e.oldData ?? ""}${e.newData ?? ""}`)
			.join("|");
		expect(payloadAll).not.toContain(secret);
		expect(payloadAll).not.toContain(code);
		expect(payloadAll).not.toContain(backupCodes[0]);
		expect(payloadAll).not.toContain(PASSWORD);
		const loginEvent = events.find((e) => e.action === "user.totp_login");
		expect(loginEvent?.newData).toContain("backup_code");
	});
});
