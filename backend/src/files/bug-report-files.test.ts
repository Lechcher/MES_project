/**
 * Bug-report owner paths on the file route.
 *
 * Exercises the upload and download handlers' bug-report and pending-slot
 * owners against the in-memory store and a real migrated database, so the
 * evidence a report owns is attachable only by the reporter and reviewers and
 * downloadable only by them — the behaviors the change's attachment-storage
 * delta specifies.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { type AppConfig, loadConfig } from "../config";
import type { DatabaseHandle } from "../db";
import { ROLE_CODES } from "../db/enums";
import {
	attachments,
	bugReports,
	departments,
	roles,
	user,
	userRoles,
} from "../db/schema";
import {
	createTestDatabase,
	insertRoleWithDefaultGrants,
	type TestDatabase,
} from "../db/test-db";
import { createMemoryStore, type UploadedFile } from "../storage/s3";
import type { FileRouteDependencies } from "./attachments";
import { downloadAttachment, uploadAttachments } from "./attachments";

let testDb: TestDatabase;
const config: AppConfig = loadConfig({ NODE_ENV: "test" });
const STORE = createMemoryStore();

let db: DatabaseHandle;

function fakeFile(name: string, type: string, size: number): UploadedFile {
	const bytes = new Uint8Array(size);
	return {
		name,
		type,
		size,
		arrayBuffer: async () => bytes.buffer as ArrayBuffer,
	};
}

function deps(): FileRouteDependencies {
	return {
		db,
		config,
		store: STORE,
		auth: {
			resolveSession: async (_database, token) => {
				if (token === "employee-token") {
					return {
						viewer: {
							id: "u-e1",
							userCode: "E1",
							fullName: "Employee One",
							email: "e1@example.com",
							departmentId: "dept-a",
							isActive: true,
							roleCodes: ["EMPLOYEE" as const],
						},
						session: null,
					};
				}
				if (token === "other-token") {
					return {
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
					};
				}
				if (token === "tech-token") {
					return {
						viewer: {
							id: "u-tech",
							userCode: "TL",
							fullName: "Terry Tech",
							email: "tech@example.com",
							departmentId: "dept-a",
							isActive: true,
							roleCodes: ["TECH_LEAD" as const],
						},
						session: null,
					};
				}
				return null;
			},
		},
	};
}

function request(token?: string): Request {
	return new Request("http://localhost:3001/api/v1/files", {
		method: "POST",
		headers: token ? { authorization: `Bearer ${token}` } : {},
	});
}

/** The rows recorded for one owner. */
async function rowsFor(ownerId: string) {
	return db
		.select()
		.from(attachments)
		.where(eq(attachments.ownerId, ownerId));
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
	// The roles carry their documented default grants: authorization reads
	// the permission matrix, so a grant-less role would grant nothing.
	for (const code of ROLE_CODES) {
		await insertRoleWithDefaultGrants(db, code);
	}
	for (const account of [
		{ id: "u-e1", code: "E1", role: "EMPLOYEE" as const, email: "e1@example.com" },
		{ id: "u-other", code: "OT", role: "EMPLOYEE" as const, email: "other@example.com" },
		{ id: "u-tech", code: "TL", role: "TECH_LEAD" as const, email: "tech@example.com" },
	]) {
		await db.insert(user).values({
			id: account.id,
			name: account.code,
			email: account.email,
			userCode: account.code,
			departmentId: "dept-a",
			isActive: true,
		});
		await db.insert(userRoles).values({
			id: `ur-${account.id}`,
			userId: account.id,
			roleId: `role-${account.role}`,
		});
	}

	// One report the employee filed and one a colleague filed.
	await db.insert(bugReports).values([
		{
			id: "br-own",
			reporterId: "u-e1",
			title: "Export returns an empty spreadsheet",
			location: "Planning → attendance export",
			state: "OPEN",
		},
		{
			id: "br-foreign",
			reporterId: "u-other",
			title: "Login fails on the phone width",
			location: "Sign-in screen",
			state: "OPEN",
		},
	]);
});

afterAll(async () => {
	await testDb.close();
});

