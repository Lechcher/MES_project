import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { loadConfig } from "../../config";
import { shoptifyStores, user } from "../../db/schema";
import {
	createTestDatabase,
	TEST_DEPARTMENT_ID,
	type TestDatabase,
} from "../../db/test-db";
import { createContext } from "../../graphql/context";
import { resetAdminCache } from "./admin";
import { decodeTokenEncryptionKey, encryptToken } from "./core";
import {
	IMPORT_MAX_ROWS,
	IMPORT_MAX_BYTES,
	createProduct,
	deleteProduct,
	duplicateProduct,
	getLiveProduct,
	importRowsFromCsv,
	inspectProductCsv,
	listLiveProducts,
	parseCsv,
	productImportStatus,
	productQuery,
	startProductImport,
	updateProduct,
	withImportLocation,
} from "./products-live";

const open: TestDatabase[] = [];

afterAll(async () => {
	await Promise.all(open.map((test) => test.close()));
});

const KEY = "d".repeat(64);
const SHOP = "live.myshopify.com";

beforeEach(() => {
	resetAdminCache();
});

type Seen = { bodies: { query?: string; variables?: Record<string, unknown> }[] };

function transport(
	payloadFor: (body: {
		query?: string;
		variables?: Record<string, unknown>;
	}) => unknown,
	seen: Seen = { bodies: [] },
) {
	return (async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input);
		if (url.startsWith("https://uploads.example")) {
			return new Response("", { status: 201 });
		}
		if (url.startsWith("https://results.example")) {
			return new Response(
				[
					'{"data":{"productSet":{"product":{"id":"gid://shopify/Product/9"},"userErrors":[]}}}',
					'{"data":{"productSet":{"product":null,"userErrors":[{"field":["variants"],"message":"Bad variant"}]}}}',
				].join("\n"),
				{ status: 200 },
			);
		}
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
		email: "live-admin@example.com",
		userCode: "ADMIN-LIVE",
		departmentId: TEST_DEPARTMENT_ID,
	});
	const storeId = crypto.randomUUID();
	await db.insert(shoptifyStores).values({
		id: storeId,
		name: "Live Store",
		shopDomain: SHOP,
		accessToken: encryptToken("shpat_live", decodeTokenEncryptionKey(KEY)),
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
			userCode: "ADMIN-LIVE",
			fullName: "Admin",
			email: "live-admin@example.com",
			departmentId: null,
			isActive: true,
			roleCodes: ["SUPER_ADMIN"],
		},
	});
	return { db, storeId, config, ctx };
}

const productNode = {
	id: "gid://shopify/Product/1",
	title: "Tee",
	handle: "tee",
	status: "ACTIVE",
	vendor: "Acme",
	productType: "Shirt",
	tags: ["summer"],
	totalInventory: 4,
	createdAt: "2026-12-01T00:00:00Z",
	updatedAt: "2026-12-02T00:00:00Z",
	descriptionHtml: "<p>Soft</p>",
	options: [{ id: "opt-1", name: "Size", position: 1, values: ["S", "M"] }],
	variants: {
		nodes: [
			{
				id: "gid://shopify/ProductVariant/1",
				title: "S",
				sku: "TEE-S",
				barcode: "111",
				price: "12.50",
				compareAtPrice: "15.00",
				inventoryQuantity: 4,
				inventoryPolicy: "DENY",
				inventoryItem: {
					id: "gid://shopify/InventoryItem/1",
					tracked: true,
					unitCost: { amount: "6.00" },
				},
				selectedOptions: [{ name: "Size", value: "S" }],
			},
		],
	},
	media: {
		nodes: [
			{
				id: "gid://shopify/MediaImage/1",
				alt: "Front",
				mediaContentType: "IMAGE",
				preview: { image: { url: "https://cdn.example/tee.jpg" } },
			},
		],
	},
	collections: { nodes: [{ id: "gid://shopify/Collection/1", title: "Summer" }] },
};

