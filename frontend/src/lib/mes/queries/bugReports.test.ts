/**
 * Bug report query-selection contract tests.
 *
 * A selection set is the whole contract between the module's surfaces and the
 * API: a field the components read but the document never selects arrives as
 * `undefined`. These lock the six bug-report documents' selections — and the
 * operation names they declare — against the shapes the components consume.
 */

import { describe, expect, test } from "bun:test";
import {
  ALL_BUG_REPORTS_QUERY,
  BUG_REPORT_QUERY,
  CLAIM_BUG_REPORT_MUTATION,
  FILE_BUG_REPORT_MUTATION,
  MY_BUG_REPORTS_QUERY,
  RESOLVE_BUG_REPORT_MUTATION,
} from "./bugReports";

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

/** The fields every report shape the surfaces read must carry. */
const BUG_REPORT_FIELDS = [
  "id",
  "reporterId",
  "reporter",
  "title",
  "location",
  "state",
  "claimedBy",
  "claimedAt",
  "fixedTitle",
  "fixedContent",
  "resolvedBy",
  "resolvedAt",
  "createdAt",
  "evidence",
];

describe("bug report documents", () => {
  test("the own and all lists declare the same shape and arguments", () => {
    for (const [document, operation] of [
      [MY_BUG_REPORTS_QUERY, "query MyBugReports("],
      [ALL_BUG_REPORTS_QUERY, "query BugReports("],
    ] as const) {
      expect(document).toContain(operation);
      expect(document).toContain("$filter: BugReportFilter");
      expect(document).toContain("$offset: Int");
      expect(document).toContain("$limit: Int");
      const fields = selectionFieldsOf(document, "nodes");
      for (const field of BUG_REPORT_FIELDS) {
        expect(fields).toContain(field);
      }
      // The pagination bar reads these four.
      const page = selectionFieldsOf(document, "pageInfo");
      expect(page).toEqual(["offset", "limit", "totalCount", "hasNextPage"]);
    }
  });

  test("the evidence selection carries the fields the preview reads", () => {
    const fields = selectionFieldsOf(ALL_BUG_REPORTS_QUERY, "evidence");
    expect(fields).toEqual(["id", "url", "fileName", "mimeType", "sizeBytes"]);
  });

  test("the detail document selects the full report shape", () => {
    expect(BUG_REPORT_QUERY).toContain("query BugReport(");
    expect(BUG_REPORT_QUERY).toContain("$id: ID!");
    const fields = selectionFieldsOf(BUG_REPORT_QUERY, "bugReport");
    for (const field of BUG_REPORT_FIELDS) {
      expect(fields).toContain(field);
    }
  });

  test("the mutations declare their inputs and return the report", () => {
    expect(FILE_BUG_REPORT_MUTATION).toContain("mutation FileBugReport(");
    expect(FILE_BUG_REPORT_MUTATION).toContain("$input: FileBugReportInput!");
    expect(CLAIM_BUG_REPORT_MUTATION).toContain("mutation ClaimBugReport(");
    expect(CLAIM_BUG_REPORT_MUTATION).toContain("$id: ID!");
    expect(RESOLVE_BUG_REPORT_MUTATION).toContain("mutation ResolveBugReport(");
    expect(RESOLVE_BUG_REPORT_MUTATION).toContain(
      "$input: ResolveBugReportInput!",
    );

    // The claim returns only what the row's badge and label read.
    const claimFields = selectionFieldsOf(
      CLAIM_BUG_REPORT_MUTATION,
      "claimBugReport",
    );
    expect(claimFields).toEqual(["id", "state", "claimedBy", "claimedAt"]);
  });
});
