/**
 * Settings & IAM domain service.
 *
 * Owns the administrative surface described in `API_CONTACT_SPECIFICATION.md`
 * §6.4: the user directory and account lifecycle, organization structure (with
 * the per-department Auto-forking toggle), the RBAC permission matrix, platform
 * settings, the Telegram webhook configuration, the system audit trail, and the
 * notification log.
 *
 * Every administrative write records an append-only audit event (module
 * `settings`) carrying the before/after values. Secret application settings are
 * never surfaced: their stored value is redacted both in returned rows (by the
 * shape mapper) and in the audit payload.
 *
 * The account-lifecycle functions take an injected port so the domain stays
 * testable without booting real credential hashing.
 */

import {
	and,
	asc,
	count,
	desc,
	eq,
	gte,
	inArray,
	like,
	lte,
	ne,
	or,
} from "drizzle-orm";
import {
	DATA_SCOPES,
	MODULE_CODES,
	type ModuleCode,
	type RoleCode,
} from "../db/enums";
import type {
	AppSettingRow,
	DepartmentRow,
	NotificationRow,
	PermissionRow,
	RoleRow,
	SystemAuditLogRow,
	UserRow,
} from "../db/schema";
import {
	appSettings,
	departmentPermissions,
	departments,
	notifications,
	permissions,
	rolePermissions,
	roles,
	systemAuditLogs,
	telegramBotSettings,
	telegramLinkCodes,
	telegramLinks,
	telegramWebhookConfig,
	user,
	userPermissions,
	userRoles,
} from "../db/schema";
import {
	hasRole,
	permissionAllowsDepartmentScope,
	requireViewer,
} from "../graphql/access";
import type { ViewerContext } from "../graphql/context";
import { DomainError } from "../graphql/errors";
import { ConfigurationError } from "../config";
import {
	decryptSecret,
	encryptSecret,
	isCiphertext,
} from "../telegram/encryption";
import { maskSecret } from "../telegram/settings";
import { recordAuditEvent } from "./audit";
import { assertSafeNotificationWebhookUrl } from "./notifications";

/** Stable action labels recorded on the settings audit trail. */
export const SETTINGS_AUDIT_ACTIONS = {
	USER_CREATE: "user.create",
	USER_UPDATE: "user.update",
	USER_ROLE_ESCALATION: "user.role_escalation",
	USER_RESET_PASSWORD: "user.reset_password",
	USER_DEACTIVATE: "user.deactivate",
	USER_EMAIL_CHANGE: "user.email_change",
	USER_PASSWORD_CHANGE: "user.password_change",
	DEPARTMENT_CREATE: "department.create",
	DEPARTMENT_UPDATE: "department.update",
	ROLE_PERMISSIONS_UPDATE: "role.permissions.update",
	DEPARTMENT_PERMISSIONS_UPDATE: "department.permissions.update",
	APP_SETTING_UPDATE: "app_setting.update",
	TELEGRAM_WEBHOOK_UPDATE: "telegram_webhook.update",
	TELEGRAM_BOT_SETTINGS_UPDATE: "telegram_bot_settings.update",
	TELEGRAM_BOT_LINK_REVOKE: "telegram_bot_link.revoke",
	ROLE_CREATE: "role.create",
	ROLE_UPDATE: "role.update",
	ROLE_DELETE: "role.delete",
	USER_PERMISSIONS_UPDATE: "user.permissions.update",
	// Account security factors (add-account-2fa-passkey-sso). Payloads carry
	// ids/counts/method labels only — never secrets, codes, or keys.
	USER_TOTP_ENABLED: "user.totp_enabled",
	USER_TOTP_DISABLED: "user.totp_disabled",
	USER_TOTP_LOGIN: "user.totp_login",
	USER_PASSKEY_CREATED: "user.passkey_created",
	USER_PASSKEY_DELETED: "user.passkey_deleted",
	USER_PASSKEY_LOGIN: "user.passkey_login",
	USER_SSO_LINKED: "user.sso_linked",
	USER_SSO_UNLINKED: "user.sso_unlinked",
} as const;

/** The permission code the RBAC management surface is gated on. */
export const RBAC_MANAGE_PERMISSION = "settings.rbac.manage";

/* ------------------------------------------------------------------ */
/* Ports                                                               */
/* ------------------------------------------------------------------ */

/**
 * Creates the Better Auth credential (the `account` row) for a freshly created
 * user. Injected so tests can stub credential hashing while the resolver binds
 * the real Better Auth implementation.
 */
export type CreateCredentialAccount = (input: {
	userId: string;
	email: string;
	password: string;
}) => Promise<void>;

/** Administrative password reset, injected for the same reason. */
export type SetUserPassword = (input: {
	userId: string;
	newPassword: string;
}) => Promise<void>;

/* ------------------------------------------------------------------ */
/* Inputs                                                              */
/* ------------------------------------------------------------------ */

export interface UserFilterInput {
	departmentId?: string | null;
	roleCode?: RoleCode | null;
	isActive?: boolean | null;
	search?: string | null;
}

export interface AudienceRestriction {
	/** When set, only rows in this department are visible. */
	departmentId?: string | null;
	/** When set, only this user's row is visible (personal scope). */
	userId?: string | null;
}

export interface CreateUserInput {
	userCode: string;
	fullName: string;
	email: string;
	password: string;
	departmentId: string;
	roleCodes: RoleCode[];
}

export interface UpdateUserInput {
	id: string;
	fullName?: string | null;
	email?: string | null;
	departmentId?: string | null;
	roleCodes?: RoleCode[] | null;
	isActive?: boolean | null;
}

export interface CreateDepartmentInput {
	code: string;
	name: string;
	departmentType: "DEPARTMENT" | "DIVISION";
	parentId?: string | null;
	managerId?: string | null;
	autoForkingEnabled?: boolean | null;
}

export interface UpdateDepartmentInput {
	id: string;
	name?: string | null;
	parentId?: string | null;
	managerId?: string | null;
	autoForkingEnabled?: boolean | null;
	isActive?: boolean | null;
}

export interface AuditTrailFilter {
	userId?: string | null;
	action?: string | null;
	resourceType?: string | null;
	resourceId?: string | null;
	fromDate?: Date | null;
	toDate?: Date | null;
}

export interface NotificationFilterInput {
	status?: "PENDING" | "SENT" | "FAILED" | null;
	channel?: string | null;
	relatedType?: string | null;
	relatedId?: string | null;
}

export interface UpdateAppSettingInput {
	moduleCode: string;
	key: string;
	value?: unknown;
	isSecret?: boolean | null;
}

export interface UpdateTelegramWebhookConfigInput {
	botToken?: string | null;
	alertGroupChatId?: string | null;
	webhookUrl?: string | null;
	isEnabled?: boolean | null;
}

export interface Page<T> {
	nodes: T[];
	totalCount: number;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function isModuleCode(value: string): value is ModuleCode {
	return (MODULE_CODES as readonly string[]).includes(value);
}

function toStoredValue(value: unknown): string | null {
	if (value === undefined || value === null) return null;
	if (typeof value === "string") return value;
	return JSON.stringify(value);
}

/** Redact the value of a secret setting before it reaches the audit trail. */
function auditSettingData(
	row: Pick<AppSettingRow, "moduleCode" | "key" | "value" | "isSecret">,
): Record<string, unknown> {
	return {
		moduleCode: row.moduleCode,
		key: row.key,
		value: row.isSecret ? "[REDACTED]" : toStoredValue(row.value),
		isSecret: row.isSecret,
	};
}

function buildAuditConditions(filter: AuditTrailFilter | null | undefined) {
	const conditions = [];
	if (filter?.userId)
		conditions.push(eq(systemAuditLogs.userId, filter.userId));
	if (filter?.action)
		conditions.push(eq(systemAuditLogs.action, filter.action));
	if (filter?.resourceType) {
		conditions.push(eq(systemAuditLogs.resourceType, filter.resourceType));
	}
	if (filter?.resourceId) {
		conditions.push(eq(systemAuditLogs.resourceId, filter.resourceId));
	}
	if (filter?.fromDate) {
		conditions.push(gte(systemAuditLogs.createdAt, filter.fromDate));
	}
	if (filter?.toDate) {
		conditions.push(lte(systemAuditLogs.createdAt, filter.toDate));
	}
	return conditions;
}

async function requireUserRow(
	ctx: ViewerContext,
	userId: string,
): Promise<UserRow> {
	const [row] = await ctx.db
		.select()
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", `User ${userId} was not found.`);
	}
	return row;
}

async function resolveRoleRows(
	ctx: ViewerContext,
	codes: readonly string[],
): Promise<RoleRow[]> {
	const unique = [...new Set(codes)];
	if (unique.length === 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"At least one role code is required.",
		);
	}
	const rows = await ctx.db
		.select()
		.from(roles)
		.where(inArray(roles.code, unique as string[]));
	if (rows.length !== unique.length) {
		const known = new Set(rows.map((r) => r.code));
		const unknown = unique.filter((code) => !known.has(code));
		throw new DomainError(
			"VALIDATION_FAILED",
			`Unknown role code(s): ${unknown.join(", ")}.`,
		);
	}
	return rows;
}

/**
 * The tenancy guard every role-granting write path shares (2026-12 audit
 * N3/N4): no actor may change their own roles, and only a `SUPER_ADMIN` may
 * grant `SUPER_ADMIN` or `TECH_LEAD`. `targetUserId` is `null` when creating
 * a brand-new account, where the self-change rule cannot apply.
 */
