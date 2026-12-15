/**
 * The tool surface: the bug-report workflow as five MCP tools.
 *
 * The definitions are plain data — name, description, zod input schema, and a
 * handler over one narrow API seam — so the server wiring in `index.ts` stays
 * thin and the handlers are testable without a transport. Every handler maps
 * an API failure onto a tool error carrying the API's stable code, so an
 * agent can branch on `FORBIDDEN`, `NOT_FOUND`, `STATE_TRANSITION_INVALID`,
 * or `BACKEND_UNAVAILABLE` without parsing prose.
 */

import { z } from "zod";
import { ApiFailure, type BugReportApi, type BugReportRow } from "./api";

/** One tool's content payload the agent reads. */
export interface ToolContent {
  [key: string]: unknown;
}

/** A tool error result: the stable code plus the API's message. */
export function toolError(failure: ApiFailure): {
  content: { type: "text"; text: string }[];
  isError: true;
} {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({ code: failure.code, message: failure.message }),
      },
    ],
    isError: true,
  };
}

/** A tool success result: the payload as the agent reads it. */
export function toolResult(payload: ToolContent): {
  content: { type: "text"; text: string }[];
  structuredContent: Record<string, unknown>;
} {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    structuredContent: payload,
  };
}

/** One bug report as the tools report it. */
function reportPayload(report: BugReportRow): ToolContent {
  return { report };
}

export interface BugReportTool {
  name: string;
  title: string;
  description: string;
  /** The zod input schema the MCP layer advertises and validates. */
  // biome-ignore lint/suspicious/noExplicitAny: the SDK's tool registration accepts any zod shape.
  inputSchema: any;
  handler: (
    args: never,
  ) => Promise<ReturnType<typeof toolResult> | ReturnType<typeof toolError>>;
}

/**
 * The five tools over one API seam.
 *
 * `list_open_bug_reports` and the reads need the caller's review permissions;
 * `claim_bug_report` and `resolve_bug_report` write, and the API enforces the
 * same review permissions and lifecycle rules the app enforces — a fixed
 * report answers `STATE_TRANSITION_INVALID`, a foreign one `NOT_FOUND`.
 */
