/**
 * In-app notification inbox operations (`API_CONTACT_SPECIFICATION.md` §6.8).
 *
 * The receiving half of the notification model: every operation returns the
 * calling viewer's own items, scoped on the server. Both views — the header
 * badge's count and the inbox page's list — subscribe to the `notifications`
 * live area, so a new item refreshes them without a manual reload.
 */

import { useMutation } from "../session";
import { useApiQuery } from "./use-api";

/** One inbox item as the API returns it. */
export interface InboxItem {
  id: string;
  template: string;
  payload: unknown;
  relatedType: string | null;
  relatedId: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface InboxItemsResult {
  inboxItems: {
    nodes: InboxItem[];
    pageInfo: {
      offset: number;
      limit: number;
      totalCount: number;
      hasNextPage: boolean;
    };
  };
}

const INBOX_ITEM_FIELDS = /* GraphQL */ `
  id
  template
  payload
  relatedType
  relatedId
  readAt
  createdAt
`;

export const INBOX_ITEMS_QUERY = /* GraphQL */ `
  query InboxItems($unreadOnly: Boolean, $offset: Int, $limit: Int) {
    inboxItems(unreadOnly: $unreadOnly, offset: $offset, limit: $limit) {
      nodes {
        ${INBOX_ITEM_FIELDS}
      }
      pageInfo {
        offset
        limit
        totalCount
        hasNextPage
      }
    }
  }
`;

export const UNREAD_INBOX_COUNT_QUERY = /* GraphQL */ `
  query UnreadInboxCount {
    unreadInboxCount
  }
`;

export const MARK_INBOX_ITEM_READ_MUTATION = /* GraphQL */ `
  mutation MarkInboxItemRead($id: ID!) {
    markInboxItemRead(id: $id) {
      id
      readAt
    }
  }
`;

export const MARK_ALL_INBOX_ITEMS_READ_MUTATION = /* GraphQL */ `
  mutation MarkAllInboxItemsRead {
    markAllInboxItemsRead
  }
`;

/**
 * The viewer's inbox items, newest first, page by page.
 *
 * `liveArea` is the new `notifications` area: a new item — or the viewer's own
 * mark-read from another tab — refetches the page in place.
 */
export function useInboxItems(options: {
  unreadOnly?: boolean;
  offset?: number;
  limit?: number;
  enabled?: boolean;
}) {
  const {
    unreadOnly = false,
    offset = 0,
    limit = 20,
    enabled = true,
  } = options;
  return useApiQuery<InboxItemsResult>(
    enabled ? INBOX_ITEMS_QUERY : null,
    { unreadOnly, offset, limit },
    { liveArea: "notifications" },
  );
}

/**
 * The viewer's unread count — the number the header badge shows. It follows
 * the same live area, so the badge updates without polling.
 */
export function useUnreadInboxCount(options: { enabled?: boolean } = {}) {
  const { enabled = true } = options;
  return useApiQuery<{ unreadInboxCount: number }>(
    enabled ? UNREAD_INBOX_COUNT_QUERY : null,
    undefined,
    { liveArea: "notifications" },
  );
}

/** Mark one of the viewer's items read. */
export function useMarkInboxItemRead() {
  return useMutation<{
    markInboxItemRead: { id: string; readAt: string };
  }>(MARK_INBOX_ITEM_READ_MUTATION);
}

/** Mark every unread item of the viewer's read; returns how many changed. */
export function useMarkAllInboxItemsRead() {
  return useMutation<{ markAllInboxItemsRead: number }>(
    MARK_ALL_INBOX_ITEMS_READ_MUTATION,
  );
}
