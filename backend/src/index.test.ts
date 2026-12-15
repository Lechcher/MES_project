/**
 * Service end-to-end.
 *
 * Exercises the running Elysia application over HTTP: the health check, the
 * versioned GraphQL endpoint, CORS, the authenticated export download route,
 * the attachment file routes, and the SSE change-event stream.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { type Auth, createAuth } from "./auth";
import { type AppConfig, loadConfig } from "./config";
import type { DatabaseHandle } from "./db";
import {
	exportArtifacts,
	roles,
	session,
	tasks,
	user,
	userRoles,
} from "./db/schema";
import {
	createTestDatabase,
	insertRoleWithDefaultGrants,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "./db/test-db";
import { type ChangeBus, createChangeBus } from "./events/event-bus";
import { createService, resolveClientIp } from "./index";
import { createMemoryStore } from "./storage/s3";
import { fixtureBytes } from "./files/upload-fixtures";

const TMP_ROOT = join(tmpdir(), "mes-service-tests");
let testDb: TestDatabase;

let app: ReturnType<typeof createService>;
let db: DatabaseHandle;
let auth: Auth;
let config: AppConfig;
let events: ChangeBus;
/** In-memory object store injected into the service for the file routes. */
const attachmentStore = createMemoryStore();

function post(
	path: string,
	body: string,
	headers: Record<string, string> = {},
) {
	return app.handle(
		new Request(`http://localhost:3001${path}`, {
			method: "POST",
			headers: { "content-type": "application/json", ...headers },
			body,
		}),
	);
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	config = loadConfig({
		NODE_ENV: "test",
		MES_DATABASE_URL: testDb.connectionString,
		MES_WEB_ORIGIN: "http://localhost:3000",
	});
	db = testDb.db;
	// The role carries its documented default grants: authorization reads
	// the permission matrix, so a grant-less role would grant nothing.
	await insertRoleWithDefaultGrants(db, "EMPLOYEE");
	auth = createAuth(db, config);
	events = createChangeBus();
	app = createService({ db, auth, config, events, attachmentStore });
});

afterAll(async () => {
	await testDb.close();
});

describe("health check", () => {
	test("reports the service as up", async () => {
		const response = await app.handle(
			new Request("http://localhost:3001/health"),
		);
		expect(response.status).toBe(200);

		const body = (await response.json()) as {
			status: string;
			service: string;
			env?: string;
		};
		expect(body.status).toBe("ok");
		expect(body.service).toBe("mes-backend");
		// The health body names no runtime environment (2026-12 retest I-3).
		expect(body.env).toBeUndefined();
	});
});

describe("baseline response headers", () => {
	test("health responses carry nosniff and no framework banner", async () => {
		const response = await app.handle(
			new Request("http://localhost:3001/health"),
		);
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("x-powered-by")).toBeNull();
	});

	test("graphql responses carry nosniff", async () => {
		const response = await post(
			"/api/v1/graphql",
			JSON.stringify({ query: "{ viewer { user { id } } }" }),
		);
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("x-powered-by")).toBeNull();
	});

	test("file route responses carry nosniff", async () => {
		const response = await app.handle(
			new Request("http://localhost:3001/api/v1/files/tasks/bogus-key"),
		);
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
	});

	test("unmatched routes carry nosniff", async () => {
		const response = await app.handle(
			new Request("http://localhost:3001/zzz-nope"),
		);
		expect(response.status).toBe(404);
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
	});
});

describe("CORS", () => {
	test("answers a preflight with the configured origin", async () => {
		const response = await app.handle(
			new Request("http://localhost:3001/api/v1/graphql", {
				method: "OPTIONS",
			}),
		);
		expect(response.status).toBe(204);
		expect(response.headers.get("access-control-allow-origin")).toBe(
			"http://localhost:3000",
		);
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		expect(response.headers.get("access-control-allow-methods")).toContain(
			"POST",
		);
	});
});