export function createBugReportTools(api: BugReportApi): BugReportTool[] {
  return [
    {
      name: "list_open_bug_reports",
      title: "List open bug reports",
      description:
        "List the bug reports still open (not yet fixed), newest first. Requires review permissions. Returns each report's id, title, location, state, reporter, filing time, and the ids of its evidence images.",
      inputSchema: z.object({}),
      handler: async () => {
        try {
          const reports = await api.listOpenReports();
          return toolResult({ count: reports.length, reports });
        } catch (cause) {
          if (cause instanceof ApiFailure) return toolError(cause);
          throw cause;
        }
      },
    },
    {
      name: "get_bug_report",
      title: "Read a bug report",
      description:
        "Read one bug report's full detail — title, location, state, lifecycle trail, and the ids of its evidence images. Requires review permissions, or being the report's reporter. A report outside the caller's scope fails with NOT_FOUND.",
      inputSchema: z.object({ id: z.string().describe("The report's id.") }),
      handler: async (args: { id: string }) => {
        try {
          return toolResult(reportPayload(await api.getReport(args.id)));
        } catch (cause) {
          if (cause instanceof ApiFailure) return toolError(cause);
          throw cause;
        }
      },
    },
    {
      name: "get_bug_report_image",
      title: "Read a bug report's image",
      description:
        "Fetch one evidence image of a bug report as base64, with its content type. Requires review permissions, or being the report's reporter. Returns the image's bytes base64-encoded, plus the report id it belongs to.",
      inputSchema: z.object({
        reportId: z.string().describe("The report the image belongs to."),
        attachmentId: z
          .string()
          .describe("The evidence image's attachment id from the report."),
      }),
      handler: async (args: { reportId: string; attachmentId: string }) => {
        try {
          const report = await api.getReport(args.reportId);
          const image = report.evidence.find(
            (item) => item.id === args.attachmentId,
          );
          if (!image) {
            return toolError(
              new ApiFailure(
                "NOT_FOUND",
                "The report carries no image with that attachment id.",
              ),
            );
          }
          const fetched = await api.fetchImage(image.url);
          return toolResult({
            reportId: report.id,
            attachmentId: image.id,
            fileName: image.fileName,
            contentType: fetched.contentType,
            base64: Buffer.from(fetched.bytes).toString("base64"),
          });
        } catch (cause) {
          if (cause instanceof ApiFailure) return toolError(cause);
          throw cause;
        }
      },
    },
    {
      name: "claim_bug_report",
      title: "Claim a bug report for fixing",
      description:
        "Claim an OPEN bug report, moving it to IN_PROGRESS with your principal recorded as its claimant. Requires review permissions. A report that is already claimed or fixed fails with STATE_TRANSITION_INVALID. The `confirm` field must equal `claim:<reportId>`: it is only an accidental-call guard derived from the target id, not human approval — authorization comes from the caller's review permissions on the API, which records the acting principal and target in its audit log.",
      inputSchema: z.object({
        id: z.string().describe("The report's id."),
        confirm: z
          .string()
          .describe(
            'Accidental-call guard, not human approval: must equal `claim:<reportId>` (e.g. `claim:abc-123`). Authorization is the API permission check plus its audit record.',
          ),
      }),
      handler: async (args: { id: string; confirm: string }) => {
        const expected = `claim:${args.id}`;
        if (args.confirm !== expected) {
          return toolError({
            code: "VALIDATION_FAILED",
            message:
              "`confirm` must equal the action-and-target guard string " +
              `(expected ${expected}); it guards against accidental calls only — ` +
              "authorization is enforced by the API permission check and audit log.",
          });
        }
        try {
          return toolResult(reportPayload(await api.claimReport(args.id)));
        } catch (cause) {
          if (cause instanceof ApiFailure) return toolError(cause);
          throw cause;
        }
      },
    },
    {
      name: "resolve_bug_report",
      title: "Resolve a bug report with its fix record",
      description:
        "Resolve a bug report, recording the fix's title, what was fixed, and the attachment ids of the after-fix images. Requires review permissions. The after-fix images must already be uploaded to the caller's pending slot on the files route; a report already fixed fails with STATE_TRANSITION_INVALID, and an incomplete fix record with VALIDATION_FAILED. The `confirm` field must equal `resolve:<reportId>`: it is only an accidental-call guard derived from the target id, not human approval — authorization comes from the caller's review permissions on the API, which records the acting principal and target in its audit log.",
      inputSchema: z.object({
        id: z.string().describe("The report's id."),
        fixedTitle: z.string().describe("The fix record's title."),
        fixedContent: z.string().describe("What was fixed."),
        afterFixAttachmentIds: z
          .array(z.string())
          .describe("Attachment ids of the after-fix images."),
        confirm: z
          .string()
          .describe(
            'Accidental-call guard, not human approval: must equal `resolve:<reportId>` (e.g. `resolve:abc-123`). Authorization is the API permission check plus its audit record.',
          ),
      }),
      handler: async (args: {
        id: string;
        fixedTitle: string;
        fixedContent: string;
        afterFixAttachmentIds: string[];
        confirm: string;
      }) => {
        const expected = `resolve:${args.id}`;
        if (args.confirm !== expected) {
          return toolError({
            code: "VALIDATION_FAILED",
            message:
              "`confirm` must equal the action-and-target guard string " +
              `(expected ${expected}); it guards against accidental calls only — ` +
              "authorization is enforced by the API permission check and audit log.",
          });
        }
        try {
          return toolResult(
            reportPayload(
              await api.resolveReport(args.id, {
                fixedTitle: args.fixedTitle,
                fixedContent: args.fixedContent,
                afterFixAttachmentIds: args.afterFixAttachmentIds,
              }),
            ),
          );
        } catch (cause) {
          if (cause instanceof ApiFailure) return toolError(cause);
          throw cause;
        }
      },
    },
  ];
}

/** The tool names, for the documentation and the tests. */
export const BUG_REPORT_TOOL_NAMES = [
  "list_open_bug_reports",
  "get_bug_report",
  "get_bug_report_image",
  "claim_bug_report",
  "resolve_bug_report",
] as const;