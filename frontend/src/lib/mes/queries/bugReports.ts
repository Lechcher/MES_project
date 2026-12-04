/**
 * User bug report operations (`API_CONTACT_SPECIFICATION.md` §6.9).
 *
 * The module's three surfaces share one hook module: the reporter's own
 * list, the reviewer's history, and the filing / claim / resolve writes. The
 * own list and the reviewer list follow the `bugReports` live area, so a
 * filing, claim, or resolution refreshes an open list without a reload.
 * Scoping is the server's: a caller without review permissions is refused on
 * the reviewer operations, not hidden from them.
 */

import { useMutation } from "../session";
import { useApiQuery } from "./use-api";

/** The lifecycle a report walks. */
export type BugReportState = "OPEN" | "IN_PROGRESS" | "FIXED";

/** One stored image a report owns. */
export interface BugReportAttachment {
  id: string;
  url: string;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
}

/** One report as the API returns it. */
export interface BugReport {
  id: string;
  reporterId: string;
  reporter: { id: string; fullName: string; userCode: string } | null;
  title: string;
  location: string;
  state: BugReportState;
  claimedBy: string | null;
  claimedAt: string | null;
  fixedTitle: string | null;
  fixedContent: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
  evidence: BugReportAttachment[];
}

export interface BugReportConnection {
  nodes: BugReport[];
  pageInfo: {
    offset: number;
    limit: number;
    totalCount: number;
    hasNextPage: boolean;
  };
}

const BUG_REPORT_FIELDS = /* GraphQL */ `
  id
  reporterId
  reporter {
    id
    fullName
    userCode
  }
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
  evidence {
    id
    url
    fileName
    mimeType
    sizeBytes
  }
`;

const PAGE_INFO_FIELDS = /* GraphQL */ `
  pageInfo {
    offset
    limit
    totalCount
    hasNextPage
  }
`;

export const MY_BUG_REPORTS_QUERY = /* GraphQL */ `
  query MyBugReports($filter: BugReportFilter, $offset: Int, $limit: Int) {
    myBugReports(filter: $filter, offset: $offset, limit: $limit) {
      nodes {
        ${BUG_REPORT_FIELDS}
      }
      ${PAGE_INFO_FIELDS}
    }
  }
`;

export const ALL_BUG_REPORTS_QUERY = /* GraphQL */ `
  query BugReports($filter: BugReportFilter, $offset: Int, $limit: Int) {
    bugReports(filter: $filter, offset: $offset, limit: $limit) {
      nodes {
        ${BUG_REPORT_FIELDS}
      }
      ${PAGE_INFO_FIELDS}
    }
  }
`;

export const BUG_REPORT_QUERY = /* GraphQL */ `
  query BugReport($id: ID!) {
    bugReport(id: $id) {
      ${BUG_REPORT_FIELDS}
    }
  }
`;

export const FILE_BUG_REPORT_MUTATION = /* GraphQL */ `
  mutation FileBugReport($input: FileBugReportInput!) {
    fileBugReport(input: $input) {
      ${BUG_REPORT_FIELDS}
    }
  }
`;

export const CLAIM_BUG_REPORT_MUTATION = /* GraphQL */ `
  mutation ClaimBugReport($id: ID!) {
    claimBugReport(id: $id) {
      id
      state
      claimedBy
      claimedAt
    }
  }
`;

export const RESOLVE_BUG_REPORT_MUTATION = /* GraphQL */ `
  mutation ResolveBugReport($id: ID!, $input: ResolveBugReportInput!) {
    resolveBugReport(id: $id, input: $input) {
      ${BUG_REPORT_FIELDS}
    }
  }
`;

/**
 * The viewer's own reports, newest first, page by page.
 *
 * The `bugReports` live area carries every write, so a resolution moves the
 * row without a reload.
 */
export function useMyBugReports(options: {
  state?: BugReportState;
  offset?: number;
  limit?: number;
  enabled?: boolean;
}) {
  const { state, offset = 0, limit = 20, enabled = true } = options;
  return useApiQuery<{ myBugReports: BugReportConnection }>(
    enabled ? MY_BUG_REPORTS_QUERY : null,
    {
      filter: state ? { state } : null,
      offset,
      limit,
    },
    { liveArea: "bugReports" },
  );
}

/** Every report, for reviewers only, newest first, page by page. */
export function useBugReports(options: {
  state?: BugReportState;
  offset?: number;
  limit?: number;
  enabled?: boolean;
}) {
  const { state, offset = 0, limit = 20, enabled = true } = options;
  return useApiQuery<{ bugReports: BugReportConnection }>(
    enabled ? ALL_BUG_REPORTS_QUERY : null,
    {
      filter: state ? { state } : null,
      offset,
      limit,
    },
    { liveArea: "bugReports" },
  );
}

/** One report the viewer may read: their own, or any for a reviewer. */
export function useBugReport(id: string | null) {
  return useApiQuery<{ bugReport: BugReport }>(
    id ? BUG_REPORT_QUERY : null,
    { id },
    { liveArea: "bugReports" },
  );
}

/** File a report with its pending-slot evidence images. */
export function useFileBugReport() {
  return useMutation<{
    fileBugReport: BugReport;
  }>(FILE_BUG_REPORT_MUTATION);
}

/** Claim an open report for fixing. */
export function useClaimBugReport() {
  return useMutation<{
    claimBugReport: Pick<BugReport, "id" | "state" | "claimedBy" | "claimedAt">;
  }>(CLAIM_BUG_REPORT_MUTATION);
}

/** Resolve a report with its fix record and after-fix images. */
export function useResolveBugReport() {
  return useMutation<{ resolveBugReport: BugReport }>(
    RESOLVE_BUG_REPORT_MUTATION,
  );
}
