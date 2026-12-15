/**
 * Settings & IAM domain tests.
 *
 * Pin the documented role asymmetries (HR manages the directory but not RBAC or
 * the webhook), the soft-delete account lifecycle with its before/after audit
 * event, the redaction of secret application settings, and the audited Telegram
 * webhook update.
 */

import { afterAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import type { RoleCode } from "../db/enums";
import {
	departments,
	departmentPermissions,
	permissions,
	rolePermissions,
	roles,
	systemAuditLogs,
	telegramLinkCodes,
	telegramLinks,
	user,
	userPermissions,
	userRoles,
} from "../db/schema";
import { createTestDatabase, type TestDatabase } from "../db/test-db";
import { loadViewer } from "../auth";
import { authorize, resolveScope } from "../graphql/access";
import {
	createContext,
	type Viewer,
	type ViewerContext,
} from "../graphql/context";
import { toAppSetting } from "../graphql/shapes";
import { resolveBotSettings } from "../telegram/settings";
import {
	defaultPermissionsFor,
	PERMISSION_SEED,
	permissionsForRole,
} from "../db/permission-matrix";
import {
	createRole,
	createUser,
	deactivateUser,
	deleteRole,
	getTelegramBotSettings,
	issueTelegramLinkCode,
	SETTINGS_AUDIT_ACTIONS,
	listAppSettings,
	listRoleDetails,
	listTelegramLinks,
	listUserPermissions,
	listDepartmentPermissions,
	listDepartmentPermissionCodes,
	revokeTelegramLinkById,
	saveTelegramBotSettings,
	updateAppSetting,
	updateDepartmentPermissions,
	updateRole,
	updateUser,
	updateRolePermissions,
	updateTelegramWebhookConfig,
	updateUserPermissions,
} from "./settings";

const testDbs: TestDatabase[] = [];

afterAll(async () => {
	// Closing the generated databases in parallel keeps the
	// teardown well inside the hook timeout under a loaded server.
	await Promise.all(testDbs.map((testDb) => testDb.close()));
});

async function freshDatabase(_name: string): Promise<DatabaseHandle> {
	const testDb = await createTestDatabase();
	testDbs.push(testDb);
	return testDb.db;
}

function context(db: DatabaseHandle, who: Viewer): ViewerContext {
	return createContext({
		db,
		config: loadConfig({
			NODE_ENV: "test",
			TELEGRAM_ENCRYPTION_KEY:
				"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
		}),
		request: { ipAddress: "10.0.0.1", userAgent: "bun-test" },
		viewer: who,
	});
}

function viewer(
	id: string,
	roleCodes: RoleCode[],
	departmentId: string | null = null,
): Viewer {
	return {
		id,
		userCode: `U-${id}`,
		fullName: `User ${id}`,
		email: `${id}@mes.local`,
		departmentId,
		isActive: true,
		roleCodes,
	};
}

function expectForbidden(fn: () => unknown): void {
	try {
		fn();
	} catch (error) {
		const code = (error as { extensions?: { code?: string } }).extensions?.code;
		expect(code).toBe("FORBIDDEN");
		return;
	}
	throw new Error("Expected the operation to be denied with FORBIDDEN.");
}

async function seedRole(db: DatabaseHandle, code: RoleCode) {
	await db
		.insert(roles)
		.values({ id: `role-${code}`, code, name: code, isSystem: true });
}

async function seedUser(
	db: DatabaseHandle,
	id: string,
	roleCodes: RoleCode[],
	departmentId: string | null = null,
) {
	await db.insert(user).values({
		id,
		name: `User ${id}`,
		email: `${id}@mes.local`,
		userCode: `U-${id}`,
		departmentId: departmentId as string,
	});
	for (const code of roleCodes) {
		await db
			.insert(userRoles)
			.values({ id: `ur-${id}-${code}`, userId: id, roleId: `role-${code}` });
	}
}

async function seedBase(db: DatabaseHandle) {
	await db
		.insert(departments)
		.values({ id: "d1", code: "PROD", name: "Production" });
	for (const code of [
		"SUPER_ADMIN",
		"TECH_LEAD",
		"HR_MANAGER",
		"DEPT_HEAD",
		"EMPLOYEE",
	] as RoleCode[]) {
		await seedRole(db, code);
	}
	await seedUser(db, "u-hr", ["HR_MANAGER"], "d1");
	await seedUser(db, "u-tech", ["TECH_LEAD"], "d1");
	await seedUser(db, "u-emp", ["EMPLOYEE"], "d1");
	await seedUser(db, "u-target", ["EMPLOYEE"], "d1");
}

describe("settings authorization asymmetries", () => {
	test("HR_MANAGER manages the directory but is denied RBAC and the webhook", async () => {
		const db = await freshDatabase("rbac-hr");
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		expect(() => authorize(hr, "users")).not.toThrow();
		expect(() => authorize(hr, "createUser")).not.toThrow();
		expect(() => authorize(hr, "updateUser")).not.toThrow();
		expect(() => authorize(hr, "deactivateUser")).not.toThrow();

		expectForbidden(() => authorize(hr, "roles"));
		expectForbidden(() => authorize(hr, "permissions"));
		expectForbidden(() => authorize(hr, "updateRolePermissions"));
		expectForbidden(() => authorize(hr, "telegramWebhookConfig"));
		expectForbidden(() => authorize(hr, "updateTelegramWebhookConfig"));
		expectForbidden(() => authorize(hr, "auditLogs"));
	});

	test("TECH_LEAD manages RBAC and the webhook but not account lifecycle", async () => {
		const db = await freshDatabase("rbac-tech");
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		expect(() => authorize(tech, "roles")).not.toThrow();
		expect(() => authorize(tech, "permissions")).not.toThrow();
		expect(() => authorize(tech, "updateRolePermissions")).not.toThrow();
		expect(() => authorize(tech, "updateTelegramWebhookConfig")).not.toThrow();

		expectForbidden(() => authorize(tech, "createUser"));
		expectForbidden(() => authorize(tech, "updateUser"));
		expectForbidden(() => authorize(tech, "deactivateUser"));
	});
});

describe("account lifecycle", () => {
	test("HR can create a user, linking roles, through the injected credential port", async () => {
		const db = await freshDatabase("create-user");
		await seedBase(db);
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		let credentialCalls = 0;
		const row = await createUser(
			hr,
			{
				userCode: "U-NEW",
				fullName: "New Hire",
				email: "New.Hire@mes.local",
				password: "supersecret",
				departmentId: "d1",
				roleCodes: ["EMPLOYEE"],
			},
			async () => {
				credentialCalls += 1;
			},
		);

		expect(credentialCalls).toBe(1);
		expect(row.email).toBe("new.hire@mes.local");
		const links = await db
			.select()
			.from(userRoles)
			.where(eq(userRoles.userId, row.id));
		expect(links).toHaveLength(1);
		expect(links[0]?.roleId).toBe("role-EMPLOYEE");
	});

	test("deactivating a user soft-deletes them and records before/after audit data", async () => {
		const db = await freshDatabase("deactivate");
		await seedBase(db);
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		const row = await deactivateUser(hr, "u-target");
		expect(row.isActive).toBe(false);
		expect(row.deletedAt).not.toBeNull();

		const [stored] = await db
			.select()
			.from(user)
			.where(eq(user.id, "u-target"))
			.limit(1);
		expect(stored?.isActive).toBe(false);
		expect(stored?.deletedAt).not.toBeNull();
	});

	test("records an append-only audit event with before and after values", async () => {
		const db = await freshDatabase("deactivate-audit");
		await seedBase(db);
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));
		await deactivateUser(hr, "u-target");

		const { systemAuditLogs } = await import("../db/schema");
		const events = await db.select().from(systemAuditLogs);
		const event = events.find((e) => e.action === "user.deactivate");
		expect(event).toBeDefined();
		expect(event?.resourceType).toBe("user");
		expect(event?.resourceId).toBe("u-target");
		expect(event?.moduleCode).toBe("settings");

		const before = JSON.parse(event?.oldData ?? "null");
		const after = JSON.parse(event?.newData ?? "null");
		expect(before?.isActive).toBe(true);
		expect(after?.isActive).toBe(false);
		expect(after?.deletedAt).not.toBeNull();
	});
});

