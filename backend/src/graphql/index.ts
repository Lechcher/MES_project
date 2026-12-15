/**
 * GraphQL execution.
 *
 * A single versioned endpoint (`POST /api/v1/graphql`) with the standard
 * GraphQL-over-HTTP JSON envelope. The viewer is resolved from the bearer token
 * before execution; protected operations then enforce access themselves.
 */

import {
	type ExecutionResult,
	execute,
	GraphQLError,
	Kind,
	parse,
	specifiedRules,
	type ValidationContext,
	validate,
} from "graphql";
import { type Auth, createAuth, resolveSession } from "../auth";
import { type AppConfig, ConfigurationError } from "../config";
import type { DatabaseHandle } from "../db";
import type { ChangeBus } from "../events/event-bus";
import { sentrySpan } from "../lib/sentry";
import { createSilentLogger, type Logger } from "../logging";
import { publishMutationAreas } from "./change-areas";
import {
	bearerTokenFrom,
	createContext,
	graphqlContextValue,
	type ViewerContext,
} from "./context";
import {
	DomainError,
	reportUnexpectedGraphQLError,
	toGraphQLError,
} from "./errors";
import { makeExecutableSchema } from "./make-schema";

export interface GraphQLRequestInput {
	query: unknown;
	variables?: unknown;
	operationName?: unknown;
}

/** Rejects introspection queries when the application runs in production. */
function noIntrospectionInProduction(config: AppConfig) {
	return (context: ValidationContext) => ({
		enter(node: unknown) {
			if (!config.isProduction) return;
			if (
				node &&
				typeof node === "object" &&
				"kind" in node &&
				(node as { kind: string }).kind === Kind.FIELD
			) {
				const field = node as { name?: { value?: string } };
				const name = field.name?.value ?? "";
				if (name === "__schema" || name === "__type") {
					context.reportError(
						new GraphQLError("Introspection is disabled in production.", {
							nodes: [node as never],
						}),
					);
				}
			}
		},
	});
}

/**
 * Additional validation rules applied to every GraphQL document. Production
 * disables introspection so a malicious document cannot enumerate the schema.
 * Depth and complexity limits are enforced at the resolver layer through
 * page-size caps and bounded relation batching.
 */
function extraValidationRules(config: AppConfig) {
	return [noIntrospectionInProduction(config)];
}

/**
 * Drop the "Did you mean …?" clause graphql-js appends to some validation
 * messages. Suggestions let an unauthenticated caller enumerate schema names
 * one character at a time even with introspection disabled (2026-12 retest
 * I-3), so production errors keep the offending name but name no candidates.
 */
function withoutNameSuggestions(message: string): string {
	const stripped = message.replace(/\s*Did you mean\b[\s\S]*$/, "").trimEnd();
	return stripped.endsWith(".") ? stripped : `${stripped}.`;
}

export interface ExecuteOptions {
	db: DatabaseHandle;
	config: AppConfig;
	request: Request;
	auth: Auth;
	/** Optional diagnostic sink; tests and embedded execution default to silent. */
	logger?: Logger;
	/** The direct connection IP, when the server sits behind a trusted proxy.
	 * When absent, `x-forwarded-for` is not trusted and the audit/IP field is
	 * left null rather than caller-supplied. */
	clientIp?: string | null;
	/**
	 * Optional change bus. When present, a successful mutation publishes the
	 * areas it invalidated so open SSE streams can tell clients to refetch.
	 */
	events?: ChangeBus;
}

export const schema = makeExecutableSchema();

function asString(value: unknown): string | null {
	return typeof value === "string" ? value : null;
}

