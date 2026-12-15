/**
 * Single sign-on via one generic OIDC provider
 * (add-account-2fa-passkey-sso).
 *
 * The provider is configured all-or-nothing by environment (see config.ts:
 * `config.sso` is `null` unless issuer + client id + client secret are all
 * set). The browser only ever sees redirects: the frontend proxy routes
 * (`/api/mes/sso/login|callback`) call `ssoAuthorizationUrl` /
 * `completeSsoLogin` server-side, so the client secret, the code exchange,
 * and JWKS validation all stay on the server, and the issued MES session
 * token reaches only the frontend route handler that sets the cookie.
 *
 * Completion resolves the provider identity to an existing active MES
 * account — by stored `(issuer, subject)` link, or on first use by the
 * ID token's verified email — and never provisions a new account. Every
 * validation failure is the same generic error.
 */

import { createHash, randomBytes } from "node:crypto";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { and, eq, isNull } from "drizzle-orm";
import type { AppConfig, SsoSettings } from "../config";
import type { DatabaseHandle } from "../db";
import { account, passkeyCredentials, ssoIdentities, user } from "../db/schema";
import type { Viewer } from "../graphql/context";
import { DomainError } from "../graphql/errors";
import { setChallenge, takeChallenge } from "./challenges";
import { mintSession } from "./sessions";
import { loadViewer } from "./viewer";

type JwksGetter = ReturnType<typeof createRemoteJWKSet>;

export interface SsoDeps {
	fetch: typeof fetch;
	/** JWKS getter override for tests; defaults to the issuer's remote JWKS. */
	jwks?: (jwksUri: string) => JWTVerifyGetKey;
}

const TXN_TTL_SECONDS = 10 * 60;
const GENERIC_FAILURE = "SSO sign-in failed. Please try again.";

function fail(): never {
	throw new DomainError("UNAUTHENTICATED", GENERIC_FAILURE);
}

function requireSso(config: AppConfig): SsoSettings {
	if (!config.sso) {
		throw new DomainError("INTERNAL", "SSO is not configured on this server.");
	}
	return config.sso;
}

interface Discovery {
	authorizationEndpoint: string;
	tokenEndpoint: string;
	jwksUri: string;
}

async function discover(
	sso: SsoSettings,
	fetchFn: typeof fetch,
): Promise<Discovery> {
	let json: unknown;
	try {
		const response = await fetchFn(
			`${sso.issuerUrl}/.well-known/openid-configuration`,
			{ headers: { accept: "application/json" } },
		);
		if (!response.ok) fail();
		json = await response.json();
	} catch (error) {
		if (error instanceof DomainError) throw error;
		fail();
	}
	const doc = json as Record<string, unknown>;
	const authorizationEndpoint = doc.authorization_endpoint;
	const tokenEndpoint = doc.token_endpoint;
	const jwksUri = doc.jwks_uri;
	if (
		typeof authorizationEndpoint !== "string" ||
		typeof tokenEndpoint !== "string" ||
		typeof jwksUri !== "string"
	) {
		fail();
	}
	return {
		authorizationEndpoint: authorizationEndpoint as string,
		tokenEndpoint: tokenEndpoint as string,
		jwksUri: jwksUri as string,
	};
}

const remoteJwksCache = new Map<string, JwksGetter>();
function remoteJwks(jwksUri: string): JwksGetter {
	let set = remoteJwksCache.get(jwksUri);
	if (!set) {
		set = createRemoteJWKSet(new URL(jwksUri));
		remoteJwksCache.set(jwksUri, set);
	}
	return set;
}

export interface SsoAuthorizationStart {
	url: string;
}

/**
 * Build the provider authorize URL and store the pending transaction
 * (state → nonce/code-verifier/redirect/link target) server-side.
 */