/**
 * Role-grant guards (2026-12 audit N3/N4/N10/N11): the same protection on
 * every write path — creation, edit, RBAC person save, deactivation — judged
 * on the target account, with department grants confined to department scope.
 */
describe("role-grant guards (2026-12 audit)", () => {
	test("HR cannot create a SUPER_ADMIN account", async () => {
		const db = await freshDatabase("guard-create-sa");
		await seedBase(db);
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		await expect(
			createUser(
				hr,
				{
					userCode: "U-EVIL",
					fullName: "Evil",
					email: "evil@mes.local",
					password: "supersecret",
					departmentId: "d1",
					roleCodes: ["SUPER_ADMIN"],
				},
				async () => {},
			),
		).rejects.toThrow(/Only a super administrator/);

		const rows = await db.select().from(user).where(eq(user.userCode, "U-EVIL"));
		expect(rows).toHaveLength(0);
	});

	test("a SUPER_ADMIN can create a TECH_LEAD account", async () => {
		const db = await freshDatabase("guard-create-tech");
		await seedBase(db);
		await seedUser(db, "u-admin", ["SUPER_ADMIN"], "d1");
		const admin = context(db, viewer("u-admin", ["SUPER_ADMIN"], "d1"));

		const row = await createUser(
			admin,
			{
				userCode: "U-TECH2",
				fullName: "Second Tech",
				email: "tech2@mes.local",
				password: "supersecret",
				departmentId: "d1",
				roleCodes: ["TECH_LEAD"],
			},
			async () => {},
		);
		const links = await db
			.select()
			.from(userRoles)
			.where(eq(userRoles.userId, row.id));
		expect(links[0]?.roleId).toBe("role-TECH_LEAD");
	});

	test("TECH_LEAD cannot replace its own roles with SUPER_ADMIN via RBAC save", async () => {
		const db = await freshDatabase("guard-self-roles");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		await expect(
			updateUserPermissions(tech, "u-tech", {
				grants: [],
				denies: [],
				roleCodes: ["SUPER_ADMIN"],
			}),
		).rejects.toThrow(/own roles/);

		const links = await db
			.select()
			.from(userRoles)
			.where(eq(userRoles.userId, "u-tech"));
		expect(links.map((l) => l.roleId)).toEqual(["role-TECH_LEAD"]);
	});

	test("HR cannot deactivate the only SUPER_ADMIN, whoever asks", async () => {
		const db = await freshDatabase("guard-last-admin");
		await seedBase(db);
		await seedUser(db, "u-admin", ["SUPER_ADMIN"], "d1");
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		await expect(deactivateUser(hr, "u-admin")).rejects.toThrow(
			/last super administrator/,
		);
		const [stored] = await db
			.select()
			.from(user)
			.where(eq(user.id, "u-admin"))
			.limit(1);
		expect(stored?.isActive).toBe(true);

		// With a second SUPER_ADMIN active, deactivation proceeds.
		await seedUser(db, "u-admin2", ["SUPER_ADMIN"], "d1");
		const row = await deactivateUser(hr, "u-admin");
		expect(row.isActive).toBe(false);
	});

	test("stripping the last SUPER_ADMIN's roles via RBAC save is refused", async () => {
		const db = await freshDatabase("guard-strip-admin");
		await seedBase(db);
		await seedUser(db, "u-admin", ["SUPER_ADMIN"], "d1");
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		await expect(
			updateUserPermissions(hr, "u-admin", {
				grants: [],
				denies: [],
				roleCodes: ["EMPLOYEE"],
			}),
		).rejects.toThrow(/last super administrator/);

		const links = await db
			.select()
			.from(userRoles)
			.where(eq(userRoles.userId, "u-admin"));
		expect(links.map((l) => l.roleId)).toEqual(["role-SUPER_ADMIN"]);
	});

	test("department grants refuse administrative codes without a department-scoped operation", async () => {
		const db = await freshDatabase("guard-dept-admin-code");
		await seedBase(db);
		await db.insert(permissions).values({
			id: "perm-rbac-manage",
			code: "settings.rbac.manage",
			moduleCode: "settings",
			description: "Manage RBAC",
		});
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		await expect(
			updateDepartmentPermissions(tech, "d1", ["settings.rbac.manage"]),
		).rejects.toThrow(/cannot be granted to a department/);

		const rows = await db
			.select()
			.from(departmentPermissions)
			.where(eq(departmentPermissions.departmentId, "d1"));
		expect(rows).toHaveLength(0);
	});

	test("updateUserPermissions is authorized by its own policy (2026-12 audit N30)", async () => {
		const db = await freshDatabase("guard-op-policy");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		const emp = context(db, viewer("u-emp", ["EMPLOYEE"], "d1"));
		expect(() => authorize(tech, "updateUserPermissions")).not.toThrow();
		expectForbidden(() => authorize(emp, "updateUserPermissions"));
	});

	test("HR cannot move itself into a department carrying grants (N10)", async () => {
		const db = await freshDatabase("guard-self-dept");
		await seedBase(db);
		await db
			.insert(departments)
			.values({ id: "d2", code: "OPS", name: "Operations" });
		await db
			.insert(permissions)
			.values({
				id: "perm-jobs-view",
				code: "jobs.ticket.view",
				moduleCode: "jobs",
				description: "View tickets",
			})
			.onConflictDoNothing();
		const [jobsView] = await db
			.select({ id: permissions.id })
			.from(permissions)
			.where(eq(permissions.code, "jobs.ticket.view"))
			.limit(1);
		await db.insert(departmentPermissions).values({
			id: "dp-d2-view",
			departmentId: "d2",
			permissionId: jobsView?.id ?? "perm-jobs-view",
		});
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		await expect(
			updateUser(hr, { id: "u-hr", departmentId: "d2" }),
		).rejects.toThrow(/move your own account/);

		const [stored] = await db
			.select()
			.from(user)
			.where(eq(user.id, "u-hr"))
			.limit(1);
		expect(stored?.departmentId).toBe("d1");
	});

	test("a department-only capability resolves to department scope, never ALL", async () => {
		const db = await freshDatabase("guard-dept-scope");
		await seedBase(db);
		const deptViewer: Viewer = {
			...viewer("u-emp", ["EMPLOYEE"], "d1"),
			permissions: new Set(["settings.users.manage"]),
			roleGrants: new Map([
				["EMPLOYEE", { codes: new Set<string>(), dataScope: null }],
			]),
			departmentGrants: new Set(["settings.users.manage"]),
		};
		const deptCtx = context(db, deptViewer);
		expect(resolveScope(deptCtx, "createUser")).toBe("DEPARTMENT_ONLY");

		// A personal grant for the same code keeps the operation's reach.
		const personalCtx = context(db, {
			...deptViewer,
			personalGrants: new Set(["settings.users.manage"]),
		});
		expect(resolveScope(personalCtx, "createUser")).not.toBe(
			"DEPARTMENT_ONLY",
		);
	});
});

