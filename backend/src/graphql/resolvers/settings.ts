/**
 * Settings & IAM resolvers (`API_CONTACT_SPECIFICATION.md` §6.4).
 *
 * Thin: authorize the operation, delegate to the domain service, and map rows
 * onto the contract shapes. The only non-delegated work here is binding the
 * account-lifecycle ports to the Better Auth implementation on the context.
 */

import { hashPassword } from "better-auth/crypto";
import { type Auth, setUserPassword } from "../../auth";
import type { TelegramWebhookConfigRow } from "../../db/schema";
import { account } from "../../db/schema";
import {
	createDepartment,
	createRole,
	createUser,
	deactivateUser,
	deleteRole,
	getTelegramBotSettings,
	getTelegramWebhookConfig,
	getUser,
	issueTelegramLinkCode,
	listAppSettings,
	listDepartments,
	listDepartmentPermissions,
	listNotifications,
	listPermissions,
	listRbacDepartments,
	listRbacPeople,
	listRoleDetails,
	listSystemAuditLogs,
	listTelegramLinks,
	listUserPermissions,
	listUsers,
	resetUserPassword,
	revokeTelegramLinkById,
	saveTelegramBotSettings,
	updateAppSetting,
	updateDepartment,
	updateDepartmentPermissions,
	updateRole,
	updateRolePermissions,
	updateTelegramWebhookConfig,
	updateUser,
	updateUserPermissions,
} from "../../domain/settings";
import {
	loadModelCatalog,
	refreshModelCatalog,
} from "../../telegram/ai/catalog";
import { resolveBotSettings } from "../../telegram/settings";
import { authorize, scopedDepartmentId, scopedUserId } from "../access";
import { clampPageArgs } from "../page-size";
import type { ViewerContext } from "../context";
import {
	pagination,
	toAppSetting,
	toDepartment,
	toNotification,
	toRole,
	toSystemAuditLog,
	toUser,
} from "../shapes";

type Resolver = (
	parent: unknown,
	args: any,
	contextValue: { ctx: ViewerContext; auth: Auth },
	info: unknown,
) => unknown;

/** The assembled schema declares the resolver context as `unknown`. */
type AssembledResolver = (
	parent: unknown,
	args: any,
	contextValue: unknown,
	info: unknown,
) => unknown;

function toPermission(row: {
	id: string;
	code: string;
	moduleCode: string;
	description: string | null;
}) {
	return {
		id: row.id,
		code: row.code,
		moduleCode: row.moduleCode,
		description: row.description ?? null,
	};
}

function toWebhookConfig(row: TelegramWebhookConfigRow) {
	return {
		botToken: row.botToken ?? null,
		alertGroupChatId: row.alertGroupChatId ?? null,
		webhookUrl: row.webhookUrl ?? null,
		isEnabled: row.isEnabled,
	};
}

/**
 * Create the Better Auth credential account for a new MES user. The MES profile
 * row (which owns `userCode`/`departmentId`) is written by the domain service;
 * this port only writes the hashed credential Better Auth would otherwise own.
 */
async function createCredentialAccount(
	ctx: ViewerContext,
	input: { userId: string; email: string; password: string },
): Promise<void> {
	const now = new Date();
	const password = await hashPassword(input.password);
	await ctx.db.insert(account).values({
		id: crypto.randomUUID(),
		accountId: input.userId,
		providerId: "credential",
		userId: input.userId,
		password,
		createdAt: now,
		updatedAt: now,
	});
}

