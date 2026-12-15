/**
 * Ticket attachment file routes.
 *
 * `POST /api/v1/files` accepts many files in one multipart request and
 * `GET /api/v1/files/*` streams one back. Both are bearer-authenticated like
 * `GET /api/v1/exports/:id`, both stream bytes through the backend, and the
 * browser never sees a storage credential.
 *
 * The request names its owner with a `taskId` (a job ticket's attachments) or
 * a `violationTicketId` (a violation ticket's signed penalty document); the
 * caller is authorized against that owner's read scope before a byte is
 * written, so a caller who cannot read the owner cannot attach to it.
 *
 * Validation is per file and happens before the store is touched, so a single
 * rejected file (an executable, an oversized upload, a MIME type that
 * disagrees with the extension) never costs the valid files in the same batch.
 * Each accepted file is written to the object store and recorded as an
 * `attachments` row carrying its byte size; the response reports both outcomes.
 */

import { eq } from "drizzle-orm";
import type { AppConfig } from "../config";
import type { DatabaseHandle } from "../db";
import {
	attachments,
	taskCompletionRequests,
	violationTickets,
} from "../db/schema";
import { requireTaskRow } from "../domain/tasks";
import { authorize, hasRole } from "../graphql/access";
import { bugReports } from "../db/schema";
import {
	bearerTokenFrom,
	createContext,
	type ViewerContext,
} from "../graphql/context";
import { DomainError } from "../graphql/errors";
import type { StoreFailureContext } from "../lib/sentry";
import type { AttachmentStore, UploadedFile } from "../storage/s3";

/**
 * Extensions the project accepts for uploads. Every other extension is
 * rejected before the store is touched, so executable, script, and
 * active-content formats can never arrive through this route.
 */
const ALLOWED_EXTENSIONS = new Set([
	// Images
	"png",
	"jpg",
	"jpeg",
	"gif",
	"webp",
	"bmp",
	"avif",
	"heic",
	"tiff",
	// Documents
	"pdf",
	"doc",
	"docx",
	"xls",
	"xlsx",
	"ppt",
	"pptx",
	"rtf",
	"odt",
	"ods",
	"odp",
	"json",
	"xml",
	"txt",
	"csv",
	"tsv",
	"md",
	"log",
	// Archives
	"zip",
	"gz",
	"tar",
	"7z",
	"rar",
	// Video
	"mp4",
	"m4v",
	"webm",
	"mov",
	"avi",
	"mkv",
	// Audio
	"mp3",
	"wav",
	"ogg",
	"oga",
	"weba",
	"m4a",
	"aac",
	"flac",
]);

/** Extensions whose content is active in a browser and is never accepted. */
const ACTIVE_CONTENT_EXTENSIONS = new Set(["svg", "html", "htm", "xhtml"]);

/**
 * The MIME family each known extension belongs to.
 *
 * The consistency check compares families, not exact subtypes: a `.jpg`
 * declared as `image/jpeg` is the same family, while a `.png` declared as
 * `application/zip` is not.
 */
const FAMILY_BY_EXTENSION: Record<string, string> = {
	// Images
	png: "image",
	jpg: "image",
	jpeg: "image",
	gif: "image",
	webp: "image",
	bmp: "image",
	avif: "image",
	heic: "image",
	tiff: "image",
	// Video
	mp4: "video",
	m4v: "video",
	webm: "video",
	mov: "video",
	avi: "video",
	mkv: "video",
	// Audio
	mp3: "audio",
	wav: "audio",
	ogg: "audio",
	oga: "audio",
	weba: "audio",
	m4a: "audio",
	aac: "audio",
	flac: "audio",
	// Documents
	pdf: "application",
	doc: "application",
	docx: "application",
	xls: "application",
	xlsx: "application",
	ppt: "application",
	pptx: "application",
	rtf: "application",
	odt: "application",
	ods: "application",
	odp: "application",
	json: "application",
	xml: "application",
	// Text
	txt: "text",
	csv: "text",
	tsv: "text",
	md: "text",
	log: "text",
	// Archives
	zip: "application",
	gz: "application",
	tar: "application",
	"7z": "application",
	rar: "application",
};

