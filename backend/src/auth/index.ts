/**
 * Authentication.
 *
 * Better Auth owns credentials, sessions, and password hashing. The MES profile
 * shares the Better Auth user id, so this module is the only place that knows
 * how credentials map onto the `user` table, and it exposes exactly the
 * operations the GraphQL auth surface needs.
 *
 * Password-reset delivery requires a configured mail sender. When none is
 * configured the operation fails explicitly instead of pretending mail was sent.
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { bearer } from "better-auth/plugins";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import type { AppConfig } from "../config";
import type { DatabaseHandle } from "../db";
import {
	account,
	session,
	telegramLinks,
	user,
	verification,
} from "../db/schema";
import type { DataScope } from "../graphql/access";
import type {
	ResolvedSession,
	Viewer,
	ViewerRoleGrant,
} from "../graphql/context";
import { DomainError } from "../graphql/errors";
import { checkThrottle, recordFailure, recordSuccess } from "./throttle";
import { createSilentLogger, type Logger } from "../logging";
import {
	CONFIRM_EMAIL_ROUTE_PATH,
	composeEmailChangeMessage,
	composePasswordResetMessage,
	createCredentialScrubber,
	createSmtpMailSender,
	deliverMail,
	EMAIL_CHANGE_VERIFICATION_TEMPLATE,
	type MailOutcome,
	type MailSender,
	PASSWORD_RESET_TEMPLATE,
} from "../mail";

export type Auth = ReturnType<typeof createAuth>;

/**
 * The outcome of the reset send that is in flight for the current request.
 *
 * Better Auth awaits the send hook but discards anything it throws, so the hook
 * cannot signal a failure that way. It records the outcome here instead, and the
 * caller reads it once the request returns — which it can, because the hook is on
 * the awaited path (background delivery is deliberately left unconfigured).
 */
interface PendingResetAttempt {
	outcome: MailOutcome | null;
}

const resetAttempt = new AsyncLocalStorage<PendingResetAttempt>();

export interface CreateAuthOptions {
	/**
	 * Transport override. The application builds an SMTP sender from the
	 * configured endpoint; tests inject a recording sender so the suite never
	 * opens a socket.
	 */
	mailSender?: MailSender;
	/**
	 * Records the delivery outcomes the reset and verification sends produce.
	 * Omitted leaves the mail path silent, which is what the automated suite
	 * and any direct construction get.
	 */
	logging?: Logger;
}

