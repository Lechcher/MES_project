/**
 * Sentry SDK integration for the Bun/Elysia backend.
 *
 * Initializes Sentry error tracking with environment-specific DSN,
 * traces sampling, request context capture, and sensitive data filtering.
 * Provides Elysia hooks that capture unhandled errors with request context
 * and wraps async operations in Sentry spans for performance monitoring.
 */

import * as Sentry from "@sentry/node";

const SENTRY_DSN = process.env.SENTRY_DSN;
const SENTRY_ENVIRONMENT = process.env.SENTRY_ENVIRONMENT ?? "development";
const TRACES_SAMPLE_RATE = Number(
	process.env.SENTRY_TRACES_SAMPLE_RATE ??
		(process.env.NODE_ENV === "production" ? 0.01 : 1.0),
);

/**
 * Header names that must never leave the process in an error event.
 */
const REDACTED_HEADERS = new Set([
	"authorization",
	"cookie",
	"set-cookie",
	"x-api-key",
	"x-auth-token",
	"x-session-token",
	"proxy-authorization",
]);

/**
 * Keys whose values are secrets, credentials, or connection material
 * wherever they appear (headers, extras, contexts, breadcrumbs).
 */
const SENSITIVE_KEYS = [
	"authorization",
	"password",
	"token",
	"secret",
	"key",
	"credential",
	"connection_string",
	"database_url",
	"refresh_token",
	"access_token",
	"session",
];