/**
 * Every account carries a department (NOT NULL, delete-restricted foreign
 * key): create/update fail cleanly with VALIDATION_FAILED rather than storing
 * or clearing a department.
 */
describe("mandatory user department", () => {
	function codeOf(error: unknown): string | undefined {
		const shape = error as {
			code?: string;
			extensions?: { code?: string };
		};
		return shape.code ?? shape.extensions?.code;
	}

	async function expectValidationFailed(run: () => Promise<unknown>) {
		let thrown: unknown;
		try {
			await run();
		} catch (error) {
			thrown = error;
		}
		expect(codeOf(thrown)).toBe("VALIDATION_FAILED");
	}

	test("a create without a department is rejected and stores nothing", async () => {
		const db = await freshDatabase("require-dept-create-missing");
		await seedBase(db);
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		let credentialCalls = 0;
		await expectValidationFailed(() =>
			createUser(
				hr,
				{
					userCode: "U-NODEPT",
					fullName: "No Dept",
					email: "no.dept@mes.local",
					password: "supersecret",
					departmentId: "",
					roleCodes: ["EMPLOYEE"],
				} as unknown as Parameters<typeof createUser>[1],
				async () => {
					credentialCalls += 1;
				},
			),
		);

		expect(credentialCalls).toBe(0);
		// seedBase's four accounts stay, and no row for the rejected create.
		const rows = await db
			.select()
			.from(user)
			.where(eq(user.email, "no.dept@mes.local"));
		expect(rows).toHaveLength(0);
		const audit = await db
			.select()
			.from(systemAuditLogs)
			.where(eq(systemAuditLogs.action, SETTINGS_AUDIT_ACTIONS.USER_CREATE));
		expect(audit).toHaveLength(0);
	});

	test("a create naming an unknown department is rejected", async () => {
		const db = await freshDatabase("require-dept-create-unknown");
		await seedBase(db);
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		await expectValidationFailed(() =>
			createUser(
				hr,
				{
					userCode: "U-GHOST",
					fullName: "Ghost Dept",
					email: "ghost.dept@mes.local",
					password: "supersecret",
					departmentId: "nope",
					roleCodes: ["EMPLOYEE"],
				},
				async () => {},
			),
		);

		const rows = await db
			.select()
			.from(user)
			.where(eq(user.email, "ghost.dept@mes.local"));
		expect(rows).toHaveLength(0);
	});

	test("an update clearing the department is refused and changes nothing", async () => {
		const db = await freshDatabase("require-dept-update-null");
		await seedBase(db);
		await db
			.insert(departments)
			.values({ id: "d2", code: "HQ", name: "Headquarters" });
		await db
			.update(user)
			.set({ departmentId: "d2" })
			.where(eq(user.id, "u-target"));
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		await expectValidationFailed(() =>
			updateUser(hr, {
				id: "u-target",
				departmentId: null,
			}),
		);

		const [row] = await db
			.select()
			.from(user)
			.where(eq(user.id, "u-target"))
			.limit(1);
		expect(row?.departmentId).toBe("d2");
	});

	test("an update naming an unknown department is refused", async () => {
		const db = await freshDatabase("require-dept-update-unknown");
		await seedBase(db);
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		await expectValidationFailed(() =>
			updateUser(hr, { id: "u-target", departmentId: "nope" }),
		);

		const [row] = await db
			.select()
			.from(user)
			.where(eq(user.id, "u-target"))
			.limit(1);
		expect(row?.departmentId).toBe("d1");
	});

	test("an update that omits the department keeps it", async () => {
		const db = await freshDatabase("require-dept-update-omit");
		await seedBase(db);
		const hr = context(db, viewer("u-hr", ["HR_MANAGER"], "d1"));

		const row = await updateUser(hr, {
			id: "u-target",
			fullName: "Renamed Person",
		});

		expect(row.departmentId).toBe("d1");
		expect(row.name).toBe("Renamed Person");
	});
});

