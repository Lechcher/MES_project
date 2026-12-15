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
// Next matches only the hostname here (scheme and port are ignored), so
// these entries must carry no port — and they then cover every dev port.
const allowedDevOrigins = ["mes.localhost", "telegram-web.localhost"];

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

// Development only: a loopback Telegram origin is served by the same dev
// server on whatever port it runs, so frame-src additionally admits that
// host on any port. Production keeps the exact configured origin above.
function loopbackTelegramHostSource(origin: string | null): string | null {
  if (!origin || !isDev) return null;
  try {
    const url = new URL(origin);
    const host = url.hostname;
    if (host !== "localhost" && !host.endsWith(".localhost")) return null;
    return `${url.protocol}//${host}:*`;
  } catch {
    return null;
  }
}
const devTelegramSource = loopbackTelegramHostSource(telegramOrigin);
const sentryOrigin = originOf(process.env.NEXT_PUBLIC_SENTRY_DSN);

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob: data:",
  `connect-src 'self'${sentryOrigin ? ` ${sentryOrigin}` : ""}`,
  `frame-src 'self'${telegramOrigin ? ` ${telegramOrigin}` : ""}${devTelegramSource ? ` ${devTelegramSource}` : ""}`,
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

// The vendored Telegram client document must be framable by the MES shell —
// the catch-all denial above would refuse it on every path (the container
// stack covers this at the edge with Caddy's own frame-ancestors for the
// Telegram site). For /telegram-web/* only, frame-ancestors names the MES
// parents instead: any-port loopback parents in development, the exact
// MES_PUBLIC_ORIGIN in production when configured (otherwise the directive
// admits only 'self' and the edge policy stands). X-Frame-Options is
// dropped for this path only; every other path keeps the N26 denial.
const mesPublicOrigin = originOf(process.env.MES_PUBLIC_ORIGIN);
const telegramFrameAncestors = isDev
  ? "'self' http://localhost:* https://localhost:* http://*.localhost:* https://*.localhost:*"
  : mesPublicOrigin
    ? `'self' ${mesPublicOrigin}`
    : "'self'";
const telegramSecurityHeaders = [
  {
    key: "Content-Security-Policy",
    // The vendored client also needs its runtime network: MTProto legs run
    // in a worker over wss/https to Telegram data centers (hosts assigned
    // by Telegram at runtime, not enumerable), and its _websync_ loader
    // scripts come from the t.me/telegram.me/telegram.dog hosts. The
    // container stack leaves this document's connect/script policy to the
    // client itself (Caddy sets frame-ancestors only); mirror that here
    // for this path alone — every other path keeps the N26 baseline.
    value: contentSecurityPolicy
      .replace(
        "frame-ancestors 'none'",
        `frame-ancestors ${telegramFrameAncestors}`,
      )
      .replace(/connect-src [^;]*/, "connect-src 'self' https: wss:")
      .replace(
        /script-src [^;]*/,
        (directive) =>
          `${directive} https://t.me https://telegram.me https://telegram.dog`,
      ),
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  allowedDevOrigins,
  // Do not advertise the framework (2026-12 retest I-3): no `X-Powered-By`.
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/telegram-web/:path*", headers: telegramSecurityHeaders },
      // Exclude the Telegram client prefix so the denial above cannot
      // override the framable policy for that path.
      { source: "/((?!telegram-web/).*)", headers: securityHeaders },
    ];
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
