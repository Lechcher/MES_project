/**
 * Generic OIDC SSO (add-account-2fa-passkey-sso): authorization URL +
 * completion against a fake issuer (jose-signed ID tokens, local JWKS,
 * stubbed fetch). No network, no real provider.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import {
	createLocalJWKSet,
	exportJWK,
	generateKeyPair,
	SignJWT,
} from "jose";
import { type AppConfig, loadConfig, ConfigurationError } from "../config";
import type { DatabaseHandle } from "../db";
import {
	account as accountTable,
	departments,
	passkeyCredentials,
	roles,
	ssoIdentities,
	user,
} from "../db/schema";
import {
	createTestDatabase,
	signUpWithDepartment,
	type TestDatabase,
} from "../db/test-db";
import { createAuth, resolveSession, type Auth } from "./index";
import {
	completeSsoLogin,
	listSsoIdentities,
	ssoAuthorizationUrl,
	unlinkSsoIdentity,
	type SsoDeps,
} from "./sso";

const PASSWORD = "dev-password-2026!";
const ISSUER = "https://idp.example.test";
const REDIRECT_URI = "http://localhost:3100/api/mes/sso/callback";

let testDb: TestDatabase;
let db: DatabaseHandle;
let auth: Auth;
let config: AppConfig;
let departmentId: string;
let seq = 0;

let privateKey: CryptoKey;
let localJwks: ReturnType<typeof createLocalJWKSet>;

/** Claims the fake IdP will assert on the next token exchange. */
let nextClaims: {
	email: string;
	emailVerified: boolean;
	subject: string;
	nonceOverride?: string;
	expired?: boolean;
	wrongIssuer?: boolean;
};

async function signIdToken(nonce: string): Promise<string> {
	const jwt = new SignJWT({
		email: nextClaims.email,
		email_verified: nextClaims.emailVerified,
		nonce: nextClaims.nonceOverride ?? nonce,
	})
		.setProtectedHeader({ alg: "RS256", kid: "test-1" })
		.setIssuer(nextClaims.wrongIssuer ? "https://evil.example.test" : ISSUER)
		.setAudience("mes-client")
		.setSubject(nextClaims.subject)
		.setIssuedAt();
	if (nextClaims.expired) {
		jwt.setExpirationTime(new Date(Date.now() - 120_000));
	} else {
		jwt.setExpirationTime("5m");
	}
	return jwt.sign(privateKey);
}

function fakeDeps(): SsoDeps {
	const fetchFn = (async (input: unknown, init?: RequestInit) => {
		const url = String(input);
		if (url.endsWith("/.well-known/openid-configuration")) {
			return Response.json({
				issuer: ISSUER,
				authorization_endpoint: `${ISSUER}/authorize`,
				token_endpoint: `${ISSUER}/token`,
				jwks_uri: `${ISSUER}/jwks`,
			});
		}
		if (url === `${ISSUER}/token` && init?.method === "POST") {
			const form = new URLSearchParams(String(init.body ?? ""));
			// Recover the nonce the backend stored server-side by re-signing
			// with the nonce from the state lookup the test performs: the
			// fake simply reads the nonce out of the stored transaction via
			// the state we issued (kept in a module map below).
			const state = pendingStates.get(form.get("code") ?? "");
			const idToken = await signIdToken(state?.nonce ?? "missing");
			return Response.json({ id_token: idToken, token_type: "Bearer" });
		}
		return new Response("not found", { status: 404 });
	}) as unknown as typeof fetch;
	return { fetch: fetchFn, jwks: () => localJwks };
}

/** state code → nonce/… collected when the authorization URL is created. */
const pendingStates = new Map<string, { nonce: string }>();

async function startFlow(linkUserId?: string): Promise<{
	state: string;
	code: string;
}> {
	const start = await ssoAuthorizationUrl(
		db,
		config,
		{ redirectUri: REDIRECT_URI, linkUserId },
		fakeDeps(),
	);
	const url = new URL(start.url);
	const state = url.searchParams.get("state") ?? "";
	const nonce = url.searchParams.get("nonce") ?? "";
	const code = `code-${state}`;
	pendingStates.set(code, { nonce });
	return { state, code };
}

async function createAccount(email?: string): Promise<{
	id: string;
	email: string;
}> {
	seq += 1;
	const addr = email ?? `sso${seq}@example.test`;
	const result = await signUpWithDepartment(auth, {
		email: addr,
		password: PASSWORD,
		name: `Sso User ${seq}`,
	});
	await db
		.update(user)
		.set({ departmentId })
		.where(eq(user.id, result.user.id));
	return { id: result.user.id, email: addr };
}