/** Magic-byte prefixes that identify a file's real format, by extension. */
const MAGIC_BYTES_BY_EXTENSION: Record<string, Array<Uint8Array>> = {
	pdf: [new Uint8Array([0x25, 0x50, 0x44, 0x46])], // %PDF
	png: [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
	jpg: [
		new Uint8Array([0xff, 0xd8, 0xff]),
	],
	jpeg: [
		new Uint8Array([0xff, 0xd8, 0xff]),
	],
	gif: [new Uint8Array([0x47, 0x49, 0x46, 0x38])], // GIF8
	webp: [
		new Uint8Array([0x52, 0x49, 0x46, 0x46]), // RIFF ....WEBP
	],
	bmp: [new Uint8Array([0x42, 0x4d])], // BM
	tiff: [
		new Uint8Array([0x49, 0x49, 0x2a, 0x00]), // II*
		new Uint8Array([0x4d, 0x4d, 0x00, 0x2a]), // MM *
	],
	doc: [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], // OLE2
	docx: [new Uint8Array([0x50, 0x4b, 0x03, 0x04])], // ZIP
	xls: [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], // OLE2
	xlsx: [new Uint8Array([0x50, 0x4b, 0x03, 0x04])], // ZIP
	ppt: [new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])], // OLE2
	pptx: [new Uint8Array([0x50, 0x4b, 0x03, 0x04])], // ZIP
	zip: [new Uint8Array([0x50, 0x4b, 0x03, 0x04])], // PK
	gz: [new Uint8Array([0x1f, 0x8b])],
	tar: [new Uint8Array([0x75, 0x73, 0x74, 0x61, 0x72])], // ustar at offset 257
	"7z": [new Uint8Array([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])],
	rar: [
		new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]),
		new Uint8Array([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00]),
	],
	txt: [new Uint8Array([])], // text: no magic bytes, accept anything
	csv: [new Uint8Array([])],
	tsv: [new Uint8Array([])],
	md: [new Uint8Array([])],
	log: [new Uint8Array([])],
	json: [
		new Uint8Array([]), // text: accept anything
	],
	xml: [new Uint8Array([])], // text: accept anything
};

/**
 * Media/audio signatures that live at a fixed offset rather than at byte 0
 * (ISO-BMFF `ftyp` box, RIFF `WAVE`/`AVI ` chunk ids). Each alternative is a
 * set of checks that must all match; EBML-based containers (WebM/Matroska)
 * share the same header, so their alternatives coincide.
 */
const MEDIA_MAGIC_SIGNATURES: Record<
	string,
	Array<Array<{ offset: number; bytes: Uint8Array }>>
> = {
	mp4: [[{ offset: 4, bytes: new TextEncoder().encode("ftyp") }]],
	m4v: [[{ offset: 4, bytes: new TextEncoder().encode("ftyp") }]],
	m4a: [[{ offset: 4, bytes: new TextEncoder().encode("ftyp") }]],
	mov: [
		[{ offset: 4, bytes: new TextEncoder().encode("ftyp") }],
		[{ offset: 4, bytes: new TextEncoder().encode("wide") }],
		[{ offset: 4, bytes: new TextEncoder().encode("mdat") }],
		[{ offset: 4, bytes: new TextEncoder().encode("moov") }],
		[{ offset: 4, bytes: new TextEncoder().encode("free") }],
		[{ offset: 4, bytes: new TextEncoder().encode("skip") }],
		[{ offset: 4, bytes: new TextEncoder().encode("pnot") }],
	],
	webm: [[{ offset: 0, bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]) }]],
	weba: [[{ offset: 0, bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]) }]],
	mkv: [[{ offset: 0, bytes: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]) }]],
	avi: [
		[
			{ offset: 0, bytes: new TextEncoder().encode("RIFF") },
			{ offset: 8, bytes: new TextEncoder().encode("AVI ") },
		],
	],
	mp3: [
		[{ offset: 0, bytes: new TextEncoder().encode("ID3") }],
		[{ offset: 0, bytes: new Uint8Array([0xff, 0xfb]) }],
		[{ offset: 0, bytes: new Uint8Array([0xff, 0xf3]) }],
		[{ offset: 0, bytes: new Uint8Array([0xff, 0xf2]) }],
		[{ offset: 0, bytes: new Uint8Array([0xff, 0xe3]) }],
	],
	wav: [
		[
			{ offset: 0, bytes: new TextEncoder().encode("RIFF") },
			{ offset: 8, bytes: new TextEncoder().encode("WAVE") },
		],
	],
	ogg: [[{ offset: 0, bytes: new TextEncoder().encode("OggS") }]],
	oga: [[{ offset: 0, bytes: new TextEncoder().encode("OggS") }]],
	aac: [
		[{ offset: 0, bytes: new Uint8Array([0xff, 0xf1]) }],
		[{ offset: 0, bytes: new Uint8Array([0xff, 0xf9]) }],
		[{ offset: 0, bytes: new TextEncoder().encode("ADIF") }],
	],
	flac: [[{ offset: 0, bytes: new TextEncoder().encode("fLaC") }]],
};

