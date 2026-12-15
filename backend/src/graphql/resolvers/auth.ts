/**
 * Auth resolvers (`API_CONTACT_SPECIFICATION.md` §3).
 *
 * These are thin adapters over the operations exposed by `../../auth`; the
 * Better Auth instance arrives on the GraphQL context value as `auth`, and the
 * MES viewer/session live on `ctx`. Better Auth calls that need HTTP `Headers`
 * reconstruct them from the resolved context (bearer token + request metadata),
 * because the raw request is represented on the context only as metadata.
 */

import { eq } from "drizzle-orm";
import {
	type Auth,
	changePassword,
	confirmEmailChange,
	requestEmailChange,
	requestPasswordReset,
	resetPassword,
	resolveSignInEmail,
	signIn,
	signOut,
} from "../../auth";
import { session, user } from "../../db/schema";
import {
	recordCredentialChangeAudit,
	SETTINGS_AUDIT_ACTIONS,
} from "../../domain/settings";
import {
	deletePasskey,
	listPasskeys,
	passkeyAuthenticationOptions,
	passkeyRegistrationOptions,
	updatePasskey,
	verifyPasskeyAuthentication,
	verifyPasskeyRegistration,
} from "../../auth/passkey";
import {
	completeSsoLogin,
	listSsoIdentities,
	ssoAuthorizationUrl,
	unlinkSsoIdentity,
} from "../../auth/sso";
import {
	completeTotpLogin,
	disableTotp,
	setupTotp,
	verifyTotpSetup,
} from "../../auth/totp";
import { authorize, requireViewer } from "../access";
import { DomainError } from "../errors";
import type { Viewer, ViewerContext } from "../context";
import { loadUser, toUser } from "../shapes";

type Resolver = (
	parent: unknown,
	args: any,
	contextValue: { ctx: ViewerContext; auth: Auth },
	info: unknown,
) => unknown;

interface AuthContextValue {
	ctx: ViewerContext;
	auth: Auth;
}

/** The assembled schema declares the resolver context as `unknown`. */
type AssembledResolver = (
	parent: unknown,
	args: any,
	contextValue: unknown,
	info: unknown,
) => unknown;

/** Rebuild the HTTP headers Better Auth expects from the resolved context. */
function headersFrom(ctx: ViewerContext): Headers {
	const headers = new Headers();
	if (ctx.session?.token) {
		headers.set("authorization", `Bearer ${ctx.session.token}`);
	}
	if (ctx.request.userAgent) headers.set("user-agent", ctx.request.userAgent);
	if (ctx.request.ipAddress) {
		headers.set("x-forwarded-for", ctx.request.ipAddress);
	}
	return headers;
}

/** The full AuthPayload for a freshly minted session (login + completions). */
async function buildAuthPayload(
	ctx: ViewerContext,
	token: string,
	viewer: Viewer,
) {
	const [userRow] = await ctx.db
		.select()
		.from(user)
		.where(eq(user.id, viewer.id))
		.limit(1);
	if (!userRow) {
		throw new Error("Authenticated user record is missing.");
	}
	const [sessionRow] = await ctx.db
		.select()
		.from(session)
		.where(eq(session.token, token))
		.limit(1);
	const sessionShape = sessionRow
		? toSessionShape(sessionRow)
		: {
				id: token,
				token,
				expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
				ipAddress: null,
				userAgent: null,
			};
	return {
		session: sessionShape,
		viewer: {
			user: toUser(userRow),
			// Viewer reads never re-echo the bearer token (N32); it is
			// issued once via AuthPayload.session above.
			session: {
				id: sessionShape.id,
				expiresAt: sessionShape.expiresAt,
				ipAddress: sessionShape.ipAddress,
				userAgent: sessionShape.userAgent,
			},
			permissionCodes: [...(viewer.permissions ?? [])],
		},
		twoFactorRequired: false,
		challengeToken: null,
	};
}

function toSessionShape(row: typeof session.$inferSelect) {
	return {
		id: row.id,
		token: row.token,
		expiresAt: row.expiresAt,
		ipAddress: row.ipAddress ?? null,
		userAgent: row.userAgent ?? null,
	};
}