beforeAll(async () => {
	const { privateKey: pk, publicKey } = await generateKeyPair("RS256");
	privateKey = pk;
	const jwk = await exportJWK(publicKey);
	localJwks = createLocalJWKSet({
		keys: [{ ...jwk, kid: "test-1", alg: "RS256", use: "sig" }],
	});

	testDb = await createTestDatabase();
	db = testDb.db;
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
		MES_SSO_ISSUER_URL: ISSUER,
		MES_SSO_CLIENT_ID: "mes-client",
		MES_SSO_CLIENT_SECRET: "test-client-secret",
		MES_SSO_PROVIDER_NAME: "ExampleIdP",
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

describe("SSO configuration", () => {
	test("partial SSO configuration fails fast", () => {
		expect(() =>
			loadConfig({
				NODE_ENV: "test",
				MES_SSO_CLIENT_ID: "only-id",
			}),
		).toThrow(ConfigurationError);
	});

	test("authorization URL carries PKCE/state/nonce", async () => {
		const start = await ssoAuthorizationUrl(
			db,
			config,
			{ redirectUri: REDIRECT_URI },
			fakeDeps(),
		);
		const url = new URL(start.url);
		expect(url.origin + url.pathname).toBe(`${ISSUER}/authorize`);
		expect(url.searchParams.get("response_type")).toBe("code");
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
		expect(url.searchParams.get("code_challenge")).not.toBeNull();
		expect(url.searchParams.get("state")).not.toBeNull();
		expect(url.searchParams.get("nonce")).not.toBeNull();
	});
});

describe("SSO completion", () => {
	test("first sign-in links by verified email and issues a session", async () => {
		const account = await createAccount();
		nextClaims = {
			email: account.email,
			emailVerified: true,
			subject: "sub-1",
		};
		const { state, code } = await startFlow();
		const completed = await completeSsoLogin(
			db,
			config,
			{ code, state },
			{},
			fakeDeps(),
		);
		expect(completed.linked).toBe(true);
		expect(completed.userId).toBe(account.id);
		expect(await resolveSession(db, completed.token)).not.toBeNull();

		const identities = await listSsoIdentities(db, account.id);
		expect(identities).toHaveLength(1);
		expect(identities[0]?.email).toBe(account.email);
	});

	test("returning subject resolves even after the account email changes", async () => {
		const account = await createAccount();
		nextClaims = { email: account.email, emailVerified: true, subject: "sub-2" };
		const first = await startFlow();
		await completeSsoLogin(db, config, first, {}, fakeDeps());

		// Account email moves; the stored subject link must still resolve.
		await db
			.update(user)
			.set({ email: `moved${seq}@example.test` })
			.where(eq(user.id, account.id));
		nextClaims = {
			email: "someone-else@provider.example.test",
			emailVerified: true,
			subject: "sub-2",
		};
		const second = await startFlow();
		const completed = await completeSsoLogin(
			db,
			config,
			second,
			{},
			fakeDeps(),
		);
		expect(completed.userId).toBe(account.id);
		expect(completed.linked).toBe(false);
	});

	test("unknown email is refused and nothing is provisioned", async () => {
		nextClaims = {
			email: "ghost@nowhere.example.test",
			emailVerified: true,
			subject: "sub-ghost",
		};
		const flow = await startFlow();
		await expect(
			completeSsoLogin(db, config, flow, {}, fakeDeps()),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });

		const [ghost] = await db
			.select()
			.from(user)
			.where(eq(user.email, "ghost@nowhere.example.test"));
		expect(ghost).toBeUndefined();
		const identities = await db.select().from(ssoIdentities);
		expect(
			identities.some((i) => i.subject === "sub-ghost"),
		).toBe(false);
	});

	test("unverified email, bad nonce, expired and wrong-issuer tokens fail", async () => {
		const account = await createAccount();
		const base = {
			email: account.email,
			emailVerified: true,
			subject: `sub-bad-${Date.now()}`,
		};

		nextClaims = { ...base, emailVerified: false };
		await expect(
			completeSsoLogin(db, config, await startFlow(), {}, fakeDeps()),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });

		nextClaims = { ...base, nonceOverride: "not-the-nonce" };
		await expect(
			completeSsoLogin(db, config, await startFlow(), {}, fakeDeps()),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });

		nextClaims = { ...base, expired: true };
		await expect(
			completeSsoLogin(db, config, await startFlow(), {}, fakeDeps()),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });

		nextClaims = { ...base, wrongIssuer: true };
		await expect(
			completeSsoLogin(db, config, await startFlow(), {}, fakeDeps()),
		).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
	});

	test("link mode binds to the initiating user, not the email claim", async () => {
		const account = await createAccount();
		nextClaims = {
			email: "person@provider.example.test",
			emailVerified: true,
			subject: "sub-link",
		};
		const flow = await startFlow(account.id);
		const completed = await completeSsoLogin(
			db,
			config,
			flow,
			{},
			fakeDeps(),
		);
		expect(completed.userId).toBe(account.id);
		expect(completed.linked).toBe(true);
	});

	test("unlink refuses to remove the last credential, allows it otherwise", async () => {
		const account = await createAccount();
		const [identity] = await db
			.insert(ssoIdentities)
			.values({
				id: crypto.randomUUID(),
				userId: account.id,
				issuer: ISSUER,
				subject: "sub-only",
				email: account.email,
			})
			.returning();

		// Fresh sign-up accounts hold a password credential: unlink is fine.
		await unlinkSsoIdentity(db, account.id, identity!.id);
		expect(await listSsoIdentities(db, account.id)).toHaveLength(0);

		// Strip password + passkeys: a lone identity cannot be unlinked.
		const lone = await createAccount();
		const [loneIdentity] = await db
			.insert(ssoIdentities)
			.values({
				id: crypto.randomUUID(),
				userId: lone.id,
				issuer: ISSUER,
				subject: "sub-lone",
				email: lone.email,
			})
			.returning();
		await db.delete(accountTable).where(eq(accountTable.userId, lone.id));
		await expect(
			unlinkSsoIdentity(db, lone.id, loneIdentity!.id),
		).rejects.toMatchObject({ code: "VALIDATION_FAILED" });

		// With a passkey present, unlink is allowed again.
		await db.insert(passkeyCredentials).values({
			id: crypto.randomUUID(),
			userId: lone.id,
			credentialId: `cred-lone-${lone.id}`,
			publicKey: "AAAA",
			name: "Key",
		});
		await unlinkSsoIdentity(db, lone.id, loneIdentity!.id);
		expect(await listSsoIdentities(db, lone.id)).toHaveLength(0);
	});
});