describe("application settings", () => {
	test("never returns an is_secret value through the shape mapper", async () => {
		const db = await freshDatabase("secret");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const row = await updateAppSetting(tech, {
			moduleCode: "settings",
			key: "smtp_password",
			value: "hunter2",
			isSecret: true,
		});

		// Stored value is present in the row...
		expect(row.value).toBe("hunter2");
		expect(row.isSecret).toBe(true);
		// ...but the contract shape redacts it, and the audit trail does too.
		const shaped = toAppSetting(row);
		expect(shaped.isSecret).toBe(true);
		expect(shaped.value).toBeNull();

		const listed = await listAppSettings(tech, "settings");
		for (const setting of listed) {
			if (setting.isSecret) {
				expect(toAppSetting(setting).value).toBeNull();
			}
		}

		const { systemAuditLogs } = await import("../db/schema");
		const events = await db.select().from(systemAuditLogs);
		const event = events.find((e) => e.action === "app_setting.update");
		expect(event).toBeDefined();
		expect(event?.newData ?? "").not.toContain("hunter2");
		expect(event?.newData ?? "").toContain("[REDACTED]");
	});

	test("updates an existing setting in place (upsert by moduleCode+key)", async () => {
		const db = await freshDatabase("upsert");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		await updateAppSetting(tech, {
			moduleCode: "jobs",
			key: "auto_forking_default",
			value: true,
		});
		const updated = await updateAppSetting(tech, {
			moduleCode: "jobs",
			key: "auto_forking_default",
			value: false,
		});
		expect(updated.value).toBe("false");

		const { appSettings } = await import("../db/schema");
		const rows = await db
			.select()
			.from(appSettings)
			.where(eq(appSettings.key, "auto_forking_default"));
		expect(rows).toHaveLength(1);
	});
});

