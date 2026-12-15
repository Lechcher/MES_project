/**
 * Sentry client-side SDK configuration for the Next.js frontend.
 *
 * Initializes Sentry in the browser with environment-specific DSN,
 * traces sampling, and sensitive data filtering via `beforeSend`.
 */

import * as Sentry from "@sentry/nextjs";

const SENTRY_DSN = process.env.NEXT_PUBLIC_SENTRY_DSN;
const SENTRY_ENVIRONMENT =
  process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? "development";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Drop the query string and fragment from a URL, keeping origin + path.
 * Reset/verify links carry one-time tokens in the query (N15); those values
 * must never reach Sentry. Relative URLs fall back to truncating at `?`/`#`.
 */
function stripUrlQuery(url: string): string {
  try {
    const parsed = new URL(url);
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return url.split(/[?#]/, 1)[0] ?? url;
  }
}

export default Sentry.init({
  dsn: SENTRY_DSN,
  environment: SENTRY_ENVIRONMENT,
  tracesSampleRate: isProduction ? 0.01 : 1.0,
  replaysSessionSampleRate: isProduction ? 0.01 : 0,
  replaysOnErrorSampleRate: isProduction ? 1.0 : 0,

  // Navigation/HTTP breadcrumbs carry full URLs, query tokens included (N15).
  beforeBreadcrumb(breadcrumb) {
    if (breadcrumb.data) {
      const data = { ...breadcrumb.data };
      for (const key of ["url", "from", "to"]) {
        const value = data[key];
        if (typeof value === "string") {
          data[key] = stripUrlQuery(value);
        }
      }
      breadcrumb = { ...breadcrumb, data };
    }
    return breadcrumb;
  },

  // Filter sensitive data before sending to Sentry
  beforeSend(event) {
    // Query strings can carry reset/verify tokens — keep origin + path only.
    if (event.request?.url) {
      event.request.url = stripUrlQuery(event.request.url);
    }
    if (event.request?.query_string) {
      delete event.request.query_string;
    }

    // Scrub Authorization headers from request data
    if (event.request?.headers) {
      const headers = event.request.headers as Record<string, string>;
      if (headers.authorization) {
        headers.authorization = "[Filtered]";
      }
      if (headers.cookie) {
        headers.cookie = "[Filtered]";
      }
    }

    // Scrub sensitive values from extra/contexts
    // Scrub sensitive values from extra/contexts and from the request body
    const sensitiveKeys = [
      "password",
      "token",
      "secret",
      "key",
      "credential",
      "jwt",
      "authorization",
      "bearer",
      "connection_string",
      "database_url",
    ];
    const scrub = (obj: unknown): unknown => {
      if (Array.isArray(obj)) return obj.map(scrub);
      if (obj && typeof obj === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(obj)) {
          const isSensitive = sensitiveKeys.some((k) =>
            key.toLowerCase().includes(k),
          );
          result[key] = isSensitive ? "[Filtered]" : scrub(value);
        }
        return result;
      }
      return obj;
    };

    if (event.extra) {
      event.extra = scrub(event.extra) as Record<string, unknown>;
    }

    // Scrub nested contexts where request headers and credentials can hide
    // (beforeSend does not descend into contexts by default).
    if (event.contexts) {
      event.contexts = scrub(event.contexts) as typeof event.contexts;
    }

    // Request bodies carry login and form fields — passwords never leave here.
    if (event.request?.data !== undefined) {
      event.request.data = scrub(event.request.data) as unknown;
    }

    return event;
  },

  // Don't send events in development without a DSN
  enabled: !!SENTRY_DSN,
});
