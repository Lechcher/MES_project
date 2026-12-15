/**
 * Tool-surface tests.
 *
 * The handlers are exercised against a fake API seam: the payloads they
 * return, the base64 an image tool produces, and the stable failure codes an
 * API refusal maps onto — the contract an agent branches on. Authorization
 * itself is the API's, so these tests pin that the tools pass it through
 * unchanged rather than deciding anything themselves.
 */

import { describe, expect, test } from "bun:test";
import { ApiFailure, type BugReportApi, type BugReportRow } from "./api";
import {
  BUG_REPORT_TOOL_NAMES,
  createBugReportTools,
  type ToolContent,
} from "./tools";

const REPORT: BugReportRow = {
  id: "br-open-1",
  reporterId: "u-e1",
  reporter: { id: "u-e1", fullName: "Mina Park", userCode: "EM-001" },
  title: "Export returns an empty spreadsheet",
  location: "Planning → attendance export",
  state: "OPEN",
  claimedBy: null,
  claimedAt: null,
  fixedTitle: null,
  fixedContent: null,
  resolvedBy: null,
  resolvedAt: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  evidence: [
    {
      id: "attachment-evidence-1",
      url: "bug-reports/br-open-1/evidence.png",
      fileName: "evidence.png",
      mimeType: "image/png",
      sizeBytes: 1024,
    },
  ],
};

/** A fake API whose behavior each test sets. */
function fakeApi(overrides: Partial<BugReportApi> = {}): BugReportApi {
  return {
    listOpenReports: async () => [REPORT],
    getReport: async () => REPORT,
    fetchImage: async () => ({
      contentType: "image/png",
      bytes: new Uint8Array([1, 2, 3, 4]),
    }),
    claimReport: async () => ({ ...REPORT, state: "IN_PROGRESS" }),
    resolveReport: async () => ({ ...REPORT, state: "FIXED" }),
    ...overrides,
  };
}

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};

function toolByName(api: BugReportApi, name: string) {
  const tool = createBugReportTools(api).find((item) => item.name === name);
  if (!tool) throw new Error(`No tool named ${name}`);
  return tool as unknown as {
    name: string;
    handler: (args: never) => Promise<ToolResult>;
  };
}

async function call(
  api: BugReportApi,
  name: string,
  args: unknown,
): Promise<ToolResult> {
  return toolByName(api, name).handler(args as never);
}

function payloadOf(result: ToolResult): ToolContent {
  return JSON.parse(result.content[0]?.text ?? "{}") as ToolContent;
}

