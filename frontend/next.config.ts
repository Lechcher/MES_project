import { join } from "node:path";
import { withSentryConfig } from "@sentry/nextjs";
import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const projectRoot = join(__dirname);

// Loopback hostnames the dev server accepts cross-origin requests from.
// `mes.localhost` and `telegram-web.localhost` are distinct origins from
// `localhost` that resolve to the same dev server — the Telegram Web client
// iframe is served from the latter so its session material stays off the
// MES origin (see frontend/.env.example, NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN).
const allowedDevOrigins = ["mes.localhost:3000", "telegram-web.localhost:3000"];

// Baseline security headers on every response (N26), including API/file
// routes and static assets. A per-request nonce CSP was evaluated and
// rejected: most routes are prerendered static/PPR shells (cacheComponents),
// so their inline scripts are baked at build time without a nonce and a
// nonce/`strict-dynamic` policy blocks all hydration (verified in Chromium).
// Until the app opts into app-wide dynamic rendering, `script-src` keeps
// `'unsafe-inline'`; `'unsafe-eval'` is development-only (React dev stacks),
// never production. The Sentry and Telegram origins are derived from the
// runtime environment (compose passes both NEXT_PUBLIC_* values through).
function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}

const isDev = process.env.NODE_ENV === "development";
const telegramOrigin =
  originOf(process.env.NEXT_PUBLIC_TELEGRAM_WEB_ORIGIN) ??
  originOf(process.env.TELEGRAM_WEB_ORIGIN);
const sentryOrigin = originOf(process.env.NEXT_PUBLIC_SENTRY_DSN);

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  `connect-src 'self'${sentryOrigin ? ` ${sentryOrigin}` : ""}`,
  `frame-src 'self'${telegramOrigin ? ` ${telegramOrigin}` : ""}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  allowedDevOrigins,
  // Do not advertise the framework (2026-12 retest I-3): no `X-Powered-By`.
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: securityHeaders }];
  },
  // Trace only the server files the app needs so the production image ships a
  // self-contained `.next/standalone` bundle instead of the full node_modules.
  output: "standalone",
  experimental: {
    agentFeedback: true,
    agentUpgrade: "security",
  },
  cacheComponents: true,
  partialPrefetching: true,
  reactCompiler: true,
  outputFileTracingRoot: projectRoot,
  turbopack: {
    root: projectRoot,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

const withNextIntl = createNextIntlPlugin();

const sentryWebpackPluginOptions = {
  silent: true,
};

export default withSentryConfig(
  withNextIntl(nextConfig),
  sentryWebpackPluginOptions,
);
