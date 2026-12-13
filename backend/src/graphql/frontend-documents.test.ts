/**
 * The frontend ships the operation documents as tagged template literals. A
 * stale document is a runtime failure on the screen, not at build time, so the
 * two halves of the contract are checked here: every `query`/`mutation` the
 * client sends must validate against the SDL the service serves.
 *
 * The file is read as text (not imported) so the backend type-check does not
 * depend on the frontend package, and the local fragments are resolved before
 * validation, exactly as the template interpolation does at runtime.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildSchema, parse, validate } from "graphql";
import { typeDefs } from "./schema";

const DOCUMENTS = resolve(
	import.meta.dir,
	"../../../frontend/src/lib/mes/queries/shoptify.ts",
);

/** Every tagged GraphQL literal in the client module, keyed by constant. */
function literalsOf(source: string): Map<string, string> {
	const literals = new Map<string, string>();
	const pattern = /(?:export )?const (\w+) = \/\* GraphQL \*\/ `([\s\S]*?)`;/g;
	for (const match of source.matchAll(pattern)) {
		literals.set(match[1], match[2]);
	}
	return literals;
}

/** Substitute local `${CONSTANT}` references until none remain. */
function expand(name: string, literals: Map<string, string>): string {
	let value = literals.get(name) ?? "";
	for (let guard = 0; guard < 10; guard += 1) {
		const next = value.replace(/\$\{(\w+)\}/g, (_whole, reference: string) => {
			const fragment = literals.get(reference);
			if (fragment === undefined) {
				throw new Error(`Unknown GraphQL fragment ${reference} in ${name}`);
			}
			return fragment;
		});
		if (next === value) break;
		value = next;
	}
	return value;
}

const source = readFileSync(DOCUMENTS, "utf8");
const literals = literalsOf(source);
const documents = [...literals.keys()]
	.map((name) => ({ name, text: expand(name, literals).trim() }))
	.filter(({ text }) => /^(query|mutation|fragment)\b/.test(text));

describe("frontend shoptify documents match the SDL", () => {
	const schema = buildSchema(typeDefs);

	test("the client ships operations for every management surface", () => {
		const names = new Set(documents.map(({ name }) => name));
		for (const required of [
			"SHOPTIFY_DRAFTS_QUERY",
			"SHOPTIFY_ABANDONED_CHECKOUTS_QUERY",
			"SHOPTIFY_COLLECTIONS_QUERY",
			"SHOPTIFY_VARIANT_INVENTORY_QUERY",
			"SHOPTIFY_PURCHASE_ORDERS_QUERY",
			"SHOPTIFY_TRANSFERS_QUERY",
			"SHOPTIFY_GIFT_CARDS_QUERY",
			"SHOPTIFY_SEGMENTS_QUERY",
			"SHOPTIFY_SEGMENT_MEMBERS_QUERY",
			"SHOPTIFY_COMPANIES_QUERY",
			"SHOPTIFY_DISCOUNTS_QUERY",
			"SHOPTIFY_COMMERCE_ANALYTICS_QUERY",
			"SHOPTIFY_DRAFT_CREATE_MUTATION",
			"SHOPTIFY_COLLECTION_CREATE_MUTATION",
			"SHOPTIFY_ADJUST_INVENTORY_MUTATION",
			"SHOPTIFY_TRANSFER_CREATE_MUTATION",
			"SHOPTIFY_GIFT_CARD_ISSUE_MUTATION",
			"SHOPTIFY_SEGMENT_CREATE_MUTATION",
			"SHOPTIFY_COMPANY_CREATE_MUTATION",
			"SHOPTIFY_DISCOUNT_CREATE_MUTATION",
			"SHOPTIFY_BACKFILL_RECENT_ORDERS_MUTATION",
		]) {
			expect(names.has(required)).toBe(true);
		}
	});

	test("every document validates against the served schema", () => {
		const failures: string[] = [];
		for (const { name, text } of documents) {
			const errors = validate(schema, parse(text));
			for (const error of errors) {
				failures.push(`${name}: ${error.message}`);
			}
		}
		expect(failures).toEqual([]);
	});
});