const queryResolvers: Record<string, Resolver> = {
	users: async (_parent, args: any, { ctx }) => {
		const scope = authorize(ctx, "users");
		const { offset, limit } = clampPageArgs(args);
		const page = await listUsers(ctx, {
			filter: args.filter ?? null,
			offset,
			limit,
			audience: {
				departmentId: scopedDepartmentId(ctx, scope),
				userId: scopedUserId(ctx, scope),
			},
		});
		return {
			nodes: page.nodes.map(toUser),
			pageInfo: pagination(offset, limit, page.totalCount),
		};
	},

	user: async (_parent, args: { id: string }, { ctx }) => {
		const scope = authorize(ctx, "user");
		const found = await getUser(ctx, args.id, {
			departmentId: scopedDepartmentId(ctx, scope),
			userId: scopedUserId(ctx, scope),
		});
		return found ? toUser(found) : null;
	},

	departments: async (_parent, _args, { ctx }) => {
		const scope = authorize(ctx, "departments");
		const rows = await listDepartments(ctx, {
			departmentId: scopedDepartmentId(ctx, scope),
		});
		return rows.map(toDepartment);
	},

	roles: async (_parent, _args, { ctx }) => {
		authorize(ctx, "roles");
		const rows = await listRoleDetails(ctx);
		return rows.map((row) => ({
			...toRole(row),
			memberCount: row.memberCount,
		}));
	},

	userPermissions: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "roles");
		return listUserPermissions(ctx, args.userId);
	},

	rbacDepartments: async (_parent, _args, { ctx }) => {
		const scope = authorize(ctx, "rbacDepartments");
		const viewer = ctx.viewer;
		return listRbacDepartments(ctx, {
			departmentId:
				scopedDepartmentId(ctx, scope) ??
				(scope === "PERSONAL" ? (viewer?.departmentId ?? null) : null),
		});
	},

	rbacPeople: async (_parent, args: any, { ctx }) => {
		const scope = authorize(ctx, "rbacPeople");
		const { offset, limit } = clampPageArgs(args);
		const page = await listRbacPeople(ctx, {
			filter: args.filter ?? null,
			offset,
			limit,
			audience: {
				departmentId: scopedDepartmentId(ctx, scope),
				userId: scopedUserId(ctx, scope),
			},
		});
		return {
			nodes: page.nodes,
			pageInfo: pagination(offset, limit, page.totalCount),
		};
	},

	departmentPermissions: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "departmentPermissions");
		return listDepartmentPermissions(ctx, args.departmentId);
	},

	permissions: async (_parent, _args, { ctx }) => {
		authorize(ctx, "permissions");
		const rows = await listPermissions(ctx);
		return rows.map(toPermission);
	},

	systemAuditLogs: async (_parent, args: any, { ctx }) => {
		const scope = authorize(ctx, "systemAuditLogs");
		const { offset, limit } = clampPageArgs(args);
		const page = await listSystemAuditLogs(ctx, {
			filter: args.filter ?? null,
			offset,
			limit,
			audience: {
				departmentId: scopedDepartmentId(ctx, scope),
				userId: scopedUserId(ctx, scope),
			},
		});
		return {
			nodes: page.nodes.map(toSystemAuditLog),
			pageInfo: pagination(offset, limit, page.totalCount),
		};
	},

	appSettings: async (
		_parent,
		args: { moduleCode?: string | null },
		{ ctx },
	) => {
		authorize(ctx, "appSettings");
		const rows = await listAppSettings(ctx, args.moduleCode ?? null);
		return rows.map(toAppSetting);
	},

	telegramWebhookConfig: async (_parent, _args, { ctx }) => {
		authorize(ctx, "telegramWebhookConfig");
		const row = await getTelegramWebhookConfig(ctx);
		return toWebhookConfig(row);
	},

	telegramBotSettings: async (_parent, _args, { ctx }) => {
		authorize(ctx, "telegramBotSettings");
		return getTelegramBotSettings(ctx);
	},

	telegramLinkCode: async (_parent, _args, { ctx }) => {
		// Any authenticated viewer links *their own* account, so this runs
		// under the personal scope with no technical-role gate.
		authorize(ctx, "telegramLinkCode");
		return issueTelegramLinkCode(ctx);
	},

	telegramLinks: async (_parent, _args, { ctx }) => {
		authorize(ctx, "telegramLinks");
		return listTelegramLinks(ctx);
	},

	telegramAiModels: async (_parent, _args, { ctx }) => {
		authorize(ctx, "telegramBotSettings");
		return loadModelCatalog(ctx.db);
	},

	notifications: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "notifications");
		const { offset, limit } = clampPageArgs(args);
		const page = await listNotifications(ctx, {
			filter: args.filter ?? null,
			offset,
			limit,
		});
		return {
			nodes: page.nodes.map(toNotification),
			pageInfo: pagination(offset, limit, page.totalCount),
		};
	},
};