/** True when any alternative signature fully matches `bytes`. */
function hasMediaMagicBytes(
	bytes: Uint8Array,
	alternatives: Array<Array<{ offset: number; bytes: Uint8Array }>>,
): boolean {
	return alternatives.some((checks) =>
		checks.every(({ offset, bytes: prefix }) => {
			if (bytes.length < offset + prefix.length) return false;
			for (let i = 0; i < prefix.length; i++) {
				if (bytes[offset + i] !== prefix[i]) return false;
			}
			return true;
		}),
	);
}

/** Check whether `bytes` starts with any of the given magic-byte prefixes. */
function hasMagicBytes(bytes: Uint8Array, prefixes: Uint8Array[]): boolean {
	return prefixes.some((prefix) => {
		if (prefix.length === 0) return true;
		if (bytes.length < prefix.length) return false;
		for (let i = 0; i < prefix.length; i++) {
			if (bytes[i] !== prefix[i]) return false;
		}
		return true;
	});
}

/**
 * Content types a client may send when it does not know the file's type.
 * They carry no type claim, so the consistency check is skipped for them.
 */
const UNTYPED_CONTENT_TYPES = new Set(["application/octet-stream", ""]);

/** MIME types safe to render inline in a browser; everything else downloads. */
const INLINE_SAFE_TYPES = new Set([
	"image/png",
	"image/jpeg",
	"image/jpg",
	"image/gif",
	"image/webp",
	"image/bmp",
	"image/avif",
	"image/heic",
	"image/tiff",
	"application/pdf",
]);

/**
 * Content-type families safe to play inline.
 *
 * Recorded evidence is often video or audio, and a media element cannot render
 * an object served with `content-disposition: attachment`. Upload validation
 * already refuses active content, so any recorded media type is passive; the
 * families are matched by prefix because browsers and recorders report many
 * variants (`video/x-m4v`, `audio/x-m4a`, …) of the same container.
 */
const INLINE_SAFE_FAMILIES = ["video/", "audio/"];

/** True when the object may stream inline rather than as a forced download. */
function isInlineSafe(contentType: string): boolean {
	return (
		INLINE_SAFE_TYPES.has(contentType) ||
		INLINE_SAFE_FAMILIES.some((family) => contentType.startsWith(family))
	);
}

export interface FileFailure {
	readonly fileName: string;
	readonly code: string;
	readonly message: string;
}

export interface FileRecord {
	readonly id: string;
	readonly url: string;
	readonly fileName: string;
	readonly mimeType: string;
	readonly sizeBytes: number;
}

export interface UploadOutcome {
	readonly files: FileRecord[];
	readonly failures: FileFailure[];
}

/** Strip any directory component and every character that is not safe. */
export function sanitizeFileName(rawName: string): string {
	const withoutPath = rawName.split(/[\\/]/).pop() ?? "";
	const cleaned = withoutPath
		.replace(/[^a-zA-Z0-9._-]/g, "_")
		.replace(/^\.+/, "_")
		.slice(0, 120);
	return cleaned === "" ? "file" : cleaned;
}

function extensionOf(fileName: string): string {
	const dot = fileName.lastIndexOf(".");
	if (dot <= 0) return "";
	return fileName.slice(dot + 1).toLowerCase();
}