function assertMayGrantRoles(
	ctx: ViewerContext,
	targetUserId: string | null,
	roleCodes: readonly string[],
): void {
	if (targetUserId !== null && ctx.viewer?.id === targetUserId) {
		throw new DomainError("FORBIDDEN", "You cannot change your own roles.");
	}
	const grantsHighRole = roleCodes.some(
		(code) => code === "SUPER_ADMIN" || code === "TECH_LEAD",
	);
	if (grantsHighRole && !hasRole(ctx, "SUPER_ADMIN")) {
		throw new DomainError(
			"FORBIDDEN",
			"Only a super administrator can grant SUPER_ADMIN or TECH_LEAD.",
		);
	}
}

/** Whether the target account currently holds the given role code. */
async function targetHoldsRole(
	ctx: ViewerContext,
	userId: string,
	code: string,
): Promise<boolean> {
	const [row] = await ctx.db
		.select({ id: userRoles.id })
		.from(userRoles)
		.innerJoin(roles, eq(userRoles.roleId, roles.id))
		.where(and(eq(userRoles.userId, userId), eq(roles.code, code)))
		.limit(1);
	return row !== undefined;
}

/** How many active accounts hold `SUPER_ADMIN` right now. */
async function activeSuperAdminCount(ctx: ViewerContext): Promise<number> {
	const rows = await ctx.db
		.select({ userId: userRoles.userId })
		.from(userRoles)
		.innerJoin(roles, eq(userRoles.roleId, roles.id))
		.innerJoin(user, eq(userRoles.userId, user.id))
		.where(and(eq(roles.code, "SUPER_ADMIN"), eq(user.isActive, true)));
	return rows.length;
}

/**
 * Refuse removing the last active `SUPER_ADMIN` — judged on the **target**
 * account (2026-12 audit N11), whoever the actor is. `nextRoleCodes` is the
 * replacement set, or `null` when the account is being deactivated.
 */
async function assertNotRemovingLastSuperAdmin(
	ctx: ViewerContext,
	userId: string,
	nextRoleCodes: readonly string[] | null,
): Promise<void> {
	if (nextRoleCodes?.includes("SUPER_ADMIN")) return;
	const [target] = await ctx.db
		.select({ isActive: user.isActive })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!target?.isActive) return;
	if (!(await targetHoldsRole(ctx, userId, "SUPER_ADMIN"))) return;
	if ((await activeSuperAdminCount(ctx)) <= 1) {
		throw new DomainError(
			"FORBIDDEN",
			"The last super administrator cannot be removed.",
		);
	}
}