export function createAuth(
	db: DatabaseHandle,
	config: AppConfig,
	options: CreateAuthOptions = {},
) {
	const mailSender: MailSender | null =
		options.mailSender ??
		(config.mailEndpoint ? createSmtpMailSender(config.mailEndpoint) : null);
	const redact = config.mailEndpoint
		? createCredentialScrubber(config.mailEndpoint.url)
		: undefined;
	const logger = options.logging ?? createSilentLogger();

	return betterAuth({
		database: drizzleAdapter(db, {
			provider: "pg",
			schema: { user, session, account, verification },
		}),
		secret: config.authSecret,
		baseURL: config.authUrl,
		basePath: "/api/auth",
		trustedOrigins: [config.webOrigin],
		emailAndPassword: {
			enabled: true,
			requireEmailVerification: false,
			// A completed self-service reset revokes every existing session
			// (better-auth deletes them in the same step as the password write).
			revokeSessionsOnPasswordReset: true,
			/**
			 * Runs after the new password (and session revocation) lands: a
			 * Telegram link is a session on that surface, so a reset that
			 * removes web sessions must remove bot links too — otherwise a
			 * linked Telegram identity survives the account recovery.
			 */
			onPasswordReset: async (data: {
				user: { id: string };
			}) => {
				await db
					.delete(telegramLinks)
					.where(eq(telegramLinks.userId, data.user.id));
			},
			// Sign-up is disabled in production and development — MES provisions
			// users through the GraphQL `createUser` mutation. Enabled in tests
			// so account setup can use the library's own API.
			disableSignUp: config.env !== "test",
			/**
			 * Compose and deliver the reset message.
			 *
			 * The link is built from the web origin rather than the library's own
			 * URL, which is rooted at the API origin. A delivery failure is recorded
			 * and reported through the request-scoped channel instead of being
			 * thrown, because a throw here would only be logged and swallowed.
			 */
			sendResetPassword: async (data: {
				user: { email: string; name?: string | null; id: string };
				token: string;
			}) => {
				if (!mailSender) return;

				const outcome = await deliverMail(
					{ db, sender: mailSender, ...(redact ? { redact } : {}) },
					composePasswordResetMessage({
						to: data.user.email,
						recipientName: data.user.name ?? null,
						token: data.token,
						from: config.resetEmailFrom,
						webOrigin: config.webOrigin,
					}),
					{
						template: PASSWORD_RESET_TEMPLATE,
						relatedType: "USER",
						relatedId: data.user.id,
					},
				);

				const store = resetAttempt.getStore();
				if (store) store.outcome = outcome;
				recordDelivery(logger, outcome);
			},
		},
		// The contract carries the session as `Authorization: Bearer <token>`, so
		// the bearer plugin is what lets Better Auth resolve a session from a
		// header instead of a cookie.
		plugins: [bearer()],
		// Self-service email change (`auth.api.changeEmail`, disabled by default).
		// Verified against the installed better-auth 1.7.10 source: the endpoint
		// takes no password (MES verifies it itself — see `requestEmailChange`),
		// and the library answers a taken address with a neutral success that
		// sends nothing (MES checks uniqueness itself instead). `url` is ignored
		// and the message is composed here, so the link points at the web origin
		// like the reset message does.
		user: {
			changeEmail: {
				enabled: true,
			},
			additionalFields: {
				// The contract's CreateUserInput requires a user code, so it is settable.
				// Not `required` at the auth layer: accounts created without one get a
				// generated code from the create hook below.
				userCode: { type: "string", required: false, input: true },
				departmentId: { type: "string", required: false, input: false },
				isActive: { type: "boolean", required: false, input: false },
			},
		},
		// The hook that mails the verification token. It must exist for
		// `changeEmail` to work at all, and — because MES never calls the
		// library's sign-up endpoint (users are created by the GraphQL
		// `createUser` mutation) — this is the only flow that can fire it.
		// `user.email` carries the NEW address here.
		emailVerification: {
			sendVerificationEmail: async (data: {
				user: { email: string; name?: string | null; id: string };
				url: string;
				token: string;
			}) => {
				if (!mailSender) return;

				const outcome = await deliverMail(
					{ db, sender: mailSender, ...(redact ? { redact } : {}) },
					composeEmailChangeMessage({
						to: data.user.email,
						recipientName: data.user.name ?? null,
						token: data.token,
						from: config.resetEmailFrom,
						webOrigin: config.webOrigin,
					}),
					{
						template: EMAIL_CHANGE_VERIFICATION_TEMPLATE,
						relatedType: "USER",
						relatedId: data.user.id,
					},
				);

				const store = resetAttempt.getStore();
				if (store) store.outcome = outcome;
			},
		},
		databaseHooks: {
			user: {
				create: {
					before: async (newUser: Record<string, unknown>) => {
						if (
							typeof newUser.userCode === "string" &&
							newUser.userCode !== ""
						) {
							return { data: newUser };
						}
						return { data: { ...newUser, userCode: await nextUserCode(db) } };
					},
				},
			},
		},
		advanced: {
			database: { generateId: () => crypto.randomUUID() },
		},
	});
}

/**
 * A `U-0001`-style code for accounts created without an explicit user code.
 * Allocates from the maximum existing code rather than a row count, so deleted
 * users never leave a reusable gap. The insert boundary retries on uniqueness
 * conflict to survive concurrent creation.
 */
