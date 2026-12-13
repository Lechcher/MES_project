import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { loadConfig } from "../../config";
import {
	shoptifyProducts,
	shoptifyStores,
	shoptifyVariants,
	systemAuditLogs,
	user,
} from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import { createProduct, deleteProduct, updateProduct } from "./products-crud";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "d".repeat(64);
const SHOP = "crud.myshopify.com";

beforeEach(() => {
	resetAdminCache();
});

type Seen = {
	bodies: { query?: string; variables?: Record<string, unknown> }[];
};

function transport(
	payloadFor: (body: {
		query?: string;
		variables?: Record<string, unknown>;
	}) => unknown,
	seen: Seen = { bodies: [] },
) {
	return (async (_input: string | URL | Request, init?: RequestInit) => {
		const body = JSON.parse(String(init?.body ?? "{}")) as {
			query?: string;
			variables?: Record<string, unknown>;
		};
		seen.bodies.push(body);
		return new Response(JSON.stringify(payloadFor(body)), {
			status: 200,
			headers: { "content-type": "application/json" },
		});
	}) as unknown as typeof fetch;
}

async function setup() {
	const test = await createTestDatabase();
	open.push(test);
	const db = test.db;
	const adminId = crypto.randomUUID();
	await db.insert(user).values({
		id: adminId,
		name: "Admin",
		email: "admin@example.com",
		userCode: "ADMIN-4",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "CRUD Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_crud", decodeTokenEncryptionKey(KEY)),
		managedGroups: ["CATALOG"],
	});
	const config = loadConfig({
		NODE_ENV: "test",
		SHOPIFY_TOKEN_ENCRYPTION_KEY: KEY,
	});
	const ctx = createContext({
		db,
		config,
		request: { ipAddress: null, userAgent: "test" },
		viewer: {
			id: adminId,
			userCode: "ADMIN-4",
			fullName: "Admin",
			email: "admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, ctx };
}

const productNode = {
	id: "gid://shopify/Product/900",
	title: "Desk Lamp",
	handle: "desk-lamp",
	status: "DRAFT",
	variants: {
		nodes: [{ id: "gid://shopify/ProductVariant/901", sku: "LAMP" }],
	},
};

describe("product create / update / delete", () => {
	test("creates the product in Shopify, mirrors it, and audits the write", async () => {
		const { db, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const fetchImpl = transport(
			() => ({
				data: { productCreate: { product: productNode, userErrors: [] } },
			}),
			seen,
		);

		const product = await createProduct(
			ctx,
			{ storeId, title: "Desk Lamp", status: "DRAFT" },
			{ fetchImpl },
		);

		expect(product.title).toBe("Desk Lamp");
		expect(product.variants[0]?.sku).toBe("LAMP");
		expect(product.variants[0]?.shopifyVariantId).toBe(
			"gid://shopify/ProductVariant/901",
		);
		expect(seen.bodies[0]?.variables).toMatchObject({
			input: { title: "Desk Lamp", status: "DRAFT" },
		});

		const events = await db
			.select()
			.from(systemAuditLogs)
			.where(eq(systemAuditLogs.action, "shoptify.product.create"));
		expect(events).toHaveLength(1);
	});

	test("updates the title without wiping the local variant price", async () => {
		const { db, ctx, storeId } = await setup();
		const productId = crypto.randomUUID();
		await db.insert(shoptifyProducts).values({
			id: productId,
			storeId,
			shopifyProductId: productNode.id,
			title: "Old title",
			status: "DRAFT",
		});
		await db.insert(shoptifyVariants).values({
			id: crypto.randomUUID(),
			productId,
			storeId,
			shopifyVariantId: "gid://shopify/ProductVariant/901",
			sku: "LAMP",
			price: 4200,
			availableQuantity: 7,
		});
		const fetchImpl = transport(() => ({
			data: {
				productUpdate: {
					product: { ...productNode, title: "New title", status: "ACTIVE" },
					userErrors: [],
				},
			},
		}));

		const product = await updateProduct(
			ctx,
			{ storeId, id: productNode.id, title: "New title", status: "ACTIVE" },
			{ fetchImpl },
		);

		expect(product.title).toBe("New title");
		expect(product.status).toBe("ACTIVE");
		const [variant] = await db
			.select()
			.from(shoptifyVariants)
			.where(eq(shoptifyVariants.productId, productId));
		expect(variant?.price).toBe(4200);
		expect(variant?.availableQuantity).toBe(7);
	});

	test("deletes the product in Shopify and from the local mirror", async () => {
		const { db, ctx, storeId } = await setup();
		const productId = crypto.randomUUID();
		await db.insert(shoptifyProducts).values({
			id: productId,
			storeId,
			shopifyProductId: productNode.id,
			title: "Desk Lamp",
		});
		const fetchImpl = transport(() => ({
			data: {
				productDelete: {
					deletedProductId: productNode.id,
					userErrors: [],
				},
			},
		}));

		expect(
			await deleteProduct(ctx, { storeId, id: productNode.id }, { fetchImpl }),
		).toBe(true);
		expect(await db.select().from(shoptifyProducts)).toHaveLength(0);
	});

	test("propagates Shopify field errors as VALIDATION_FAILED with the field path", async () => {
		const { ctx, storeId } = await setup();
		const fetchImpl = transport(() => ({
			data: {
				productCreate: {
					product: null,
					userErrors: [
						{ field: ["input", "title"], message: "Title is required" },
					],
				},
			},
		}));

		await expect(
			createProduct(ctx, { storeId, title: "" }, { fetchImpl }),
		).rejects.toMatchObject({
			code: "VALIDATION_FAILED",
			details: {
				fields: [{ field: "input.title", message: "Title is required" }],
			},
		});
	});
});