async function requireDepartmentRow(
	ctx: ViewerContext,
	departmentId: string,
): Promise<DepartmentRow> {
	const [row] = await ctx.db
		.select()
		.from(departments)
		.where(eq(departments.id, departmentId))
		.limit(1);
	if (!row) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Department ${departmentId} does not exist.`,
		);
	}
	return row;
}

function isUniqueViolation(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return /unique|constraint/i.test(message);
}

/* ------------------------------------------------------------------ */
/* User directory                                                      */
/* ------------------------------------------------------------------ */

/** The directory's row conditions, shared by the user and RBAC feeds. */
function userDirectoryConditions(
	ctx: ViewerContext,
	filter: UserFilterInput | null | undefined,
	audience?: AudienceRestriction,
) {
	const conditions = [];

	if (audience?.userId) conditions.push(eq(user.id, audience.userId));
	if (audience?.departmentId) {
		conditions.push(eq(user.departmentId, audience.departmentId));
	}
	if (filter?.departmentId) {
		conditions.push(eq(user.departmentId, filter.departmentId));
	}
	if (filter?.isActive !== undefined && filter?.isActive !== null) {
		conditions.push(eq(user.isActive, filter.isActive));
	}
	if (filter?.roleCode) {
		const roleFilter = ctx.db
			.select({ userId: userRoles.userId })
			.from(userRoles)
			.innerJoin(roles, eq(roles.id, userRoles.roleId))
			.where(eq(roles.code, filter.roleCode));
		conditions.push(inArray(user.id, roleFilter));
	}
	if (filter?.search) {
		const needle = `%${filter.search}%`;
		conditions.push(
			or(
				like(user.name, needle),
				like(user.email, needle),
				like(user.userCode, needle),
			),
		);
	}
	return conditions;
}

export async function listUsers(
	ctx: ViewerContext,
	input: {
		filter?: UserFilterInput | null;
		offset: number;
		limit: number;
		audience?: AudienceRestriction;
	},
): Promise<Page<UserRow>> {
	const { filter, offset, limit, audience } = input;
	const conditions = userDirectoryConditions(ctx, filter, audience);

	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const [{ value: totalCount }] = await ctx.db
		.select({ value: count() })
		.from(user)
		.where(where);

	const nodes = await ctx.db
		.select()
		.from(user)
		.where(where)
		.orderBy(asc(user.name), asc(user.userCode))
		.limit(limit)
		.offset(offset);

	return { nodes, totalCount };
}

export async function getUser(
	ctx: ViewerContext,
	id: string,
	audience?: AudienceRestriction,
): Promise<UserRow | null> {
	const [row] = await ctx.db
		.select()
		.from(user)
		.where(eq(user.id, id))
		.limit(1);
	if (!row) return null;
	if (audience?.userId && row.id !== audience.userId) return null;
	if (audience?.departmentId && row.departmentId !== audience.departmentId) {
		return null;
	}
	return row;
}

/* ------------------------------------------------------------------ */
/* Organization & RBAC reads                                           */
/* ------------------------------------------------------------------ */

export async function listDepartments(
	ctx: ViewerContext,
	audience?: AudienceRestriction,
): Promise<DepartmentRow[]> {
	const where = audience?.departmentId
		? eq(departments.id, audience.departmentId)
		: undefined;
	return ctx.db
		.select()
		.from(departments)
		.where(where)
		.orderBy(asc(departments.code));
}

export async function listRoles(ctx: ViewerContext): Promise<RoleRow[]> {
	return ctx.db.select().from(roles).orderBy(asc(roles.code));
}

export async function listPermissions(
	ctx: ViewerContext,
): Promise<PermissionRow[]> {
	return ctx.db
		.select()
		.from(permissions)
		.orderBy(asc(permissions.moduleCode), asc(permissions.code));
}

/* ------------------------------------------------------------------ */
/* Account lifecycle                                                   */
/* ------------------------------------------------------------------ */

export async function createUser(
	ctx: ViewerContext,
	input: CreateUserInput,
	createCredentialAccount: CreateCredentialAccount,
): Promise<UserRow> {
	const email = input.email.trim().toLowerCase();
	const userCode = input.userCode.trim();
	if (userCode === "") {
		throw new DomainError("VALIDATION_FAILED", "userCode must not be empty.");
	}
	if (email === "") {
		throw new DomainError("VALIDATION_FAILED", "email must not be empty.");
	}
	if (!input.fullName.trim()) {
		throw new DomainError("VALIDATION_FAILED", "fullName must not be empty.");
	}

	const [existing] = await ctx.db
		.select({ id: user.id })
		.from(user)
		.where(or(eq(user.email, email), eq(user.userCode, userCode)))
		.limit(1);
	if (existing) {
		throw new DomainError(
			"CONFLICT",
			"A user with this email or userCode already exists.",
		);
	}

	// Every account carries a department: the column is NOT NULL with a
	// delete-restricted foreign key, so a missing or unknown department is a
	// validation failure rather than a stored departmentless account.
	if (!input.departmentId) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"departmentId must be given: every user has a department.",
		);
	}
	await requireDepartmentRow(ctx, input.departmentId);

	assertMayGrantRoles(ctx, null, input.roleCodes);
	const roleRows = await resolveRoleRows(ctx, input.roleCodes);
	const userId = crypto.randomUUID();

	try {
		await ctx.db.insert(user).values({
			id: userId,
			name: input.fullName.trim(),
			email,
			userCode,
			departmentId: input.departmentId,
			isActive: true,
			emailVerified: false,
		});
	} catch (error) {
		if (isUniqueViolation(error)) {
			throw new DomainError(
				"CONFLICT",
				"A user with this email or userCode already exists.",
			);
		}
		throw error;
	}

	await createCredentialAccount({
		userId,
		email,
		password: input.password,
	});

	await ctx.db.insert(userRoles).values(
		roleRows.map((role) => ({
			id: crypto.randomUUID(),
			userId,
			roleId: role.id,
		})),
	);

	const row = await requireUserRow(ctx, userId);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.USER_CREATE,
		resourceType: "user",
		resourceId: userId,
		oldData: null,
		newData: {
			userCode: row.userCode,
			fullName: row.name,
			email: row.email,
			departmentId: row.departmentId,
			isActive: row.isActive,
			roleCodes: roleRows.map((role) => role.code),
		},
	});
	return row;
}

export async function updateUser(
	ctx: ViewerContext,
	input: UpdateUserInput,
): Promise<UserRow> {
	const before = await requireUserRow(ctx, input.id);
	const patch: Partial<typeof user.$inferInsert> = {};

	if (input.fullName !== undefined && input.fullName !== null) {
		patch.name = input.fullName.trim();
	}
	if (input.email !== undefined && input.email !== null) {
		const email = input.email.trim().toLowerCase();
		const [clash] = await ctx.db
			.select({ id: user.id })
			.from(user)
			.where(and(eq(user.email, email), ne(user.id, input.id)))
			.limit(1);
		if (clash) {
			throw new DomainError("CONFLICT", "That email is already in use.");
		}
		patch.email = email;
	}
	if (input.departmentId !== undefined) {
		// An account always carries a department: an explicit null (an attempt
		// to clear it) is refused with the same code, and an unknown department
		// fails validation. An omitted field keeps the current department.
		if (input.departmentId === null) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"departmentId cannot be cleared: every user has a department.",
			);
		}
		await requireDepartmentRow(ctx, input.departmentId);
		// Moving your own account into a department that carries grants is a
		// self-escalation unless a SUPER_ADMIN does it (2026-12 audit N10).
		if (
			input.departmentId !== before.departmentId &&
			ctx.viewer?.id === input.id &&
			!hasRole(ctx, "SUPER_ADMIN")
		) {
			const [grant] = await ctx.db
				.select({ id: departmentPermissions.id })
				.from(departmentPermissions)
				.where(eq(departmentPermissions.departmentId, input.departmentId))
				.limit(1);
			if (grant) {
				throw new DomainError(
					"FORBIDDEN",
					"You cannot move your own account into a department with granted permissions.",
				);
			}
		}
		patch.departmentId = input.departmentId;
	}
	if (input.isActive !== undefined && input.isActive !== null) {
		patch.isActive = input.isActive;
	}
	// Deactivating through updateUser must not strip the last SUPER_ADMIN.
	if (patch.isActive === false) {
		await assertNotRemovingLastSuperAdmin(ctx, input.id, null);
	}

	// Role guards run before any write, so a refused edit changes nothing.
	if (input.roleCodes !== undefined && input.roleCodes !== null) {
		assertMayGrantRoles(ctx, input.id, input.roleCodes);
		await assertNotRemovingLastSuperAdmin(ctx, input.id, input.roleCodes);
	}

	if (Object.keys(patch).length > 0) {
		await ctx.db.update(user).set(patch).where(eq(user.id, input.id));
	}

	let roleCodes: string[] | null = null;
	if (input.roleCodes !== undefined && input.roleCodes !== null) {
		const roleRows = await resolveRoleRows(ctx, input.roleCodes);
		await ctx.db.delete(userRoles).where(eq(userRoles.userId, input.id));
		await ctx.db.insert(userRoles).values(
			roleRows.map((role) => ({
				id: crypto.randomUUID(),
				userId: input.id,
				roleId: role.id,
			})),
		);
		roleCodes = roleRows.map((role) => role.code);
	}

	const after = await requireUserRow(ctx, input.id);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: input.roleCodes !== undefined && input.roleCodes !== null
			? SETTINGS_AUDIT_ACTIONS.USER_ROLE_ESCALATION
			: SETTINGS_AUDIT_ACTIONS.USER_UPDATE,
		resourceType: "user",
		resourceId: input.id,
		oldData: {
			fullName: before.name,
			email: before.email,
			departmentId: before.departmentId,
			isActive: before.isActive,
		},
		newData: {
			fullName: after.name,
			email: after.email,
			departmentId: after.departmentId,
			isActive: after.isActive,
			...(roleCodes ? { roleCodes } : {}),
		},
	});
	return after;
}

export async function resetUserPassword(
	ctx: ViewerContext,
	userId: string,
	newPassword: string,
	setUserPassword: SetUserPassword,
): Promise<boolean> {
	const target = await requireUserRow(ctx, userId);
	if (!newPassword) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"newPassword must not be empty.",
		);
	}
	await setUserPassword({ userId, newPassword });
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.USER_RESET_PASSWORD,
		resourceType: "user",
		resourceId: userId,
		oldData: { email: target.email },
		newData: { passwordReset: true },
	});
	return true;
}

/**
 * Audit event for a self-service credential change.
 *
 * The actor is the account that changed its own credentials — also the target
 * of the event. The payload carries addresses only: no password, token, or
 * hash is ever recorded.
 */
export async function recordCredentialChangeAudit(
	ctx: ViewerContext,
	input: {
		action: string;
		userId: string;
		oldData?: unknown;
		newData?: unknown;
	},
): Promise<void> {
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: input.action,
		resourceType: "user",
		resourceId: input.userId,
		userId: input.userId,
		...(input.oldData !== undefined ? { oldData: input.oldData } : {}),
		...(input.newData !== undefined ? { newData: input.newData } : {}),
	});
}

export async function deactivateUser(
	ctx: ViewerContext,
	userId: string,
): Promise<UserRow> {
	// No actor may deactivate themselves.
	if (ctx.viewer?.id === userId) {
		throw new DomainError(
			"FORBIDDEN",
			"You cannot deactivate your own account.",
		);
	}

	// The last SUPER_ADMIN must not be deactivated.
	const [target] = await ctx.db
		.select({ id: user.id, isActive: user.isActive })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!target) {
		throw new DomainError("NOT_FOUND", `User ${userId} was not found.`);
	}
	// Judged on the target (2026-12 audit N11): any actor — SUPER_ADMIN or
	// not — is refused when the target is the only remaining SUPER_ADMIN.
	if (target.isActive) {
		await assertNotRemovingLastSuperAdmin(ctx, userId, null);
	}

	const before = await requireUserRow(ctx, userId);
	const now = new Date();
	await ctx.db
		.update(user)
		.set({ isActive: false, deletedAt: now, updatedAt: now })
		.where(eq(user.id, userId));

	const after = await requireUserRow(ctx, userId);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.USER_DEACTIVATE,
		resourceType: "user",
		resourceId: userId,
		oldData: { isActive: before.isActive, deletedAt: before.deletedAt },
		newData: { isActive: after.isActive, deletedAt: after.deletedAt },
	});
	return after;
}

/* ------------------------------------------------------------------ */
/* Organization structure                                              */
/* ------------------------------------------------------------------ */

export async function createDepartment(
	ctx: ViewerContext,
	input: CreateDepartmentInput,
): Promise<DepartmentRow> {
	if (input.parentId) await requireDepartmentRow(ctx, input.parentId);
	if (input.managerId) await requireUserRow(ctx, input.managerId);

	const id = crypto.randomUUID();
	try {
		await ctx.db.insert(departments).values({
			id,
			code: input.code.trim(),
			name: input.name.trim(),
			departmentType: input.departmentType,
			parentId: input.parentId ?? null,
			managerId: input.managerId ?? null,
			autoForkingEnabled: input.autoForkingEnabled ?? true,
			isActive: true,
		});
	} catch (error) {
		if (isUniqueViolation(error)) {
			throw new DomainError(
				"CONFLICT",
				`A department with code ${input.code} already exists.`,
			);
		}
		throw error;
	}

	const [row] = await ctx.db
		.select()
		.from(departments)
		.where(eq(departments.id, id))
		.limit(1);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.DEPARTMENT_CREATE,
		resourceType: "department",
		resourceId: id,
		oldData: null,
		newData: {
			code: row.code,
			name: row.name,
			departmentType: row.departmentType,
			parentId: row.parentId,
			managerId: row.managerId,
			autoForkingEnabled: row.autoForkingEnabled,
			isActive: row.isActive,
		},
	});
	return row;
}

export async function updateDepartment(
	ctx: ViewerContext,
	input: UpdateDepartmentInput,
): Promise<DepartmentRow> {
	const before = await requireDepartmentRow(ctx, input.id);
	const patch: Partial<typeof departments.$inferInsert> = {};

	if (input.name !== undefined && input.name !== null) {
		patch.name = input.name.trim();
	}
	if (input.parentId !== undefined) {
		if (input.parentId) {
			if (input.parentId === input.id) {
				throw new DomainError(
					"VALIDATION_FAILED",
					"A department cannot be its own parent.",
				);
			}
			await requireDepartmentRow(ctx, input.parentId);
		}
		patch.parentId = input.parentId ?? null;
	}
	if (input.managerId !== undefined) {
		if (input.managerId) await requireUserRow(ctx, input.managerId);
		patch.managerId = input.managerId ?? null;
	}
	if (
		input.autoForkingEnabled !== undefined &&
		input.autoForkingEnabled !== null
	) {
		patch.autoForkingEnabled = input.autoForkingEnabled;
	}
	if (input.isActive !== undefined && input.isActive !== null) {
		patch.isActive = input.isActive;
	}

	if (Object.keys(patch).length > 0) {
		await ctx.db
			.update(departments)
			.set(patch)
			.where(eq(departments.id, input.id));
	}

	const [after] = await ctx.db
		.select()
		.from(departments)
		.where(eq(departments.id, input.id))
		.limit(1);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.DEPARTMENT_UPDATE,
		resourceType: "department",
		resourceId: input.id,
		oldData: {
			name: before.name,
			parentId: before.parentId,
			managerId: before.managerId,
			autoForkingEnabled: before.autoForkingEnabled,
			isActive: before.isActive,
		},
		newData: {
			name: after.name,
			parentId: after.parentId,
			managerId: after.managerId,
			autoForkingEnabled: after.autoForkingEnabled,
			isActive: after.isActive,
		},
	});
	return after;
}

/* ------------------------------------------------------------------ */
/* RBAC matrix                                                         */
/* ------------------------------------------------------------------ */

export async function listRolePermissionCodes(
	ctx: ViewerContext,
	roleId: string,
): Promise<string[]> {
	const rows = await ctx.db
		.select({ code: permissions.code })
		.from(rolePermissions)
		.innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
		.where(eq(rolePermissions.roleId, roleId));
	return rows.map((row) => row.code).sort();
}

export async function updateRolePermissions(
	ctx: ViewerContext,
	roleId: string,
	permissionCodes: readonly string[],
): Promise<RoleRow> {
	const [role] = await ctx.db
		.select()
		.from(roles)
		.where(eq(roles.id, roleId))
		.limit(1);
	if (!role) {
		throw new DomainError("NOT_FOUND", `Role ${roleId} was not found.`);
	}

	const unique = [...new Set(permissionCodes)];
	const permissionRows =
		unique.length === 0
			? []
			: await ctx.db
					.select()
					.from(permissions)
					.where(inArray(permissions.code, unique));
	if (permissionRows.length !== unique.length) {
		const known = new Set(permissionRows.map((row) => row.code));
		const unknown = unique.filter((code) => !known.has(code));
		throw new DomainError(
			"VALIDATION_FAILED",
			`Unknown permission code(s): ${unknown.join(", ")}.`,
		);
	}

	const before = await listRolePermissionCodes(ctx, roleId);
	await writeRolePermissions(ctx, role, permissionRows);

	const after = await listRolePermissionCodes(ctx, roleId);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.ROLE_PERMISSIONS_UPDATE,
		resourceType: "role",
		resourceId: roleId,
		oldData: { permissionCodes: before },
		newData: { permissionCodes: after },
	});
	return role;
}

/* ------------------------------------------------------------------ */
/* Department permission grants                                        */
/* ------------------------------------------------------------------ */

/** A department's granted codes, with the context the dialog shows. */
export interface DepartmentPermissionView {
	departmentId: string;
	/** The codes the department grants its members. */
	codes: string[];
	/** Active accounts whose department this is. */
	memberCount: number;
}

async function requireDepartmentForRbac(
	ctx: ViewerContext,
	departmentId: string,
): Promise<DepartmentRow> {
	const [row] = await ctx.db
		.select()
		.from(departments)
		.where(eq(departments.id, departmentId))
		.limit(1);
	if (!row) {
		throw new DomainError(
			"NOT_FOUND",
			`Department ${departmentId} was not found.`,
		);
	}
	return row;
}

async function departmentMemberCount(
	ctx: ViewerContext,
	departmentId: string,
): Promise<number> {
	const [row] = await ctx.db
		.select({ value: count() })
		.from(user)
		.where(and(eq(user.departmentId, departmentId), eq(user.isActive, true)));
	return row?.value ?? 0;
}

/** One department's granted codes. */
export async function listDepartmentPermissionCodes(
	ctx: ViewerContext,
	departmentId: string,
): Promise<string[]> {
	const rows = await ctx.db
		.select({ code: permissions.code })
		.from(departmentPermissions)
		.innerJoin(
			permissions,
			eq(permissions.id, departmentPermissions.permissionId),
		)
		.where(eq(departmentPermissions.departmentId, departmentId));
	return rows.map((row) => row.code).sort();
}

/** Read one department's set: its codes and the context the dialog shows. */
export async function listDepartmentPermissions(
	ctx: ViewerContext,
	departmentId: string,
): Promise<DepartmentPermissionView> {
	await requireDepartmentForRbac(ctx, departmentId);
	return {
		departmentId,
		codes: await listDepartmentPermissionCodes(ctx, departmentId),
		memberCount: await departmentMemberCount(ctx, departmentId),
	};
}

/** A department card in the RBAC Department grid. */
export interface RbacDepartmentRow {
	id: string;
	code: string;
	name: string;
	departmentType: string;
	memberCount: number;
	grantedCount: number;
}

/**
 * Every department and division with its active member count and granted
 * count, for the RBAC Department grid.
 */
export async function listRbacDepartments(
	ctx: ViewerContext,
	audience?: { departmentId?: string | null },
): Promise<RbacDepartmentRow[]> {
	const rows = await ctx.db
		.select()
		.from(departments)
		.where(
			audience?.departmentId
				? eq(departments.id, audience.departmentId)
				: undefined,
		)
		.orderBy(asc(departments.code));
	if (rows.length === 0) return [];

	const memberRows = await ctx.db
		.select({ departmentId: user.departmentId })
		.from(user)
		.where(eq(user.isActive, true));
	const grantRows = await ctx.db
		.select({ departmentId: departmentPermissions.departmentId })
		.from(departmentPermissions);

	const members = new Map<string, number>();
	for (const row of memberRows) {
		if (!row.departmentId) continue;
		members.set(row.departmentId, (members.get(row.departmentId) ?? 0) + 1);
	}
	const granted = new Map<string, number>();
	for (const row of grantRows) {
		granted.set(row.departmentId, (granted.get(row.departmentId) ?? 0) + 1);
	}

	return rows.map((row) => ({
		id: row.id,
		code: row.code,
		name: row.name,
		departmentType: row.departmentType,
		memberCount: members.get(row.id) ?? 0,
		grantedCount: granted.get(row.id) ?? 0,
	}));
}

/** A person card in the RBAC Personal grid. */
export interface RbacPersonRow {
	id: string;
	userCode: string;
	fullName: string;
	departmentId: string | null;
	roleCodes: string[];
	overrideCount: number;
}

/**
 * The paged, searchable person feed for the RBAC Personal grid: the same
 * directory filters as `listUsers`, plus each person's role codes and the
 * number of personal overrides they hold.
 */
export async function listRbacPeople(
	ctx: ViewerContext,
	input: {
		filter?: UserFilterInput | null;
		offset: number;
		limit: number;
		audience?: AudienceRestriction;
	},
): Promise<Page<RbacPersonRow>> {
	const { filter, offset, limit, audience } = input;
	const conditions = userDirectoryConditions(ctx, filter, audience);
	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const [{ value: totalCount }] = await ctx.db
		.select({ value: count() })
		.from(user)
		.where(where);

	const rows = await ctx.db
		.select({
			id: user.id,
			userCode: user.userCode,
			fullName: user.name,
			departmentId: user.departmentId,
		})
		.from(user)
		.where(where)
		.orderBy(asc(user.name), asc(user.userCode))
		.limit(limit)
		.offset(offset);

	if (rows.length === 0) return { nodes: [], totalCount };
	const ids = rows.map((row) => row.id);

	const roleRows = await ctx.db
		.select({ userId: userRoles.userId, code: roles.code })
		.from(userRoles)
		.innerJoin(roles, eq(roles.id, userRoles.roleId))
		.where(inArray(userRoles.userId, ids));
	const rolesByUser = new Map<string, string[]>();
	for (const row of roleRows) {
		const held = rolesByUser.get(row.userId) ?? [];
		held.push(row.code);
		rolesByUser.set(row.userId, held);
	}

	const overrideRows = await ctx.db
		.select({ userId: userPermissions.userId, value: count() })
		.from(userPermissions)
		.where(inArray(userPermissions.userId, ids))
		.groupBy(userPermissions.userId);
	const overrides = new Map(
		overrideRows.map((row) => [row.userId, row.value] as const),
	);

	return {
		nodes: rows.map((row) => ({
			id: row.id,
			userCode: row.userCode,
			fullName: row.fullName,
			departmentId: row.departmentId ?? null,
			roleCodes: (rolesByUser.get(row.id) ?? []).sort(),
			overrideCount: overrides.get(row.id) ?? 0,
		})),
		totalCount,
	};
}

/**
 * True when clearing this department's grants would leave the actor without
 * the permission that guards RBAC management — their roles and personal
 * overrides are the only sources left. Only the actor's own department can
 * lock them out.
 */async function departmentUpdateWouldLoseRbac(
	ctx: ViewerContext,
	departmentId: string,
	nextCodes: ReadonlySet<string>,
): Promise<boolean> {
	const viewer = requireViewer(ctx);
	if (viewer.departmentId !== departmentId) return false;

	const codes = new Set<string>(nextCodes);
	const heldRoles = await ctx.db
		.select({ roleId: userRoles.roleId })
		.from(userRoles)
		.where(eq(userRoles.userId, viewer.id));
	if (heldRoles.length > 0) {
		const roleRows = await ctx.db
			.select({ code: permissions.code })
			.from(rolePermissions)
			.innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
			.where(
				inArray(
					rolePermissions.roleId,
					heldRoles.map((row) => row.roleId),
				),
			);
		for (const row of roleRows) codes.add(row.code);
	}
	const overrides = await ctx.db
		.select({ code: permissions.code, effect: userPermissions.effect })
		.from(userPermissions)
		.innerJoin(permissions, eq(permissions.id, userPermissions.permissionId))
		.where(eq(userPermissions.userId, viewer.id));
	for (const override of overrides) {
		if (override.effect === "DENY") codes.delete(override.code);
		else codes.add(override.code);
	}
	return !codes.has(RBAC_MANAGE_PERMISSION);
}

/**
 * Replace a department's granted set. The whole set is written in one
 * declarative pass, so the dialog edits a working set and saves once.
 * Unknown codes and a self-lockout are refused; the change is audited.
 */
export async function updateDepartmentPermissions(
	ctx: ViewerContext,
	departmentId: string,
	permissionCodes: readonly string[],
): Promise<DepartmentPermissionView> {
	const department = await requireDepartmentForRbac(ctx, departmentId);
	const permissionRows = await resolvePermissionRows(ctx, permissionCodes);
	const nextCodes = new Set(permissionRows.map((row) => row.code));

	// Administrative codes (settings / audit-log modules) without a
	// department-scoped operation are refused (2026-12 audit N10): handing
	// `settings.rbac.manage` to a whole department would otherwise mint
	// administrators at department reach.
	const administrativeOutsideDepartment = [...nextCodes].filter(
		(code) =>
			(code.startsWith("settings.") || code.startsWith("auditlog.")) &&
			!permissionAllowsDepartmentScope(code),
	);
	if (administrativeOutsideDepartment.length > 0) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Permission code(s) cannot be granted to a department: ${administrativeOutsideDepartment.sort().join(", ")}.`,
		);
	}

	if (await departmentUpdateWouldLoseRbac(ctx, departmentId, nextCodes)) {
		throw new DomainError(
			"RULE_VIOLATION",
			"You cannot remove your own department's access to RBAC management.",
		);
	}

	const before = await listDepartmentPermissionCodes(ctx, departmentId);
	await ctx.db
		.delete(departmentPermissions)
		.where(eq(departmentPermissions.departmentId, departmentId));
	if (permissionRows.length > 0) {
		await ctx.db.insert(departmentPermissions).values(
			permissionRows.map((permission) => ({
				id: crypto.randomUUID(),
				departmentId,
				permissionId: permission.id,
			})),
		);
	}

	const after = await listDepartmentPermissionCodes(ctx, departmentId);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.DEPARTMENT_PERMISSIONS_UPDATE,
		resourceType: "department",
		resourceId: departmentId,
		oldData: { departmentCode: department.code, permissionCodes: before },
		newData: { departmentCode: department.code, permissionCodes: after },
	});
	return {
		departmentId,
		codes: after,
		memberCount: await departmentMemberCount(ctx, departmentId),
	};
}