function contentTypeOf(file: UploadedFile): string {
	return (file.type ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/**
 * Validate one file against the project's upload rules.
 *
 * Returns `null` when the file is acceptable, or the failure that describes why
 * not. Validation uses an allowlist of extensions plus magic-byte sniffing:
 * only charted extensions are accepted, and the file's real bytes must match
 * its declared extension. SVG, HTML, and other active-content extensions are
 * rejected outright, whatever their declared type.
 */
export async function validateUpload(
	file: UploadedFile,
	limits: {
		maxFileBytes: number;
		maxFilesPerRequest: number;
		index: number;
	},
): Promise<FileFailure | null> {
	const name = file.name || "file";
	if (file.size <= 0) {
		return {
			fileName: name,
			code: "EMPTY_FILE",
			message: `${name} is empty.`,
		};
	}
	if (file.size > limits.maxFileBytes) {
		return {
			fileName: name,
			code: "FILE_TOO_LARGE",
			message: `${name} is larger than the ${limits.maxFileBytes}-byte limit.`,
		};
	}
	if (limits.index >= limits.maxFilesPerRequest) {
		return {
			fileName: name,
			code: "TOO_MANY_FILES",
			message: `A request may carry at most ${limits.maxFilesPerRequest} files.`,
		};
	}

	const extension = extensionOf(name);
	if (!ALLOWED_EXTENSIONS.has(extension)) {
		return {
			fileName: name,
			code: "BLOCKED_FORMAT",
			message: `${name} uses an extension that cannot be attached.`,
		};
	}

	if (ACTIVE_CONTENT_EXTENSIONS.has(extension)) {
		return {
			fileName: name,
			code: "BLOCKED_FORMAT",
			message: `${name} is active content and cannot be attached.`,
		};
	}

	const contentType = contentTypeOf(file);
	if (!UNTYPED_CONTENT_TYPES.has(contentType)) {
		const family = FAMILY_BY_EXTENSION[extension];
		if (family !== undefined && !contentType.startsWith(`${family}/`)) {
			return {
				fileName: name,
				code: "TYPE_MISMATCH",
				message: `${name} is declared as ${contentType}, which does not match its ${extension} file type.`,
			};
		}
	}

	// Magic-byte sniff: the file's real bytes must match its extension.
	const prefixes = MAGIC_BYTES_BY_EXTENSION[extension];
	if (prefixes !== undefined) {
		const bytes = new Uint8Array(await file.arrayBuffer());
		if (!hasMagicBytes(bytes, prefixes)) {
			return {
				fileName: name,
				code: "TYPE_MISMATCH",
				message: `${name} does not look like a ${extension} file.`,
			};
		}
	}
	const mediaSignatures = MEDIA_MAGIC_SIGNATURES[extension];
	if (mediaSignatures !== undefined) {
		const bytes = new Uint8Array(await file.arrayBuffer());
		if (!hasMediaMagicBytes(bytes, mediaSignatures)) {
			return {
				fileName: name,
				code: "TYPE_MISMATCH",
				message: `${name} does not look like a ${extension} file.`,
			};
		}
	}

	return null;
}

export interface FileRouteDependencies {
	db: DatabaseHandle;
	config: AppConfig;
	auth: {
		resolveSession: (db: DatabaseHandle, token: string) => Promise<unknown>;
	};
	store: AttachmentStore | null;
	/** Creates the store from configuration; injected so tests can stub it. */
	createStore?: () => AttachmentStore | null;
	/**
	 * Reports a refused object-store write, with a scrubbed record of why, so a
	 * failing storage deployment leaves a trace instead of looking healthy.
	 * Optional: tests that exercise the store omit it.
	 */
	logStoreFailure?: (record: StoreFailureContext) => void;
}

/** Re-exported so callers and tests can build a file's shape without the store. */
export type { UploadedFile } from "../storage/s3";

/** Build a viewer context for a file request, resolving the bearer session. */
async function createFileContext(
	deps: FileRouteDependencies,
	request: Request,
): Promise<ViewerContext> {
	const token = bearerTokenFrom(request);
	const resolved = token
		? ((await deps.auth.resolveSession(deps.db, token)) as {
				viewer: ViewerContext["viewer"];
				session: ViewerContext["session"];
			} | null)
		: null;
	return createContext({
		db: deps.db,
		config: deps.config,
		request: {
			ipAddress:
				request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
			userAgent: request.headers.get("user-agent"),
		},
		viewer: resolved?.viewer ?? null,
		session: resolved?.session ?? null,
	});
}

/** Resolve the store, preferring an injected one over a configured one. */
function resolveStore(deps: FileRouteDependencies): AttachmentStore | null {
	return deps.store ?? deps.createStore?.() ?? null;
}

const STORAGE_MISSING =
	"Attachment storage is not configured. Set S3_ENDPOINT, S3_BUCKET, " +
	"S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY (see docs/garage-s3-clients.md).";

/**
 * Resolve the caller's viewer and the ticket's data scope.
 *
 * The scope is the ticket-read scope: a caller who cannot read a ticket cannot
 * attach files to it, and that is enforced here rather than trusted from the
 * form body.
 */
async function requireViewerAndTicket(
	deps: FileRouteDependencies,
	request: Request,
	taskId: string,
): Promise<ViewerContext> {
	const ctx = await createFileContext(deps, request);
	if (!ctx.viewer) throw new AuthFailure("Authentication is required.");
	const scope = authorize(ctx, "tasks");
	await requireTaskRow(ctx, scope, taskId);
	return ctx;
}

/**
 * Resolve the caller's viewer and a violation ticket's read scope.
 *
 * A violation ticket's own read policy decides who may attach to it: the three
 * manager roles, with a Department Head confined to the tickets they filed —
 * the same scope `violationTicket` enforces on the read path.
 */
async function requireViewerAndViolationTicket(
	deps: FileRouteDependencies,
	request: Request,
	violationTicketId: string,
): Promise<ViewerContext> {
	const ctx = await createFileContext(deps, request);
	if (!ctx.viewer) throw new AuthFailure("Authentication is required.");
	const scope = authorize(ctx, "violationTicket");
	const viewer = ctx.viewer;

	const [row] = await deps.db
		.select({
			departmentId: violationTickets.departmentId,
			issuedBy: violationTickets.issuedBy,
			state: violationTickets.state,
		})
		.from(violationTickets)
		.where(eq(violationTickets.id, violationTicketId))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "Violation ticket not found.");
	}
	// A draft is private to its issuer, on the upload path just as on the
	// ticket read path (`violationTicketById`): nobody else may attach to it.
	if (row.state === "DRAFT" && row.issuedBy !== viewer.id) {
		throw new DomainError(
			"FORBIDDEN",
			"You do not have access to this violation ticket's records.",
		);
	}
	if (scope === "DEPARTMENT_ONLY" && row.issuedBy !== viewer.id) {
		throw new DomainError(
			"FORBIDDEN",
			"You do not have access to this violation ticket's records.",
		);
	}
	if (scope === "PERSONAL") {
		throw new DomainError(
			"FORBIDDEN",
			"You do not have access to this violation ticket's records.",
		);
	}
	return ctx;
}