describe("bug-report file owners", () => {
	test("a caller uploads to their own pending slot", async () => {
		const result = await uploadAttachments(
			deps(),
			request("employee-token"),
			{
				pending: true,
				files: [fakeFile("evidence.png", "image/png", 16)],
			},
		);
		expect(result.status).toBe(200);
		const body = result.body as unknown as {
			files: Array<{ id: string; url: string }>;
		};
		expect(body.files).toHaveLength(1);

		const rows = await rowsFor("u-e1");
		expect(rows).toHaveLength(1);
		expect(rows[0]?.ownerType).toBe("PENDING");
		expect(rows[0]?.ownerId).toBe("u-e1");
		expect(rows[0]?.uploadedBy).toBe("u-e1");
	});

	test("a caller may not name another owner alongside the pending slot", async () => {
		const result = await uploadAttachments(
			deps(),
			request("employee-token"),
			{
				pending: true,
				bugReportId: "br-own",
				files: [fakeFile("evidence.png", "image/png", 16)],
			},
		);
		expect(result.status).toBe(400);
	});

	test("a request naming no owner is refused", async () => {
		const result = await uploadAttachments(deps(), request("employee-token"), {
			files: [fakeFile("evidence.png", "image/png", 16)],
		});
		expect(result.status).toBe(400);
	});

	test("an unknown bug report refuses the upload", async () => {
		const result = await uploadAttachments(
			deps(),
			request("employee-token"),
			{
				bugReportId: "no-such-report",
				files: [fakeFile("evidence.png", "image/png", 16)],
			},
		);
		expect(result.status).toBe(404);
	});

	test("a stranger cannot attach to another user's report", async () => {
		const result = await uploadAttachments(
			deps(),
			request("other-token"),
			{
				bugReportId: "br-own",
				files: [fakeFile("evidence.png", "image/png", 16)],
			},
		);
		expect(result.status).toBe(403);
		expect(await rowsFor("br-own")).toHaveLength(0);
	});

	test("the reporter and a reviewer attach to their report", async () => {
		const reporter = await uploadAttachments(
			deps(),
			request("employee-token"),
			{
				bugReportId: "br-own",
				files: [fakeFile("evidence.png", "image/png", 16)],
			},
		);
		expect(reporter.status).toBe(200);
		const reviewer = await uploadAttachments(deps(), request("tech-token"), {
			bugReportId: "br-own",
			files: [fakeFile("after-fix.png", "image/png", 16)],
		});
		expect(reviewer.status).toBe(200);

		const rows = await rowsFor("br-own");
		expect(rows).toHaveLength(2);
		for (const row of rows) {
			expect(row.ownerType).toBe("BUG_REPORT");
		}
	});

	test("a pending image downloads for its uploader only", async () => {
		const uploaded = await uploadAttachments(
			deps(),
			request("employee-token"),
			{ pending: true, files: [fakeFile("evidence.png", "image/png", 16)] },
		);
		const body = uploaded.body as { files: Array<{ url: string }> };

		const own = await downloadAttachment(
			deps(),
			request("employee-token"),
			body.files[0]?.url ?? "",
			new URLSearchParams(),
		);
		expect(own.status).toBe(200);

		const stranger = await downloadAttachment(
			deps(),
			request("other-token"),
			body.files[0]?.url ?? "",
			new URLSearchParams(),
		);
		expect(stranger.status).toBe(404);
	});

	test("a report's images download for its reporter and reviewers only", async () => {
		const uploaded = await uploadAttachments(
			deps(),
			request("employee-token"),
			{
				bugReportId: "br-own",
				files: [fakeFile("evidence.png", "image/png", 16)],
			},
		);
		const body = uploaded.body as { files: Array<{ url: string }> };
		const key = body.files[0]?.url ?? "";

		for (const token of ["employee-token", "tech-token"]) {
			const outcome = await downloadAttachment(
				deps(),
				request(token),
				key,
				new URLSearchParams(),
			);
			expect(outcome.status).toBe(200);
		}
		const stranger = await downloadAttachment(
			deps(),
			request("other-token"),
			key,
			new URLSearchParams(),
		);
		expect(stranger.status).toBe(404);
		expect(stranger.body).toEqual({ error: "Attachment not found." });
	});
});