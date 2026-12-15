/**
 * File route tests.
 *
 * Exercises the upload and download handlers against the in-memory store and a
 * real SQLite database built from the project migration, so authorization,
 * validation and the recorded rows are all covered without a network.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { ROLE_CODES } from "../db/enums";
import { attachments, departments, roles, user, userRoles } from "../db/schema";
import { createTestDatabase, type TestDatabase } from "../db/test-db";
import { createContext, type ViewerContext } from "../graphql/context";
import { createMemoryStore } from "../storage/s3";
import { fakeFile } from "./upload-fixtures";
import type { FileRouteDependencies } from "./attachments";
import {
	downloadAttachment,
	sanitizeFileName,
	uploadAttachments,
	validateUpload,
} from "./attachments";

let testDb: TestDatabase;
const config: AppConfig = loadConfig({ NODE_ENV: "test" });
const STORE = createMemoryStore();

let db: DatabaseHandle;

let employeeCtx: ViewerContext;

function deps(
	overrides: Partial<FileRouteDependencies> = {},
): FileRouteDependencies {
	return {
		db,
		config,
		store: STORE,
		...overrides,
		auth: {
			resolveSession: async (_database, token) =>
				token === "employee-token"
					? { viewer: employeeCtx.viewer, session: employeeCtx.session }
					: token === "head-token"
						? {
								viewer: {
									id: "u-head",
									userCode: "H1",
									fullName: "Helen Head",
									email: "head@example.com",
									departmentId: "dept-a",
									isActive: true,
									roleCodes: ["DEPT_HEAD" as const],
								},
								session: null,
							}
						: token === "admin-token"
						? {
								viewer: {
									id: "u-admin",
									userCode: "AD",
									fullName: "Ada Admin",
									email: "admin@example.com",
									departmentId: "dept-a",
									isActive: true,
									roleCodes: ["SUPER_ADMIN" as const],
								},
								session: null,
							}
						: token === "other-token"
							? {
									viewer: {
										id: "u-other",
										userCode: "OT",
										fullName: "Outsider",
										email: "other@example.com",
										departmentId: "dept-a",
										isActive: true,
										roleCodes: ["EMPLOYEE" as const],
									},
									session: null,
								}
							: null,
		},
	};
}

function request(token?: string): Request {
	return new Request("http://localhost:3001/api/v1/files", {
		method: "POST",
		headers: token ? { authorization: `Bearer ${token}` } : {},
	});
}

beforeAll(async () => {
	testDb = await createTestDatabase();
	db = testDb.db;

	await db.insert(departments).values({
		id: "dept-a",
		code: "A",
		name: "Department A",
		departmentType: "DEPARTMENT",
		autoForkingEnabled: false,
	});
	await db
		.insert(roles)
		.values(
			ROLE_CODES.map((code) => ({ id: `role-${code}`, code, name: code })),
		);
	await db.insert(user).values({
		id: "u-e1",
		name: "Employee One",
		email: "e1@example.com",
		userCode: "E1",
		departmentId: "dept-a",
		isActive: true,
	});
	await db.insert(userRoles).values({
		id: "ur-e1",
		userId: "u-e1",
		roleId: "role-EMPLOYEE",
	});
	await db.insert(user).values({
		id: "u-head",
		name: "Helen Head",
		email: "head@example.com",
		userCode: "H1",
		departmentId: "dept-a",
		isActive: true,
	});
	await db.insert(userRoles).values({
		id: "ur-head",
		userId: "u-head",
		roleId: "role-DEPT_HEAD",
	});
	// A violation ticket the Department Head filed, so the route's
	// violation-owner branch has a record to attach to.
	await db.$client.query(
		`INSERT INTO violation_tickets (id, code, user_id, department_id, issued_by, state, decision_reason)
		 VALUES ('viol-1', 'V202510-0001', 'u-e1', 'dept-a', 'u-head', 'REQ', 'Reason.')`,
	);
	await db.$client.query(
		`INSERT INTO tasks (id, task_code, title, task_type, state, created_by, assigned_to, department_id, progress_percentage)
		 VALUES ('task-1', 'T202510-0001', 'Wireframe the dashboard', 'MULTI_DAY', 'ACT', 'u-e1', 'u-e1', 'dept-a', 40)`,
	);
	// A completion request the ticket's evidence is attached to, so the route's
	// completion-owner branches have the record they resolve through.
	await db.$client.query(
		`INSERT INTO task_completion_requests (id, task_id, requested_by, scope, title, state)
		 VALUES ('tcr-1', 'task-1', 'u-e1', 'MILESTONE', 'Stage 1', 'REJ')`,
	);

	employeeCtx = createContext({
		db,
		config,
		request: { ipAddress: null, userAgent: null },
		viewer: {
			id: "u-e1",
			userCode: "E1",
			fullName: "Employee One",
			email: "e1@example.com",
			departmentId: "dept-a",
			isActive: true,
			roleCodes: ["EMPLOYEE"],
		},
	});
});

afterAll(async () => {
	await testDb.close();
});

describe("file names", () => {
	test("strips directory components", () => {
		expect(sanitizeFileName("../../etc/passwd")).toBe("passwd");
		expect(sanitizeFileName("a/b/c/photo.png")).toBe("photo.png");
	});

	test("replaces unsafe characters", () => {
		expect(sanitizeFileName("my report (final).pdf")).toBe(
			"my_report__final_.pdf",
		);
	});

	test("never begins with a dot", () => {
		expect(sanitizeFileName(".htaccess")).toBe("_htaccess");
		expect(sanitizeFileName("..")).toBe("_");
	});

	test("falls back to a placeholder", () => {
		expect(sanitizeFileName("")).toBe("file");
		expect(sanitizeFileName("/")).toBe("file");
	});
});

describe("upload validation", () => {
	const limits = {
		maxFileBytes: config.uploadMaxFileBytes,
		maxFilesPerRequest: config.uploadMaxFilesPerRequest,
		index: 0,
	};

	test("accepts a wide mixed-format batch", async () => {
		for (const file of [
			fakeFile("photo.png", "image/png", 10),
			fakeFile("report.pdf", "application/pdf", 10),
			fakeFile("clip.mp4", "video/mp4", 10),
			fakeFile("song.mp3", "audio/mpeg", 10),
			fakeFile("bundle.zip", "application/zip", 10),
			fakeFile("readme.md", "text/markdown", 10),
			fakeFile("notes.csv", "text/csv", 10),
			fakeFile("data.json", "application/json", 10),
			fakeFile("brief.doc", "application/msword", 10),
			fakeFile(
				"brief.docx",
				"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
				10,
			),
		]) {
			expect(await validateUpload(file, limits)).toBeNull();
		}
	});

	test("rejects active content whatever its declared type", async () => {
		for (const [name, type] of [
			["evil.svg", "image/svg+xml"],
			["evil.html", "text/html"],
			["evil.htm", "text/html"],
			["evil.xhtml", "application/xhtml+xml"],
		]) {
			expect(
				(await validateUpload(fakeFile(name, type, 10), limits))?.code,
			).toBe("BLOCKED_FORMAT");
		}
	});

	test("rejects a file whose bytes disagree with its extension", async () => {
		// A .png file whose bytes are actually PDF is rejected.
		const pngBytes = new Uint8Array([
			0x25, 0x50, 0x44, 0x46, // %PDF
			0x00, 0x00, 0x00, 0x00,
		]);
		expect(
			(
				await validateUpload(
					{
						name: "photo.png",
						type: "image/png",
						size: pngBytes.length,
						arrayBuffer: async () => pngBytes.buffer as ArrayBuffer,
					},
					limits,
				)
			)?.code,
		).toBe("TYPE_MISMATCH");
		expect(
			(await validateUpload(fakeFile("notes.csv", "text/csv", 0), limits))
				?.code,
		).toBe("EMPTY_FILE");
	});

	test("rejects media/audio whose bytes disagree with the extension (N32)", async () => {
		const pngBytes = new Uint8Array([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		]);
		expect(
			(
				await validateUpload(
					{
						name: "song.mp3",
						type: "audio/mpeg",
						size: pngBytes.length,
						arrayBuffer: async () => pngBytes.buffer as ArrayBuffer,
					},
					limits,
				)
			)?.code,
		).toBe("TYPE_MISMATCH");

		const id3Bytes = new Uint8Array([0x49, 0x44, 0x33, 0x00, 0x00, 0x00, 0x00, 0x00]);
		expect(
			(
				await validateUpload(
					{
						name: "clip.mp4",
						type: "video/mp4",
						size: id3Bytes.length,
						arrayBuffer: async () => id3Bytes.buffer as ArrayBuffer,
					},
					limits,
				)
			)?.code,
		).toBe("TYPE_MISMATCH");
	});

	test("rejects executables and their relatives", async () => {
		for (const name of [
			"payload.exe",
			"run.bat",
			"installer.msi",
			"lib.dll",
			"script.ps1",
		]) {
			expect(
				(
					await validateUpload(
						fakeFile(name, "application/octet-stream", 10),
						limits,
					)
				)?.code,
			).toBe("BLOCKED_FORMAT");
		}
	});

	test("rejects a MIME type that disagrees with the extension", async () => {
		expect(
			(
				await validateUpload(
					fakeFile("photo.png", "application/zip", 10),
					limits,
				)
			)?.code,
		).toBe("TYPE_MISMATCH");
		expect(
			(
				await validateUpload(
					fakeFile("notes.csv", "application/vnd.ms-excel", 10),
					limits,
				)
			)?.code,
		).toBe("TYPE_MISMATCH");
	});

	test("accepts an undeclared content type", async () => {
		expect(
			await validateUpload(
				fakeFile("photo.png", "application/octet-stream", 10),
				limits,
			),
		).toBeNull();
	});

	test("rejects an empty file", async () => {
		expect(
			(
				await validateUpload(fakeFile("empty.txt", "text/plain", 0), limits)
			)?.code,
		).toBe("EMPTY_FILE");
	});

	test("rejects a file over the per-file limit", async () => {
		expect(
			(
				await validateUpload(
					fakeFile("big.zip", "application/zip", config.uploadMaxFileBytes + 1),
					limits,
				)
			)?.code,
		).toBe("FILE_TOO_LARGE");
	});

	test("rejects a file past the per-request count limit", async () => {
		expect(
			(
				await validateUpload(fakeFile("extra.pdf", "application/pdf", 10), {
					...limits,
					index: config.uploadMaxFilesPerRequest,
				})
			)?.code,
		).toBe("TOO_MANY_FILES");
	});
});

describe("upload route", () => {
	test("rejects a request without a session before storing anything", async () => {
		const before = STORE.writeCalls.length;
		const outcome = await uploadAttachments(deps(), request(), {
			taskId: "task-1",
			files: [fakeFile("photo.png", "image/png", 4)],
		});
		expect(outcome.status).toBe(401);
		expect(STORE.writeCalls).toHaveLength(before);
	});

	test("stores a mixed-format batch and records one row per file", async () => {
		const outcome = await uploadAttachments(deps(), request("employee-token"), {
			taskId: "task-1",
			files: [
				fakeFile("photo.png", "image/png", 3),
				fakeFile("clip.mp4", "video/mp4", 4),
				fakeFile("notes.csv", "text/csv", 5),
			],
		});
		expect(outcome.status).toBe(200);
		const body = outcome.body as {
			files: {
				id: string;
				url: string;
				fileName: string;
				mimeType: string;
				sizeBytes: number;
			}[];
			failures: unknown[];
		};
		expect(body.files).toHaveLength(3);
		expect(body.failures).toHaveLength(0);

		for (const record of body.files) {
			expect(record.url).toMatch(
				/^tasks\/task-1\/[0-9a-f-]{36}-[A-Za-z0-9._-]+$/,
			);
			expect(record.url).not.toContain("..");
			expect(record.sizeBytes).toBeGreaterThan(0);
			expect(record.mimeType).not.toBe("");
		}

		const rows = await db.select().from(attachments);
		const stored = rows.filter((row) => row.ownerId === "task-1");
		expect(stored).toHaveLength(3);
		for (const row of stored) {
			expect(row.ownerType).toBe("TASK");
			expect(row.sizeBytes).toBeGreaterThan(0);
			expect(row.uploadedBy).toBe("u-e1");
		}
	});

	test("stores the valid files and reports the rejected ones individually", async () => {
		const before = STORE.objects.size;
		const outcome = await uploadAttachments(deps(), request("employee-token"), {
			taskId: "task-1",
			files: [
				fakeFile("good.png", "image/png", 3),
				fakeFile("payload.exe", "application/octet-stream", 3),
				fakeFile("bad-type.png", "application/zip", 3),
				fakeFile("empty.txt", "text/plain", 0),
				fakeFile("better.pdf", "application/pdf", 3),
			],
		});
		expect(outcome.status).toBe(200);
		const body = outcome.body as {
			files: unknown[];
			failures: { code: string }[];
		};
		expect(body.files).toHaveLength(2);
		expect(body.failures.map((failure) => failure.code)).toEqual([
			"BLOCKED_FORMAT",
			"TYPE_MISMATCH",
			"EMPTY_FILE",
		]);
		expect(STORE.objects.size).toBe(before + 2);
	});

	test("rejects a ticket the caller may not read", async () => {
		const outcome = await uploadAttachments(deps(), request("other-token"), {
			taskId: "task-1",
			files: [fakeFile("photo.png", "image/png", 3)],
		});
		expect(outcome.status).toBe(404);
	});

	test("requires a ticket id and at least one file", async () => {
		const missingTask = await uploadAttachments(
			deps(),
			request("employee-token"),
			{ files: [fakeFile("photo.png", "image/png", 3)] },
		);
		expect(missingTask.status).toBe(400);

		const noFiles = await uploadAttachments(deps(), request("employee-token"), {
			taskId: "task-1",
			files: [],
		});
		expect(noFiles.status).toBe(400);
	});

	test("reports an unconfigured store without writing", async () => {
		const outcome = await uploadAttachments(
			deps({ store: null }),
			request("employee-token"),
			{ taskId: "task-1", files: [fakeFile("photo.png", "image/png", 3)] },
		);
		expect(outcome.status).toBe(503);
		expect(outcome.body).toHaveProperty("error");
	});
});

describe("download route", () => {
	test("serves a stored object inline with nosniff", async () => {
		const key = "tasks/task-1/1-photo.png";
		await STORE.write(key, new Uint8Array([1, 2, 3]));
		await db.$client.query(
			`INSERT INTO attachments (id, owner_type, owner_id, url, file_name, mime_type, size_bytes, uploaded_by)
			 VALUES ('att-1', 'TASK', 'task-1', '${key}', 'photo.png', 'image/png', 3, 'u-e1')`,
		);
		const outcome = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer employee-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(200);
		expect(outcome.headers["content-type"]).toBe("image/png");
		expect(outcome.headers["x-content-type-options"]).toBe("nosniff");
		expect(outcome.headers["content-disposition"]).toContain("inline");
		expect(outcome.body).toEqual(new Uint8Array([1, 2, 3]));
	});

	test("forces download for non-inline types with nosniff", async () => {
		const key = "tasks/task-1/legacy.svg";
		await STORE.write(key, new Uint8Array([1, 2, 3]));
		await db.$client.query(
			`INSERT INTO attachments (id, owner_type, owner_id, url, file_name, mime_type, size_bytes, uploaded_by)
			 VALUES ('att-legacy', 'TASK', 'task-1', '${key}', 'legacy.svg', 'image/svg+xml', 3, 'u-e1')`,
		);
		const outcome = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer employee-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(200);
		expect(outcome.headers["x-content-type-options"]).toBe("nosniff");
		expect(outcome.headers["content-disposition"]).toContain("attachment");
	});

	test("returns 404 for an out-of-scope attachment", async () => {
		const key = "tasks/task-1/out-of-scope.png";
		await STORE.write(key, new Uint8Array([1]));
		// attachment owned by task-1, but 'other' viewer can't read task-1
		await db.$client.query(
			`INSERT INTO attachments (id, owner_type, owner_id, url, file_name, mime_type, size_bytes, uploaded_by)
			 VALUES ('att-oos', 'TASK', 'task-1', '${key}', 'out.png', 'image/png', 1, 'u-e1')`,
		);
		const outcome = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer other-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(404);
		expect(outcome.body).toEqual({ error: "Attachment not found." });
	});

	test("returns 404 for a key with no attachment record", async () => {
		await STORE.write("orphan/orphan.png", new Uint8Array([1]));
		const outcome = await downloadAttachment(
			deps(),
			new Request("http://localhost:3001/api/v1/files/orphan/orphan.png", {
				headers: { authorization: "Bearer employee-token" },
			}),
			"orphan/orphan.png",
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(404);
	});

	test("asks for a download when ?download=1", async () => {
		const key = "tasks/task-1/2-sheet.xlsx";
		await STORE.write(key, new Uint8Array([4, 5]));
		await db.$client.query(
			`INSERT INTO attachments (id, owner_type, owner_id, url, file_name, mime_type, size_bytes, uploaded_by)
			 VALUES ('att-2', 'TASK', 'task-1', '${key}', 'sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 2, 'u-e1')`,
		);
		const outcome = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}?download=1`, {
				headers: { authorization: "Bearer employee-token" },
			}),
			key,
			new URLSearchParams({ download: "1" }),
		);
		expect(outcome.headers["content-disposition"]).toContain("attachment");
	});

	test("requires a session", async () => {
		const key = "tasks/task-1/3-photo.png";
		await STORE.write(key, new Uint8Array([6]));
		const outcome = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`),
			key,
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(401);
	});

	test("reports an absent object as missing", async () => {
		const outcome = await downloadAttachment(
			deps(),
			new Request("http://localhost:3001/api/v1/files/tasks/task-1/nope.png", {
				headers: { authorization: "Bearer employee-token" },
			}),
			"tasks/task-1/nope.png",
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(404);
	});
});

describe("completion evidence downloads", () => {
	/** Store the object and record the attachment row that owns it. */
	async function seedEvidence(
		id: string,
		ownerType: "TASK_COMPLETION_REQUEST" | "TASK_COMPLETION_DECISION",
		key: string,
		fileName: string,
		mimeType: string,
	): Promise<string> {
		await STORE.write(key, new Uint8Array([7, 8, 9]));
		await db.$client.query(
			`INSERT INTO attachments (id, owner_type, owner_id, url, file_name, mime_type, size_bytes, uploaded_by)
			 VALUES ('${id}', '${ownerType}', 'tcr-1', '${key}', '${fileName}', '${mimeType}', 3, 'u-e1')`,
		);
		return key;
	}

	test("streams an employee's stage evidence to a viewer entitled to the ticket", async () => {
		const key = await seedEvidence(
			"att-stage",
			"TASK_COMPLETION_REQUEST",
			"tasks/task-1/stage-1-teardown.png",
			"teardown.png",
			"image/png",
		);
		const outcome = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer employee-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(200);
		expect(outcome.headers["content-type"]).toBe("image/png");
		expect(outcome.headers["content-disposition"]).toContain("inline");
		expect(outcome.headers["x-content-type-options"]).toBe("nosniff");
	});

	test("streams the reviewer's required-fix file through the same ticket", async () => {
		const key = await seedEvidence(
			"att-fix",
			"TASK_COMPLETION_DECISION",
			"tasks/task-1/stage-1-fix.pdf",
			"fix.pdf",
			"application/pdf",
		);
		const outcome = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer employee-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(200);
		expect(outcome.headers["content-type"]).toBe("application/pdf");
	});

	test("answers not-found when the ticket is outside the viewer's scope", async () => {
		const key = await seedEvidence(
			"att-outside",
			"TASK_COMPLETION_REQUEST",
			"tasks/task-1/stage-2-outside.png",
			"outside.png",
			"image/png",
		);
		const outcome = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer other-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(outcome.status).toBe(404);
		expect(outcome.body).toEqual({ error: "Attachment not found." });
	});

	test("plays recorded media inline and downloads it on demand", async () => {
		const key = await seedEvidence(
			"att-clip",
			"TASK_COMPLETION_REQUEST",
			"tasks/task-1/stage-1-clip.mp4",
			"clip.mp4",
			"video/mp4",
		);
		const inline = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer employee-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(inline.status).toBe(200);
		expect(inline.headers["content-type"]).toBe("video/mp4");
		expect(inline.headers["content-disposition"]).toContain("inline");

		const forced = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}?download=1`, {
				headers: { authorization: "Bearer employee-token" },
			}),
			key,
			new URLSearchParams({ download: "1" }),
		);
		expect(forced.headers["content-disposition"]).toContain("attachment");
	});
});

describe("violation ticket uploads", () => {
	test("stores the signed penalty document under the violation owner", async () => {
		const outcome = await uploadAttachments(
			deps(),
			request("head-token"),
		{
			violationTicketId: "viol-1",
			files: [fakeFile("signed-notice.pdf", "application/pdf", 12)],
		},
	);

		expect(outcome.status).toBe(200);
		const [stored] = await db
			.select()
			.from(attachments)
			.where(eq(attachments.ownerId, "viol-1"));
		expect(stored?.ownerType).toBe("VIOLATION_TICKET");
		expect(stored?.fileName).toBe("signed-notice.pdf");
		expect(stored?.url.startsWith("violations/viol-1/")).toBe(true);
		expect(stored?.sizeBytes).toBe(12);
	});

	test("a caller outside the ticket's scope is refused", async () => {
		const outcome = await uploadAttachments(
			deps(),
			request("other-token"),
			{
				violationTicketId: "viol-1",
				files: [fakeFile("signed-notice.pdf", "application/pdf", 12)],
			},
		);
		expect(outcome.status).toBe(403);
	});

	test("naming both owners is refused", async () => {
		const outcome = await uploadAttachments(
			deps(),
			request("head-token"),
			{
				taskId: "task-1",
				violationTicketId: "viol-1",
				files: [fakeFile("signed-notice.pdf", "application/pdf", 12)],
			},
		);
		expect(outcome.status).toBe(400);
	});

	test("an upload without a file is refused", async () => {
		const outcome = await uploadAttachments(deps(), request("head-token"), {
			violationTicketId: "viol-1",
			files: [],
	});
		expect(outcome.status).toBe(400);
	});

	test("a DRAFT ticket's attachment stays private to its issuer (N21)", async () => {
		await db.$client.query(
			`INSERT INTO violation_tickets (id, code, user_id, department_id, issued_by, state, decision_reason)
			 VALUES ('viol-draft', 'V202510-0002', 'u-e1', 'dept-a', 'u-head', 'DRAFT', 'Draft reason.')`,
		);
		const key = "violations/viol-draft/draft-notice.pdf";
		await STORE.write(key, new Uint8Array([1, 2, 3]));
		await db.$client.query(
			`INSERT INTO attachments (id, owner_type, owner_id, url, file_name, mime_type, size_bytes, uploaded_by)
			 VALUES ('att-draft', 'VIOLATION_TICKET', 'viol-draft', '${key}', 'draft-notice.pdf', 'application/pdf', 3, 'u-head')`,
		);

		// Even a company-wide SUPER_ADMIN gets the not-available answer.
		const stranger = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer admin-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(stranger.status).toBe(404);
		expect(stranger.body).toEqual({ error: "Attachment not found." });

		const issuer = await downloadAttachment(
			deps(),
			new Request(`http://localhost:3001/api/v1/files/${key}`, {
				headers: { authorization: "Bearer head-token" },
			}),
			key,
			new URLSearchParams(),
		);
		expect(issuer.status).toBe(200);

		// And nobody else may attach to the draft either.
		const before = STORE.writeCalls.length;
		const upload = await uploadAttachments(
			deps(),
			request("admin-token"),
			{
				violationTicketId: "viol-draft",
				files: [fakeFile("signed-notice.pdf", "application/pdf", 12)],
			},
		);
		expect(upload.status).toBe(403);
		expect(STORE.writeCalls).toHaveLength(before);
	});
});