async function nextUserCode(db: DatabaseHandle): Promise<string> {
	const [max] = await db
		.select({ userCode: user.userCode })
		.from(user)
		.orderBy(desc(user.userCode))
		.limit(1);
	const next = max?.userCode
		? String(Number(max.userCode.slice(2)) + 1).padStart(4, "0")
		: "0001";
	return `U-${next}`;
}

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

/**
 * Resolve a bearer token to a session and viewer.
 * Expired sessions resolve to `null` so the caller returns `UNAUTHENTICATED`.
 */
export async function resolveSession(
	db: DatabaseHandle,
	token: string,
): Promise<{ viewer: Viewer; session: ResolvedSession } | null> {
	const [row] = await db
		.select()
		.from(session)
		.where(eq(session.token, token))
		.limit(1);

	if (!row) return null;
	if (row.expiresAt.getTime() <= Date.now()) return null;

	const viewer = await loadViewer(db, row.userId);
	if (!viewer) return null;

	return {
		viewer,
		session: {
			id: row.id,
			token: row.token,
			expiresAt: row.expiresAt,
			ipAddress: row.ipAddress ?? null,
			userAgent: row.userAgent ?? null,
		},
	};
}

/* ------------------------------------------------------------------ */
/* Auth operations used by the GraphQL auth surface                    */
/* ------------------------------------------------------------------ */

export interface SignInResult {
	token: string;
	expiresAt: Date;
	viewer: Viewer;
}

/**
 * Resolve the sign-in identifier to the account's email.
 *
 * An identifier that is not an email is read as a user code. An unknown code
 * fails exactly like a wrong password — same code, same message — so the screen
 * cannot probe which identifiers exist.
 */
export async function resolveSignInEmail(
	db: DatabaseHandle,
	identifier: string,
): Promise<string | null> {
	if (identifier.includes("@")) return identifier.toLowerCase();
	const [row] = await db
		.select({ email: user.email })
		.from(user)
		.where(and(eq(user.userCode, identifier), isNull(user.deletedAt)))
		.limit(1);
	return row?.email ?? null;
}

/**
 * Verify login credentials without creating a session.
 *
 * The Telegram bot's `/login` fallback needs exactly this: the same
 * identifier↔password check the web sign-in performs, resolved to the viewer
 * the bot will link the Telegram identity to. No session row is created —
 * the link itself is the session on that surface. An unknown identifier, a
 * missing credential row, and a wrong password all return `null` alike, so
 * the bot cannot be used to probe which identifiers exist.
 */
export async function verifyCredentials(
	db: DatabaseHandle,
	identifier: string,
	password: string,
): Promise<Viewer | null> {
	const trimmed = identifier.trim();
	if (trimmed === "" || password === "") return null;

	// Resolve the identifier to an account the same way sign-in does: an
	// email address as-is, anything else as a user code.
	const [userRow] = await db
		.select()
		.from(user)
		.where(
			trimmed.includes("@")
				? eq(user.email, trimmed.toLowerCase())
				: eq(user.userCode, trimmed),
		)
		.limit(1);

	let hash: string | null = null;
	if (userRow) {
		const [credential] = await db
			.select()
			.from(account)
			.where(
				and(
					eq(account.userId, userRow.id),
					eq(account.providerId, "credential"),
				),
			)
			.limit(1);
		hash = credential?.password ?? null;
	}

	// Unknown identifiers check against a dummy hash so the failure takes
	// the same time as a wrong password: the bot cannot be used as an
	// account-existence oracle.
	if (!(await verifyPassword({ hash: hash ?? DUMMY_HASH, password }))) {
		return null;
	}
	if (!userRow) return null;
	return loadViewer(db, userRow.id);
}

/**
 * A valid-format hash of a throwaway password, computed once.
 *
 * `verifyCredentials` runs it when no credential row resolves, so the
 * unknown-identifier path costs the same as the wrong-password path.
 */
const DUMMY_HASH = await hashPassword("not-a-real-password");