describe("telegram webhook configuration", () => {
	test("persists the destination and records an audit event", async () => {
		const db = await freshDatabase("webhook");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const saved = await updateTelegramWebhookConfig(tech, {
			alertGroupChatId: "-1001234567890",
			webhookUrl: "https://api.telegram.org/bot/send",
			isEnabled: true,
		});
		expect(saved.alertGroupChatId).toBe("-1001234567890");
		expect(saved.webhookUrl).toBe("https://api.telegram.org/bot/send");
		expect(saved.isEnabled).toBe(true);

		const { systemAuditLogs } = await import("../db/schema");
		const events = await db.select().from(systemAuditLogs);
		const event = events.find((e) => e.action === "telegram_webhook.update");
		expect(event).toBeDefined();
		expect(event?.moduleCode).toBe("settings");
		const after = JSON.parse(event?.newData ?? "null");
		expect(after?.alertGroupChatId).toBe("-1001234567890");
		expect(after?.isEnabled).toBe(true);
	});
});
describe("inbound telegram bot settings", () => {
	test("reads a fresh row with every secret masked", async () => {
		const db = await freshDatabase("bot-defaults");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const settings = await getTelegramBotSettings(tech);
		expect(settings.isEnabled).toBe(false);
		expect(settings.botToken).toBeNull();
		expect(settings.botTokenSet).toBe(false);
		expect(settings.aiApiKeySet).toBe(false);
		expect(settings.pushAlertsEnabled).toBe(false);
	});

	test("saves the configuration and masks the secrets on read-back", async () => {
		const db = await freshDatabase("bot-save");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const saved = await saveTelegramBotSettings(tech, {
			isEnabled: true,
			botToken: "111:super-secret-token",
			aiBaseUrl: "https://gateway.example.com/v1",
			aiApiKey: "sk-secret-key",
			aiDefaultModel: "gpt-4o-mini",
			pushAlertsEnabled: true,
		});
		expect(saved.isEnabled).toBe(true);
		expect(saved.botTokenSet).toBe(true);
		expect(saved.botToken).toBe("****oken");
		expect(saved.aiApiKeySet).toBe(true);
		expect(saved.aiApiKey).toBe("****-key");
		expect(saved.aiBaseUrl).toBe("https://gateway.example.com/v1");
		expect(saved.aiDefaultModel).toBe("gpt-4o-mini");
		expect(saved.pushAlertsEnabled).toBe(true);

		// The read-back is masked identically — the editor never re-reads a
		// secret it wrote.
		const reRead = await getTelegramBotSettings(tech);
		expect(reRead.botToken).toBe("****oken");
		expect(reRead.aiApiKey).toBe("****-key");
	});

	test("refuses to store secrets without an encryption key (2026-12 audit N22)", async () => {
		const db = await freshDatabase("bot-nokey");
		await seedBase(db);
		const keyless = createContext({
			db,
			config: loadConfig({ NODE_ENV: "test" }),
			request: { ipAddress: "10.0.0.1", userAgent: "bun-test" },
			viewer: viewer("u-tech", ["TECH_LEAD"], "d1"),
		});
		await expect(
			saveTelegramBotSettings(keyless, { botToken: "111:secret" }),
		).rejects.toThrow(/TELEGRAM_ENCRYPTION_KEY/);
		const view = await getTelegramBotSettings(keyless);
		expect(view.botTokenSet).toBe(false);
	});

	test("clears secrets explicitly and re-applies the environment afterwards", async () => {
		const db = await freshDatabase("bot-clear");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		await saveTelegramBotSettings(tech, {
			botToken: "111:token",
			aiApiKey: "sk-key",
		});

		const cleared = await saveTelegramBotSettings(tech, {
			clearBotToken: true,
			clearAiApiKey: true,
		});
		expect(cleared.botTokenSet).toBe(false);
		expect(cleared.aiApiKeySet).toBe(false);

		// resolveBotSettings falls back to the environment once cleared.
		const settings = await resolveBotSettings(
			db,
			loadConfig({ NODE_ENV: "test", TELEGRAM_BOT_TOKEN: "222:env-token" }),
		);
		expect(settings.botToken).toBe("222:env-token");
	});

	test("records an audit event carrying presence flags, never secrets", async () => {
		const db = await freshDatabase("bot-audit");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		await saveTelegramBotSettings(tech, {
			isEnabled: true,
			botToken: "111:never-logged",
			aiApiKey: "sk-never-logged",
		});

		const { systemAuditLogs } = await import("../db/schema");
		const events = await db.select().from(systemAuditLogs);
		const event = events.find(
			(e) => e.action === "telegram_bot_settings.update",
		);
		expect(event).toBeDefined();
		const payload = `${event?.newData ?? ""} ${event?.oldData ?? ""}`;
		expect(payload).toContain("botTokenSet");
		expect(payload).not.toContain("111:never-logged");
		expect(payload).not.toContain("sk-never-logged");
	});
});

describe("telegram link codes and links", () => {
	test("issues a code stored only as a hash, with the configured TTL", async () => {
		const db = await freshDatabase("link-issue");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const { code, expiresAt } = await issueTelegramLinkCode(tech);
		expect(code.startsWith("LINK-")).toBe(true);

		const rows = await db.select().from(telegramLinkCodes);
		expect(rows).toHaveLength(1);
		expect(rows[0].consumedAt).toBeNull();
		expect(Object.values(rows[0])).not.toContain(code);
		// Default TTL is ten minutes.
		expect(expiresAt.getTime()).toBeGreaterThan(Date.now() + 9 * 60 * 1000);
		expect(expiresAt.getTime()).toBeLessThanOrEqual(
			Date.now() + 10 * 60 * 1000,
		);
	});

	test("lists links beside the MES identity they belong to", async () => {
		const db = await freshDatabase("link-list");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		const { upsertLink } = await import("../telegram/settings");
		await upsertLink(db, {
			userId: "u-emp",
			telegramUserId: "tg-1",
			telegramChatId: "chat-1",
			telegramUsername: "employee",
		});

		const links = await listTelegramLinks(tech);
		expect(links).toHaveLength(1);
		expect(links[0].userCode).toBe(rowsUserCode("u-emp"));
		expect(links[0].telegramUsername).toBe("employee");
	});

	test("revokes once: the second call reports nothing to do", async () => {
		const db = await freshDatabase("link-revoke-once");
		await seedBase(db);
		const tech = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		const { upsertLink } = await import("../telegram/settings");
		await upsertLink(db, {
			userId: "u-emp",
			telegramUserId: "tg-1",
			telegramChatId: "chat-1",
		});
		const [link] = await db.select().from(telegramLinks);

		expect(await revokeTelegramLinkById(tech, link.id)).toBe(true);
		expect(await revokeTelegramLinkById(tech, link.id)).toBe(false);
		expect(await revokeTelegramLinkById(tech, "missing-id")).toBe(false);

		const { systemAuditLogs } = await import("../db/schema");
		const events = await db.select().from(systemAuditLogs);
		expect(
			events.filter((e) => e.action === "telegram_bot_link.revoke"),
		).toHaveLength(1);
	});
});

