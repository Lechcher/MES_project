/**
 * Proxied attachment download.
 *
 * The key follows the `/api/mes/files/` prefix, so this route also serves keys
 * that themselves contain slashes (`tasks/<taskId>/<uuid>-<filename>`) — which
 * is every real attachment key, not an edge case. A catch-all segment is
 * therefore required: a plain `files/route.ts` matches only `/api/mes/files`
 * itself, so every download would have 404'd before reaching the backend.
 *
 * Each path segment is encoded individually when forwarded, keeping the
 * separators the backend route needs while still making a segment containing a
 * space or a `#` safe to carry.
 *
 * The first segment names the owner — `tasks`, `violations`, `bug-reports` or
 * `pending` — because that is the key layout uploads write. Traversal segments
 * (`.` and `..`, encoded or not), segments that decode to a separator, empty
 * segments, and keys whose owner segment is anything else are rejected here so
 * a malicious key can never reach the backend object-store read path.
 */

import { cookies } from "next/headers";
import { MES_API_URL, MES_SESSION_COOKIE } from "@/lib/mes/server";

/** First path segments an attachment key may start with. */
const ALLOWED_OWNERS = new Set([
  "tasks",
  "violations",
  "bug-reports",
  "pending",
]);

/** Characters that never belong in one key segment. */
const UNSAFE_SEGMENT = /[<>:|?*\\/]/;

const UNAVAILABLE = {
  errors: [
    {
      message: "Unable to reach the MES API.",
      extensions: { code: "INTERNAL" },
    },
  ],
};

async function sessionToken(): Promise<string | null> {
  const store = await cookies();
  return store.get(MES_SESSION_COOKIE)?.value ?? null;
}

/** Relay the backend's response with its status, headers and body intact. */
function relay(upstream: Response): Response {
  return new Response(upstream.body, {
    status: upstream.status,
    headers: upstream.headers,
  });
}

/** Decode one path segment, or `null` when its escapes are malformed. */
function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** Reject keys that could traverse storage or fall outside documented owners. */
function validateKey(
  key: string[],
): { valid: true; objectKey: string } | { valid: false; reason: string } {
  if (key.length === 0) return { valid: false, reason: "empty key" };

  const owner = decodeSegment(key[0] ?? "");
  if (owner === null || !ALLOWED_OWNERS.has(owner)) {
    return { valid: false, reason: "key outside allowed owner prefixes" };
  }

  const decoded: string[] = [];
  for (const segment of key) {
    const value = decodeSegment(segment);
    if (value === null) {
      return { valid: false, reason: "malformed escape in segment" };
    }
    if (value === "" || value === "." || value === "..") {
      return { valid: false, reason: "invalid path segment" };
    }
    if (UNSAFE_SEGMENT.test(value)) {
      return { valid: false, reason: "unsafe character in segment" };
    }
    decoded.push(value);
  }

  const objectKey = decoded
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return { valid: true, objectKey };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ key: string[] }> },
): Promise<Response> {
  const token = await sessionToken();
  const { key } = await params;

  const validation = validateKey(key);
  if (!validation.valid) {
    return Response.json(
      {
        errors: [
          {
            message: "Attachment not found.",
            extensions: { code: "NOT_FOUND" },
          },
        ],
      },
      { status: 404 },
    );
  }

  const url = new URL(request.url);
  let upstream: Response;
  try {
    upstream = await fetch(
      `${MES_API_URL}/api/v1/files/${validation.objectKey}${url.search}`,
      {
        headers: token ? { authorization: `Bearer ${token}` } : {},
        cache: "no-store",
        signal: request.signal,
      },
    );
  } catch {
    return Response.json(UNAVAILABLE, { status: 502 });
  }

  return relay(upstream);
}