export async function signIn(
	auth: Auth,
	db: DatabaseHandle,
	input: { email: string; password: string },
	ipAddress?: string | null,
): Promise<SignInResult> {
	// Throttle before any credential is verified, so guessing costs nothing
	// when the budget is already exhausted.
	if (ipAddress) {
		const blocked = await checkThrottle(db, input.email, ipAddress);
		if (blocked) throw blocked;
	}

	let result: Awaited<ReturnType<Auth["api"]["signInEmail"]>>;
	try {
		result = await auth.api.signInEmail({
			body: { email: input.email, password: input.password },
		});
	} catch (error) {
		if (ipAddress) await recordFailure(db, input.email, ipAddress);
		// Better Auth rejects unknown credentials with its own error type; the
		// contract requires a stable UNAUTHENTICATED code instead.
		throw new DomainError("UNAUTHENTICATED", "Invalid email or password.", {
			cause: error instanceof Error ? error.message : undefined,
		});
	}

	if (!result?.token || !result.user) {
		if (ipAddress) await recordFailure(db, input.email, ipAddress);
		throw new DomainError("UNAUTHENTICATED", "Invalid email or password.");
	}

	const viewer = await loadViewer(db, result.user.id);
	if (!viewer) {
		if (ipAddress) await recordFailure(db, input.email, ipAddress);
		throw new DomainError(
			"FORBIDDEN",
			"This account is deactivated. Contact an administrator.",
		);
	}

	if (ipAddress) await recordSuccess(db, input.email, ipAddress);

	return {
		token: result.token,
		expiresAt: await sessionExpiry(db, result.token),
		viewer,
	};
}

/** Read the committed expiry for a freshly issued session token. */
async function sessionExpiry(db: DatabaseHandle, token: string): Promise<Date> {
	const [row] = await db
		.select({ expiresAt: session.expiresAt })
		.from(session)
		.where(eq(session.token, token))
		.limit(1);
	return row?.expiresAt ?? new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
}

export async function signOut(auth: Auth, headers: Headers): Promise<boolean> {
	await auth.api.signOut({ headers });
	return true;
}

export async function changePassword(
	auth: Auth,
	db: DatabaseHandle,
	headers: Headers,
	input: { currentPassword: string; newPassword: string },
	identity: string,
	ipAddress?: string | null,
): Promise<boolean> {
	if (ipAddress) {
		const blocked = await checkThrottle(db, identity, ipAddress);
		if (blocked) throw blocked;
	}
	try {
		await auth.api.changePassword({
			body: {
				currentPassword: input.currentPassword,
				newPassword: input.newPassword,
				revokeOtherSessions: true,
			},
			headers,
		});
	} catch (error) {
		if (ipAddress) await recordFailure(db, identity, ipAddress);
		// A wrong current password is an input problem, not an internal fault,
		// so it is reported as one instead of a generic failure.
		if (authErrorCode(error) === "INVALID_PASSWORD") {
			throw new DomainError(
				"VALIDATION_FAILED",
				"That is not your current password.",
			);
		}
		throw error;
	}
	if (ipAddress) await recordSuccess(db, identity, ipAddress);
	return true;
}

/**
 * Begin a password reset.
 *
 * Without a configured SMTP endpoint the request cannot be delivered, so the
 * operation reports an explicit failure rather than a false success.
 *
 * When an endpoint is configured, the outcome of the send decides the result. An
 * address with no account is never attempted (the auth library returns the
 * neutral response without invoking the hook), so an absent outcome stays a
 * neutral success — reporting it as a failure would disclose which addresses
 * have accounts.
 */