function baseTransport(seen: Seen = { bodies: [] }) {
	return transport((body) => {
		const query = body.query ?? "";
		if (query.includes("query Products(")) {
			return {
				data: {
					products: {
						nodes: [productNode],
						pageInfo: { hasNextPage: false, endCursor: null },
					},
				},
			};
		}
		if (query.includes("query Product(")) {
			return { data: { product: productNode } };
		}
		if (query.includes("mutation ProductSet")) {
			return {
				data: {
					productSet: {
						product: { ...productNode, id: "gid://shopify/Product/9" },
						userErrors: [],
					},
				},
			};
		}
		if (query.includes("mutation ProductUpdate")) {
			return {
				data: {
					productUpdate: {
						product: { ...productNode, id: "gid://shopify/Product/9" },
						userErrors: [],
					},
				},
			};
		}
		if (query.includes("mutation ProductDuplicate")) {
			return {
				data: {
					productDuplicate: {
						newProduct: { ...productNode, id: "gid://shopify/Product/10", title: "Tee copy" },
						userErrors: [],
					},
				},
			};
		}
		if (query.includes("mutation ProductDelete")) {
			return {
				data: {
					productDelete: {
						deletedProductId: "gid://shopify/Product/9",
						userErrors: [],
					},
				},
			};
		}
		if (query.includes("mutation FileDelete")) {
			return {
				data: {
					fileDelete: {
						deletedFileIds: ["gid://shopify/MediaImage/1"],
						userErrors: [],
					},
				},
			};
		}
		if (query.includes("query Locations")) {
			return {
				data: {
					locations: [
						{ id: "loc-1", name: "Main", isActive: true },
					],
				},
			};
		}
		if (query.includes("mutation StagedUploadsCreate")) {
			return {
				data: {
					stagedUploadsCreate: {
						stagedTargets: [
							{
								url: "https://uploads.example/bucket",
								parameters: [
									{ name: "key", value: "tmp/bulk/products.jsonl" },
									{ name: "Content-Type", value: "text/jsonl" },
								],
							},
						],
						userErrors: [],
					},
				},
			};
		}
		if (query.includes("mutation BulkRun")) {
			return {
				data: {
					bulkOperationRunMutation: {
						bulkOperation: { id: "gid://shopify/BulkOperation/1", status: "CREATED" },
						userErrors: [],
					},
				},
			};
		}
		if (query.includes("query BulkStatus")) {
			return {
				data: {
					bulkOperation: {
						id: "gid://shopify/BulkOperation/1",
						status: "COMPLETED",
						errorCode: null,
						objectCount: 2,
						url: "https://results.example/bulk.jsonl",
					},
				},
			};
		}
		return { data: {} };
	}, seen);
}

