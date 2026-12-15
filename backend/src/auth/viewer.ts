/**
 * Viewer resolution (extracted from ./index for add-account-2fa-passkey-sso).
 *
 * Loads the MES viewer (profile, roles, effective permissions) for an
 * authenticated user id. The factor modules import from here directly so
 * they do not cycle through the auth barrel.
 */

import { and, eq, inArray, isNull } from "drizzle-orm";
import type { DatabaseHandle } from "../db";
import { user } from "../db/schema";
import type { DataScope } from "../graphql/access";
import type { Viewer } from "../graphql/context";

/* ------------------------------------------------------------------ */
/* Viewer resolution                                                   */
/* ------------------------------------------------------------------ */

/**
 * Load the viewer and their roles for an authenticated user id.
 * Returns `null` when the account is missing, deleted, or deactivated.
 */
export async function loadViewer(
	db: DatabaseHandle,
	userId: string,
): Promise<Viewer | null> {
	const [row] = await db
		.select()
		.from(user)
		.where(and(eq(user.id, userId), isNull(user.deletedAt)))
		.limit(1);

	if (!row?.isActive) return null;

	const {
		departmentPermissions,
		permissions,
		rolePermissions,
		roles,
		userPermissions,
		userRoles,
	} = await import("../db/schema");

	// Each held role, with its own scope (custom roles only) and its id, so
	// the matrix grants can be read back per role.
	const roleRows = await db
		.select({
			roleId: userRoles.roleId,
			code: roles.code,
			dataScope: roles.dataScope,
		})
		.from(userRoles)
		.innerJoin(roles, eq(roles.id, userRoles.roleId))
		.where(eq(userRoles.userId, userId));

	const roleCodes = roleRows.map((role) => role.code);
	const roleIdToCode = new Map(
		roleRows.map((role) => [role.roleId, role.code] as const),
	);
	const roleGrants = new Map<
		string,
		{ codes: Set<string>; dataScope: DataScope | null }
	>();
	for (const role of roleRows) {
		roleGrants.set(role.code, {
			codes: new Set<string>(),
			dataScope: role.dataScope as DataScope | null,
		});
	}

	// The roles' granted codes.
	if (roleRows.length > 0) {
		const grantRows = await db
			.select({ roleId: rolePermissions.roleId, code: permissions.code })
			.from(rolePermissions)
			.innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
			.where(
				inArray(
					rolePermissions.roleId,
					roleRows.map((role) => role.roleId),
				),
			);
		for (const grant of grantRows) {
			roleGrants.get(roleIdToCode.get(grant.roleId) ?? "")?.codes.add(grant.code);
		}
	}

	// The effective set: every role's grants, the caller's department's
	// grants, plus this user's GRANT overrides, minus their DENY overrides —
	// a deny always wins.
	const permissionCodes = new Set<string>();
	for (const roleGrant of roleGrants.values()) {
		for (const code of roleGrant.codes) permissionCodes.add(code);
	}

	// The department layer: the codes granted to the caller's own
	// department sit between the role grants and the personal overrides.
	const departmentGrants = new Set<string>();
	if (row.departmentId) {
		const departmentRows = await db
			.select({ code: permissions.code })
			.from(departmentPermissions)
			.innerJoin(
				permissions,
				eq(permissions.id, departmentPermissions.permissionId),
			)
			.where(eq(departmentPermissions.departmentId, row.departmentId));
		for (const grant of departmentRows) departmentGrants.add(grant.code);
	}
	for (const code of departmentGrants) permissionCodes.add(code);
	const overrideRows = await db
		.select({ code: permissions.code, effect: userPermissions.effect })
		.from(userPermissions)
		.innerJoin(permissions, eq(permissions.id, userPermissions.permissionId))
		.where(eq(userPermissions.userId, userId));
	const personalGrants = new Set<string>();
	for (const override of overrideRows) {
		if (override.effect === "DENY") permissionCodes.delete(override.code);
		else {
			permissionCodes.add(override.code);
			personalGrants.add(override.code);
		}
	}

	return {
		id: row.id,
		userCode: row.userCode,
		fullName: row.name,
		email: row.email,
		departmentId: row.departmentId ?? null,
		isActive: row.isActive,
		roleCodes,
		permissions: permissionCodes,
		roleGrants,
		departmentGrants,
		personalGrants,
	};
}

/** Every role code the user holds — system and custom alike. */
export async function loadRoleCodes(
	db: DatabaseHandle,
	userId: string,
): Promise<string[]> {
	const { roles, userRoles } = await import("../db/schema");
	const rows = await db
		.select({ code: roles.code })
		.from(userRoles)
		.innerJoin(roles, eq(roles.id, userRoles.roleId))
		.where(eq(userRoles.userId, userId));
	return rows.map((r) => r.code);
}