export async function requestPasswordReset(
	auth: Auth,
	db: DatabaseHandle,
	config: AppConfig,
	input: { email: string; redirectTo: string },
	ipAddress?: string | null,
): Promise<boolean> {
	if (ipAddress) {
		const blocked = await checkThrottle(db, input.email, ipAddress);
		if (blocked) throw blocked;
	}

	if (!config.smtpUrl) {
		throw new DomainError(
			"INTERNAL",
			"Password reset is unavailable: no mail sender is configured (MES_SMTP_URL).",
		);
	}

	const store: PendingResetAttempt = { outcome: null };
	try {
		await resetAttempt.run(store, async () => {
			await auth.api.requestPasswordReset({
				body: { email: input.email, redirectTo: input.redirectTo },
			});
		});
	} catch (error) {
		if (ipAddress) await recordFailure(db, input.email, ipAddress);
		throw error;
	}

	if (store.outcome && !store.outcome.delivered) {
		if (ipAddress) await recordFailure(db, input.email, ipAddress);
		// Generic to the (anonymous) caller: transport detail — SMTP hosts,
		// ports, connection errors — stays in the delivery record/log only.
		// The notification id correlates the two without disclosing either.
		throw new DomainError(
			"INTERNAL",
			"The reset message could not be delivered.",
			{ delivery: "FAILED", notificationId: store.outcome.notificationId },
		);
	}

	if (ipAddress) await recordSuccess(db, input.email, ipAddress);
	return true;
}

/**
 * Record a password-reset delivery from the outcome `deliverMail` returned.
 *
 * The `notifications` row is the attempt's durable record; this is the line an
 * operator reads while watching the run. It is derived from that same outcome
 * rather than from a second detection of its own, so one attempt produces one
 * line. The outcome's message is already scrubbed, and the logger's sink
 * redacts again — the second line of defence, not the only one.
 */
function recordDelivery(logger: Logger, outcome: MailOutcome): void {
	if (outcome.delivered) {
		logger.info(
			`password reset mail delivered: notification=${outcome.notificationId}`,
		);
		return;
	}

	logger.error(
		`password reset mail failed: notification=${outcome.notificationId} ` +
			`code=${outcome.errorCode ?? "UNKNOWN"} ` +
			`reason=${outcome.errorMessage ?? "not reported"}`,
	);
}

/** The bearer token a request carries, or `null` when it carries none. */
function bearerToken(headers: Headers): string | null {
	const header = headers.get("authorization");
	if (!header) return null;
	const [scheme, value] = header.split(" ");
	return scheme?.toLowerCase() === "bearer" && value ? value : null;
}

/**
 * Begin a self-service email change.
 *
 * The library's `changeEmail` endpoint takes no password, so the current one is
 * verified here against the caller's own credential row first — the same check
 * `verifyCredentials` performs. The library answers a taken address with a
 * neutral success that sends nothing; the uniqueness check below turns that
 * into a visible conflict instead of leaving the user waiting for a message
 * that never arrives. Delivery failures are surfaced exactly the way
 * `requestPasswordReset` surfaces them.
 */