const queryResolvers: Record<string, Resolver> = {
	myPasskeys: async (_parent, _args, { ctx }) => {
		authorize(ctx, "myPasskeys");
		const viewer = requireViewer(ctx);
		return listPasskeys(ctx.db, viewer.id);
	},

	mySsoIdentities: async (_parent, _args, { ctx }) => {
		authorize(ctx, "mySsoIdentities");
		const viewer = requireViewer(ctx);
		return listSsoIdentities(ctx.db, viewer.id);
	},

	authMethods: async (_parent, _args, { ctx }) => {
		return {
			ssoEnabled: ctx.config.sso !== null,
			ssoProviderName: ctx.config.sso?.providerName ?? null,
		};
	},

	viewer: async (_parent, _args, { ctx }) => {
		if (!ctx.viewer || !ctx.session) return null;
		const row = await loadUser(ctx, ctx.viewer.id);
		if (!row) return null;
		return {
			user: toUser(row),
			session: {
				id: ctx.session.id,
				// The bearer token is issued at login and delivered once; it is
				// not re-echoed on viewer reads so a logged response or Sentry
				// event cannot carry it a second time.
				expiresAt: ctx.session.expiresAt,
				ipAddress: ctx.session.ipAddress,
				userAgent: ctx.session.userAgent,
			},
			permissionCodes: [...(ctx.viewer.permissions ?? [])],
		};
	},
};