describe("GraphQL endpoint", () => {
	test("executes a query over HTTP", async () => {
		const response = await post(
			"/api/v1/graphql",
			JSON.stringify({ query: "{ viewer { user { id } } }" }),
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("application/json");

		const body = (await response.json()) as { data: { viewer: unknown } };
		expect(body.data.viewer).toBeNull();
	});

	test("reports partial failures in the errors array", async () => {
		const response = await post(
			"/api/v1/graphql",
			JSON.stringify({ query: "{ notAField }" }),
		);
		const body = (await response.json()) as {
			data: unknown;
			errors: { extensions?: { code?: string } }[];
		};
		expect(body.errors?.length).toBeGreaterThan(0);
		expect(body.errors[0]?.extensions?.code).toBe("VALIDATION_FAILED");
	});

	test("rejects a non-JSON body", async () => {
		const response = await post("/api/v1/graphql", "not json");
		expect(response.status).toBe(400);
		const body = (await response.json()) as {
			errors: { extensions?: { code?: string } }[];
		};
		expect(body.errors[0]?.extensions?.code).toBe("VALIDATION_FAILED");
	});

	test("rejects a body with no query", async () => {
		const response = await post(
			"/api/v1/graphql",
			JSON.stringify({ variables: {} }),
		);
		const body = (await response.json()) as {
			errors: { extensions?: { code?: string } }[];
		};
		expect(body.errors[0]?.extensions?.code).toBe("VALIDATION_FAILED");
	});

	test("requires a session for protected operations", async () => {
		const response = await post(
			"/api/v1/graphql",
			JSON.stringify({ query: "{ ticketStates { code } }" }),
		);
		const body = (await response.json()) as {
			errors: { extensions?: { code?: string } }[];
		};
		expect(body.errors[0]?.extensions?.code).toBe("UNAUTHENTICATED");
	});
});

describe("attachment file routes", () => {
	let taskId: string;

	beforeAll(async () => {
		const userId = crypto.randomUUID();
		const { userRoles } = await import("./db/schema");
		await db.insert(user).values({
			id: userId,
			name: "Attachment Uploader",
			email: `uploader-${userId}@example.test`,
			userCode: `UP-${userId.slice(0, 6)}`,
			departmentId: TEST_DEPARTMENT_ID,
			isActive: true,
			emailVerified: true,
		});
		await db.insert(userRoles).values({
			id: crypto.randomUUID(),
			userId,
			roleId: "role-EMPLOYEE",
		});
		await db.insert(session).values({
			id: crypto.randomUUID(),
			token: "upload-token",
			userId,
			expiresAt: new Date(Date.now() + 60_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: null,
			userAgent: null,
		});
		taskId = "7f5d2d1e-0b1c-4b9e-8f3a-1c2d3e4f5a6b";
		await db.insert(tasks).values({
			id: taskId,
			taskCode: "T202510-9001",
			title: "Upload ticket",
			description: null,
			projectId: null,
			taskType: "MULTI_DAY",
			priority: "MEDIUM",
			state: "ACT",
			createdBy: userId,
			assignedTo: userId,
			departmentId: null,
			startDate: null,
			endDate: null,
			extendedDeadline: null,
			progressPercentage: 10,
			isUrgentHourly: false,
			isExtensionRequested: false,
			isOverdue: false,
			isLateSubmission: false,
			approvedBy: null,
			approvedAt: null,
			reviewedBy: null,
			reviewedAt: null,
			deletedAt: null,
			createdAt: new Date(),
			updatedAt: new Date(),
		});
	});

	function multipart(files: { name: string; type: string; body?: string }[]) {
		const form = new FormData();
		form.set("taskId", taskId);
		for (const file of files) {
			const body = file.body ?? fixtureBytes(file.name);
			form.append("files", new File([body], file.name, { type: file.type }));
		}
		return new Request("http://localhost:3001/api/v1/files", {
			method: "POST",
			headers: { authorization: "Bearer upload-token" },
			body: form,
		});
	}

	test("stores many files of different formats in one request", async () => {
		const response = await app.handle(
			multipart([
				{ name: "photo.png", type: "image/png" },
				{ name: "clip.mp4", type: "video/mp4" },
				{ name: "notes.csv", type: "text/csv" },
				{
					name: "deck.pptx",
					type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
				},
				{ name: "archive.zip", type: "application/zip" },
			]),
		);
		expect(response.status).toBe(200);

		const body = (await response.json()) as {
			files: { id: string; url: string; sizeBytes: number }[];
			failures: { code: string }[];
		};
		expect(body.files).toHaveLength(5);
		expect(body.failures).toHaveLength(0);
		for (const record of body.files) {
			expect(record.url.startsWith(`tasks/${taskId}/`)).toBe(true);
			expect(record.sizeBytes).toBeGreaterThan(0);
			expect(await attachmentStore.exists(record.url)).toBe(true);
		}
	});

	test("keeps the valid files when one file in the batch is rejected", async () => {
		const response = await app.handle(
			multipart([
				{ name: "good.png", type: "image/png" },
				{ name: "payload.exe", type: "application/octet-stream", body: "x" },
				{ name: "empty.txt", type: "text/plain", body: "" },
				{ name: "better.pdf", type: "application/pdf" },
			]),
		);
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			files: { url: string; sizeBytes: number }[];
			failures: { code: string }[];
		};

		expect(body.files).toHaveLength(2);
		expect(body.failures.map((failure) => failure.code)).toEqual([
			"BLOCKED_FORMAT",
			"EMPTY_FILE",
		]);
		for (const record of body.files) {
			expect(await attachmentStore.exists(record.url)).toBe(true);
		}
	});

	test("rejects an upload without a session", async () => {
		const form = new FormData();
		form.set("taskId", taskId);
		form.append(
			"files",
			new File(["bytes"], "photo.png", { type: "image/png" }),
		);
		const response = await app.handle(
			new Request("http://localhost:3001/api/v1/files", {
				method: "POST",
				body: form,
			}),
		);
		expect(response.status).toBe(401);
	});

	test("streams a stored attachment inline and on demand as a download", async () => {
		const upload = await app.handle(
			multipart([
				{ name: "photo.png", type: "image/png" },
			]),
		);
		const created = (await upload.json()) as {
			files: { url: string }[];
		};
		const key = created.files[0]?.url;
		expect(key).toBeDefined();

		const inline = await app.handle(
			new Request(
				`http://localhost:3001/api/v1/files/${encodeURIComponent(key ?? "")}`,
				{
					headers: { authorization: "Bearer upload-token" },
				},
			),
		);
		expect(inline.status).toBe(200);
		expect(inline.headers.get("content-type")).toBe("image/png");
		expect(inline.headers.get("content-disposition")).toContain("inline");
		expect(inline.headers.get("accept-ranges")).toBe("bytes");
		expect(new Uint8Array(await inline.arrayBuffer())).toEqual(
			fixtureBytes("photo.png") as Uint8Array<ArrayBuffer>,
		);

		const download = await app.handle(
			new Request(
				`http://localhost:3001/api/v1/files/${encodeURIComponent(key ?? "")}?download=1`,
				{ headers: { authorization: "Bearer upload-token" } },
			),
		);
		expect(download.status).toBe(200);
		expect(download.headers.get("content-disposition")).toContain("attachment");
	});

	test("requires a session to download", async () => {
		const response = await app.handle(
			new Request("http://localhost:3001/api/v1/files/tasks/anything"),
		);
		expect(response.status).toBe(401);
	});

	test("reports an unknown key as missing", async () => {
		const response = await app.handle(
			new Request(
				"http://localhost:3001/api/v1/files/tasks/task-1/nothing.png",
				{ headers: { authorization: "Bearer upload-token" } },
			),
		);
		expect(response.status).toBe(404);
	});
});

/** An account with a live session and the given roles, for the export route. */
async function accountWithToken(name: string, roleCodes: string[]) {
	const userId = crypto.randomUUID();
	await db.insert(user).values({
		id: userId,
		name,
		email: `export-${userId}@example.test`,
		userCode: `EX-${userId.slice(0, 6)}`,
		departmentId: TEST_DEPARTMENT_ID,
		isActive: true,
		emailVerified: true,
	});
	for (const code of roleCodes) {
		await insertRoleWithDefaultGrants(db, code);
		await db.insert(userRoles).values({
			id: crypto.randomUUID(),
			userId,
			roleId: `role-${code}`,
		});
	}
	const token = `serve-token-${crypto.randomUUID()}`;
	await db.insert(session).values({
		id: crypto.randomUUID(),
		token,
		userId,
		expiresAt: new Date(Date.now() + 60_000),
		createdAt: new Date(),
		updatedAt: new Date(),
		ipAddress: null,
		userAgent: null,
	});
	return { userId, token };
}

/** A recorded CSV artifact on disk, owned by a fresh account. */
async function recordArtifact() {
	const { promises: fs } = await import("node:fs");
	const directory = join(TMP_ROOT, `mes-exports-${crypto.randomUUID()}`);
	const filePath = join(directory, "report.csv");
	await fs.mkdir(directory, { recursive: true });
	await fs.writeFile(filePath, "code,state\nT-1,ACT\n");

	const owner = await accountWithToken("Artifact Owner", ["EMPLOYEE"]);
	const artifactId = crypto.randomUUID();
	await db.insert(exportArtifacts).values({
		id: artifactId,
		userId: owner.userId,
		fileName: "report.csv",
		mimeType: "text/csv",
		format: "CSV",
		storagePath: filePath,
		byteSize: 18,
	});
	return { artifactId, directory, ownerToken: owner.token };
}

describe("export download route", () => {
	test("requires authentication", async () => {
		const response = await app.handle(
			new Request("http://localhost:3001/api/v1/exports/anything"),
		);
		expect(response.status).toBe(401);
	});

	test("returns 404 for an unknown artifact when authenticated", async () => {
		const token = `export-token-${crypto.randomUUID()}`;
		const { session, user: userTable } = await import("./db/schema");
		const userId = crypto.randomUUID();

		await db.insert(userTable).values({
			id: userId,
			name: "Export Reader",
			email: `export-${userId}@example.test`,
			userCode: `EX-${userId.slice(0, 6)}`,
			departmentId: TEST_DEPARTMENT_ID,
			isActive: true,
			emailVerified: true,
		});
		await db.insert(session).values({
			id: crypto.randomUUID(),
			token,
			userId,
			expiresAt: new Date(Date.now() + 60_000),
			createdAt: new Date(),
			updatedAt: new Date(),
			ipAddress: null,
			userAgent: null,
		});

		const response = await app.handle(
			new Request("http://localhost:3001/api/v1/exports/unknown-id", {
				headers: { authorization: `Bearer ${token}` },
			}),
		);
		expect(response.status).toBe(404);
	});

	test("serves a recorded artifact to its authenticated owner", async () => {
		const { artifactId, directory, ownerToken } = await recordArtifact();

		const response = await app.handle(
			new Request(`http://localhost:3001/api/v1/exports/${artifactId}`, {
				headers: { authorization: `Bearer ${ownerToken}` },
			}),
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/csv");
		expect(response.headers.get("content-disposition")).toContain("report.csv");
		expect(await response.text()).toContain("T-1,ACT");

		rmSync(directory, { recursive: true, force: true });
	});

	test("a super admin serves another viewer's artifact; an outsider gets 404", async () => {
		const { artifactId, directory } = await recordArtifact();
		const admin = await accountWithToken("Artifact Admin", ["SUPER_ADMIN"]);
		const outsider = await accountWithToken("Artifact Outsider", ["EMPLOYEE"]);

		const asAdmin = await app.handle(
			new Request(`http://localhost:3001/api/v1/exports/${artifactId}`, {
				headers: { authorization: `Bearer ${admin.token}` },
			}),
		);
		expect(asAdmin.status).toBe(200);
		expect(await asAdmin.text()).toContain("T-1,ACT");

		const asOutsider = await app.handle(
			new Request(`http://localhost:3001/api/v1/exports/${artifactId}`, {
				headers: { authorization: `Bearer ${outsider.token}` },
			}),
		);
		expect(asOutsider.status).toBe(404);

		rmSync(directory, { recursive: true, force: true });
	});
});

/**
 * Insert a user with a live session and return its bearer token.
 * Pass a role code to make the viewer able to invoke role-gated operations.
 */
async function authenticatedToken(roleCode?: string): Promise<string> {
	const token = `events-token-${crypto.randomUUID()}`;
	const {
		roles: rolesTable,
		session,
		user: userTable,
		userRoles,
	} = await import("./db/schema");
	const userId = crypto.randomUUID();
	await db.insert(userTable).values({
		id: userId,
		name: "Stream Reader",
		email: `stream-${userId}@example.test`,
		userCode: `ST-${userId.slice(0, 6)}`,
		departmentId: TEST_DEPARTMENT_ID,
		isActive: true,
		emailVerified: true,
	});
	if (roleCode) {
		// The role carries its documented default grants: authorization
		// reads the permission matrix, so a grant-less role grants nothing.
		const roleId = await insertRoleWithDefaultGrants(db, roleCode);
		await db.insert(userRoles).values({
			id: crypto.randomUUID(),
			userId,
			roleId,
		});
	}
	await db.insert(session).values({
		id: crypto.randomUUID(),
		token,
		userId,
		expiresAt: new Date(Date.now() + 60_000),
		createdAt: new Date(),
		updatedAt: new Date(),
		ipAddress: null,
		userAgent: null,
	});
	return token;
}

/** Read one SSE frame off an open stream as text. */
async function readFrame(
	reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<string> {
	const { value } = await reader.read();
	expect(value).toBeDefined();
	return new TextDecoder().decode(value);
}

/**
 * The stream is exercised over a real HTTP listener, not `app.handle`: the
 * browser opens a long-lived connection and reads frames as they are pushed,
 * which is the only path that proves frames actually flow incrementally
 * instead of arriving as one buffered blob.
 */
describe("change-event stream", () => {
	const listener: {
		server?: { port?: number; stop(force?: boolean): void };
	} = {};
	let baseUrl: string;

	beforeAll(() => {
		// An ephemeral port, so a busy machine cannot collide with another run.
		// Elysia's listen hands the running server to its callback.
		app.listen({ port: 0, hostname: "127.0.0.1" }, (server) => {
			listener.server = server;
		});
		const port = listener.server?.port;
		if (port === undefined) throw new Error("listener did not start");
		baseUrl = `http://127.0.0.1:${port}`;
	});

	afterAll(() => {
		listener.server?.stop(true);
	});

	function openEventStream(token: string | null): Promise<Response> {
		return fetch(`${baseUrl}/api/v1/events`, {
			headers: token ? { authorization: `Bearer ${token}` } : {},
		});
	}

	test("requires authentication", async () => {
		const response = await openEventStream(null);
		expect(response.status).toBe(401);
	});

	test("opens an event stream that carries bus publications", async () => {
		const token = await authenticatedToken();
		const response = await openEventStream(token);
		expect(response.status).toBe(200);
		expect(response.headers.get("content-type")).toContain("text/event-stream");
		expect(response.headers.get("cache-control")).toContain("no-transform");

		const reader = response.body?.getReader();
		if (!reader) throw new Error("missing stream body");
		expect(await readFrame(reader)).toContain("event: connected");

		// The stream handler and the GraphQL layer share the service's bus, so
		// publishing here is what a mutation would do after committing.
		events.publish("tickets");
		const frame = await readFrame(reader);
		expect(frame).toContain("event: change");
		expect(frame).toContain('data: {"area":"tickets"}');

		await reader.cancel();
	});

	test("a successful mutation publishes its area to open streams", async () => {
		const token = await authenticatedToken("SUPER_ADMIN");
		const stream = await openEventStream(token);
		const reader = stream.body?.getReader();
		if (!reader) throw new Error("missing stream body");
		await readFrame(reader); // connected frame

		const mutation = await fetch(`${baseUrl}/api/v1/graphql`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				authorization: `Bearer ${token}`,
			},
			body: JSON.stringify({
				query: /* GraphQL */ `
          mutation RegisterLeave($input: RegisterLeaveInput!) {
            registerLeave(input: $input) {
              id
              leaveCode
            }
          }
        `,
				variables: {
					input: {
						leaveCode: "AL",
						startDate: "2026-03-02T00:00:00.000Z",
						endDate: "2026-03-03T00:00:00.000Z",
						reason: "Family matter",
					},
				},
			}),
		});
		const body = (await mutation.json()) as {
			data: { registerLeave: { id: string } | null } | null;
			errors?: { extensions?: { code?: string } }[];
		};
		expect(body.errors).toBeUndefined();
		expect(body.data?.registerLeave?.id).toBeDefined();

		const frame = await readFrame(reader);
		expect(frame).toContain("event: change");
		expect(frame).toContain('data: {"area":"leave"}');

		await reader.cancel();
	});

	test("a rejected mutation publishes nothing", async () => {
		// A stream is open, but the mutation itself runs without a session and
		// fails: nothing changed, so no area event may be published.
		const token = await authenticatedToken("SUPER_ADMIN");
		const stream = await openEventStream(token);
		const reader = stream.body?.getReader();
		if (!reader) throw new Error("missing stream body");
		await readFrame(reader); // connected frame

		const rejected = await fetch(`${baseUrl}/api/v1/graphql`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({
				query: /* GraphQL */ `
          mutation {
            registerLeave(input: { leaveCode: AL, startDate: "2026-03-02T00:00:00.000Z", endDate: "2026-03-03T00:00:00.000Z", reason: "No session" }) {
              id
            }
          }
        `,
			}),
		});
		const body = (await rejected.json()) as {
			errors?: { extensions?: { code?: string } }[];
		};
		expect(body.errors?.[0]?.extensions?.code).toBe("UNAUTHENTICATED");

		const outcome = await Promise.race([
			reader.read(),
			Bun.sleep(200).then(() => "quiet" as const),
		]);
		expect(outcome).toBe("quiet");

		await reader.cancel();
	});
});

