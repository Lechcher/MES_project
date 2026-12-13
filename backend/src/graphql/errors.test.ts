import { describe, expect, test } from "bun:test";
import { ConfigurationError } from "../config";
import { createLogger } from "../logging";
import {
	DomainError,
	reportUnexpectedGraphQLError,
	toGraphQLError,
} from "./errors";

describe("GraphQL public errors and diagnostics", () => {
	test("configuration failures retain actionable setup without secret values", () => {
		const failure = new ConfigurationError(
			"Shopify token storage is not configured: set SHOPIFY_TOKEN_ENCRYPTION_KEY.",
			["SHOPIFY_TOKEN_ENCRYPTION_KEY"],
		);
		const result = toGraphQLError(failure);
		expect(result.extensions.code).toBe("VALIDATION_FAILED");
		expect(result.message).toContain("SHOPIFY_TOKEN_ENCRYPTION_KEY");
		expect(result.extensions.details).toEqual({
			missing: ["SHOPIFY_TOKEN_ENCRYPTION_KEY"],
		});
	});

	test("domain failures keep their stable public code", () => {
		const result = toGraphQLError(
			new DomainError("VALIDATION_FAILED", "Invalid shop domain."),
		);
		expect(result.extensions.code).toBe("VALIDATION_FAILED");
		expect(result.message).toBe("Invalid shop domain.");
	});

	test("unexpected faults correlate safe client and server diagnostics", () => {
		const lines: string[] = [];
		const logger = createLogger({ terminal: (line) => lines.push(line) });
		const secret = "shpat_do_not_log";
		const result = reportUnexpectedGraphQLError(
			new Error(`driver rejected ${secret}`),
			logger,
			"test-correlation-id",
		);
		expect(result.extensions.code).toBe("INTERNAL");
		expect(result.message).toBe(
			"Internal server error. (ref: test-correlation-id)",
		);
		expect(result.message).not.toContain(secret);
		expect(lines).toHaveLength(1);
		expect(lines[0]).toContain("ref=test-correlation-id");
		expect(lines[0]).toContain("Error");
		expect(lines[0]).not.toContain(secret);
	});

	test("non-Error throwables cannot inject secret text into diagnostics", () => {
		const lines: string[] = [];
		const logger = createLogger({ terminal: (line) => lines.push(line) });
		reportUnexpectedGraphQLError(
			"shpat_do_not_log",
			logger,
			"test-correlation-id",
		);
		expect(lines[0]).not.toContain("shpat_do_not_log");
		expect(lines[0]).toContain("ref=test-correlation-id");
	});
});