export async function requestEmailChange(
	auth: Auth,
	db: DatabaseHandle,
	config: AppConfig,
	headers: Headers,
	input: { currentPassword: string; newEmail: string },
	ipAddress?: string | null,
): Promise<boolean> {
	if (!config.smtpUrl) {
		throw new DomainError(
			"INTERNAL",
			"Email change is unavailable: no mail sender is configured (MES_SMTP_URL).",
		);
	}

	const newEmail = input.newEmail.trim().toLowerCase();
	if (newEmail === "") {
		throw new DomainError(
			"VALIDATION_FAILED",
			"A new email address is required.",
		);
	}

	const token = bearerToken(headers);
	const session = token ? await resolveSession(db, token) : null;
	if (!session) {
		throw new DomainError(
			"UNAUTHENTICATED",
			"Sign in to change your email address.",
		);
	}

	if (newEmail === session.viewer.email.toLowerCase()) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"That is already your email address.",
		);
	}

	// Throttle the current-password check (2026-12 audit N8): without it, a
	// captured session could brute-force the account password here even
	// though login is throttled.
	if (ipAddress) {
		const blocked = await checkThrottle(
			db,
			session.viewer.email,
			ipAddress,
		);
		if (blocked) throw blocked;
	}

	// The library's change-email request carries no password: the caller's
	// current password is verified against their own credential row here.
	const [credential] = await db
		.select()
		.from(account)
		.where(
			and(
				eq(account.userId, session.viewer.id),
				eq(account.providerId, "credential"),
			),
		)
		.limit(1);

	if (!credential?.password) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"This account has no password credential to verify.",
		);
	}

	if (
		!(await verifyPassword({
			hash: credential.password,
			password: input.currentPassword,
		}))
	) {
		if (ipAddress) {
			await recordFailure(db, session.viewer.email, ipAddress);
		}
		throw new DomainError(
			"VALIDATION_FAILED",
			"That is not your current password.",
		);
	}
	if (ipAddress) {
		await recordSuccess(db, session.viewer.email, ipAddress);
	}

	const [taken] = await db
		.select({ id: user.id })
		.from(user)
		.where(eq(user.email, newEmail))
		.limit(1);
	if (taken) {
		throw new DomainError("CONFLICT", "That email is already in use.");
	}

	const store: PendingResetAttempt = { outcome: null };
	await resetAttempt.run(store, async () => {
		await auth.api.changeEmail({
			body: {
				newEmail,
				callbackURL: `${config.webOrigin.replace(/\/+$/, "")}${CONFIRM_EMAIL_ROUTE_PATH}`,
			},
			headers,
		});
	});

	if (store.outcome && !store.outcome.delivered) {
		// Generic failure to the caller (2026-12 audit N25 pattern): the
		// transport detail stays in the delivery record, not the response.
		throw new DomainError(
			"INTERNAL",
			"The verification message could not be delivered.",
			{ delivery: "FAILED", notificationId: store.outcome.notificationId },
		);
	}

	return true;
}

/** What an applied email change changed. */
export interface EmailChangeResult {
	/** The account whose address changed. */
	userId: string;
	/** The address that was in use before. */
	from: string;
	/** The address now in use. */
	to: string;
}

/**
 * Read the addresses a change-email token was issued for.
 *
 * The token is a JWT whose payload carries both addresses; the cryptographic
 * check is the library's, so this only decodes. Reading it before applying the
 * change is also the only way to know the previous address afterwards — the
 * row no longer carries it once the change lands.
 */
function decodeEmailChangeToken(token: string): {
	from: string;
	to: string;
} | null {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	try {
		const payload = JSON.parse(
			Buffer.from(parts[1], "base64url").toString("utf8"),
		) as { email?: unknown; updateTo?: unknown };
		if (
			typeof payload.email !== "string" ||
			typeof payload.updateTo !== "string"
		) {
			return null;
		}
		return { from: payload.email, to: payload.updateTo };
	} catch {
		return null;
	}
}

/**
 * Apply a pending email change from its verification token.
 *
 * The token was issued against the requesting account, so no session is
 * required — and none reaches the browser. A token that no longer resolves
 * (invalid, expired, or already applied — the row no longer carries the old
 * address) is reported as an unusable link, matching how `resetPassword`
 * reports its own rejected tokens.
 *
 * Installed-library findings (better-auth 1.7.10,
 * `dist/api/routes/email-verification.mjs`): `auth.api.verifyEmail` is a GET
 * taking the token in `query`; a `change-email-verification` token carries
 * `updateTo` and applying it writes the new address and consumes the token;
 * the route creates no session. The cryptographic check is the library's —
 * `decodeEmailChangeToken` below only reads the payload for the audit record.
 */
