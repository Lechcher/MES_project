/**
 * Authentication and session lifecycle.
 *
 * Exercises the MES auth surface end to end against Better Auth: account
 * creation, sign-in, session resolution over the contract's bearer token,
 * expiry, sign-out, password change, administrative reset, and deactivation.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import {
	account,
	departments,
	departmentPermissions,
	permissions,
	rolePermissions,
	roles,
	session,
	telegramLinks,
	user,
	userPermissions,
	userRoles,
} from "../db/schema";
import { PERMISSION_SEED, permissionsForRole } from "../db/permission-matrix";
import {
	createTestDatabase,
	signUpWithDepartment,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../db/test-db";
import {
	type Auth,
	createAuth,
	loadViewer,
	resolveSession,
	setUserPassword,
	signIn,
	signOut,
} from "./index";

let testDb: TestDatabase;

const PASSWORD = "dev-password-2026!";
const NEW_PASSWORD = "changed-password-2026!";

let db: DatabaseHandle;
let auth: Auth;
let config: AppConfig;
let departmentId: string;

async function createAccount(
	email: string,
	options: { roleCode?: string | null; isActive?: boolean } = {},
): Promise<string> {
	const result = await signUpWithDepartment(auth, {
		email,
		password: PASSWORD,
		name: `User ${email}`,
	});
	const userId = result.user.id;

	if (options.roleCode !== null) {
		const [role] = await db
			.select()
			.from(roles)
			.where(eq(roles.code, options.roleCode ?? "EMPLOYEE"))
			.limit(1);
		if (role) {
			await db.insert(userRoles).values({
				id: crypto.randomUUID(),
				userId,
				roleId: role.id,
			});
		}
	}

	await db
		.update(user)
		.set({
			departmentId,
			...(options.isActive === false ? { isActive: false } : {}),
		})
		.where(eq(user.id, userId));

	return userId;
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

describe("account creation", () => {
	test("creates a credential account and generates a user code", async () => {
		const userId = await createAccount("created@example.test");
		const [row] = await db.select().from(user).where(eq(user.id, userId));

		expect(row).toBeDefined();
		expect(row.isActive).toBe(true);
		expect(row.userCode).toMatch(/^U-\d{4}$/);
		expect(row.departmentId).toBe(departmentId);
	});

	test("loads a viewer with the account's role", async () => {
		const userId = await createAccount("viewer@example.test", {
			roleCode: "EMPLOYEE",
		});
		const viewer = await loadViewer(db, userId);

		expect(viewer).not.toBeNull();
		expect(viewer?.fullName).toBe("User viewer@example.test");
		expect(viewer?.departmentId).toBe(departmentId);
		expect(viewer?.roleCodes).toEqual(["EMPLOYEE"]);
	});

	test("returns null for a missing account", async () => {
		expect(await loadViewer(db, crypto.randomUUID())).toBeNull();
	});

	test("resolves the effective permission set from the matrix and the overrides", async () => {
		// The role carries the documented default grants.
		const [employeeRole] = await db
			.select()
			.from(roles)
			.where(eq(roles.code, "EMPLOYEE"))
			.limit(1);
		for (const permission of PERMISSION_SEED) {
			await db
				.insert(permissions)
				.values({ id: `perm-${permission.code}`, ...permission })
				.onConflictDoNothing();
		}
		for (const code of permissionsForRole("EMPLOYEE")) {
			await db
				.insert(rolePermissions)
				.values({
					id: crypto.randomUUID(),
					roleId: employeeRole?.id ?? "",
					permissionId: `perm-${code}`,
				})
				.onConflictDoNothing();
		}

		const userId = await createAccount("overrides@example.test", {
			roleCode: "EMPLOYEE",
		});
		const plain = await loadViewer(db, userId);
		expect(plain?.permissions?.has("jobs.ticket.cancel")).toBe(true);
		expect(plain?.permissions?.has("bug-reports.review.read")).toBe(false);
		expect(plain?.roleGrants?.get("EMPLOYEE")?.codes.has("jobs.ticket.cancel")).toBe(true);

		// A deny removes the role's grant; a grant adds a code the role lacks.
		await db.insert(userPermissions).values([
			{
				id: crypto.randomUUID(),
				userId,
				permissionId: "perm-jobs.ticket.cancel",
				effect: "DENY",
				setBy: null,
			},
			{
				id: crypto.randomUUID(),
				userId,
				permissionId: "perm-bug-reports.review.read",
				effect: "GRANT",
				setBy: null,
			},
		]);
		const overridden = await loadViewer(db, userId);
		expect(overridden?.permissions?.has("jobs.ticket.cancel")).toBe(false);
		expect(overridden?.permissions?.has("bug-reports.review.read")).toBe(true);
	});

	test("folds the department's grants between the role grants and the overrides", async () => {
		const userId = await createAccount("department@example.test", {
			roleCode: "EMPLOYEE",
		});

		// The role layer alone: the department grants nothing.
		const roleOnly = await loadViewer(db, userId);
		expect(roleOnly?.departmentGrants?.size).toBe(0);
		expect(roleOnly?.permissions?.has("bug-reports.review.read")).toBe(false);

		// The department layer adds a code the role does not carry.
		await db.insert(departmentPermissions).values({
			id: crypto.randomUUID(),
			departmentId,
			permissionId: "perm-bug-reports.review.read",
		});
		const departmentAdded = await loadViewer(db, userId);
		expect(departmentAdded?.departmentGrants?.has("bug-reports.review.read")).toBe(
			true,
		);
		expect(
			departmentAdded?.permissions?.has("bug-reports.review.read"),
		).toBe(true);
		expect(departmentAdded?.permissions?.has("jobs.ticket.cancel")).toBe(true);

		// A personal deny outranks the department's grant.
		await db.insert(userPermissions).values({
			id: crypto.randomUUID(),
			userId,
			permissionId: "perm-bug-reports.review.read",
			effect: "DENY",
			setBy: null,
		});
		const personalDeny = await loadViewer(db, userId);
		expect(
			personalDeny?.departmentGrants?.has("bug-reports.review.read"),
		).toBe(true);
		expect(personalDeny?.permissions?.has("bug-reports.review.read")).toBe(false);

		// A personal grant restores a code the department withholds.
		await db.insert(userPermissions).values({
			id: crypto.randomUUID(),
			userId,
			permissionId: "perm-performance.audit.level1_2_view",
			effect: "GRANT",
			setBy: null,
		});
		const personalGrant = await loadViewer(db, userId);
		expect(
			personalGrant?.permissions?.has("performance.audit.level1_2_view"),
		).toBe(true);

		// Another department's account is unaffected by this department's set.
		const otherDepartmentId = crypto.randomUUID();
		await db.insert(departments).values({
			id: otherDepartmentId,
			code: "OPS",
			name: "Operations",
		});
		const otherUserId = await createAccount("other-department@example.test", {
			roleCode: "EMPLOYEE",
		});
		await db
			.update(user)
			.set({ departmentId: otherDepartmentId })
			.where(eq(user.id, otherUserId));
		const otherViewer = await loadViewer(db, otherUserId);
		expect(otherViewer?.permissions?.has("bug-reports.review.read")).toBe(false);

		await db
			.delete(departmentPermissions)
			.where(eq(departmentPermissions.departmentId, departmentId));
		await db
			.delete(userPermissions)
			.where(eq(userPermissions.userId, userId));
	});
});

describe("sign-in and session resolution", () => {
	test("issues a token that resolves to the viewer", async () => {
		const email = "signin@example.test";
		await createAccount(email, { roleCode: "EMPLOYEE" });

		const result = await signIn(auth, db, { email, password: PASSWORD });
		expect(result.token!.length).toBeGreaterThan(0);
		expect(result.expiresAt!.getTime()).toBeGreaterThan(Date.now());
		expect(result.viewer!.email).toBe(email);

		const resolved = await resolveSession(db, result.token!);
		expect(resolved?.viewer.id).toBe(result.viewer!.id);
		expect(resolved?.viewer.roleCodes).toEqual(["EMPLOYEE"]);
		expect(resolved?.session.token).toBe(result.token!);
	});

	test("rejects a wrong password with UNAUTHENTICATED", async () => {
		const email = "wrongpass@example.test";
		await createAccount(email);

		await expect(
			signIn(auth, db, { email, password: "not-the-password" }),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
	});

	test("rejects an unknown email with UNAUTHENTICATED", async () => {
		await expect(
			signIn(auth, db, { email: "nobody@example.test", password: PASSWORD }),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
	});

	test("returns null for an unknown token", async () => {
		expect(await resolveSession(db, "unknown-token")).toBeNull();
	});

	test("returns null for an expired session", async () => {
		const email = "expired@example.test";
		const userId = await createAccount(email);
		const { session } = await import("../db/schema");

		const token = `expired-${crypto.randomUUID()}`;
		await db.insert(session).values({
			id: crypto.randomUUID(),
			token,
			userId,
			expiresAt: new Date(Date.now() - 1000),
			createdAt: new Date(Date.now() - 2000),
			updatedAt: new Date(Date.now() - 2000),
			ipAddress: null,
			userAgent: null,
		});

		expect(await resolveSession(db, token)).toBeNull();
	});

	test("refuses a deactivated account", async () => {
		const email = "deactivated@example.test";
		await createAccount(email, { isActive: false });

		await expect(
			signIn(auth, db, { email, password: PASSWORD }),
		).rejects.toMatchObject({ code: "FORBIDDEN" });
	});
});

describe("sign out", () => {
	test("ends the session so the token no longer resolves", async () => {
		const email = "signout@example.test";
		await createAccount(email, { roleCode: "EMPLOYEE" });

		const { token: issuedToken } = await signIn(auth, db, { email, password: PASSWORD });
		const token = issuedToken!;
		expect(await resolveSession(db, token)).not.toBeNull();

		const headers = new Headers({ authorization: `Bearer ${token}` });
		expect(await signOut(auth, headers)).toBe(true);

		expect(await resolveSession(db, token)).toBeNull();
	});
});

describe("password change", () => {
	test("replaces the credential so only the new password signs in", async () => {
		const email = "change@example.test";
		await createAccount(email, { roleCode: "EMPLOYEE" });

		const { token: issuedToken } = await signIn(auth, db, { email, password: PASSWORD });
		const token = issuedToken!;
		const { changePassword } = await import("./index");

		const headers = new Headers({ authorization: `Bearer ${token}` });
		expect(
			await changePassword(
				auth,
				db,
				headers,
				{
					currentPassword: PASSWORD,
					newPassword: NEW_PASSWORD,
				},
				email,
			),
		).toBe(true);

		const reissued = await signIn(auth, db, {
			email,
			password: NEW_PASSWORD,
		});
		expect(reissued.token!.length).toBeGreaterThan(0);

		await expect(
			signIn(auth, db, { email, password: PASSWORD }),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
	});

	test("rejects a change with the wrong current password", async () => {
		const email = "change-reject@example.test";
		await createAccount(email);

		const { token: issuedToken } = await signIn(auth, db, { email, password: PASSWORD });
		const token = issuedToken!;
		const { changePassword } = await import("./index");
		const headers = new Headers({ authorization: `Bearer ${token}` });

		await expect(
			changePassword(
				auth,
				db,
				headers,
				{
					currentPassword: "wrong-current",
					newPassword: NEW_PASSWORD,
				},
				email,
			),
		).rejects.toBeDefined();
	});
});

describe("administrative password reset", () => {
	test("lets an administrator set a new password", async () => {
		const email = "admin-reset@example.test";
		const userId = await createAccount(email, { roleCode: "EMPLOYEE" });

		await setUserPassword(db, { userId, newPassword: NEW_PASSWORD });

		const result = await signIn(auth, db, {
			email,
			password: NEW_PASSWORD,
		});
		expect(result.viewer!.id).toBe(userId);
	});

	test("rejects a password that is too short", async () => {
		const userId = await createAccount("short@example.test");
		await expect(
			setUserPassword(db, { userId, newPassword: "short" }),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
	});

	test("reports NOT_FOUND for an account without a credential", async () => {
		const orphanId = crypto.randomUUID();
		await db.insert(user).values({
			id: orphanId,
			name: "Orphan",
			email: `orphan-${orphanId}@example.test`,
			userCode: `OR-${orphanId.slice(0, 6)}`,
			departmentId,
			isActive: true,
			emailVerified: true,
		});

		await expect(
			setUserPassword(db, { userId: orphanId, newPassword: NEW_PASSWORD }),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
	});

	test("revokes existing sessions and Telegram links (2026-12 audit N7)", async () => {
		const email = "admin-reset-revokes@example.test";
		const userId = await createAccount(email, { roleCode: "EMPLOYEE" });
		const { token: issuedToken } = await signIn(auth, db, { email, password: PASSWORD });
		const token = issuedToken!;
		expect(await resolveSession(db, token)).not.toBeNull();
		await db.insert(telegramLinks).values({
			id: crypto.randomUUID(),
			userId,
			telegramUserId: `tg-${userId}`,
			telegramChatId: `tg-${userId}`,
			isActive: true,
		});

		await setUserPassword(db, { userId, newPassword: NEW_PASSWORD });

		expect(await resolveSession(db, token)).toBeNull();
		const links = await db
			.select()
			.from(telegramLinks)
			.where(eq(telegramLinks.userId, userId));
		expect(links).toHaveLength(0);
		const sessions = await db
			.select()
			.from(session)
			.where(eq(session.userId, userId));
		expect(sessions).toHaveLength(0);
	});
});

describe("sign-in throttling with a source address (2026-12 audit N1)", () => {
	test("repeated wrong passwords from one address are rate limited", async () => {
		const email = "throttled-login@example.test";
		await createAccount(email);
		const ip = "198.51.100.23";

		for (let i = 0; i < 5; i += 1) {
			await expect(
				signIn(auth, db, { email, password: "wrong-password" }, ip),
			).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
		}
		// Case variant shares the counter, and even the right password is
		// refused while locked.
		await expect(
			signIn(
				auth,
				db,
				{ email: email.toUpperCase(), password: PASSWORD },
				ip,
			),
		).rejects.toMatchObject({ code: "RATE_LIMITED" });
	});
});
