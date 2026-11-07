import type { NextConfig } from "next";

const production = process.env.NODE_ENV === "production";

/**
 * Content-Security-Policy, production only (the dev server needs eval).
 * - connect-src 'self': even injected script couldn't send data anywhere but this app.
 * - script-src keeps 'unsafe-inline' because Next's App Router inlines its
 *   bootstrap scripts; removing it needs per-request nonces via middleware.
 *   This app renders no user-controlled HTML, so the remaining XSS surface is
 *   React's escaped output.
 */
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  ...(production
    ? [
        { key: "Content-Security-Policy", value: csp },
        // Railway terminates TLS at its edge; tell browsers never to use plain HTTP here.
        { key: "Strict-Transport-Security", value: "max-age=31536000" },
      ]
    : [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'" }]),
];

const config: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default config;