const mutationResolvers: Record<string, Resolver> = {
	createUser: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "createUser");
		const row = await createUser(ctx, args.input, (input) =>
			createCredentialAccount(ctx, input),
		);
		return toUser(row);
	},

	updateUser: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateUser");
		const row = await updateUser(ctx, args.input);
		return toUser(row);
	},

	resetUserPassword: async (
		_parent,
		args: { userId: string; newPassword: string },
		{ ctx },
	) => {
		authorize(ctx, "resetUserPassword");
		return resetUserPassword(
			ctx,
			args.userId,
			args.newPassword,
			async (input) => {
				await setUserPassword(ctx.db, input);
			},
		);
	},

	deactivateUser: async (_parent, args: { userId: string }, { ctx }) => {
		authorize(ctx, "deactivateUser");
		const row = await deactivateUser(ctx, args.userId);
		return toUser(row);
	},

	createDepartment: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "createDepartment");
		const row = await createDepartment(ctx, args.input);
		return toDepartment(row);
	},

	updateDepartment: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateDepartment");
		const row = await updateDepartment(ctx, args.input);
		return toDepartment(row);
	},

	updateRolePermissions: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateRolePermissions");
		const row = await updateRolePermissions(
			ctx,
			args.input.roleId,
			args.input.permissionCodes,
		);
		return { ...toRole(row), memberCount: 0 };
	},

	createRole: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateRolePermissions");
		const row = await createRole(ctx, args.input);
		return { ...toRole(row), memberCount: row.memberCount };
	},

	updateRole: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateRolePermissions");
		const row = await updateRole(ctx, args.input.id, args.input);
		return { ...toRole(row), memberCount: row.memberCount };
	},

	deleteRole: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateRolePermissions");
		await deleteRole(ctx, args.id);
		return true;
	},

	updateUserPermissions: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateUserPermissions");
		return updateUserPermissions(ctx, args.input.userId, args.input);
	},

	updateDepartmentPermissions: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateDepartmentPermissions");
		return updateDepartmentPermissions(
			ctx,
			args.input.departmentId,
			args.input.codes,
		);
	},

	updateAppSetting: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateAppSetting");
		const row = await updateAppSetting(ctx, args.input);
		return toAppSetting(row);
	},

	updateTelegramWebhookConfig: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "updateTelegramWebhookConfig");
		const row = await updateTelegramWebhookConfig(ctx, args.input);
		return toWebhookConfig(row);
	},

	saveTelegramBotSettings: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "saveTelegramBotSettings");
		return saveTelegramBotSettings(ctx, args.input);
	},

	refreshTelegramAiModels: async (_parent, _args, { ctx }) => {
		authorize(ctx, "refreshTelegramAiModels");
		const settings = await resolveBotSettings(ctx.db, ctx.config);
		try {
			await refreshModelCatalog(ctx.db, settings);
		} catch {
			// The previous catalog stays; the editor reports the failure
			// through the empty refresh result.
		}
		return loadModelCatalog(ctx.db);
	},

	revokeTelegramLink: async (_parent, args: any, { ctx }) => {
		authorize(ctx, "revokeTelegramLink");
		return revokeTelegramLinkById(ctx, String(args.linkId));
	},
};

export const settingsQuery = queryResolvers as Record<
	string,
	AssembledResolver
>;
export const settingsMutation = mutationResolvers as Record<
	string,
	AssembledResolver
>;