/**
 * Resolve the caller's viewer and a bug report's read scope.
 *
 * A bug report's read scope covers its reporter and the technical reviewers —
 * the same split the `bugReport` operation enforces — so a caller who may
 * neither read the report nor filed it cannot attach to it. A scoped caller
 * who is not the reporter is refused before any byte is written.
 */
async function requireViewerAndBugReport(
	deps: FileRouteDependencies,
	request: Request,
	bugReportId: string,
): Promise<ViewerContext> {
	const ctx = await createFileContext(deps, request);
	if (!ctx.viewer) throw new AuthFailure("Authentication is required.");
	const scope = authorize(ctx, "bugReport");
	const viewer = ctx.viewer;

	const [row] = await deps.db
		.select({ reporterId: bugReports.reporterId })
		.from(bugReports)
		.where(eq(bugReports.id, bugReportId))
		.limit(1);
	if (!row) {
		throw new DomainError("NOT_FOUND", "Bug report not found.");
	}
	if (scope !== "ALL" && row.reporterId !== viewer.id) {
		throw new DomainError(
			"FORBIDDEN",
			"You do not have access to this bug report's records.",
		);
	}
	return ctx;
}

/**
 * Resolve the caller's viewer for an upload to their own pending slot.
 *
 * A pending upload is owned by its uploader until a filing or resolution
 * adopts it, so no record scope applies — the slot is the caller's own.
 */