/** Strip query string and fragment from a URL (tokens ride in `?token=`). */
export function stripUrlQuery(url: string): string {
	try {
		const parsed = new URL(url);
		return `${parsed.origin}${parsed.pathname}`;
	} catch {
		return url.split(/[?#]/, 1)[0] ?? url;
	}
}

/**
 * Redact a single header value: authorization-ish headers are fully filtered;
 * everything else is kept so operators can still diagnose routing issues.
 */
export function redactHeader(name: string, value: string): string {
	if (REDACTED_HEADERS.has(name.toLowerCase())) {
		return "[Filtered]";
	}
	return value;
}

/**
 * Recursively scrub sensitive values from any object, array, or primitive.
 * Header objects are redacted by name; nested objects are scrubbed key by key.
 */
export function scrubValue(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(scrubValue);
	if (value && typeof value === "object") {
		const result: Record<string, unknown> = {};
		for (const [key, val] of Object.entries(value)) {
			const isSensitive = SENSITIVE_KEYS.some((k) =>
				key.toLowerCase().includes(k),
			);
			if (isSensitive) {
				result[key] = "[Filtered]";
			} else if (key.toLowerCase() === "url" && typeof val === "string") {
				// Query/hash can carry reset tokens (2026-12 audit N15) in
				// nested contexts and breadcrumb data alike.
				result[key] = stripUrlQuery(val);
			} else if (key === "headers" && val && typeof val === "object") {
				const headers = val as Record<string, unknown>;
				const scrubbed: Record<string, unknown> = {};
				for (const [hName, hVal] of Object.entries(headers)) {
					scrubbed[hName] = redactHeader(
						hName,
						typeof hVal === "string" ? hVal : String(hVal),
					);
				}
				result[key] = scrubbed;
			} else {
				result[key] = scrubValue(val);
			}
		}
		return result;
	}
	return value;
}

/**
 * Initialize Sentry for the backend.
 *
 * Should be called once at application startup, before creating the Elysia
 * instance. Safe to call multiple times; subsequent calls are no-ops.
 */
export function initSentry(): void {
	if (!SENTRY_DSN) {
		return;
	}

	Sentry.init({
		dsn: SENTRY_DSN,
		environment: SENTRY_ENVIRONMENT,
		tracesSampleRate: TRACES_SAMPLE_RATE,
		enabled: true,

		// Filter sensitive data before sending to Sentry. Scrubs every
		// location where credentials can hide: request headers, nested
		// contexts, breadcrumbs, extras, and tags.
		beforeSend(event) {
			// Query strings can carry reset/verification tokens (2026-12
			// audit N15): keep only scheme://host/path in the request URL.
			if (event.request?.url) {
				event.request.url = stripUrlQuery(event.request.url);
			}
			if (event.request) {
				(event.request as { query_string?: unknown }).query_string =
					undefined;
			}

			if (event.request?.headers) {
				const headers = event.request.headers as Record<string, string>;
				const scrubbed: Record<string, string> = {};
				for (const [name, value] of Object.entries(headers)) {
					scrubbed[name] = redactHeader(name, value);
				}
				event.request.headers = scrubbed;
			}

			if (event.contexts) {
				event.contexts = scrubValue(
					event.contexts,
				) as typeof event.contexts;
			}

			if (event.breadcrumbs) {
				event.breadcrumbs = event.breadcrumbs.map((crumb) => {
					const data = crumb.data ? scrubValue(crumb.data) : undefined;
					const record = data as Record<string, unknown> | undefined;
					if (record && typeof record.url === "string") {
						record.url = stripUrlQuery(record.url);
					}
					const message =
						typeof crumb.message === "string"
							? crumb.message.replace(
									/https?:\/\/[^\s]+/g,
									(match) => stripUrlQuery(match),
								)
							: crumb.message;
					return { ...crumb, data: data as typeof crumb.data, message };
				});
			}

			if (event.extra) {
				event.extra = scrubValue(event.extra) as Record<string, unknown>;
			}

			if (event.tags) {
				event.tags = scrubValue(event.tags) as Record<string, string>;
			}

			return event;
		},
	});
}

/** Minimal shape of the Elysia request context we actually read. */
interface SentryRequestContext {
	request: {
		method: string;
		url: string;
		headers: { entries(): Iterable<[string, string]> };
	};
}

/** Minimal shape of the Elysia error handler context we actually read. */
interface SentryErrorContext {
	error: unknown;
	request: { method: string; url: string; headers: Headers };
	set: { status?: number | string };
	code?: number | string;
}

export async function sentryOnRequest(context: SentryRequestContext) {
	if (!SENTRY_DSN) return;

	const { request } = context;

	Sentry.addBreadcrumb({
		category: "http",
		message: `${request.method} ${stripUrlQuery(request.url)}`,
		level: "info",
	});

	Sentry.setContext("request", {
		method: request.method,
		url: stripUrlQuery(request.url),
		// Headers are intentionally omitted: bearer tokens and cookies must
		// never ride along in Sentry contexts, since beforeSend does not
		// scrub nested contexts.
	});
}

export async function sentryOnError(context: SentryErrorContext) {
	const { error, request, set, code } = context;

	if (!SENTRY_DSN) return;

	Sentry.captureException(error, {
		level: "error",
		contexts: {
			request: {
				method: request.method,
				url: stripUrlQuery(request.url),
				// Headers are intentionally omitted: bearer tokens and cookies
				// must never ride along in Sentry contexts.
				status_code: code ?? Number(set.status) ?? 500,
			},
		},
		fingerprint: [
			"backend",
			(error as Error)?.constructor?.name ?? "Error",
			String(code ?? set.status ?? "unknown"),
		],
	});
}

/**
 * Wrap an async function in a Sentry span for performance monitoring.
 *
 * Usage:
 *   const outcome = await sentrySpan("files.upload", async () => {
 *     return await uploadAttachments(...);
 *   });
 */
export function sentrySpan<T>(name: string, operation: () => T): T {
	if (!SENTRY_DSN) return operation();

	return Sentry.startSpan({ name, op: "function" }, () => {
		return operation();
	});
}

/** The scrubbed store-failure account the file routes record. */
export interface StoreFailureContext {
	readonly taskId: string;
	readonly key: string;
	readonly fileName: string;
	readonly errorName: string;
	readonly message: string;
}

/**
 * Report a refused object-store write.
 *
 * A per-file store refusal is a normal outcome for the caller, so it is not
 * thrown — but it happens during a request whose span sees success, which is why
 * a failing storage deployment used to leave no trace at all.
 *
 * The event is built from the caller's scrubbed fields rather than by capturing
 * the store's error object: that object's property graph may carry request-scoped
 * detail, and a store refusal is only useful to an operator if the credential
 * and signature material cannot ride along.
 */
export function sentryCaptureStoreFailure(record: StoreFailureContext): void {
	if (!SENTRY_DSN) return;

	const error = new Error(record.message, { cause: undefined });
	error.name = record.errorName;

	Sentry.captureException(error, {
		level: "error",
		contexts: {
			attachment_store: {
				task_id: record.taskId,
				object_key: record.key,
				file_name: record.fileName,
				error_name: record.errorName,
			},
		},
		fingerprint: ["backend", "attachment-store", record.errorName],
	});
}
