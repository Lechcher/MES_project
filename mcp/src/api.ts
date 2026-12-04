/**
 * The MES API client the tools call.
 *
 * Every request carries the agent's bearer token, so the API — not this
 * service — decides what the principal may do: a token without review
 * permissions is refused by the API's own authorization, and the tools report
 * the API's stable failure codes unchanged. The service holds no authority of
 * its own.
 */

import type { McpConfig } from "./config";

/** A failure carrying one of the API's stable machine-readable codes. */
export class ApiFailure extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiFailure";
  }
}

/** One report as the API returns it. */
export interface BugReportRow {
  id: string;
  reporterId: string;
  reporter: { id: string; fullName: string; userCode: string } | null;
  title: string;
  location: string;
  state: "OPEN" | "IN_PROGRESS" | "FIXED";
  claimedBy: string | null;
  claimedAt: string | null;
  fixedTitle: string | null;
  fixedContent: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  evidence: {
    id: string;
    url: string;
    fileName: string | null;
    mimeType: string | null;
    sizeBytes: number | null;
  }[];
}

/** The bug-report surface this service calls, behind one narrow seam. */
export interface BugReportApi {
  listOpenReports(): Promise<BugReportRow[]>;
  getReport(id: string): Promise<BugReportRow>;
  fetchImage(
    key: string,
  ): Promise<{ contentType: string; bytes: Uint8Array }>;
  claimReport(id: string): Promise<BugReportRow>;
  resolveReport(
    id: string,
    input: {
      fixedTitle: string;
      fixedContent: string;
      afterFixAttachmentIds: string[];
    },
  ): Promise<BugReportRow>;
}

const REPORT_FIELDS = /* GraphQL */ `
  id
  reporterId
  reporter { id fullName userCode }
  title
  location
  state
  claimedBy
  claimedAt
  fixedTitle
  fixedContent
  resolvedBy
  resolvedAt
  createdAt
  evidence { id url fileName mimeType sizeBytes }
`;

/** The HTTP client against the API, constructed from the service's config. */
export function createApi(config: McpConfig): BugReportApi {
  const graphql = async <T>(
    query: string,
    variables: Record<string, unknown>,
  ): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(`${config.apiUrl}/api/v1/graphql`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.agentToken}`,
        },
        body: JSON.stringify({ query, variables }),
      });
    } catch (cause) {
      throw new ApiFailure(
        "BACKEND_UNAVAILABLE",
        `The MES API at ${config.apiUrl} is unreachable: ${(cause as Error).message}`,
      );
    }
    const body = (await response.json().catch(() => null)) as
      | { data?: T; errors?: { message: string; extensions?: { code?: string } }[] }
      | null;
    const failure = body?.errors?.[0];
    if (failure) {
      throw new ApiFailure(
        failure.extensions?.code ?? "API_ERROR",
        failure.message,
      );
    }
    if (!response.ok || !body?.data) {
      throw new ApiFailure(
        "BACKEND_UNAVAILABLE",
        `The MES API answered ${response.status} without data.`,
      );
    }
    return body.data;
  };

  return {
    async listOpenReports() {
      const data = await graphql<{
        bugReports: { nodes: BugReportRow[] };
      }>(
        `query ($filter: BugReportFilter) {
           bugReports(filter: $filter, limit: 100) { nodes { ${REPORT_FIELDS} } }
         }`,
        { filter: { state: "OPEN" } },
      );
      return data.bugReports.nodes;
    },

    async getReport(id) {
      const data = await graphql<{ bugReport: BugReportRow }>(
        `query ($id: ID!) { bugReport(id: $id) { ${REPORT_FIELDS} } }`,
        { id },
      );
      return data.bugReport;
    },

    async fetchImage(key) {
      let response: Response;
      try {
        response = await fetch(
          `${config.apiUrl}/api/v1/files/${encodeURI(key)}`,
          { headers: { authorization: `Bearer ${config.agentToken}` } },
        );
      } catch (cause) {
        throw new ApiFailure(
          "BACKEND_UNAVAILABLE",
          `The MES API at ${config.apiUrl} is unreachable: ${(cause as Error).message}`,
        );
      }
      if (!response.ok) {
        throw new ApiFailure(
          "NOT_FOUND",
          `The image is not available to this caller (status ${response.status}).`,
        );
      }
      return {
        contentType: response.headers.get("content-type") ?? "image/png",
        bytes: new Uint8Array(await response.arrayBuffer()),
      };
    },

    async claimReport(id) {
      const data = await graphql<{ claimBugReport: BugReportRow }>(
        `mutation ($id: ID!) { claimBugReport(id: $id) { ${REPORT_FIELDS} } }`,
        { id },
      );
      return data.claimBugReport;
    },

    async resolveReport(id, input) {
      const data = await graphql<{ resolveBugReport: BugReportRow }>(
        `mutation ($id: ID!, $input: ResolveBugReportInput!) {
           resolveBugReport(id: $id, input: $input) { ${REPORT_FIELDS} }
         }`,
        { id, input },
      );
      return data.resolveBugReport;
    },
  };
}