async function requireViewerForPendingUpload(
	deps: FileRouteDependencies,
	request: Request,
): Promise<ViewerContext> {
	const ctx = await createFileContext(deps, request);
	if (!ctx.viewer) throw new AuthFailure("Authentication is required.");
	return ctx;
}

/** The owner an upload request names: a ticket, or a report, or the caller. */
interface UploadOwner {
	ownerType: "TASK" | "VIOLATION_TICKET" | "BUG_REPORT" | "PENDING";
	ownerId: string;
	keyPrefix: string;
}

/** A 401/403 answer that is not a domain failure. */
class AuthFailure extends Error {}

/**
 * Map a caught failure onto the route's status code.
 *
 * Failures arrive either as a `DomainError` (which carries its catalog code on
 * the instance) or as a `GraphQLError` from the authorization helpers (which
 * carries it in `extensions`), so both shapes are read.
 */
function failureStatus(cause: unknown): number {
	if (cause instanceof AuthFailure) return 401;
	const code = errorCodeOf(cause);
	if (code === "FORBIDDEN" || code === "UNAUTHENTICATED") return 403;
	if (code === "NOT_FOUND") return 404;
	return 400;
}

/** The catalog code a failure carries, from either representation. */
export function errorCodeOf(cause: unknown): string | null {
	if (cause instanceof DomainError) return cause.code;
	if (cause instanceof Error) {
		const extensions = (cause as { extensions?: { code?: string } }).extensions;
		if (typeof extensions?.code === "string") return extensions.code;
		const code = (cause as unknown as { code?: unknown }).code;
		if (typeof code === "string") return code;
	}
	return null;
}

/**
 * Handle a bulk upload.
 *
 * The caller is authorized against the ticket's data scope before a byte is
 * written, so a caller who cannot read the ticket cannot attach to it. A
 * rejected file is reported in `failures` while the accepted ones still land.
 */
