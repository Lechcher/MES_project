/**
 * PostgreSQL test database helper.
 *
 * Connects to the server's maintenance database, creates a uniquely named
 * database, applies the committed migration set to it, and returns a handle
 * whose `close()` drops the database again. Each test file gets an isolated
 * database, so suites never share state and never mutate a working checkout.
 *
 * The connection is a single `pg.Client` rather than a pool: tests within a
 * file run sequentially, and one connection closes deterministically — a pool
 * can strand sockets after the migrations run (a session that never returns
 * its client), which starves later test files of server connections.
 *
 * The server URL comes from `MES_TEST_DATABASE_URL` and defaults to the
 * documented local Docker instance (`postgres://mes:mes@localhost:5432/postgres`).
 * When the server is unreachable the helper fails with an actionable message
 * rather than a driver stack trace.
 */

import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";
import type { DatabaseHandle } from "./index";
import { DEFAULT_MIGRATIONS_FOLDER } from "./migrate";
import { PERMISSION_SEED, permissionsForRole } from "./permission-matrix";
import * as schema from "./schema";

const DEFAULT_SERVER_URL = "postgres://mes:mes@localhost:5432/postgres";

export const TEST_DATABASE_SERVER =
	process.env.MES_TEST_DATABASE_URL ?? DEFAULT_SERVER_URL;

/**
 * The placeholder department migration `0015_require_user_department` creates
 * when a migrated database holds no departments. Every isolated test database
 * is migrated from scratch, so fixtures can reference this id to give an
 * account row the department the `NOT NULL` constraint requires.
 */
export const TEST_DEPARTMENT_ID = "dept-unassigned";

/** The minimal Better Auth shape a test needs to sign an account up. */
type AuthSignUpSurface = {
	api: {
		signUpEmail: (args: {
			body: { email: string; password: string; name: string };
		}) => Promise<{ user: { id: string } }>;
	};
	$context: Promise<{
		options?: {
			user?: {
				additionalFields?: Record<string, { defaultValue?: unknown }>;
			};
		};
	}>;
};

/**
 * Sign an account up through Better Auth with a department already in place.
 *
 * Every user row requires a department (`NOT NULL`, delete-restricted foreign
 * key), and MES never self-registers — the library's own sign-up endpoint
 * fires only in tests and the development seed. The seam is the auth layer's
 * per-field default, the same one the seed mutates per account; it is
 * restored afterwards so the mutation cannot leak into later sign-ups.
 */
export async function signUpWithDepartment(
	auth: unknown,
	body: { email: string; password: string; name: string },
	departmentId: string = TEST_DEPARTMENT_ID,
): Promise<{ user: { id: string } }> {
	const surface = auth as AuthSignUpSurface;
	const context = await surface.$context;
	const field = context.options?.user?.additionalFields?.departmentId;
	const previous = field?.defaultValue;
	if (field) field.defaultValue = departmentId;
	try {
		return await surface.api.signUpEmail({ body });
	} finally {
		if (field) field.defaultValue = previous;
	}
}

/** A per-test-file database plus the handle that serves it. */
export interface TestDatabase {
	db: DatabaseHandle;
	/** The generated database name (for diagnostics). */
	name: string;
	/** Connection URL of the generated database. */
	connectionString: string;
	/** Close the connection and drop the database. */
	close(): Promise<void>;
}

/** Rewrite the server URL onto a different database name. */
function withDatabase(serverUrl: string, name: string): string {
	const url = new URL(serverUrl);
	url.pathname = `/${name}`;
	return url.toString();
}

async function maintenanceClient(): Promise<Client> {
	const client = new Client({ connectionString: TEST_DATABASE_SERVER });
	try {
		await client.connect();
	} catch (error) {
		await client.end().catch(() => {});
		throw new Error(
			`The test PostgreSQL server at ${TEST_DATABASE_SERVER} is unreachable. ` +
				"Start it with: docker run -d --name mes-test-pg " +
				"-e POSTGRES_USER=mes -e POSTGRES_PASSWORD=mes " +
				"-p 5432:5432 docker.io/library/postgres:18-alpine",
			{ cause: error },
		);
	}
	return client;
}

/**
 * Create an isolated, migrated database for one test file.
 *
 * Call it in `beforeAll` and `close()` it in `afterAll`. The migrations are
 * applied through the runner's own folder, so the suite exercises the same
 * migration set the service boots with.
 */
export async function createTestDatabase(): Promise<TestDatabase> {
	const server = await maintenanceClient();
	const name = `mes_test_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

	try {
		await server.query(`CREATE DATABASE "${name}"`);
	} finally {
		await server.end();
	}

	const connectionString = withDatabase(TEST_DATABASE_SERVER, name);
	const client = new Client({ connectionString });
	client.on("error", () => {
		// A terminated socket during teardown must not surface as an
		// unhandled client error.
	});
	await client.connect();
	// A single client: cast keeps the shared handle type; `$client` is this
	// Client, and nothing in the suites depends on pooling.
	const db = drizzle(client, { schema }) as unknown as DatabaseHandle;
	await migrate(db, { migrationsFolder: DEFAULT_MIGRATIONS_FOLDER });

	return {
		db,
		name,
		connectionString,
		async close() {
			const drop = await maintenanceClient();
			try {
				// Terminate first: this kills any query still in flight on the
				// test database (a lock-blocked statement would otherwise keep
				// the client — and the hook — waiting forever).
				await drop.query(
					`select pg_terminate_backend(pid) from pg_stat_activity
					 where datname = $1 and pid <> pg_backend_pid()`,
					[name],
				);
				// Drain the client with a cap so teardown can never hang the
				// suite; the database is about to be dropped regardless.
				await Promise.race([
					client.end().catch(() => {}),
					new Promise((resolve) => setTimeout(resolve, 2000)),
				]);
				await drop.query(`DROP DATABASE IF EXISTS "${name}"`);
			} finally {
				await drop.end();
			}
		},
	};
}

/**
 * Insert a role with the reviewed default permission grants.
 *
 * Authorization reads the permission matrix, so a test that exercises a
 * viewer loaded from the database — an HTTP route, a resolver — must give the
 * role its documented grants; a role without rows grants nothing. Idempotent,
 * so repeated setup never duplicates rows.
 */
export async function insertRoleWithDefaultGrants(
	db: DatabaseHandle,
	code: string,
	options: { id?: string; isSystem?: boolean; dataScope?: string | null } = {},
): Promise<string> {
	const id = options.id ?? `role-${code}`;
	await db
		.insert(schema.roles)
		.values({
			id,
			code,
			name: code,
			description: null,
			isSystem: options.isSystem ?? true,
			dataScope: options.dataScope ?? null,
		})
		.onConflictDoNothing();
	for (const permission of PERMISSION_SEED) {
		await db
			.insert(schema.permissions)
			.values({ id: `perm-${permission.code}`, ...permission })
			.onConflictDoNothing();
	}
	for (const permissionCode of permissionsForRole(code)) {
		await db
			.insert(schema.rolePermissions)
			.values({
				id: `rp-${code}-${permissionCode}`,
				roleId: id,
				permissionId: `perm-${permissionCode}`,
			})
			.onConflictDoNothing();
	}
	return id;
}
