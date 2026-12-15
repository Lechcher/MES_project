import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import type { DatabaseHandle } from "../../db";
import {
	exportArtifacts,
	shoptifyOrders,
	shoptifyStores,
	shoptifyVariants,
	user,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { ingestProductWebhook } from "./catalog";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import {
	exportShoptifyDiscounts,
	exportShoptifyOrders,
	exportShoptifyProducts,
	normalizeShoptifyExportFormat,
} from "./exports";
import { ingestOrderWebhook } from "./orders";

const TMP_ROOT = join(tmpdir(), "mes-shoptify-tests");
const open: TestDatabase[] = [];
const exportDirs: string[] = [];

afterAll(async () => {
	// Closing the generated databases in parallel keeps the teardown well
	// inside the hook timeout under a loaded server.
	await Promise.all(open.map((test) => test.close()));
	for (const dir of exportDirs) {
		if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
	}
});

async function freshDatabase(): Promise<DatabaseHandle> {
	const test = await createTestDatabase();
	open.push(test);
	return test.db;
}

async function setup() {
	const db = await freshDatabase();
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-1",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const exportDir = join(TMP_ROOT, `exports-${crypto.randomUUID()}`);
	exportDirs.push(exportDir);
	return {
		db,
		adminId,
		exportDir,
		ctx: createContext({
			db,
			config: loadConfig({
				NODE_ENV: "test",
				MES_EXPORT_DIR: exportDir,
				SHOPIFY_TOKEN_ENCRYPTION_KEY: "f".repeat(64),
			}),
			request: { ipAddress: null, userAgent: "test" },
			viewer: {
				id: adminId,
				userCode: "ADMIN-1",
				fullName: "Admin",
				email: "admin@example.com",
				departmentId: null,
				isActive: true,
				roleCodes: ["SUPER_ADMIN"],
			},
		}),
	};
}

async function seedData(db: DatabaseHandle) {
	await db.insert(shoptifyStores).values({
		id: crypto.randomUUID(),
		name: "Store",
		shopDomain: "shop.myshopify.com",
		accessToken: "encrypted-token",
	});
	await ingestOrderWebhook(db, {
		shopDomain: "shop.myshopify.com",
		payload: {
			id: 1,
			name: "#1",
			email: "buyer@example.com",
			total_price: "10.00",
			currency: "USD",
			created_at: "2026-11-09T00:00:00Z",
		},
	});
	await ingestProductWebhook(db, {
		shopDomain: "shop.myshopify.com",
		payload: {
			id: 2,
			title: "Lamp",
			variants: [{ id: 3, sku: "LAMP", price: "5.00", inventory_quantity: 4 }],
		},
	});
}

describe("shoptify exports", () => {
	test("normalizes the format argument", () => {
		expect(normalizeShoptifyExportFormat(undefined)).toBe("XLSX");
		expect(normalizeShoptifyExportFormat("csv")).toBe("CSV");
		expect(() => normalizeShoptifyExportFormat("PDF")).toThrow(
			/Unsupported export format/,
		);
	});

	test("writes a real CSV artifact row pointing at a real file", async () => {
		const { db, ctx, adminId } = await setup();
		await seedData(db);

		const result = await exportShoptifyOrders(ctx, {
			filter: {},
			format: "CSV",
		});
		expect(result.format).toBe("CSV");
		expect(result.url).toBe(`/api/v1/exports/${result.id}`);

		const [row] = await db
			.select()
			.from(exportArtifacts)
			.where(eq(exportArtifacts.id, result.id));
		expect(row.userId).toBe(adminId);
		expect(row.format).toBe("CSV");
		expect(row.byteSize).toBeGreaterThan(0);
		expect(existsSync(row.storagePath)).toBe(true);
	});

	test("exports a filtered discount view to CSV", async () => {
		resetAdminCache();
		const { db, ctx } = await setup();
		const storeId = crypto.randomUUID();
		await db.insert(shoptifyStores).values({
			id: storeId,
			name: "Discount Store",
			shopDomain: "discount-export.myshopify.com",
			accessToken: encryptToken(
				"shpat_export",
				decodeTokenEncryptionKey("f".repeat(64)),
			),
			managedGroups: ["DISCOUNTS"],
		});
		const fetchImpl = (async (_input: string | URL | Request, init?: RequestInit) => {
			const body = JSON.parse(String(init?.body ?? "{}")) as {
				query?: string;
			};
			const payload = String(body.query).includes("discountNodesCount")
				? { data: { discountNodesCount: { count: 1 } } }
				: {
						data: {
							discountNodes: {
								nodes: [
									{
										id: "gid://shopify/DiscountCodeNode/1",
										discount: {
											__typename: "DiscountCodeBasic",
											title: "Winter sale",
											status: "ACTIVE",
											startsAt: "2026-12-01T00:00:00Z",
											endsAt: null,
											createdAt: "2026-11-01T00:00:00Z",
											discountClasses: ["ORDER"],
											asyncUsageCount: 2,
											combinesWith: {},
											context: { __typename: "DiscountBuyerSelectionAll", all: "ALL" },
											customerGets: {
												value: { __typename: "DiscountPercentage", percentage: 0.1 },
											},
											codes: { nodes: [{ code: "WINTER", id: "c1" }] },
											codesCount: { count: 1 },
											totalSales: { amount: "10.00", currencyCode: "USD" },
										},
									},
								],
								pageInfo: { hasNextPage: false, endCursor: null },
							},
						},
					};
			return new Response(JSON.stringify(payload), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as unknown as typeof fetch;
		const result = await exportShoptifyDiscounts(
			ctx,
			{ storeId, view: "ACTIVE", format: "CSV" },
			{ fetchImpl },
		);
		const [row] = await db
			.select()
			.from(exportArtifacts)
			.where(eq(exportArtifacts.id, result.id));
		const content = await Bun.file(row.storagePath).text();
		expect(content).toContain("Winter sale");
		expect(content).toContain("CODE");
		expect(content).toContain("10%");
	});

	test("neutralizes spreadsheet formulas in CSV cells (N19)", async () => {
		const { db, ctx } = await setup();
		await seedData(db);
		await ingestProductWebhook(db, {
			shopDomain: "shop.myshopify.com",
			payload: {
				id: 99,
				title: "=2+2+cmd",
				variants: [{ id: 100, sku: "EVIL", price: "1.00", inventory_quantity: 1 }],
			},
		});

		const result = await exportShoptifyProducts(ctx, {
			filter: {},
			format: "CSV",
		});
		const [row] = await db
			.select()
			.from(exportArtifacts)
			.where(eq(exportArtifacts.id, result.id));
		const content = readFileSync(row.storagePath, "utf8");
		expect(content).toContain("'=2+2+cmd");
		expect(content).not.toContain("\n=2+2+cmd");
	});

	test("writes an XLSX artifact for the catalog listing", async () => {
		const { db, ctx } = await setup();
		await seedData(db);

		const result = await exportShoptifyProducts(ctx, { filter: {} });
		expect(result.format).toBe("XLSX");
		expect(result.mimeType).toContain("spreadsheet");

		const [row] = await db
			.select()
			.from(exportArtifacts)
			.where(eq(exportArtifacts.id, result.id));
		expect(existsSync(row.storagePath)).toBe(true);

		const variants = await db.select().from(shoptifyVariants);
		expect(variants).toHaveLength(1);
		const orders = await db.select().from(shoptifyOrders);
		expect(orders).toHaveLength(1);
	});
});