/* ------------------------------------------------------------------ */
/* Custom roles and per-user permission overrides                      */
/* ------------------------------------------------------------------ */

const ROLE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{1,49}$/;

export interface CreateRoleInput {
	code: string;
	name: string;
	description?: string | null;
	dataScope: string;
	permissionCodes: readonly string[];
}

export interface UpdateRoleInput {
	name?: string | null;
	description?: string | null;
	dataScope?: string | null;
	permissionCodes?: readonly string[];
}

/** A role as the management surface reads it: its matrix, members, marker. */
export interface RoleDetailRow extends RoleRow {
	permissionCodes: string[];
	memberCount: number;
}

async function resolvePermissionRows(
	ctx: ViewerContext,
	codes: readonly string[],
): Promise<PermissionRow[]> {
	const unique = [...new Set(codes)];
	if (unique.length === 0) return [];
	const rows = await ctx.db
		.select()
		.from(permissions)
		.where(inArray(permissions.code, unique));
	if (rows.length !== unique.length) {
		const known = new Set(rows.map((row) => row.code));
		const unknown = unique.filter((code) => !known.has(code));
		throw new DomainError(
			"VALIDATION_FAILED",
			`Unknown permission code(s): ${unknown.join(", ")}.`,
		);
	}
	return rows;
}

