/**
 * Inbox query-selection contract tests.
 *
 * A selection set is the whole contract between the inbox surfaces and the
 * API: a field the components read but the query never selects arrives as
 * `undefined`. These lock the four inbox documents' selections — and the
 * operation names they declare — against the shapes the components consume.
 */

import { describe, expect, test } from "bun:test";
import {
  INBOX_ITEMS_QUERY,
  MARK_ALL_INBOX_ITEMS_READ_MUTATION,
  MARK_INBOX_ITEM_READ_MUTATION,
  UNREAD_INBOX_COUNT_QUERY,
} from "./notifications";

/** The balanced body of `<field>(...) { ... }`, with the braces removed. */
function selectionBodyOf(query: string, field: string): string {
  const opener = new RegExp(`${field}\\s*\\([^)]*\\)?\\s*\\{|${field}\\s*\\{`);
  const match = opener.exec(query);
  expect(match, `${field} is selected`).not.toBeNull();
  const start = (match?.index ?? 0) + (match?.[0].length ?? 0);
  let depth = 1;
  for (let index = start; index < query.length; index += 1) {
    if (query[index] === "{") depth += 1;
    if (query[index] === "}") {
      depth -= 1;
      if (depth === 0) return query.slice(start, index);
    }
  }
  throw new Error(`${field} is not a balanced selection set`);
}

/**
 * The field names a selection body asks for, at its own depth only — a nested
 * set is not a field of this one.
 */
function fieldNamesOf(body: string): string[] {
  const names: string[] = [];
  let depth = 0;
  const lines = body.replace(/\$\{[^}]*\}/g, "").split("\n");
  for (const line of lines) {
    const opener = line.match(/^\s*(\w+)\s*\{/);
    if (opener && depth === 0) names.push(opener[1]);
    depth += (line.match(/\{/g) ?? []).length;
    depth -= (line.match(/\}/g) ?? []).length;
    if (depth > 0) continue;
    const leaf = line.match(/^\s*(\w+)\s*$/);
    if (leaf) names.push(leaf[1]);
  }
  return names;
}

/** The leaf field names directly inside `<field>(...) { ... }`. */
function selectionFieldsOf(query: string, field: string): string[] {
  return fieldNamesOf(selectionBodyOf(query, field));
}

describe("INBOX_ITEMS_QUERY", () => {
  test("names the operation and carries the page and filter arguments", () => {
    expect(INBOX_ITEMS_QUERY).toContain("query InboxItems(");
    expect(INBOX_ITEMS_QUERY).toContain("$unreadOnly: Boolean");
    expect(INBOX_ITEMS_QUERY).toContain("$offset: Int");
    expect(INBOX_ITEMS_QUERY).toContain("$limit: Int");
  });

  test("selects every field of an inbox item", () => {
    // The InboxItem shape the bell, the rows, and the relative-time
    // formatting read: a missing field renders as undefined at the point of
    // use.
    const fields = selectionFieldsOf(INBOX_ITEMS_QUERY, "nodes");
    for (const field of [
      "id",
      "template",
      "payload",
      "relatedType",
      "relatedId",
      "readAt",
      "createdAt",
    ]) {
      expect(fields).toContain(field);
    }
  });

  test("selects the page info the pagination bar reads", () => {
    const fields = selectionFieldsOf(INBOX_ITEMS_QUERY, "pageInfo");
    // The bar computes "showing from–to of total" from offset and limit; a
    // missing one renders NaN in its summary.
    expect(fields).toContain("offset");
    expect(fields).toContain("limit");
    expect(fields).toContain("totalCount");
    expect(fields).toContain("hasNextPage");
  });
});

describe("UNREAD_INBOX_COUNT_QUERY", () => {
  test("selects the badge's number", () => {
    expect(UNREAD_INBOX_COUNT_QUERY).toContain("query UnreadInboxCount");
    expect(UNREAD_INBOX_COUNT_QUERY).toContain("unreadInboxCount");
  });
});

describe("read-state mutations", () => {
  test("mark one read returns the item's read time", () => {
    expect(MARK_INBOX_ITEM_READ_MUTATION).toContain(
      "mutation MarkInboxItemRead",
    );
    expect(MARK_INBOX_ITEM_READ_MUTATION).toContain("$id: ID!");
    const fields = selectionFieldsOf(
      MARK_INBOX_ITEM_READ_MUTATION,
      "markInboxItemRead",
    );
    expect(fields).toContain("id");
    expect(fields).toContain("readAt");
  });

  test("mark all read returns the number of items changed", () => {
    expect(MARK_ALL_INBOX_ITEMS_READ_MUTATION).toContain(
      "mutation MarkAllInboxItemsRead",
    );
    expect(MARK_ALL_INBOX_ITEMS_READ_MUTATION).toContain(
      "markAllInboxItemsRead",
    );
  });
});