export async function ssoAuthorizationUrl(
	db: DatabaseHandle,
	config: AppConfig,
	input: { redirectUri: string; linkUserId?: string | null },
	deps: SsoDeps = { fetch: globalThis.fetch },
): Promise<SsoAuthorizationStart> {
	const sso = requireSso(config);
	const discovery = await discover(sso, deps.fetch);

	const state = randomBytes(32).toString("base64url");
	const nonce = randomBytes(32).toString("base64url");
	const codeVerifier = randomBytes(48).toString("base64url");
	const codeChallenge = createHash("sha256")
		.update(codeVerifier)
		.digest("base64url");

	await setChallenge(
		db,
		`sso-txn:${state}`,
		JSON.stringify({
			nonce,
			codeVerifier,
			redirectUri: input.redirectUri,
			linkUserId: input.linkUserId ?? null,
		}),
		TXN_TTL_SECONDS,
	);

	const url = new URL(discovery.authorizationEndpoint);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("client_id", sso.clientId);
	url.searchParams.set("redirect_uri", input.redirectUri);
	url.searchParams.set("scope", sso.scopes);
	url.searchParams.set("state", state);
	url.searchParams.set("nonce", nonce);
	url.searchParams.set("code_challenge", codeChallenge);
	url.searchParams.set("code_challenge_method", "S256");
	return { url: url.toString() };
}

interface SsoTransaction {
	nonce: string;
	codeVerifier: string;
	redirectUri: string;
	linkUserId: string | null;
}

export interface SsoCompletion {
	token: string;
	expiresAt: Date;
	viewer: Viewer;
	/** True when this completion created the stored identity link. */
	linked: boolean;
	userId: string;
}

export async function completeSsoLogin(
	db: DatabaseHandle,
	config: AppConfig,
	input: { code: string; state: string },
	options: { ipAddress?: string | null; userAgent?: string | null } = {},
	deps: SsoDeps = { fetch: globalThis.fetch },
): Promise<SsoCompletion> {
	const sso = requireSso(config);

	const txnRaw = await takeChallenge(db, `sso-txn:${input.state}`);
	if (!txnRaw) fail();
	let txn: SsoTransaction;
	try {
		txn = JSON.parse(txnRaw as string) as SsoTransaction;
	} catch {
		fail();
	}

	const discovery = await discover(sso, deps.fetch!);

	// Code exchange (authorization_code + PKCE + client secret).
	let idToken: string;
	try {
		const body = new URLSearchParams({
			grant_type: "authorization_code",
			code: input.code,
			redirect_uri: txn!.redirectUri,
			client_id: sso.clientId,
			client_secret: sso.clientSecret,
			code_verifier: txn!.codeVerifier,
		});
		const response = await deps.fetch!(discovery.tokenEndpoint, {
			method: "POST",
			headers: {
				"content-type": "application/x-www-form-urlencoded",
				accept: "application/json",
			},
			body: body.toString(),
		});
		if (!response.ok) fail();
		const json = (await response.json()) as Record<string, unknown>;
		if (typeof json.id_token !== "string" || json.id_token === "") fail();
		idToken = json.id_token as string;
	} catch (error) {
		if (error instanceof DomainError) throw error;
		fail();
	}

	// ID-token validation: signature via JWKS, issuer, audience, expiry,
	// and the transaction nonce. Any failure is the same generic error.
	let claims: Record<string, unknown>;
	try {
		const { payload } = await jwtVerify(
			idToken!,
			deps.jwks ? deps.jwks(discovery.jwksUri) : remoteJwks(discovery.jwksUri),
			{
				issuer: sso.issuerUrl,
				audience: sso.clientId,
				algorithms: ["RS256", "ES256", "PS256"],
			},
		);
		claims = payload as Record<string, unknown>;
	} catch {
		fail();
	}
	const emailVerified =
		claims!.email_verified === true || claims!.email_verified === "true";
	const subject = claims!.sub;
	const email =
		typeof claims!.email === "string"
			? (claims!.email as string).toLowerCase()
			: "";
	if (
		!emailVerified ||
		typeof subject !== "string" ||
		subject === "" ||
		email === "" ||
		claims!.nonce !== txn!.nonce
	) {
		fail();
	}

	const now = new Date();
	let userId: string;
	let linked = false;

	const [existingIdentity] = await db
		.select()
		.from(ssoIdentities)
		.where(
			and(
				eq(ssoIdentities.issuer, sso.issuerUrl),
				eq(ssoIdentities.subject, subject as string),
			),
		)
		.limit(1);

	if (txn!.linkUserId) {
		// Link mode: the initiating session owns the target account.
		if (existingIdentity && existingIdentity.userId !== txn!.linkUserId) {
			fail();
		}
		userId = txn!.linkUserId;
		if (!existingIdentity) {
			await db.insert(ssoIdentities).values({
				id: crypto.randomUUID(),
				userId,
				issuer: sso.issuerUrl,
				subject: subject as string,
				email,
				lastLoginAt: now,
				createdAt: now,
				updatedAt: now,
			});
			linked = true;
		}
	} else if (existingIdentity) {
		userId = existingIdentity.userId;
		await db
			.update(ssoIdentities)
			.set({ email, lastLoginAt: now, updatedAt: now })
			.where(eq(ssoIdentities.id, existingIdentity.id));
	} else {
		// First use: match an existing active account by verified email.
		// No auto-provisioning — MES accounts are admin-provisioned.
		const [byEmail] = await db
			.select({ id: user.id, isActive: user.isActive })
			.from(user)
			.where(and(eq(user.email, email), isNull(user.deletedAt)))
			.limit(1);
		if (!byEmail || !byEmail.isActive) fail();
		userId = byEmail.id;
		await db.insert(ssoIdentities).values({
			id: crypto.randomUUID(),
			userId,
			issuer: sso.issuerUrl,
			subject: subject as string,
			email,
			lastLoginAt: now,
			createdAt: now,
			updatedAt: now,
		});
		linked = true;
	}

	const viewer = await loadViewer(db, userId!);
	if (!viewer) {
		throw new DomainError(
			"FORBIDDEN",
			"This account is deactivated. Contact an administrator.",
		);
	}
	const minted = await mintSession(db, userId!, options);
	return {
		token: minted.token,
		expiresAt: minted.expiresAt,
		viewer,
		linked,
		userId: userId!,
	};
}