function assertDataScope(dataScope: string): void {
	if (!(DATA_SCOPES as readonly string[]).includes(dataScope)) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Unknown data scope: ${dataScope}.`,
		);
	}
}

/**
 * True when writing `nextCodes` onto this role would leave the actor without
 * the permission that guards RBAC management — through any of their other
 * roles, their department's grants, or their own overrides. Recomputed from
 * the matrix, so a department grant or an override that independently grants
 * the code keeps them in.
 */
async function viewerWouldLoseRbac(
	ctx: ViewerContext,
	role: RoleRow,
	nextCodes: ReadonlySet<string>,
): Promise<boolean> {
	const viewer = requireViewer(ctx);
	const codes = new Set<string>(nextCodes);
	for (const [code, grant] of viewer.roleGrants ?? []) {
		if (code !== role.code) {
			for (const held of grant.codes) codes.add(held);
		}
	}
	for (const code of viewer.departmentGrants ?? []) codes.add(code);
	const overrides = await ctx.db
		.select({ code: permissions.code, effect: userPermissions.effect })
		.from(userPermissions)
		.innerJoin(permissions, eq(permissions.id, userPermissions.permissionId))
		.where(eq(userPermissions.userId, viewer.id));
	for (const override of overrides) {
		if (override.effect === "DENY") codes.delete(override.code);
		else codes.add(override.code);
	}
	return !codes.has(RBAC_MANAGE_PERMISSION);
}

/**
 * Replace a role's permission rows, replacing whatever it held.
 *
 * A self-lockout guard runs first: an administrator who holds this role may
 * not strip it of the permission that guards RBAC management, or they would
 * lock themselves out of the surface that undoes the change.
 */
async function writeRolePermissions(
	ctx: ViewerContext,
	role: RoleRow,
	permissionRows: readonly PermissionRow[],
): Promise<void> {
	const nextCodes = new Set(permissionRows.map((row) => row.code));
	const viewer = requireViewer(ctx);
	if (
		!nextCodes.has(RBAC_MANAGE_PERMISSION) &&
		viewer.roleGrants?.get(role.code) !== undefined &&
		(await viewerWouldLoseRbac(ctx, role, nextCodes))
	) {
		throw new DomainError(
			"RULE_VIOLATION",
			"You cannot remove your own access to RBAC management.",
		);
	}

	await ctx.db
		.delete(rolePermissions)
		.where(eq(rolePermissions.roleId, role.id));
	if (permissionRows.length > 0) {
		await ctx.db.insert(rolePermissions).values(
			permissionRows.map((permission) => ({
				id: crypto.randomUUID(),
				roleId: role.id,
				permissionId: permission.id,
			})),
		);
	}
}

/** Every role with its matrix and member count, for the management surface. */
export async function listRoleDetails(
	ctx: ViewerContext,
): Promise<RoleDetailRow[]> {
	const roleRows = await ctx.db.select().from(roles).orderBy(asc(roles.code));
	if (roleRows.length === 0) return [];
	const roleIds = roleRows.map((row) => row.id);
	const permissionRows = await ctx.db
		.select({ roleId: rolePermissions.roleId, code: permissions.code })
		.from(rolePermissions)
		.innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
		.where(inArray(rolePermissions.roleId, roleIds));
	const memberRows = await ctx.db
		.select({ roleId: userRoles.roleId })
		.from(userRoles)
		.where(inArray(userRoles.roleId, roleIds));
	const codesByRole = new Map<string, string[]>();
	for (const row of permissionRows) {
		const existing = codesByRole.get(row.roleId) ?? [];
		existing.push(row.code);
		codesByRole.set(row.roleId, existing);
	}
	const membersByRole = new Map<string, number>();
	for (const row of memberRows) {
		membersByRole.set(row.roleId, (membersByRole.get(row.roleId) ?? 0) + 1);
	}
	return roleRows.map((role) => ({
		...role,
		permissionCodes: (codesByRole.get(role.id) ?? []).sort(),
		memberCount: membersByRole.get(role.id) ?? 0,
	}));
}

/** Create a custom role beside the five system roles. */
export async function createRole(
	ctx: ViewerContext,
	input: CreateRoleInput,
): Promise<RoleDetailRow> {
	const code = input.code.trim();
	if (!ROLE_CODE_PATTERN.test(code)) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"A role code must start with a letter and hold only upper-case letters, digits, and underscores.",
		);
	}
	assertDataScope(input.dataScope);
	const permissionRows = await resolvePermissionRows(ctx, input.permissionCodes);
	const [existing] = await ctx.db
		.select({ id: roles.id })
		.from(roles)
		.where(eq(roles.code, code))
		.limit(1);
	if (existing) {
		throw new DomainError("CONFLICT", `Role ${code} already exists.`);
	}

	const now = new Date();
	const row = {
		id: crypto.randomUUID(),
		code,
		name: input.name.trim(),
		description: input.description?.trim() ?? null,
		isSystem: false,
		dataScope: input.dataScope,
		createdAt: now,
		updatedAt: now,
	};
	await ctx.db.insert(roles).values(row);
	await writeRolePermissions(ctx, row, permissionRows);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.ROLE_CREATE,
		resourceType: "role",
		resourceId: row.id,
		oldData: null,
		newData: {
			code,
			name: row.name,
			dataScope: input.dataScope,
			permissionCodes: permissionRows.map((permission) => permission.code),
		},
	});
	const created = (await listRoleDetails(ctx)).find((role) => role.id === row.id);
	if (!created) {
		throw new DomainError("NOT_FOUND", `Role ${row.id} was not found.`);
	}
	return created;
}

/**
 * Update a custom role. System roles are fixed — their names, scopes, and
 * existence are the documented contract — so only their permission matrix
 * moves, through `updateRolePermissions`.
 */
export async function updateRole(
	ctx: ViewerContext,
	roleId: string,
	input: UpdateRoleInput,
): Promise<RoleDetailRow> {
	const [role] = await ctx.db
		.select()
		.from(roles)
		.where(eq(roles.id, roleId))
		.limit(1);
	if (!role) {
		throw new DomainError("NOT_FOUND", `Role ${roleId} was not found.`);
	}
	if (role.isSystem) {
		throw new DomainError(
			"RULE_VIOLATION",
			"The system roles are fixed; only their permission matrix can change.",
		);
	}

	const next = {
		name: input.name?.trim() ?? role.name,
		description:
			input.description === undefined
				? role.description
				: (input.description?.trim() ?? null),
		dataScope: input.dataScope ?? role.dataScope ?? "PERSONAL",
	};
	if (input.dataScope !== undefined && input.dataScope !== null) {
		assertDataScope(input.dataScope);
	}

	const permissionRows =
		input.permissionCodes === undefined
			? undefined
			: await resolvePermissionRows(ctx, input.permissionCodes);
	if (permissionRows) await writeRolePermissions(ctx, role, permissionRows);

	await ctx.db
		.update(roles)
		.set({ name: next.name, description: next.description, dataScope: next.dataScope })
		.where(eq(roles.id, roleId));

	const after = await listRolePermissionCodes(ctx, roleId);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.ROLE_UPDATE,
		resourceType: "role",
		resourceId: roleId,
		oldData: {
			name: role.name,
			description: role.description,
			dataScope: role.dataScope,
			permissionCodes: after,
		},
		newData: {
			name: next.name,
			description: next.description,
			dataScope: next.dataScope,
			permissionCodes: after,
		},
	});
	const updated = (await listRoleDetails(ctx)).find((row) => row.id === roleId);
	if (!updated) {
		throw new DomainError("NOT_FOUND", `Role ${roleId} was not found.`);
	}
	return updated;
}

/**
 * Delete a custom role. A system role never deletes, and neither does a role
 * that is some user's only role — the account would be left role-less.
 */
export async function deleteRole(
	ctx: ViewerContext,
	roleId: string,
): Promise<void> {
	const [role] = await ctx.db
		.select()
		.from(roles)
		.where(eq(roles.id, roleId))
		.limit(1);
	if (!role) {
		throw new DomainError("NOT_FOUND", `Role ${roleId} was not found.`);
	}
	if (role.isSystem) {
		throw new DomainError(
			"RULE_VIOLATION",
			"The system roles cannot be deleted.",
		);
	}
	const holders = await ctx.db
		.select({ userId: userRoles.userId })
		.from(userRoles)
		.where(eq(userRoles.roleId, roleId));
	if (holders.length > 0) {
		throw new DomainError(
			"RULE_VIOLATION",
			"The role still has members; remove them from the role first.",
		);
	}

	const before = await listRolePermissionCodes(ctx, roleId);
	await ctx.db.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
	await ctx.db.delete(roles).where(eq(roles.id, roleId));
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.ROLE_DELETE,
		resourceType: "role",
		resourceId: roleId,
		oldData: { code: role.code, permissionCodes: before },
		newData: null,
	});
}

/* ------------------------------------------------------------------ */
/* Per-user permission overrides                                       */
/* ------------------------------------------------------------------ */

export interface UserPermissionView {
	userId: string;
	roleCodes: string[];
	/** Codes the roles grant. */
	roleGrants: string[];
	/** Codes the user's department grants. */
	departmentGrants: string[];
	/** Codes granted to this user alone. */
	grants: string[];
	/** Codes denied to this user alone — a deny beats every role grant. */
	denies: string[];
	/** What the server enforces for this user. */
	effective: string[];
}

/** Read one user's permissions: role grants, department grants, overrides. */
export async function listUserPermissions(
	ctx: ViewerContext,
	userId: string,
): Promise<UserPermissionView> {
	const [userRow] = await ctx.db
		.select({ id: user.id, departmentId: user.departmentId })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!userRow) {
		throw new DomainError("NOT_FOUND", `User ${userId} was not found.`);
	}

	const roleRows = await ctx.db
		.select({ code: roles.code })
		.from(userRoles)
		.innerJoin(roles, eq(roles.id, userRoles.roleId))
		.where(eq(userRoles.userId, userId));

	const roleCodes = roleRows.map((row) => row.code);
	const roleGrants = new Set<string>();
	if (roleRows.length > 0) {
		const heldIds = await ctx.db
			.select({ id: roles.id })
			.from(userRoles)
			.innerJoin(roles, eq(roles.id, userRoles.roleId))
			.where(eq(userRoles.userId, userId));
		const grantRows = await ctx.db
			.select({ code: permissions.code })
			.from(rolePermissions)
			.innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
			.where(
				inArray(
					rolePermissions.roleId,
					heldIds.map((row) => row.id),
				),
			);
		for (const row of grantRows) roleGrants.add(row.code);
	}

	const overrideRows = await ctx.db
		.select({ code: permissions.code, effect: userPermissions.effect })
		.from(userPermissions)
		.innerJoin(permissions, eq(permissions.id, userPermissions.permissionId))
		.where(eq(userPermissions.userId, userId));
	const grants: string[] = [];
	const denies: string[] = [];
	for (const row of overrideRows) {
		if (row.effect === "DENY") denies.push(row.code);
		else grants.push(row.code);
	}

	// The department layer sits between the role grants and the overrides,
	// exactly as `loadViewer` resolves it.
	const departmentGrants = new Set<string>();
	if (userRow.departmentId) {
		const departmentRows = await ctx.db
			.select({ code: permissions.code })
			.from(departmentPermissions)
			.innerJoin(
				permissions,
				eq(permissions.id, departmentPermissions.permissionId),
			)
			.where(eq(departmentPermissions.departmentId, userRow.departmentId));
		for (const row of departmentRows) departmentGrants.add(row.code);
	}

	const effective = new Set(roleGrants);
	for (const code of departmentGrants) effective.add(code);
	for (const code of grants) effective.add(code);
	for (const code of denies) effective.delete(code);

	return {
		userId,
		roleCodes,
		roleGrants: [...roleGrants].sort(),
		departmentGrants: [...departmentGrants].sort(),
		grants: grants.sort(),
		denies: denies.sort(),
		effective: [...effective].sort(),
	};
}

/**
 * Replace one user's per-user overrides with the given grants and denies.
 *
 * The whole set is written in one declarative pass, so the surface edits a
 * working set and saves once. Unknown codes, and a deny that would strip the
 * administrator's own RBAC access, are refused. An optional `roleCodes` list
 * writes the person's roles in the same save — omitted leaves them as they
 * are, and an empty list is refused because every account keeps a role.
 */
export async function updateUserPermissions(
	ctx: ViewerContext,
	userId: string,
	input: {
		grants: readonly string[];
		denies: readonly string[];
		roleCodes?: readonly string[] | null;
	},
): Promise<UserPermissionView> {
	const [userRow] = await ctx.db
		.select({ id: user.id })
		.from(user)
		.where(eq(user.id, userId))
		.limit(1);
	if (!userRow) {
		throw new DomainError("NOT_FOUND", `User ${userId} was not found.`);
	}

	// Validate everything before the first write, so a refused save leaves the
	// stored roles and overrides untouched.
	const grantRows = await resolvePermissionRows(ctx, input.grants);
	const denyRows = await resolvePermissionRows(ctx, input.denies);
	let roleRows: RoleRow[] | null = null;
	if (input.roleCodes !== undefined && input.roleCodes !== null) {
		if (input.roleCodes.length === 0) {
			throw new DomainError(
				"RULE_VIOLATION",
				"Every account keeps at least one role.",
			);
		}
		assertMayGrantRoles(ctx, userId, input.roleCodes);
		await assertNotRemovingLastSuperAdmin(ctx, userId, input.roleCodes);
		roleRows = await resolveRoleRows(ctx, input.roleCodes);
	}
	const viewer = requireViewer(ctx);
	if (viewer.id === userId && input.denies.includes(RBAC_MANAGE_PERMISSION)) {
		throw new DomainError(
			"RULE_VIOLATION",
			"You cannot deny your own account access to RBAC management.",
		);
	}

	const before = await listUserPermissions(ctx, userId);
	await ctx.db.delete(userPermissions).where(eq(userPermissions.userId, userId));
	const rows = [
		...grantRows.map((permission) => ({
			id: crypto.randomUUID(),
			userId,
			permissionId: permission.id,
			effect: "GRANT" as const,
			setBy: viewer.id,
		})),
		...denyRows.map((permission) => ({
			id: crypto.randomUUID(),
			userId,
			permissionId: permission.id,
			effect: "DENY" as const,
			setBy: viewer.id,
		})),
	];
	if (rows.length > 0) await ctx.db.insert(userPermissions).values(rows);

	if (roleRows) {
		await ctx.db.delete(userRoles).where(eq(userRoles.userId, userId));
		if (roleRows.length > 0) {
			await ctx.db.insert(userRoles).values(
				roleRows.map((role) => ({
					id: crypto.randomUUID(),
					userId,
					roleId: role.id,
				})),
			);
		}
	}

	const after = await listUserPermissions(ctx, userId);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.USER_PERMISSIONS_UPDATE,
		resourceType: "user",
		resourceId: userId,
		oldData: {
			roleCodes: before.roleCodes,
			grants: before.grants,
			denies: before.denies,
		},
		newData: {
			roleCodes: after.roleCodes,
			grants: [...input.grants].sort(),
			denies: [...input.denies].sort(),
		},
	});
	return after;
}

/* ------------------------------------------------------------------ */
/* System audit trail                                                  */
/* ------------------------------------------------------------------ */

export async function listSystemAuditLogs(
	ctx: ViewerContext,
	input: {
		filter?: AuditTrailFilter | null;
		offset: number;
		limit: number;
		audience?: AudienceRestriction;
	},
): Promise<Page<SystemAuditLogRow>> {
	const conditions = buildAuditConditions(input.filter);
	// The caller's data scope bounds the trail (2026-12 audit N10): a
	// personal-scope caller sees only their own events, a department-scope
	// caller only their department members' events.
	if (input.audience?.userId) {
		conditions.push(eq(systemAuditLogs.userId, input.audience.userId));
	}
	if (input.audience?.departmentId) {
		const members = ctx.db
			.select({ id: user.id })
			.from(user)
			.where(eq(user.departmentId, input.audience.departmentId));
		conditions.push(inArray(systemAuditLogs.userId, members));
	}
	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const [{ value: totalCount }] = await ctx.db
		.select({ value: count() })
		.from(systemAuditLogs)
		.where(where);

	const nodes = await ctx.db
		.select()
		.from(systemAuditLogs)
		.where(where)
		.orderBy(desc(systemAuditLogs.createdAt))
		.limit(input.limit)
		.offset(input.offset);

	return { nodes, totalCount };
}

/* ------------------------------------------------------------------ */
/* Application settings                                                */
/* ------------------------------------------------------------------ */

export async function listAppSettings(
	ctx: ViewerContext,
	moduleCode?: string | null,
): Promise<AppSettingRow[]> {
	if (moduleCode) {
		if (!isModuleCode(moduleCode)) {
			throw new DomainError(
				"VALIDATION_FAILED",
				`Unknown module code: ${moduleCode}.`,
			);
		}
		return ctx.db
			.select()
			.from(appSettings)
			.where(eq(appSettings.moduleCode, moduleCode))
			.orderBy(asc(appSettings.key));
	}
	return ctx.db
		.select()
		.from(appSettings)
		.orderBy(asc(appSettings.moduleCode), asc(appSettings.key));
}

export async function updateAppSetting(
	ctx: ViewerContext,
	input: UpdateAppSettingInput,
): Promise<AppSettingRow> {
	if (!isModuleCode(input.moduleCode)) {
		throw new DomainError(
			"VALIDATION_FAILED",
			`Unknown module code: ${input.moduleCode}.`,
		);
	}
	if (!input.key.trim()) {
		throw new DomainError("VALIDATION_FAILED", "key must not be empty.");
	}

	const [existing] = await ctx.db
		.select()
		.from(appSettings)
		.where(
			and(
				eq(appSettings.moduleCode, input.moduleCode),
				eq(appSettings.key, input.key),
			),
		)
		.limit(1);

	if (existing) {
		const isSecret =
			input.isSecret === undefined || input.isSecret === null
				? existing.isSecret
				: input.isSecret;
		await ctx.db
			.update(appSettings)
			.set({
				value:
					input.value === undefined
						? existing.value
						: toStoredValue(input.value),
				isSecret,
				updatedAt: new Date(),
			})
			.where(eq(appSettings.id, existing.id));
	} else {
		await ctx.db.insert(appSettings).values({
			id: crypto.randomUUID(),
			moduleCode: input.moduleCode,
			key: input.key,
			value: toStoredValue(input.value),
			isSecret: input.isSecret ?? false,
		});
	}

	const [after] = await ctx.db
		.select()
		.from(appSettings)
		.where(
			and(
				eq(appSettings.moduleCode, input.moduleCode),
				eq(appSettings.key, input.key),
			),
		)
		.limit(1);

	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.APP_SETTING_UPDATE,
		resourceType: "app_setting",
		resourceId: after.id,
		oldData: existing ? auditSettingData(existing) : null,
		newData: auditSettingData(after),
	});
	return after;
}

/* ------------------------------------------------------------------ */
/* Telegram webhook configuration                                      */
/* ------------------------------------------------------------------ */
/* Inbound Telegram bot configuration                                  */
/* ------------------------------------------------------------------ */

/**
 * The settings-editor view of the bot configuration.
 *
 * Secrets are returned masked here — the editor is the only surface that can
 * *write* them, and nothing else may read them back. `__hasSecret` flags tell
 * the form whether a value exists without revealing it.
 */
export interface TelegramBotSettingsView {
	isEnabled: boolean;
	botToken: string | null;
	botTokenSet: boolean;
	aiBaseUrl: string | null;
	aiApiKey: string | null;
	aiApiKeySet: boolean;
	aiDefaultModel: string | null;
	pushAlertsEnabled: boolean;
	/** The AI chat bot's own token (masked) and its enable switch. */
	aiBotToken: string | null;
	aiBotTokenSet: boolean;
	aiBotEnabled: boolean;
}

async function botSettingsRow(ctx: ViewerContext) {
	const [existing] = await ctx.db.select().from(telegramBotSettings).limit(1);
	if (existing) return existing;

	const id = crypto.randomUUID();
	await ctx.db.insert(telegramBotSettings).values({ id });
	const [created] = await ctx.db
		.select()
		.from(telegramBotSettings)
		.where(eq(telegramBotSettings.id, id))
		.limit(1);
	return created;
}

export async function getTelegramBotSettings(
	ctx: ViewerContext,
): Promise<TelegramBotSettingsView> {
	const row = await botSettingsRow(ctx);
	const [botToken, aiApiKey, aiBotToken] = await Promise.all([
		decryptMaybe(ctx, row.botToken, "botToken", row.id),
		decryptMaybe(ctx, row.aiApiKey, "aiApiKey", row.id),
		decryptMaybe(ctx, row.aiBotToken, "aiBotToken", row.id),
	]);
	return {
		isEnabled: row.isEnabled,
		botToken: maskSecret(botToken),
		botTokenSet: Boolean(botToken),
		aiBaseUrl: row.aiBaseUrl,
		aiApiKey: maskSecret(aiApiKey),
		aiApiKeySet: Boolean(aiApiKey),
		aiDefaultModel: row.aiDefaultModel,
		pushAlertsEnabled: row.pushAlertsEnabled,
		aiBotToken: maskSecret(aiBotToken),
		aiBotTokenSet: Boolean(aiBotToken),
		aiBotEnabled: row.aiBotEnabled,
	};
}

export interface SaveTelegramBotSettingsInput {
	isEnabled?: boolean | null;
	botToken?: string | null;
	clearBotToken?: boolean | null;
	aiBaseUrl?: string | null;
	aiApiKey?: string | null;
	clearAiApiKey?: boolean | null;
	aiDefaultModel?: string | null;
	pushAlertsEnabled?: boolean | null;
	aiBotToken?: string | null;
	clearAiBotToken?: boolean | null;
	aiBotEnabled?: boolean | null;
}

/**
 * Save the website-level bot configuration.
 *
 * The audit record carries only presence flags, never secret values — the
 * settings audit trail already refuses to leak them.
 */
export async function saveTelegramBotSettings(
	ctx: ViewerContext,
	input: SaveTelegramBotSettingsInput,
): Promise<TelegramBotSettingsView> {
	const before = await botSettingsRow(ctx);
	const patch: Partial<typeof telegramBotSettings.$inferInsert> = {};

	if (input.isEnabled !== undefined && input.isEnabled !== null) {
		patch.isEnabled = input.isEnabled;
	}
	if (input.clearBotToken) patch.botToken = null;
	else if (input.botToken !== undefined && input.botToken !== null) {
		const trimmed = input.botToken.trim();
		patch.botToken = trimmed === "" ? null : encryptMaybe(ctx, trimmed);
	}
	if (input.clearAiApiKey) patch.aiApiKey = null;
	else if (input.aiApiKey !== undefined && input.aiApiKey !== null) {
		const trimmed = input.aiApiKey.trim();
		patch.aiApiKey = trimmed === "" ? null : encryptMaybe(ctx, trimmed);
	}
	if (input.aiBaseUrl !== undefined) {
		patch.aiBaseUrl = input.aiBaseUrl?.trim() || null;
	}
	if (input.aiDefaultModel !== undefined) {
		patch.aiDefaultModel = input.aiDefaultModel?.trim() || null;
	}
	if (
		input.pushAlertsEnabled !== undefined &&
		input.pushAlertsEnabled !== null
	) {
		patch.pushAlertsEnabled = input.pushAlertsEnabled;
	}
	// The AI chat bot's own token and switch: the same write-only-secret
	// discipline as the menu bot's token — an omitted field changes nothing.
	if (input.clearAiBotToken) patch.aiBotToken = null;
	else if (input.aiBotToken !== undefined && input.aiBotToken !== null) {
		const trimmed = input.aiBotToken.trim();
		patch.aiBotToken =
			trimmed === "" ? null : encryptMaybe(ctx, trimmed);
	}
	if (input.aiBotEnabled !== undefined && input.aiBotEnabled !== null) {
		patch.aiBotEnabled = input.aiBotEnabled;
	}

	if (Object.keys(patch).length > 0) {
		await ctx.db
			.update(telegramBotSettings)
			.set({ ...patch, updatedAt: new Date() })
			.where(eq(telegramBotSettings.id, before.id));
	}

	const after = await botSettingsRow(ctx);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.TELEGRAM_BOT_SETTINGS_UPDATE,
		resourceType: "telegram_bot_settings",
		resourceId: after.id,
		oldData: {
			isEnabled: before.isEnabled,
			botTokenSet: Boolean(before.botToken),
			aiBaseUrl: before.aiBaseUrl,
			aiApiKeySet: Boolean(before.aiApiKey),
			aiDefaultModel: before.aiDefaultModel,
			pushAlertsEnabled: before.pushAlertsEnabled,
			aiBotTokenSet: Boolean(before.aiBotToken),
			aiBotEnabled: before.aiBotEnabled,
		},
		newData: {
			isEnabled: after.isEnabled,
			botTokenSet: Boolean(after.botToken),
			aiBaseUrl: after.aiBaseUrl,
			aiApiKeySet: Boolean(after.aiApiKey),
			aiDefaultModel: after.aiDefaultModel,
			pushAlertsEnabled: after.pushAlertsEnabled,
			aiBotTokenSet: Boolean(after.aiBotToken),
			aiBotEnabled: after.aiBotEnabled,
		},
	});

	const [botToken, aiApiKey, aiBotToken] = await Promise.all([
		decryptMaybe(ctx, after.botToken, "botToken", after.id),
		decryptMaybe(ctx, after.aiApiKey, "aiApiKey", after.id),
		decryptMaybe(ctx, after.aiBotToken, "aiBotToken", after.id),
	]);
	return {
		isEnabled: after.isEnabled,
		botToken: maskSecret(botToken),
		botTokenSet: Boolean(botToken),
		aiBaseUrl: after.aiBaseUrl,
		aiApiKey: maskSecret(aiApiKey),
		aiApiKeySet: Boolean(aiApiKey),
		aiDefaultModel: after.aiDefaultModel,
		pushAlertsEnabled: after.pushAlertsEnabled,
		aiBotToken: maskSecret(aiBotToken),
		aiBotTokenSet: Boolean(aiBotToken),
		aiBotEnabled: after.aiBotEnabled,
	};
}

/**
 * Issue a link code for the *signed-in* viewer.
 *
 * The code is returned once, in plaintext, and stored only as a hash — the
 * same discipline as credentials. Expiry comes from configuration, so the
 * TTL is an env/operational decision, not a code constant.
 */
export async function issueTelegramLinkCode(ctx: ViewerContext): Promise<{
	code: string;
	expiresAt: Date;
}> {
	const viewer = requireViewer(ctx);
	const { generateLinkCode, hashLinkCode, linkCodeExpiry } = await import(
		"../telegram/settings"
	);
	const code = generateLinkCode();
	const expiresAt = linkCodeExpiry(ctx.config);
	await ctx.db.insert(telegramLinkCodes).values({
		codeHash: await hashLinkCode(code),
		userId: viewer.id,
		expiresAt,
	});
	return { code, expiresAt };
}

/** The website's linked-account list, with the MES identity beside each row. */
export async function listTelegramLinks(ctx: ViewerContext) {
	return ctx.db
		.select({
			id: telegramLinks.id,
			telegramUserId: telegramLinks.telegramUserId,
			telegramChatId: telegramLinks.telegramChatId,
			telegramUsername: telegramLinks.telegramUsername,
			isActive: telegramLinks.isActive,
			lastSeenAt: telegramLinks.lastSeenAt,
			createdAt: telegramLinks.createdAt,
			userId: telegramLinks.userId,
			userCode: user.userCode,
			fullName: user.name,
		})
		.from(telegramLinks)
		.innerJoin(user, eq(user.id, telegramLinks.userId))
		.orderBy(desc(telegramLinks.createdAt));
}

/** Revoke a link, recording the act on the settings audit trail. */
export async function revokeTelegramLinkById(
	ctx: ViewerContext,
	linkId: string,
): Promise<boolean> {
	const [row] = await ctx.db
		.select()
		.from(telegramLinks)
		.where(eq(telegramLinks.id, linkId))
		.limit(1);
	if (!row?.isActive) return false;

	const { revokeLink } = await import("../telegram/settings");
	await revokeLink(ctx.db, linkId);
	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.TELEGRAM_BOT_LINK_REVOKE,
		resourceType: "telegram_link",
		resourceId: linkId,
		newData: { userId: row.userId, isActive: false },
	});
	return true;
}

/* ------------------------------------------------------------------ */

export async function getTelegramWebhookConfig(ctx: ViewerContext) {
	const [existing] = await ctx.db.select().from(telegramWebhookConfig).limit(1);
	if (existing) return existing;

	const id = crypto.randomUUID();
	await ctx.db.insert(telegramWebhookConfig).values({
		id,
		botToken: null,
		alertGroupChatId: null,
		webhookUrl: null,
		isEnabled: false,
	});
	const [created] = await ctx.db
		.select()
		.from(telegramWebhookConfig)
		.where(eq(telegramWebhookConfig.id, id))
		.limit(1);
	return created;
}

export async function updateTelegramWebhookConfig(
	ctx: ViewerContext,
	input: UpdateTelegramWebhookConfigInput,
) {
	const before = await getTelegramWebhookConfig(ctx);
	const patch: Partial<typeof telegramWebhookConfig.$inferInsert> = {};
	if (input.botToken !== undefined) {
		// Same fail-closed encryption as the bot settings (N22): the legacy
		// webhook row must not keep a plaintext token.
		const trimmed = input.botToken?.trim() ?? "";
		patch.botToken = trimmed === "" ? null : encryptMaybe(ctx, trimmed);
	}
	if (input.alertGroupChatId !== undefined) {
		patch.alertGroupChatId = input.alertGroupChatId;
	}
	if (input.webhookUrl !== undefined) {
		// The destination is fetched server-side (2026-12 audit N14): refuse
		// anything that is not a public HTTPS URL, before it is stored. An
		// empty value clears the destination.
		patch.webhookUrl =
			input.webhookUrl === null || input.webhookUrl === ""
				? input.webhookUrl
				: await assertSafeNotificationWebhookUrl(
						input.webhookUrl,
						ctx.config.env === "production" ? "strict" : "literal",
					);
	}
	if (input.isEnabled !== undefined && input.isEnabled !== null) {
		patch.isEnabled = input.isEnabled;
	}

	if (Object.keys(patch).length > 0) {
		await ctx.db
			.update(telegramWebhookConfig)
			.set({ ...patch, updatedAt: new Date() })
			.where(eq(telegramWebhookConfig.id, before.id));
	}

	const [after] = await ctx.db
		.select()
		.from(telegramWebhookConfig)
		.where(eq(telegramWebhookConfig.id, before.id))
		.limit(1);

	await recordAuditEvent(ctx, {
		moduleCode: "settings",
		action: SETTINGS_AUDIT_ACTIONS.TELEGRAM_WEBHOOK_UPDATE,
		resourceType: "telegram_webhook_config",
		resourceId: before.id,
		oldData: {
			alertGroupChatId: before.alertGroupChatId,
			webhookUrl: before.webhookUrl,
			isEnabled: before.isEnabled,
		},
		newData: {
			alertGroupChatId: after.alertGroupChatId,
			webhookUrl: after.webhookUrl,
			isEnabled: after.isEnabled,
		},
	});
	return after;
}

/* ------------------------------------------------------------------ */
/* Notification log                                                    */
/* ------------------------------------------------------------------ */

export async function listNotifications(
	ctx: ViewerContext,
	input: {
		filter?: NotificationFilterInput | null;
		offset: number;
		limit: number;
	},
): Promise<Page<NotificationRow>> {
	const conditions = [];
	const { filter } = input;
	if (filter?.status) conditions.push(eq(notifications.status, filter.status));
	if (filter?.channel) {
		conditions.push(eq(notifications.channel, filter.channel));
	}
	if (filter?.relatedType) {
		conditions.push(eq(notifications.relatedType, filter.relatedType));
	}
	if (filter?.relatedId) {
		conditions.push(eq(notifications.relatedId, filter.relatedId));
	}
	const where = conditions.length > 0 ? and(...conditions) : undefined;

	const [{ value: totalCount }] = await ctx.db
		.select({ value: count() })
		.from(notifications)
		.where(where);

	const nodes = await ctx.db
		.select()
		.from(notifications)
		.where(where)
		.orderBy(desc(notifications.createdAt))
		.limit(input.limit)
		.offset(input.offset);

	return { nodes, totalCount };
}

/* ------------------------------------------------------------------ */
/* Telegram bot settings encryption                                   */
/* ------------------------------------------------------------------ */

/** Resolve the Telegram encryption key from configuration, or null. */
function telegramKey(ctx: ViewerContext): Uint8Array | null {
	const raw = ctx.config.telegramEncryptionKey;
	if (!raw) return null;
	const { decodeTelegramEncryptionKey } = require("../telegram/encryption");
	try {
		return decodeTelegramEncryptionKey(raw);
	} catch {
		return null;
	}
}

/**
 * Encrypt a secret for storage. Fail-closed (2026-12 audit N22): without a
 * configured encryption key the write is refused rather than storing the
 * secret in plaintext.
 */
function encryptMaybe(
	ctx: ViewerContext,
	value: string | null,
): string | null {
	if (value === null || value === "") return null;
	const key = telegramKey(ctx);
	if (!key) {
		requireTelegramEncryptionKey(ctx.config);
		return null;
	}
	const { encryptSecret } = require("../telegram/encryption");
	return encryptSecret(value, key);
}

/** Decrypt a stored secret, migrating plaintext to ciphertext on first read. */
async function decryptMaybe(
	ctx: ViewerContext,
	value: string | null,
	field: string,
	rowId: string,
): Promise<string | null> {
	if (value === null || value === "") return null;

	const { decryptSecret, encryptSecret, isCiphertext } = require("../telegram/encryption");

	const key = telegramKey(ctx);
	if (!key) {
		// Without a key a ciphertext value cannot be read back; report it as
		// unset instead of leaking the ciphertext as if it were the secret.
		// Legacy plaintext (written before the fail-closed write) is returned
		// so operators can still rotate it — saving requires the key now.
		return isCiphertext(value) ? null : value;
	}

	if (isCiphertext(value)) {
		return decryptSecret(value, key);
	}

	// Plaintext found: migrate to ciphertext on first read.
	try {
		const ciphertext = encryptSecret(value, key);
		await ctx.db
			.update(telegramBotSettings)
			.set({ [field]: ciphertext })
			.where(eq(telegramBotSettings.id, rowId));
		return value;
	} catch {
		return value;
	}
}

/** Fail when secrets are stored but no encryption key exists. */
export function requireTelegramEncryptionKey(
	config: { telegramEncryptionKey: string | null },
): void {
	if (!config.telegramEncryptionKey) {
		throw new ConfigurationError(
			"Telegram bot settings contain secrets but TELEGRAM_ENCRYPTION_KEY is not configured.",
			["TELEGRAM_ENCRYPTION_KEY"],
		);
	}
}
