/**
 * Sentry redaction tests.
 *
 * Exercises `scrubValue` / `redactHeader` against error-event shapes carrying
 * bearer tokens, cookies, and nested request contexts — verifying no credential
 * material reaches Sentry in any event location.
 */

import { describe, expect, test } from "bun:test";
import { redactHeader, scrubValue, stripUrlQuery } from "./sentry";

describe("scrubValue redacts credentials", () => {
	test("redacts authorization header", () => {
		const result = scrubValue({
			request: { headers: { authorization: "Bearer secret-token" } },
		});
		expect(
			(result as { request: { headers: Record<string, string> } }).request
				.headers.authorization,
		).toBe("[Filtered]");
	});

	test("redacts cookie header", () => {
		const result = scrubValue({
			request: { headers: { cookie: "session=abc123" } },
		});
		expect(
			(result as { request: { headers: Record<string, string> } }).request
				.headers.cookie,
		).toBe("[Filtered]");
	});

	test("redacts headers nested in event.contexts", () => {
		const result = scrubValue({
			contexts: {
				request: {
					headers: { authorization: "Bearer nested-token" },
				},
			},
		});
		const nestedHeaders = (
			result as { contexts: { request: { headers: Record<string, string> } } }
		).contexts.request.headers;
		expect(nestedHeaders.authorization).toBe("[Filtered]");
	});

	test("redacts sensitive keys in nested contexts", () => {
		const result = scrubValue({
			contexts: {
				request: {
					headers: { authorization: "Bearer token-123" },
					custom: { access_token: "secret-value" },
				},
			},
		});
		const custom = (
			result as { contexts: { request: { custom: Record<string, string> } } }
		).contexts.request.custom;
		expect(custom.access_token).toBe("[Filtered]");
	});

	test("redacts breadcrumbs with sensitive data", () => {
		const result = scrubValue({
			breadcrumbs: [
				{
					type: "http",
					data: { authorization: "Bearer breadcrumb-token" },
				},
			],
		});
		const breadcrumb = (result as { breadcrumbs: any[] }).breadcrumbs[0];
		expect(breadcrumb.data.authorization).toBe("[Filtered]");
	});

	test("redacts extras with sensitive keys", () => {
		const result = scrubValue({
			extra: { database_url: "postgres://user:pass@host/db" },
		});
		expect((result as { extra: Record<string, string> }).extra.database_url).toBe(
			"[Filtered]",
		);
	});

	test("redacts tags with sensitive keys", () => {
		const result = scrubValue({ tags: { secret_key: "should-not-leak" } });
		expect((result as { tags: Record<string, string> }).tags.secret_key).toBe(
			"[Filtered]",
		);
	});

	test("keeps non-sensitive headers", () => {
		const result = scrubValue({
			request: { headers: { "content-type": "application/json" } },
		});
		expect(
			(result as { request: { headers: Record<string, string> } }).request
				.headers["content-type"],
		).toBe("application/json");
	});
});

describe("redactHeader", () => {
	test("filters authorization-ish headers", () => {
		expect(redactHeader("authorization", "Bearer token")).toBe("[Filtered]");
		expect(redactHeader("cookie", "session=abc")).toBe("[Filtered]");
		expect(redactHeader("x-api-key", "secret")).toBe("[Filtered]");
	});

	test("keeps non-sensitive headers", () => {
		expect(redactHeader("content-type", "application/json")).toBe(
			"application/json",
		);
		expect(redactHeader("accept", "application/json")).toBe(
			"application/json",
		);
	});
});

describe("stripUrlQuery (2026-12 audit N15)", () => {
	test("drops query and hash that can carry reset tokens", () => {
		expect(
			stripUrlQuery(
				"https://mes.example/reset-password?token=secret-token#frag",
			),
		).toBe("https://mes.example/reset-password");
		expect(stripUrlQuery("https://mes.example/a?x=1")).toBe(
			"https://mes.example/a",
		);
	});

	test("scrubValue strips url fields in nested contexts and breadcrumbs", () => {
		const result = scrubValue({
			contexts: {
				request: { url: "https://mes.example/confirm?token=abc" },
			},
			breadcrumbs: [
				{
					category: "navigation",
					data: { url: "https://mes.example/r?token=xyz" },
				},
			],
		}) as {
			contexts: { request: { url: string } };
			breadcrumbs: Array<{ data: { url: string } }>;
		};
		expect(result.contexts.request.url).toBe("https://mes.example/confirm");
		expect(result.breadcrumbs[0].data.url).toBe("https://mes.example/r");
		expect(JSON.stringify(result)).not.toContain("secret-token");
		expect(JSON.stringify(result)).not.toContain("token=abc");
		expect(JSON.stringify(result)).not.toContain("token=xyz");
	});
});