describe("trusted-proxy client IP resolution (2026-12 audit N1)", () => {
	test("a spoofed forwarded header from an untrusted peer is ignored", () => {
		expect(
			resolveClientIp("203.0.113.5", "198.51.100.1", ["10.0.0.1"]),
		).toBe("203.0.113.5");
		expect(resolveClientIp("203.0.113.5", "198.51.100.1", [])).toBe(
			"203.0.113.5",
		);
	});

	test("the forwarded client is used only via a trusted peer", () => {
		expect(
			resolveClientIp("10.0.0.1", "198.51.100.1, 10.0.0.2", ["10.0.0.1"]),
		).toBe("198.51.100.1");
		expect(resolveClientIp(null, "198.51.100.1", ["10.0.0.1"])).toBeNull();
	});
});

describe("the library change-email endpoint is refused (2026-12 audit N6)", () => {
	test("POST /api/auth/change-email with a valid session changes nothing", async () => {
		const token = await authenticatedToken();
		const [sessionRow] = await db
			.select({ userId: session.userId })
			.from(session)
			.where(eq(session.token, token));
		const [before] = await db
			.select({ email: user.email })
			.from(user)
			.where(eq(user.id, sessionRow.userId));

		const response = await app.handle(
			new Request("http://localhost:3001/api/auth/change-email", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					authorization: `Bearer ${token}`,
				},
				body: JSON.stringify({ newEmail: "attacker@example.test" }),
			}),
		);
		expect(response.status).toBe(404);

		const [after] = await db
			.select({ email: user.email })
			.from(user)
			.where(eq(user.id, sessionRow.userId));
		expect(after.email).toBe(before.email);
	});
});