/** The seeded user code for a seeded user id (`U-<id>`). */
function rowsUserCode(id: string): string {
	return `U-${id}`;
}

describe("custom roles and per-user overrides", () => {
	/** The permission catalog the matrix edits against. */
	async function seedCatalog(db: DatabaseHandle) {
		for (const permission of PERMISSION_SEED) {
			await db
				.insert(permissions)
				.values({ id: `perm-${permission.code}`, ...permission })
				.onConflictDoNothing();
		}
	}

	/** A role's documented default grants, so its matrix is not empty. */
	async function seedRoleGrants(db: DatabaseHandle, code: RoleCode) {
		for (const permissionCode of permissionsForRole(code)) {
			await db
				.insert(rolePermissions)
				.values({
					id: `rp-${code}-${permissionCode}`,
					roleId: `role-${code}`,
					permissionId: `perm-${permissionCode}`,
				})
				.onConflictDoNothing();
		}
	}

	test("a custom role is created with its grants and audited", async () => {
		const db = await freshDatabase("rbac-create-role");
		await seedBase(db);
		await seedCatalog(db);
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const role = await createRole(ctx, {
			code: "AUDITOR",
			name: "Auditor",
			description: "Read-only audit reviewer",
			dataScope: "COMPANY_WIDE",
			permissionCodes: ["auditlog.view", "auditlog.module.view"],
		});
		expect(role.code).toBe("AUDITOR");
		expect(role.isSystem).toBe(false);
		expect(role.dataScope).toBe("COMPANY_WIDE");
		expect(role.permissionCodes).toEqual(["auditlog.module.view", "auditlog.view"]);
		expect(role.memberCount).toBe(0);

		const details = await listRoleDetails(ctx);
		const auditor = details.find((row) => row.code === "AUDITOR");
		expect(auditor?.memberCount).toBe(0);

		const events = await db.select().from(systemAuditLogs);
		const created = events.filter((e) => e.action === "role.create");
		expect(created).toHaveLength(1);
		expect(JSON.parse(created[0]?.newData ?? "null")).toMatchObject({
			code: "AUDITOR",
			dataScope: "COMPANY_WIDE",
			permissionCodes: ["auditlog.view", "auditlog.module.view"],
		});
	});

	test("a duplicate or malformed role code is refused", async () => {
		const db = await freshDatabase("rbac-create-conflict");
		await seedBase(db);
		await seedCatalog(db);
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		await expect(
			createRole(ctx, {
				code: "TECH_LEAD",
				name: "Copy",
				dataScope: "PERSONAL",
				permissionCodes: [],
			}),
		).rejects.toThrow(/already exists/);
		await expect(
			createRole(ctx, {
				code: "lower_case",
				name: "Bad",
				dataScope: "PERSONAL",
				permissionCodes: [],
			}),
		).rejects.toThrow(/upper-case letters/);
		await expect(
			createRole(ctx, {
				code: "AUDITOR",
				name: "Auditor",
				dataScope: "EVERYWHERE",
				permissionCodes: [],
			}),
		).rejects.toThrow(/Unknown data scope/);
		await expect(
			createRole(ctx, {
				code: "AUDITOR",
				name: "Auditor",
				dataScope: "PERSONAL",
				permissionCodes: ["not.a.code"],
			}),
		).rejects.toThrow(/Unknown permission code/);
	});

	test("a custom role updates; a system role is fixed", async () => {
		const db = await freshDatabase("rbac-update-role");
		await seedBase(db);
		await seedCatalog(db);
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		const created = await createRole(ctx, {
			code: "AUDITOR",
			name: "Auditor",
			dataScope: "PERSONAL",
			permissionCodes: ["auditlog.view"],
		});

		const renamed = await updateRole(ctx, created.id, {
			name: "Read-only Auditor",
			dataScope: "COMPANY_WIDE",
			permissionCodes: ["auditlog.view", "auditlog.module.view"],
		});
		expect(renamed.name).toBe("Read-only Auditor");
		expect(renamed.dataScope).toBe("COMPANY_WIDE");
		expect(renamed.permissionCodes).toEqual([
			"auditlog.module.view",
			"auditlog.view",
		]);

		await expect(
			updateRole(ctx, "role-SUPER_ADMIN", { name: "Root" }),
		).rejects.toThrow(/system roles are fixed/);
	});

	test("a system role never deletes; a sole role does not either", async () => {
		const db = await freshDatabase("rbac-delete-role");
		await seedBase(db);
		await seedCatalog(db);
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		await expect(deleteRole(ctx, "role-EMPLOYEE")).rejects.toThrow(
			/system roles cannot be deleted/,
		);

		const custom = await createRole(ctx, {
			code: "NIGHT_SHIFT",
			name: "Night Shift",
			dataScope: "DEPARTMENT_ONLY",
			permissionCodes: ["jobs.ticket.view"],
		});
		await db.insert(userRoles).values({
			id: "ur-sole-night",
			userId: "u-target",
			roleId: custom.id,
		});
		await expect(deleteRole(ctx, custom.id)).rejects.toThrow(
			/still has members/,
		);
	});

	test("deleting an unused custom role takes its matrix rows", async () => {
		const db = await freshDatabase("rbac-delete-unused");
		await seedBase(db);
		await seedCatalog(db);
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		const custom = await createRole(ctx, {
			code: "NIGHT_SHIFT",
			name: "Night Shift",
			dataScope: "PERSONAL",
			permissionCodes: ["jobs.ticket.view"],
		});
		await deleteRole(ctx, custom.id);

		const roleRows = await db
			.select()
			.from(roles)
			.where(eq(roles.code, "NIGHT_SHIFT"));
		expect(roleRows).toHaveLength(0);
		const grantRows = await db
			.select()
			.from(rolePermissions)
			.where(eq(rolePermissions.roleId, custom.id));
		expect(grantRows).toHaveLength(0);
		const events = await db.select().from(systemAuditLogs);
		expect(events.filter((e) => e.action === "role.delete")).toHaveLength(1);
	});

	test("per-user overrides replace the set and settle the effective codes", async () => {
		const db = await freshDatabase("rbac-user-overrides");
		await seedBase(db);
		await seedCatalog(db);
		await seedRoleGrants(db, "EMPLOYEE");
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const first = await updateUserPermissions(ctx, "u-target", {
			grants: ["bug-reports.review.read"],
			denies: ["jobs.ticket.cancel"],
		});
		expect(first.grants).toEqual(["bug-reports.review.read"]);
		expect(first.denies).toEqual(["jobs.ticket.cancel"]);
		expect(first.effective).toContain("bug-reports.review.read");
		expect(first.effective).not.toContain("jobs.ticket.cancel");

		// A second save replaces the whole set.
		const second = await updateUserPermissions(ctx, "u-target", {
			grants: ["settings.rbac.manage"],
			denies: [],
		});
		expect(second.grants).toEqual(["settings.rbac.manage"]);
		expect(second.denies).toEqual([]);
		// The employee's role grants are back because the deny is gone.
		expect(second.effective).toContain("jobs.ticket.cancel");

		const events = await db.select().from(systemAuditLogs);
		const updates = events.filter((e) => e.action === "user.permissions.update");
		expect(updates).toHaveLength(2);
		// The first save's new state carried the deny; the second's old
		// state read it back.
		expect(JSON.parse(updates[0]?.newData ?? "null")).toMatchObject({
			denies: ["jobs.ticket.cancel"],
		});
		expect(JSON.parse(updates[1]?.oldData ?? "null")).toMatchObject({
			grants: ["bug-reports.review.read"],
			denies: ["jobs.ticket.cancel"],
		});
	});

	test("unknown override codes are refused", async () => {
		const db = await freshDatabase("rbac-overrides-validation");
		await seedBase(db);
		await seedCatalog(db);
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		await expect(
			updateUserPermissions(ctx, "u-target", {
				grants: ["nope.nope"],
				denies: [],
			}),
		).rejects.toThrow(/Unknown permission code/);
	});

	test("an administrator cannot deny their own RBAC access", async () => {
		const db = await freshDatabase("rbac-self-deny");
		await seedBase(db);
		await seedCatalog(db);
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		await expect(
			updateUserPermissions(ctx, "u-tech", {
				grants: [],
				denies: ["settings.rbac.manage"],
			}),
		).rejects.toThrow(/own account access to RBAC management/);
	});

	test("stripping the actor's own role of RBAC management is refused", async () => {
		const db = await freshDatabase("rbac-self-strip");
		await seedBase(db);
		await seedCatalog(db);
		// The actor is a Super Admin holding the role being edited, with the
		// matrix grants their role carries.
		const superAdminCodes = new Set(defaultPermissionsFor(["SUPER_ADMIN"]));
		const actor: Viewer = {
			id: "u-tech",
			userCode: "U-u-tech",
			fullName: "User u-tech",
			email: "u-tech@mes.local",
			departmentId: "d1",
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
			permissions: superAdminCodes,
			roleGrants: new Map([
				["SUPER_ADMIN", { codes: superAdminCodes, dataScope: null }],
			]),
		};
		const ctx = context(db, actor);
		await expect(
			updateRolePermissions(ctx, "role-SUPER_ADMIN", ["settings.users.manage"]),
		).rejects.toThrow(/own access to RBAC management/);
	});

	test("a grant-less role grants nothing (fail-closed)", async () => {
		const db = await freshDatabase("rbac-empty-role");
		await seedBase(db);
		await seedCatalog(db);
		await seedRoleGrants(db, "EMPLOYEE");
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));
		const empty = await createRole(ctx, {
			code: "EMPTY_ROLE",
			name: "Empty",
			dataScope: "PERSONAL",
			permissionCodes: [],
		});
		await db.insert(userRoles).values({
			id: "ur-empty",
			userId: "u-target",
			roleId: empty.id,
		});
		const view = await listUserPermissions(ctx, "u-target");
		// The target still holds EMPLOYEE — the empty role adds nothing.
		expect(view.effective).toContain("jobs.ticket.view");
		expect(view.roleCodes).toContain("EMPTY_ROLE");
	});

	test("a department's set is replaced as a whole and audited", async () => {
		const db = await freshDatabase("rbac-department-set");
		await seedBase(db);
		await seedCatalog(db);
		// The actor keeps RBAC through their role, so the department edit is
		// allowed even though the new set does not grant it.
		await seedRoleGrants(db, "TECH_LEAD");
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const applied = await updateDepartmentPermissions(ctx, "d1", [
			"planning.calendar.view",
			"settings.department.view",
		]);
		expect(applied.departmentId).toBe("d1");
		expect(applied.codes).toEqual([
			"planning.calendar.view",
			"settings.department.view",
		]);
		expect(applied.memberCount).toBe(4);

		const read = await listDepartmentPermissions(ctx, "d1");
		expect(read.codes).toEqual(applied.codes);

		// A second apply replaces the set rather than adding to it.
		const replaced = await updateDepartmentPermissions(ctx, "d1", [
			"jobs.ticket.view",
		]);
		expect(replaced.codes).toEqual(["jobs.ticket.view"]);

		const events = await db.select().from(systemAuditLogs);
		const updates = events.filter(
			(e) => e.action === "department.permissions.update",
		);
		expect(updates).toHaveLength(2);
		expect(JSON.parse(updates[0]?.oldData ?? "null")).toMatchObject({
			permissionCodes: [],
		});
		expect(JSON.parse(updates[0]?.newData ?? "null")).toMatchObject({
			permissionCodes: [
				"planning.calendar.view",
				"settings.department.view",
			],
		});
	});

	test("an unknown department or code is refused before writing", async () => {
		const db = await freshDatabase("rbac-department-validation");
		await seedBase(db);
		await seedCatalog(db);
		await seedRoleGrants(db, "TECH_LEAD");
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		await expect(
			updateDepartmentPermissions(ctx, "no-such-department", []),
		).rejects.toMatchObject({ code: "NOT_FOUND" });
		await expect(
			updateDepartmentPermissions(ctx, "d1", ["nope.nope"]),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
		expect(await listDepartmentPermissionCodes(ctx, "d1")).toEqual([]);
	});

	test("a department grant keeps the actor inside the RBAC guard", async () => {
		// The actor's role loses RBAC management, but their department grants
		// it, so the role edit is allowed: the guard reads all three layers.
		const db = await freshDatabase("rbac-department-keeps-actor");
		await seedBase(db);
		await seedCatalog(db);
		const roleCodes = new Set<string>(
			[...defaultPermissionsFor(["TECH_LEAD"])].filter(
				(code) => code !== "settings.rbac.manage",
			),
		);
		const actor: Viewer = {
			id: "u-tech",
			userCode: "U-u-tech",
			fullName: "User u-tech",
			email: "u-tech@mes.local",
			departmentId: "d1",
			isActive: true,
			roleCodes: ["TECH_LEAD"],
			permissions: new Set([...roleCodes, "settings.rbac.manage"]),
			roleGrants: new Map([["TECH_LEAD", { codes: roleCodes, dataScope: null }]]),
			departmentGrants: new Set(["settings.rbac.manage"]),
		};
		const ctx = context(db, actor);
		await expect(
			updateRolePermissions(ctx, "role-TECH_LEAD", [...roleCodes]),
		).resolves.toBeDefined();
	});

	test("stripping the actor's own department of RBAC management is refused", async () => {
		const db = await freshDatabase("rbac-department-self-strip");
		await seedBase(db);
		await seedCatalog(db);
		// The actor is a TECH_LEAD with no role grants: the department's
		// grant is their only source of RBAC management.
		await db.insert(departmentPermissions).values({
			id: "dp-self",
			departmentId: "d1",
			permissionId: "perm-settings.rbac.manage",
		});
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		await expect(
			updateDepartmentPermissions(ctx, "d1", []),
		).rejects.toMatchObject({ code: "RULE_VIOLATION" });
		const rows = await db
			.select()
			.from(departmentPermissions)
			.where(eq(departmentPermissions.departmentId, "d1"));
		expect(rows).toHaveLength(1);
	});

	test("the surface's effective set matches what the server enforces", async () => {
		const db = await freshDatabase("rbac-effective-parity");
		await seedBase(db);
		await seedCatalog(db);
		await seedRoleGrants(db, "EMPLOYEE");
		await db.insert(departmentPermissions).values({
			id: "dp-parity",
			departmentId: "d1",
			permissionId: "perm-settings.department.view",
		});
		await db.insert(userPermissions).values([
			{
				id: "up-grant",
				userId: "u-target",
				permissionId: "perm-bug-reports.review.read",
				effect: "GRANT",
				setBy: "u-tech",
			},
			{
				id: "up-deny",
				userId: "u-target",
				permissionId: "perm-jobs.ticket.cancel",
				effect: "DENY",
				setBy: "u-tech",
			},
		]);
		const ctx = context(db, viewer("u-tech", ["TECH_LEAD"], "d1"));

		const view = await listUserPermissions(ctx, "u-target");
		expect(view.departmentGrants).toEqual(["settings.department.view"]);
		expect(view.effective).toContain("settings.department.view");
		expect(view.effective).toContain("bug-reports.review.read");
		expect(view.effective).not.toContain("jobs.ticket.cancel");

		const loaded = await loadViewer(db, "u-target");
		expect(view.effective).toEqual([...(loaded?.permissions ?? [])].sort());
		expect(loaded?.departmentGrants?.has("settings.department.view")).toBe(true);
	});
});