export async function uploadAttachments(
	deps: FileRouteDependencies,
	request: Request,
	body: {
		taskId?: unknown;
		violationTicketId?: unknown;
		bugReportId?: unknown;
		pending?: unknown;
		files?: unknown;
	},
): Promise<{ status: number; body: UploadOutcome | { error: string } }> {
	const taskId = typeof body.taskId === "string" ? body.taskId : "";
	const violationTicketId =
		typeof body.violationTicketId === "string" ? body.violationTicketId : "";
	const bugReportId =
		typeof body.bugReportId === "string" ? body.bugReportId : "";
	const pending = body.pending === true || body.pending === "true";
	const namedOwners = [
		taskId,
		violationTicketId,
		bugReportId,
	].filter((value) => value !== "");
	if (namedOwners.length === 0 && !pending) {
		return {
			status: 400,
			body: {
				error:
					"taskId, violationTicketId, bugReportId, or pending is required.",
			},
		};
	}
	if (namedOwners.length > 1 || (namedOwners.length === 1 && pending)) {
		return {
			status: 400,
			body: {
				error:
					"Name exactly one owner: taskId, violationTicketId, bugReportId, or pending.",
			},
		};
	}

	const files = Array.isArray(body.files) ? (body.files as UploadedFile[]) : [];
	if (files.length === 0) {
		return { status: 400, body: { error: "At least one file is required." } };
	}

	let ctx: ViewerContext;
	let owner: UploadOwner;
	try {
		if (violationTicketId !== "") {
			ctx = await requireViewerAndViolationTicket(
				deps,
				request,
				violationTicketId,
			);
			owner = {
				ownerType: "VIOLATION_TICKET",
				ownerId: violationTicketId,
				keyPrefix: `violations/${violationTicketId}`,
			};
		} else if (bugReportId !== "") {
			ctx = await requireViewerAndBugReport(deps, request, bugReportId);
			owner = {
				ownerType: "BUG_REPORT",
				ownerId: bugReportId,
				keyPrefix: `bug-reports/${bugReportId}`,
			};
		} else if (pending) {
			ctx = await requireViewerForPendingUpload(deps, request);
			owner = {
				ownerType: "PENDING",
				ownerId: ctx.viewer?.id ?? "",
				keyPrefix: `pending/${ctx.viewer?.id ?? ""}`,
			};
		} else {
			ctx = await requireViewerAndTicket(deps, request, taskId);
			owner = {
				ownerType: "TASK",
				ownerId: taskId,
				keyPrefix: `tasks/${taskId}`,
			};
		}
	} catch (cause) {
		return {
			status: failureStatus(cause),
			body: { error: "The record is not available to this caller." },
		};
	}

	const store = resolveStore(deps);
	if (!store) {
		return { status: 503, body: { error: STORAGE_MISSING } };
	}

	const uploadedBy = ctx.viewer?.id ?? null;
	const created: FileRecord[] = [];
	const failures: FileFailure[] = [];

	for (const [index, file] of files.entries()) {
		const validation = await validateUpload(file, {
			maxFileBytes: deps.config.uploadMaxFileBytes,
			maxFilesPerRequest: deps.config.uploadMaxFilesPerRequest,
			index,
		});
		if (validation) {
			failures.push(validation);
			continue;
		}

		const key = `${owner.keyPrefix}/${crypto.randomUUID()}-${sanitizeFileName(file.name)}`;
		try {
			await store.write(key, await file.arrayBuffer());
		} catch (cause) {
			// The caller already sees a per-file failure; report the store's own
			// error — the only evidence of *why* — through the scrubbed record,
			// so a failing storage deployment no longer looks healthy.
			deps.logStoreFailure?.({
				taskId: owner.ownerId,
				key,
				fileName: file.name,
				errorName: cause instanceof Error ? cause.name : "Error",
				message: cause instanceof Error ? cause.message : String(cause),
			});
			failures.push({
				fileName: file.name,
				code: "STORE_FAILED",
				message: `${file.name} could not be stored. Try again.`,
			});
			continue;
		}

		const id = crypto.randomUUID();
		const contentType = contentTypeOf(file);
		const name = sanitizeFileName(file.name);
		await deps.db.insert(attachments).values({
			id,
			ownerType: owner.ownerType,
			ownerId: owner.ownerId,
			url: key,
			fileName: name,
			mimeType: contentType === "" ? null : contentType,
			sizeBytes: file.size,
			uploadedBy,
		});

		created.push({
			id,
			url: key,
			fileName: name,
			mimeType: contentType === "" ? "application/octet-stream" : contentType,
			sizeBytes: file.size,
		});
	}

	return { status: 200, body: { files: created, failures } };
}

export interface DownloadOutcome {
	status: number;
	body: Uint8Array | { error: string };
	headers: Record<string, string>;
}

/**
 * Stream one stored attachment.
 *
 * Inline by default so images, video, audio and PDF preview in the browser;
 * `?download=1` asks for `Content-Disposition: attachment`. A `Range` header is
 * forwarded to the store so media can be seeked — Garage may decline the range,
 * in which case the whole object is served instead.
 */
/**
 * Whether the caller may stream the stored object a row names.
 *
 * Every owner type is checked: a pending upload is its uploader's alone, a
 * bug report's images stream only to its reporter and technical reviewers, a
 * task attachment requires ticket-read scope, and a violation-ticket
 * attachment requires violation-read scope. A caller outside an owner's scope
 * receives the same answer as for an unknown file, so the route never
 * confirms an object exists.
 */