describe("live product reads", () => {
	test("lists a store's products with the search expression", async () => {
		const { db, config, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const page = await listLiveProducts({ db, config, fetchImpl: baseTransport(seen) }, storeId, {
			first: 10,
			filter: { status: "DRAFT", vendor: "Acme", lowStock: true, search: "tee" },
			sortKey: "TITLE",
			reverse: true,
		});
		expect(page.nodes[0]).toMatchObject({
			id: "gid://shopify/Product/1",
			title: "Tee",
			status: "ACTIVE",
			totalInventory: 4,
		});
		const listCall = seen.bodies.find((body) => body.query?.includes("query Products("));
		expect(listCall?.variables).toMatchObject({
			first: 10,
			query: 'tee AND status:draft AND vendor:"Acme" AND inventory_total:<=10',
			sortKey: "TITLE",
			reverse: true,
		});

		// The query string is built from the active filters only.
		expect(
			productQuery({
				status: "DRAFT",
				vendor: "Acme",
				tag: "sale",
				productType: "Shirt",
				lowStock: true,
				search: " tee ",
			}),
		).toBe('tee AND status:draft AND product_type:"Shirt" AND vendor:"Acme" AND tag:"sale" AND inventory_total:<=10');
		expect(productQuery({})).toBeNull();
	});

	test("reads one product with options, variants, media, and collections", async () => {
		const { db, config, storeId } = await setup();
		const detail = await getLiveProduct(
			{ db, config, fetchImpl: baseTransport() },
			storeId,
			"gid://shopify/Product/1",
		);
		expect(detail).toMatchObject({
			title: "Tee",
			descriptionHtml: "<p>Soft</p>",
			options: [{ name: "Size", position: 1, values: ["S", "M"] }],
			media: [{ alt: "Front", url: "https://cdn.example/tee.jpg" }],
			collections: [{ title: "Summer" }],
		});
		expect(detail?.variants[0]).toMatchObject({
			sku: "TEE-S",
			price: 1250,
			compareAtPrice: 1500,
			unitCost: 600,
			tracked: true,
			optionValues: [{ name: "Size", value: "S" }],
		});
	});
});

describe("live product writes", () => {
	test("creates with options, variants, and media in one save", async () => {
		const { db, config, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const detail = await createProduct(
			ctx,
			{
				storeId,
				title: "Tee",
				status: "DRAFT",
				tags: ["summer"],
				options: [{ name: "Size", values: ["S", "M"] }],
				variants: [
					{
						optionValues: [{ name: "Size", value: "S" }],
						price: 1250,
						sku: "TEE-S",
						tracked: true,
					},
				],
				media: [{ url: "https://cdn.example/tee.jpg", alt: "Front" }],
			},
			{ fetchImpl: baseTransport(seen) },
		);
		expect(detail.title).toBe("Tee");

		const set = seen.bodies.find((body) => body.query?.includes("mutation ProductSet"));
		const media = seen.bodies.find((body) => body.query?.includes("mutation ProductUpdate"));
		expect(set?.variables).toMatchObject({
			input: {
				title: "Tee",
				productOptions: [{ name: "Size", values: [{ name: "S" }, { name: "M" }] }],
				variants: [
					{
						optionValues: [{ optionName: "Size", name: "S" }],
						price: "12.50",
					},
				],
			},
			identifier: null,
		});
		expect(media?.variables).toMatchObject({
			product: { id: "gid://shopify/Product/9" },
			media: [
				{
					originalSource: "https://cdn.example/tee.jpg",
					mediaContentType: "IMAGE",
					alt: "Front",
				},
			],
		});
	});

	test("gives an option-free product its default option", async () => {
		const { db, config, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		await createProduct(
			ctx,
			{
				storeId,
				title: "Poster",
				variants: [{ optionValues: [], price: 900 }],
			},
			{ fetchImpl: baseTransport(seen) },
		);
		const set = seen.bodies.find((body) => body.query?.includes("mutation ProductSet"));
		expect(set?.variables).toMatchObject({
			input: {
				productOptions: [
					{ name: "Title", values: [{ name: "Default Title" }] },
				],
				variants: [
					{
						optionValues: [{ optionName: "Title", name: "Default Title" }],
					},
				],
			},
		});
	});

	test("updates details, deletes removed media, and attaches new media", async () => {
		const { db, config, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		await updateProduct(
			ctx,
			{
				storeId,
				id: "gid://shopify/Product/9",
				title: "Tee v2",
				status: "ACTIVE",
				removeMediaIds: ["gid://shopify/MediaImage/1"],
				media: [{ url: "https://cdn.example/tee-2.jpg" }],
			},
			{ fetchImpl: baseTransport(seen) },
		);
		const remove = seen.bodies.find((body) => body.query?.includes("mutation FileDelete"));
		const set = seen.bodies.find((body) => body.query?.includes("mutation ProductSet"));
		const attach = seen.bodies.find((body) => body.query?.includes("mutation ProductUpdate"));
		expect(remove?.variables).toEqual({
			fileIds: ["gid://shopify/MediaImage/1"],
		});
		expect(set?.variables).toMatchObject({
			input: { title: "Tee v2", status: "ACTIVE" },
			identifier: { id: "gid://shopify/Product/9" },
		});
		expect(
			(set?.variables as { input?: { productOptions?: unknown } } | undefined)
				?.input?.productOptions,
		).toBeUndefined();
		expect(attach?.variables).toMatchObject({
			media: [{ originalSource: "https://cdn.example/tee-2.jpg" }],
		});
	});

	test("duplicates and deletes", async () => {
		const { db, config, ctx, storeId } = await setup();
		const copy = await duplicateProduct(
			ctx,
			{ storeId, id: "gid://shopify/Product/1", newTitle: "Tee copy" },
			{ fetchImpl: baseTransport() },
		);
		expect(copy.title).toBe("Tee copy");
		expect(
			await deleteProduct(
				ctx,
				{ storeId, id: "gid://shopify/Product/9" },
				{ fetchImpl: baseTransport() },
			),
		).toBe(true);
	});
});

describe("CSV import", () => {
	test("parses quoted fields and builds one input per row", () => {
		const csv = [
			"title,vendor,option_name,option_values,variant_sku,variant_price,variant_quantity",
			'"Tee, long",Acme,Size,S|M,TEE-S,12.50,3',
		].join("\n");
		const rows = importRowsFromCsv(csv);
		expect(rows).toHaveLength(1);
		expect(rows[0]?.line).toBe(2);
		expect(rows[0]?.input).toMatchObject({
			title: "Tee, long",
			vendor: "Acme",
			productOptions: [
				{ name: "Size", values: [{ name: "S" }, { name: "M" }] },
			],
			variants: [
				{
					optionValues: [{ optionName: "Size", name: "S" }],
					price: "12.50",
					sku: "TEE-S",
				},
			],
		});
		expect(parseCsv('a,b\n"1,2",3\n')).toEqual([
			["a", "b"],
			["1,2", "3"],
		]);
	});

	test("refuses a file without a title column or over the caps", () => {
		expect(() => importRowsFromCsv("sku,price\nTEE,1")).toThrow("title");
		expect(() => importRowsFromCsv("")).toThrow("empty");
		expect(inspectProductCsv("title\n" + "x".repeat(IMPORT_MAX_BYTES))).toMatchObject({
			ok: false,
			problem: "tooLarge",
		});
		const rows = Array.from({ length: IMPORT_MAX_ROWS + 1 }, (_, i) => `P${i}`);
		expect(inspectProductCsv(`title\n${rows.join("\n")}`)).toMatchObject({
			ok: false,
			problem: "tooManyRows",
		});
		expect(inspectProductCsv("title\nTee\n").ok).toBe(true);
	});

	test("imported quantities point at the store's first active location", () => {
		const rows = importRowsFromCsv(
			"title,variant_quantity\nTee,3\nMug,\n",
		);
		const located = withImportLocation(rows, "loc-1");
		const first = located[0].input.variants as {
			inventoryQuantities?: { locationId?: string }[];
		}[];
		const second = located[1].input.variants as {
			inventoryQuantities?: { locationId?: string }[];
		}[];
		expect(first[0]?.inventoryQuantities?.[0]?.locationId).toBe("loc-1");
		expect(second[0]?.inventoryQuantities).toBeUndefined();
	});

	test("starts the bulk mutation and reports per-row results", async () => {
		const { db, config, ctx, storeId } = await setup();
		const seen: Seen = { bodies: [] };
		const started = await startProductImport(
			ctx,
			{ storeId, csv: "title,variant_price\nTee,12.50\nMug,9.00\n" },
			{ fetchImpl: baseTransport(seen) },
		);
		expect(started).toEqual({
			operationId: "gid://shopify/BulkOperation/1",
			rows: 2,
		});
		const run = seen.bodies.find((body) => body.query?.includes("mutation BulkRun"));
		expect(run?.variables).toMatchObject({
			path: "tmp/bulk/products.jsonl",
			mutation: expect.stringContaining("productSet"),
		});

		const status = await productImportStatus(
			ctx,
			{ storeId, operationId: started.operationId },
			{ fetchImpl: baseTransport() },
		);
		expect(status).toMatchObject({
			status: "COMPLETED",
			objectCount: 2,
			succeeded: 1,
		});
		expect(status.failed).toEqual([
			{ line: 2, message: "Bad variant" },
		]);
	});
});