export async function executeGraphQL(
	input: GraphQLRequestInput,
	options: ExecuteOptions,
): Promise<ExecutionResult> {
	const source = asString(input.query);
	if (source === null) {
		return {
			errors: [
				new GraphQLError(
					"The `query` field is required and must be a string.",
					{
						extensions: { code: "VALIDATION_FAILED" },
					},
				),
			],
		};
	}

	const variables =
		input.variables && typeof input.variables === "object"
			? (input.variables as Record<string, unknown>)
			: {};
	const operationName = asString(input.operationName) ?? undefined;

	const token = bearerTokenFrom(options.request);
	const resolved = token ? await resolveSession(options.db, token) : null;

	const ctx: ViewerContext = createContext({
		db: options.db,
		config: options.config,
		request: {
			ipAddress: options.clientIp ?? null,
			userAgent: options.request.headers.get("user-agent"),
		},
		viewer: resolved?.viewer ?? null,
		session: resolved?.session ?? null,
	});

	let document: ReturnType<typeof parse>;
	try {
		document = parse(source);
	} catch (error) {
		return { errors: [error as GraphQLError] };
	}

	// GraphQL.js uses the supplied rule list verbatim, so the endpoint's own
	// rules are appended to the specification's rather than replacing them.
	const validationErrors = validate(schema, document, [
		...specifiedRules,
		...extraValidationRules(options.config),
	]);
	if (validationErrors.length > 0) {
		// A document the schema cannot satisfy is a client input problem.
		return {
			errors: validationErrors.map((error) => {
				const message = options.config.isProduction
					? withoutNameSuggestions(error.message)
					: error.message;
				if (error.extensions?.code && message === error.message) {
					return error;
				}
				return new GraphQLError(message, {
					nodes: error.nodes,
					source: error.source,
					positions: error.positions,
					extensions: {
						...error.extensions,
						code: error.extensions?.code ?? "VALIDATION_FAILED",
					},
				});
			}),
		};
	}

	try {
		const executed = await sentrySpan("graphql.execute", async () => {
			return execute({
				schema,
				document,
				contextValue: graphqlContextValue(ctx, options.auth),
				variableValues: variables,
				operationName,
			});
		});
		const result = normalizeErrorCodes(
			executed,
			options.logger ?? createSilentLogger(),
		);
		// A successful mutation announces the areas it invalidated; queries,
		// parse/validation failures, and failed mutations stay silent.
		publishMutationAreas(result, {
			document,
			operationName,
			bus: options.events,
		});
		return result;
	} catch (error) {
		return {
			errors: [
				reportUnexpectedGraphQLError(
					error,
					options.logger ?? createSilentLogger(),
				),
			],
		};
	}
}

/**
 * Guarantee every error carries a stable `extensions.code`.
 *
 * Domain failures already map to a catalog code; anything else (a driver error,
 * an unexpected throw) is reported as `INTERNAL` so clients never have to infer
 * a code from a bare message.
 */
function normalizeErrorCodes(
	result: ExecutionResult,
	logger: Logger,
): ExecutionResult {
	if (!result.errors?.length) return result;

	return {
		...result,
		errors: result.errors.map((error) => {
			if (error.extensions?.code) return error;

			// A domain failure thrown inside a resolver is wrapped by GraphQL.js,
			// which drops its code. Re-attach it from the original error.
			const original = error.originalError;
			if (
				original instanceof DomainError ||
				original instanceof ConfigurationError
			) {
				return toGraphQLError(original);
			}

			// A failure with no response path happened before field resolution —
			// a document or variable-input problem rather than a runtime fault.
			if (error.path === undefined) {
				return new GraphQLError(error.message, {
					nodes: error.nodes,
					source: error.source,
					positions: error.positions,
					originalError: error.originalError ?? error,
					extensions: { ...error.extensions, code: "VALIDATION_FAILED" },
				});
			}
			return reportUnexpectedGraphQLError(error.originalError ?? error, logger);
		}),
	};
}

/** Build the auth instance used by both the resolver surface and the endpoint. */
export function createAuthFor(db: DatabaseHandle, config: AppConfig): Auth {
	return createAuth(db, config);
}