export async function confirmEmailChange(
	auth: Auth,
	db: DatabaseHandle,
	input: { token: string },
): Promise<EmailChangeResult> {
	const addresses = decodeEmailChangeToken(input.token);

	try {
		await auth.api.verifyEmail({ query: { token: input.token } });
	} catch (error) {
		// A race on the unique address constraint surfaces as a driver error
		// from the library's own write, not as a library error code. Verified
		// against better-auth 1.7.10: drizzle wraps the pg failure in a
		// "Failed query" message, and the violation text ("... unique
		// constraint ...") rides on the wrapped error's `cause`.
		if (isUniqueViolation(error) && addresses !== null) {
			throw new DomainError("CONFLICT", "That email is already in use.");
		}
		throw new DomainError(
			"VALIDATION_FAILED",
			"This confirmation link is invalid or has expired. Request a new one to continue.",
			{ reason: "INVALID_TOKEN" },
		);
	}

	if (!addresses) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"This confirmation link is invalid or has expired. Request a new one to continue.",
			{ reason: "INVALID_TOKEN" },
		);
	}

	const [row] = await db
		.select({ id: user.id })
		.from(user)
		.where(eq(user.email, addresses.to))
		.limit(1);

	return {
		userId: row?.id ?? "",
		from: addresses.from,
		to: addresses.to,
	};
}

/**
 * Whether a thrown value is a unique-constraint violation, however deeply the
 * driver wrapped it. The pg message ("duplicate key value violates unique
 * constraint …") can sit several `cause` levels under the thrown error.
 */
function isUniqueViolation(error: unknown): boolean {
	let current: unknown = error;
	for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
		if (/unique/i.test(current.message)) return true;
		current = current.cause;
	}
	return false;
}

/** Read the machine-readable code out of a rejected auth call. */
function authErrorCode(error: unknown): string | null {
	const candidate = error as
		| { body?: { code?: unknown }; code?: unknown }
		| undefined;
	if (typeof candidate?.body?.code === "string") return candidate.body.code;
	if (typeof candidate?.code === "string") return candidate.code;
	return null;
}

/**
 * Complete a password reset.
 *
 * A rejected token is an input problem, not an internal fault, so it is reported
 * as a validation failure carrying a reason the reset page can act on. The
 * contract's error catalog has no token-specific code.
 */
export async function resetPassword(
	auth: Auth,
	input: { token: string; newPassword: string },
): Promise<boolean> {
	try {
		await auth.api.resetPassword({
			body: { token: input.token, newPassword: input.newPassword },
		});
	} catch (error) {
		const code = authErrorCode(error);
		throw new DomainError(
			"VALIDATION_FAILED",
			code === "INVALID_TOKEN"
				? "This reset link is invalid or has expired. Request a new one to continue."
				: "The password could not be reset. Check the new password and try again.",
			{ reason: code === "INVALID_TOKEN" ? "INVALID_TOKEN" : "RESET_REJECTED" },
		);
	}
	return true;
}

/**
 * Administrative reset used by the user directory.
 *
 * There is no session for the target user, so the credential is re-hashed
 * directly and written to that user's credential account row. This is the same
 * hashing Better Auth uses at sign-in and sign-up.
 */
export async function setUserPassword(
	db: DatabaseHandle,
	input: { userId: string; newPassword: string },
): Promise<boolean> {
	if (input.newPassword.length < 8) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"The new password must be at least 8 characters long.",
		);
	}

	const hashed = await hashPassword(input.newPassword);

	const [credential] = await db
		.select({ id: account.id })
		.from(account)
		.where(
			and(
				eq(account.userId, input.userId),
				eq(account.providerId, "credential"),
			),
		)
		.limit(1);

	if (!credential) {
		throw new DomainError(
			"NOT_FOUND",
			"That user has no password credential to reset.",
		);
	}

	await db
		.update(account)
		.set({ password: hashed, updatedAt: new Date() })
		.where(eq(account.id, credential.id));

	// An administrative reset revokes every session and bot link of the
	// target account (2026-12 audit N7): whoever held a session before the
	// reset must sign in again with the new password.
	await db.delete(session).where(eq(session.userId, input.userId));
	await db.delete(telegramLinks).where(eq(telegramLinks.userId, input.userId));

	return true;
}