const mutationResolvers: Record<string, Resolver> = {
	login: async (
		_parent,
		args: {
			input: { email?: string | null; userCode?: string | null; password: string };
		},
		{ ctx, auth }: AuthContextValue,
	) => {
		// Exactly one identifier (2026-12 audit N29): email or user code. An
		// unknown user code resolves to no email and fails exactly like a
		// wrong password, so the screen cannot probe which codes exist.
		const email = args.input.email?.trim() ?? "";
		const userCode = args.input.userCode?.trim() ?? "";
		if ((email !== "") === (userCode !== "")) {
			throw new DomainError(
				"VALIDATION_FAILED",
				"Provide exactly one of email or userCode.",
			);
		}
		const resolvedEmail =
			email !== ""
				? email.toLowerCase()
				: ((await resolveSignInEmail(ctx.db, userCode)) ?? userCode);
		const result = await signIn(
			auth,
			ctx.db,
			{
				email: resolvedEmail,
				password: args.input.password,
			},
			ctx.request.ipAddress ?? undefined,
			ctx.config,
		);

		if (result.twoFactorRequired) {
			// Correct password, second factor still owed: no session, no
			// viewer data — only the short-lived challenge.
			return {
				session: null,
				viewer: null,
				twoFactorRequired: true,
				challengeToken: result.challengeToken,
			};
		}
		if (!result.token || !result.viewer) {
			throw new Error("Authenticated session was not issued.");
		}
		return buildAuthPayload(ctx, result.token, result.viewer);
	},

	completeTotpLogin: async (
		_parent,
		args: { input: { challengeToken: string; code: string } },
		{ ctx }: AuthContextValue,
	) => {
		const completed = await completeTotpLogin(ctx.db, ctx.config, args.input, {
			ipAddress: ctx.request.ipAddress ?? undefined,
			userAgent: ctx.request.userAgent ?? undefined,
		});
		await recordCredentialChangeAudit(ctx, {
			action: SETTINGS_AUDIT_ACTIONS.USER_TOTP_LOGIN,
			userId: completed.viewer.id,
			newData: { method: completed.usedBackupCode ? "backup_code" : "totp" },
		});
		return buildAuthPayload(ctx, completed.token, completed.viewer);
	},

	setupTotp: async (_parent, _args, { ctx }: AuthContextValue) => {
		authorize(ctx, "setupTotp");
		const viewer = requireViewer(ctx);
		return setupTotp(ctx.db, ctx.config, viewer.id);
	},

	verifyTotpSetup: async (
		_parent,
		args: { input: { code: string } },
		{ ctx }: AuthContextValue,
	) => {
		authorize(ctx, "verifyTotpSetup");
		const viewer = requireViewer(ctx);
		const verified = await verifyTotpSetup(
			ctx.db,
			ctx.config,
			viewer.id,
			args.input.code,
		);
		await recordCredentialChangeAudit(ctx, {
			action: SETTINGS_AUDIT_ACTIONS.USER_TOTP_ENABLED,
			userId: viewer.id,
			newData: { backupCodeCount: verified.backupCodes.length },
		});
		return verified;
	},

	disableTotp: async (
		_parent,
		args: { input: { currentPassword: string } },
		{ ctx }: AuthContextValue,
	) => {
		authorize(ctx, "disableTotp");
		const viewer = requireViewer(ctx);
		const disabled = await disableTotp(
			ctx.db,
			viewer.id,
			args.input.currentPassword,
			ctx.request.ipAddress ?? undefined,
		);
		await recordCredentialChangeAudit(ctx, {
			action: SETTINGS_AUDIT_ACTIONS.USER_TOTP_DISABLED,
			userId: viewer.id,
			newData: { twoFactorEnabled: false },
		});
		return disabled;
	},

	passkeyRegistrationOptions: async (
		_parent,
		_args,
		{ ctx }: AuthContextValue,
	) => {
		authorize(ctx, "passkeyRegistrationOptions");
		const viewer = requireViewer(ctx);
		const options = await passkeyRegistrationOptions(
			ctx.db,
			ctx.config,
			viewer.id,
		);
		return { options: JSON.stringify(options) };
	},

	verifyPasskeyRegistration: async (
		_parent,
		args: { input: { response: string; name?: string | null } },
		{ ctx }: AuthContextValue,
	) => {
		authorize(ctx, "verifyPasskeyRegistration");
		const viewer = requireViewer(ctx);
		const info = await verifyPasskeyRegistration(ctx.db, ctx.config, viewer.id, {
			responseJson: args.input.response,
			name: args.input.name,
		});
		await recordCredentialChangeAudit(ctx, {
			action: SETTINGS_AUDIT_ACTIONS.USER_PASSKEY_CREATED,
			userId: viewer.id,
			newData: {
				passkeyId: info.id,
				name: info.name,
				deviceType: info.deviceType,
			},
		});
		return info;
	},

	updatePasskey: async (
		_parent,
		args: { input: { id: string; name: string } },
		{ ctx }: AuthContextValue,
	) => {
		authorize(ctx, "updatePasskey");
		const viewer = requireViewer(ctx);
		return updatePasskey(ctx.db, viewer.id, args.input);
	},

	deletePasskey: async (
		_parent,
		args: { input: { id: string } },
		{ ctx }: AuthContextValue,
	) => {
		authorize(ctx, "deletePasskey");
		const viewer = requireViewer(ctx);
		const deleted = await deletePasskey(ctx.db, viewer.id, args.input.id);
		await recordCredentialChangeAudit(ctx, {
			action: SETTINGS_AUDIT_ACTIONS.USER_PASSKEY_DELETED,
			userId: viewer.id,
			newData: { passkeyId: args.input.id },
		});
		return deleted;
	},

	passkeyAuthenticationOptions: async (
		_parent,
		_args,
		{ ctx }: AuthContextValue,
	) => {
		const start = await passkeyAuthenticationOptions(ctx.db, ctx.config);
		return {
			options: JSON.stringify(start.options),
			challengeId: start.challengeId,
		};
	},

	verifyPasskeyAuthentication: async (
		_parent,
		args: { input: { challengeId: string; response: string } },
		{ ctx }: AuthContextValue,
	) => {
		const completed = await verifyPasskeyAuthentication(
			ctx.db,
			ctx.config,
			{
				challengeId: args.input.challengeId,
				responseJson: args.input.response,
			},
			{
				ipAddress: ctx.request.ipAddress ?? undefined,
				userAgent: ctx.request.userAgent ?? undefined,
			},
		);
		await recordCredentialChangeAudit(ctx, {
			action: SETTINGS_AUDIT_ACTIONS.USER_PASSKEY_LOGIN,
			userId: completed.viewer.id,
			newData: { method: "passkey" },
		});
		return buildAuthPayload(ctx, completed.token, completed.viewer);
	},

	ssoAuthorizationUrl: async (
		_parent,
		args: { input: { redirectUri: string; linkOnly?: boolean | null } },
		{ ctx }: AuthContextValue,
	) => {
		const linkUserId = args.input.linkOnly ? requireViewer(ctx).id : null;
		return ssoAuthorizationUrl(ctx.db, ctx.config, {
			redirectUri: args.input.redirectUri,
			linkUserId,
		});
	},

	completeSsoLogin: async (
		_parent,
		args: { input: { code: string; state: string } },
		{ ctx }: AuthContextValue,
	) => {
		const completed = await completeSsoLogin(ctx.db, ctx.config, args.input, {
			ipAddress: ctx.request.ipAddress ?? undefined,
			userAgent: ctx.request.userAgent ?? undefined,
		});
		if (completed.linked) {
			await recordCredentialChangeAudit(ctx, {
				action: SETTINGS_AUDIT_ACTIONS.USER_SSO_LINKED,
				userId: completed.userId,
				newData: { issuer: ctx.config.sso?.issuerUrl ?? null },
			});
		}
		return buildAuthPayload(ctx, completed.token, completed.viewer);
	},

	unlinkSsoIdentity: async (
		_parent,
		args: { input: { id: string } },
		{ ctx }: AuthContextValue,
	) => {
		authorize(ctx, "unlinkSsoIdentity");
		const viewer = requireViewer(ctx);
		const unlinked = await unlinkSsoIdentity(ctx.db, viewer.id, args.input.id);
		await recordCredentialChangeAudit(ctx, {
			action: SETTINGS_AUDIT_ACTIONS.USER_SSO_UNLINKED,
			userId: viewer.id,
			newData: { ssoIdentityId: args.input.id },
		});
		return unlinked;
	},

	logout: async (_parent, _args, { ctx, auth }: AuthContextValue) => {
		requireViewer(ctx);
		return signOut(auth, headersFrom(ctx));
	},

	requestPasswordReset: async (
		_parent,
		args: { email: string },
		{ ctx, auth }: AuthContextValue,
	) => {
		return requestPasswordReset(
			auth,
			ctx.db,
			ctx.config,
			{
				email: args.email,
				redirectTo: `${ctx.config.webOrigin}/reset-password`,
			},
			ctx.request.ipAddress ?? undefined,
		);
	},

	resetPassword: async (
		_parent,
		args: { input: { token: string; newPassword: string } },
		{ auth }: AuthContextValue,
	) => {
		return resetPassword(auth, {
			token: args.input.token,
			newPassword: args.input.newPassword,
		});
	},

	changePassword: async (
		_parent,
		args: { input: { currentPassword: string; newPassword: string } },
		{ ctx, auth }: AuthContextValue,
	) => {
		const viewer = requireViewer(ctx);
		const changed = await changePassword(
			auth,
			ctx.db,
			headersFrom(ctx),
			{
				currentPassword: args.input.currentPassword,
				newPassword: args.input.newPassword,
			},
			viewer.email,
			ctx.request.ipAddress ?? undefined,
		);
		await recordCredentialChangeAudit(ctx, {
			action: SETTINGS_AUDIT_ACTIONS.USER_PASSWORD_CHANGE,
			userId: viewer.id,
			newData: { passwordChanged: true },
		});
		return changed;
	},

	requestEmailChange: async (
		_parent,
		args: { input: { currentPassword: string; newEmail: string } },
		{ ctx, auth }: AuthContextValue,
	) => {
		requireViewer(ctx);
		return requestEmailChange(
			auth,
			ctx.db,
			ctx.config,
			headersFrom(ctx),
			args.input,
			ctx.request.ipAddress ?? undefined,
		);
	},

	confirmEmailChange: async (
		_parent,
		args: { token: string },
		{ ctx, auth }: AuthContextValue,
	) => {
		const result = await confirmEmailChange(auth, ctx.db, {
			token: args.token,
		});
		if (result.userId) {
			await recordCredentialChangeAudit(ctx, {
				action: SETTINGS_AUDIT_ACTIONS.USER_EMAIL_CHANGE,
				userId: result.userId,
				oldData: { email: result.from },
				newData: { email: result.to },
			});
		}
		return true;
	},
};

export const authQuery = queryResolvers as Record<string, AssembledResolver>;
export const authMutation = mutationResolvers as Record<
	string,
	AssembledResolver
>;