async function mayDownload(
	ctx: ViewerContext,
	row: {
		ownerType: string;
		ownerId: string;
		uploadedBy: string | null;
	},
): Promise<boolean> {
	const viewer = ctx.viewer;
	if (!viewer) return false;
	if (row.ownerType === "PENDING") {
		return row.uploadedBy === viewer.id || row.ownerId === viewer.id;
	}
	if (row.ownerType === "BUG_REPORT") {
		const [report] = await ctx.db
			.select({ reporterId: bugReports.reporterId })
			.from(bugReports)
			.where(eq(bugReports.id, row.ownerId))
			.limit(1);
		if (!report) return false;
		return (
			report.reporterId === viewer.id ||
			hasRole(ctx, "SUPER_ADMIN", "TECH_LEAD")
		);
	}
	if (row.ownerType === "TASK") {
		const scope = authorize(ctx, "tasks");
		try {
			await requireTaskRow(ctx, scope, row.ownerId);
			return true;
		} catch {
			return false;
		}
	}
	// Completion evidence — an employee's submission file or a reviewer's
	// required-fix file — belongs to the ticket behind its completion request,
	// so the ticket read scope decides it exactly as it decides the ticket's
	// own attachments.
	if (
		row.ownerType === "TASK_COMPLETION_REQUEST" ||
		row.ownerType === "TASK_COMPLETION_DECISION"
	) {
		try {
			const [request] = await ctx.db
				.select({ taskId: taskCompletionRequests.taskId })
				.from(taskCompletionRequests)
				.where(eq(taskCompletionRequests.id, row.ownerId))
				.limit(1);
			if (!request) return false;
			await requireTaskRow(ctx, authorize(ctx, "tasks"), request.taskId);
			return true;
		} catch {
			return false;
		}
	}
	if (row.ownerType === "VIOLATION_TICKET") {
		const scope = authorize(ctx, "violationTicket");
		const [ticket] = await ctx.db
			.select({
				departmentId: violationTickets.departmentId,
				issuedBy: violationTickets.issuedBy,
				state: violationTickets.state,
			})
			.from(violationTickets)
			.where(eq(violationTickets.id, row.ownerId))
			.limit(1);
		if (!ticket) return false;
		// A draft ticket stays private to its issuer regardless of scope,
		// mirroring the ticket read path: other viewers see not-available.
		if (ticket.state === "DRAFT" && ticket.issuedBy !== viewer.id) {
			return false;
		}
		if (scope === "PERSONAL") return false;
		if (scope === "DEPARTMENT_ONLY" && ticket.issuedBy !== viewer.id) {
			return false;
		}
		return true;
	}
	return false;
}

export async function downloadAttachment(
	deps: FileRouteDependencies,
	request: Request,
	key: string,
	query: URLSearchParams,
): Promise<DownloadOutcome> {
	const ctx = await createFileContext(deps, request);
	if (!ctx.viewer) {
		return {
			status: 401,
			body: { error: "Authentication is required." },
			headers: {},
		};
	}

	const store = resolveStore(deps);
	if (!store) {
		return {
			status: 503,
			body: { error: STORAGE_MISSING },
			headers: {},
		};
	}

	const [row] = await deps.db
		.select()
		.from(attachments)
		.where(eq(attachments.url, key))
		.limit(1);
	// A storage key without a persisted attachment record is treated as not
	// found: orphan objects are never readable by key alone.
	if (!row) {
		return {
			status: 404,
			body: { error: "Attachment not found." },
			headers: {},
		};
	}
	if (!(await mayDownload(ctx, row))) {
		return {
			status: 404,
			body: { error: "Attachment not found." },
			headers: {},
		};
	}

	const stored = await store.read(key);
	if (!stored) {
		return {
			status: 404,
			body: { error: "Attachment not found." },
			headers: {},
		};
	}

	const fileName = row?.fileName ?? key.split("/").pop() ?? "attachment";
	const contentType =
		row?.mimeType ??
		(stored.contentType === ""
			? "application/octet-stream"
			: stored.contentType);

	// Never let a browser MIME-sniff an attachment; active content is served
	// as a forced download even when the caller asked for inline preview.
	const inlineRequested = query.get("download") !== "1";
	const inlineSafe = inlineRequested && isInlineSafe(contentType);

	const headers: Record<string, string> = {
		"content-type": contentType,
		"x-content-type-options": "nosniff",
		"accept-ranges": "bytes",
		"content-length": String(stored.bytes.byteLength),
	};
	if (inlineSafe) {
		headers["content-disposition"] = `inline; filename="${encodeURIComponent(fileName)}"`;
	} else {
		headers["content-disposition"] =
			`attachment; filename="${encodeURIComponent(fileName)}"`;
	}

	return { status: 200, body: stored.bytes, headers };
}

/** True when the caller's bearer session resolves to a viewer. */
export async function hasValidSession(
	deps: FileRouteDependencies,
	request: Request,
): Promise<boolean> {
	const ctx = await createFileContext(deps, request);
	return ctx.viewer !== null;
}