describe("bug report tools", () => {
  test("the surface is the five documented tools", () => {
    const tools = createBugReportTools(fakeApi());
    expect(tools.map((tool) => tool.name)).toEqual([...BUG_REPORT_TOOL_NAMES]);
  });

  test("list_open_bug_reports returns the open reports", async () => {
    const result = await call(fakeApi(), "list_open_bug_reports", {});
    expect(result.isError).toBeUndefined();
    const payload = payloadOf(result);
    expect(payload.count).toBe(1);
    expect((payload.reports as BugReportRow[])[0]?.id).toBe("br-open-1");
    // The identifying fields an agent needs to act all arrive.
    const report = (payload.reports as BugReportRow[])[0];
    expect(report?.title).toBe(REPORT.title);
    expect(report?.location).toBe(REPORT.location);
    expect(report?.evidence[0]?.id).toBe("attachment-evidence-1");
  });

  test("get_bug_report returns one report's detail", async () => {
    const result = await call(fakeApi(), "get_bug_report", { id: "br-open-1" });
    const payload = payloadOf(result);
    expect((payload.report as BugReportRow).id).toBe("br-open-1");
  });

  test("get_bug_report_image returns the image base64 with its type", async () => {
    const result = await call(fakeApi(), "get_bug_report_image", {
      reportId: "br-open-1",
      attachmentId: "attachment-evidence-1",
    });
    const payload = payloadOf(result);
    expect(payload.contentType).toBe("image/png");
    expect(payload.base64).toBe(Buffer.from([1, 2, 3, 4]).toString("base64"));
    expect(payload.fileName).toBe("evidence.png");
  });

  test("an unknown attachment id fails with NOT_FOUND", async () => {
    const result = await call(fakeApi(), "get_bug_report_image", {
      reportId: "br-open-1",
      attachmentId: "attachment-other",
    });
    expect(result.isError).toBe(true);
    expect(payloadOf(result).code).toBe("NOT_FOUND");
  });

  test("claim_bug_report reports the claimed report", async () => {
    const result = await call(fakeApi(), "claim_bug_report", {
      id: "br-open-1",
      confirm: "claim:br-open-1",
    });
    const payload = payloadOf(result);
    expect((payload.report as BugReportRow).state).toBe("IN_PROGRESS");
  });

  test("resolve_bug_report passes the fix record through and reports it", async () => {
    let seen: unknown;
    const api = fakeApi({
      resolveReport: async (id, input) => {
        seen = { id, input };
        return { ...REPORT, state: "FIXED" };
      },
    });
    const result = await call(api, "resolve_bug_report", {
      id: "br-open-1",
      fixedTitle: "Empty export",
      fixedContent: "The export ignored the date filter; it now applies it.",
      afterFixAttachmentIds: ["attachment-after-fix-1"],
      confirm: "resolve:br-open-1",
    });
    expect(seen).toEqual({
      id: "br-open-1",
      input: {
        fixedTitle: "Empty export",
        fixedContent: "The export ignored the date filter; it now applies it.",
        afterFixAttachmentIds: ["attachment-after-fix-1"],
      },
    });
    expect((payloadOf(result).report as BugReportRow).state).toBe("FIXED");
  });

  test("a refusal carries the API's stable code unchanged", async () => {
    const forbidden = new ApiFailure("FORBIDDEN", "No review permissions.");
    const result = await call(
      fakeApi({ claimReport: async () => Promise.reject(forbidden) }),
      "claim_bug_report",
      { id: "br-open-1", confirm: "claim:br-open-1" },
    );
    expect(result.isError).toBe(true);
    expect(payloadOf(result).code).toBe("FORBIDDEN");
  });

  test("claiming an already-fixed report reports the invalid transition", async () => {
    const invalid = new ApiFailure(
      "STATE_TRANSITION_INVALID",
      "Only an open report can be claimed.",
    );
    const result = await call(
      fakeApi({ claimReport: async () => Promise.reject(invalid) }),
      "claim_bug_report",
      { id: "br-fixed-1", confirm: "claim:br-fixed-1" },
    );
    expect(payloadOf(result).code).toBe("STATE_TRANSITION_INVALID");
  });

  test("an unconfirmed claim or resolve does not mutate anything", async () => {
    let mutations = 0;
    const api = fakeApi({
      claimReport: async () => {
        mutations++;
        return { ...REPORT, state: "IN_PROGRESS" };
      },
      resolveReport: async () => {
        mutations++;
        return { ...REPORT, state: "FIXED" };
      },
    });

    for (const args of [
      { id: "br-open-1" },
      { id: "br-open-1", confirm: "" },
      { id: "br-open-1", confirm: "claim:other-report" },
      { id: "br-open-1", confirm: "resolve:br-open-1" },
    ]) {
      const result = await call(api, "claim_bug_report", args);
      expect(result.isError).toBe(true);
      expect(payloadOf(result).code).toBe("VALIDATION_FAILED");
    }

    const resolved = await call(api, "resolve_bug_report", {
      id: "br-open-1",
      fixedTitle: "Empty export",
      fixedContent: "The export ignored the date filter.",
      afterFixAttachmentIds: ["attachment-after-fix-1"],
      confirm: "claim:br-open-1",
    });
    expect(resolved.isError).toBe(true);
    expect(payloadOf(resolved).code).toBe("VALIDATION_FAILED");
    expect(mutations).toBe(0);
  });

  test("confirm is described as an accidental-call guard, not human approval", () => {
    const tools = createBugReportTools(fakeApi());
    for (const name of ["claim_bug_report", "resolve_bug_report"]) {
      const tool = tools.find((item) => item.name === name);
      if (!tool) throw new Error(`No tool named ${name}`);
      expect(tool.description).not.toContain("human's explicit approval");
      expect(tool.description).toContain("not human approval");
      expect(tool.description).toContain("audit log");
      const confirmSchema = (
        tool.inputSchema as unknown as {
          shape: Record<string, { description?: string }>;
        }
      ).shape.confirm;
      expect(confirmSchema?.description).toContain("not human approval");
      expect(confirmSchema?.description).not.toContain("human-approval token");
    }
  });

  test("an unreachable backend reports BACKEND_UNAVAILABLE", async () => {
    const down = new ApiFailure(
      "BACKEND_UNAVAILABLE",
      "The MES API at http://localhost:3001 is unreachable.",
    );
    const result = await call(
      fakeApi({ listOpenReports: async () => Promise.reject(down) }),
      "list_open_bug_reports",
      {},
    );
    expect(payloadOf(result).code).toBe("BACKEND_UNAVAILABLE");
  });
});