export interface SsoIdentityInfo {
	id: string;
	issuer: string;
	email: string;
	createdAt: Date;
	lastLoginAt: Date | null;
}

export async function listSsoIdentities(
	db: DatabaseHandle,
	userId: string,
): Promise<SsoIdentityInfo[]> {
	const rows = await db
		.select()
		.from(ssoIdentities)
		.where(eq(ssoIdentities.userId, userId))
		.orderBy(ssoIdentities.createdAt);
	return rows.map((row) => ({
		id: row.id,
		issuer: row.issuer,
		email: row.email,
		createdAt: row.createdAt,
		lastLoginAt: row.lastLoginAt,
	}));
}

/**
 * Unlink an identity. Refuses to remove the account's last remaining
 * credential (password, passkey, or another identity must remain).
 */
export async function unlinkSsoIdentity(
	db: DatabaseHandle,
	userId: string,
	id: string,
): Promise<boolean> {
	const [row] = await db
		.select()
		.from(ssoIdentities)
		.where(
			and(eq(ssoIdentities.id, id), eq(ssoIdentities.userId, userId)),
		)
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "That linked identity was not found.");
	}

	const [credential] = await db
		.select({ id: account.id })
		.from(account)
		.where(
			and(
				eq(account.userId, userId),
				eq(account.providerId, "credential"),
			),
		)
		.limit(1);
	const [passkeys, identities] = await Promise.all([
		db
			.select({ id: passkeyCredentials.id })
			.from(passkeyCredentials)
			.where(eq(passkeyCredentials.userId, userId)),
		db
			.select({ id: ssoIdentities.id })
			.from(ssoIdentities)
			.where(eq(ssoIdentities.userId, userId)),
	]);
	if (!credential && passkeys.length === 0 && identities.length <= 1) {
		throw new DomainError(
			"VALIDATION_FAILED",
			"You cannot unlink your last sign-in method. Add a password, passkey, or another identity first.",
		);
	}

	await db
		.delete(ssoIdentities)
		.where(
			and(eq(ssoIdentities.id, id), eq(ssoIdentities.userId, userId)),
		);
	return true;
}
