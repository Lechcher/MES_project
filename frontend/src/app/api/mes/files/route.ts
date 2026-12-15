/**
 * Authenticated attachment upload proxy.
 *
 * The upload goes through the backend, attaching the session token from the
 * httpOnly cookie, so the browser never talks to storage directly and never
 * holds a credential:
 *
 *   POST /api/mes/files — multipart bulk upload (FormData with `taskId` and
 *                         one or more `files`)
 *
 * Downloads live in `[...key]/route.ts`, which needs its own catch-all segment
 * to carry a storage key such as `tasks/<taskId>/<uuid>-<filename>`.
 *
 * This mirrors `app/api/mes/graphql/route.ts`, which relays the GraphQL
 * exchange the same way.
 */

import { cookies } from "next/headers";
import { MES_API_URL, MES_SESSION_COOKIE } from "@/lib/mes/server";

// Backend upload ceilings (`backend/src/config.ts`): 25 MB per file and 20
// files per request by default, overridable through the same environment
// names the backend reads. The proxy bound mirrors
// `uploadMaxFileBytes * uploadMaxFilesPerRequest` plus headroom for the
// multipart boundaries and per-part headers around every file, capped by a
// hard total ceiling aligned with the reverse proxy's `request_body` limit
// (2026-12 retest I-4), so running without Caddy in front cannot buffer more
// than the deployed stack would accept anyway.
const DEFAULT_MAX_FILE_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_FILES_PER_REQUEST = 20;
const DEFAULT_MAX_TOTAL_UPLOAD_BYTES = 130 * 1024 * 1024;

function positiveIntEnv(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Hard ceiling for one proxied upload request, whatever the per-file and
 * per-request settings derive (`MES_UPLOAD_MAX_TOTAL_BYTES`, 130MB default). */
export function maxTotalUploadBodyBytes(): number {
  return positiveIntEnv(
    "MES_UPLOAD_MAX_TOTAL_BYTES",
    DEFAULT_MAX_TOTAL_UPLOAD_BYTES,
  );
}

export function maxUploadBodyBytes(): number {
  const maxFileBytes = positiveIntEnv(
    "MES_UPLOAD_MAX_FILE_BYTES",
    DEFAULT_MAX_FILE_BYTES,
  );
  const maxFiles = positiveIntEnv(
    "MES_UPLOAD_MAX_FILES_PER_REQUEST",
    DEFAULT_MAX_FILES_PER_REQUEST,
  );
  const derived =
    maxFileBytes * maxFiles + maxFiles * 64 * 1024 + 1024 * 1024;
  return Math.min(derived, maxTotalUploadBodyBytes());
}

/**
 * True when the declared body size exceeds `limit`. A request without a
 * `content-length` (chunked transfer) cannot be bounded before parsing and
 * passes through; the backend's per-file limits still apply to it.
 */
export function declaredLengthExceeds(
  request: Request,
  limit: number,
): boolean {
  const raw = request.headers.get("content-length");
  if (!raw) return false;
  const declared = Number(raw);
  return Number.isFinite(declared) && declared > limit;
}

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

/**
 * Proxied multipart upload.
 *
 * The browser's `FormData` is forwarded as the request body untouched, so the
 * backend's own per-file validation and its per-file failure reports reach the
 * client unchanged.
 */
export async function POST(request: Request): Promise<Response> {
  // Reject declared-oversized uploads before auth or multipart parsing.
  if (declaredLengthExceeds(request, maxUploadBodyBytes())) {
    return Response.json(
      { error: "The upload exceeds the maximum request size." },
      { status: 413 },
    );
  }

  const token = await sessionToken();

  // The multipart body is read once and re-sent, so no streaming `duplex`
  // option is needed: `FormData` re-serialises the parts for the upstream hop.
  const form = await request.formData();

  let upstream: Response;
  try {
    upstream = await fetch(`${MES_API_URL}/api/v1/files`, {
      method: "POST",
      headers: token ? { authorization: `Bearer ${token}` } : {},
      body: form,
      cache: "no-store",
    });
  } catch {
    return Response.json(UNAVAILABLE, { status: 502 });
  }

  return relay(upstream);
}
