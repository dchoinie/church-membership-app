import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

const isProduction = process.env.NODE_ENV === "production";

/**
 * Sent with every response.
 *
 * A full Content-Security-Policy isn't set yet: the landing page loads reCAPTCHA and church logos
 * come from any host, so a strict policy needs testing first. The one directive set here,
 * frame-ancestors, only controls who can embed our pages, so it can't break anything we load.
 */
const securityHeaders = [
  // No other site may show our pages in a frame (stops clickjacking). Two headers, as older
  // browsers only know X-Frame-Options.
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  // Browsers must treat files as the type we say, not guess (an upload can't run as a script)
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Other sites see only our domain in the Referer, never the page path or query string
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Features the app never uses, turned off so injected code can't ask for them either
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  // HTTPS only, for two years, on the main site and every church subdomain. Production only, so
  // local http://*.localhost still works.
  ...(isProduction
    ? [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]
    : []),
];

const nextConfig: NextConfig = {
  poweredByHeader: false, // don't advertise the framework
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default withSentryConfig(nextConfig, {
  org: "dan-choiniere",
  project: "simple-church-tools",

  // Uploads source maps at build time so production stack traces are readable. Set
  // SENTRY_AUTH_TOKEN in Vercel; without it the build still works, just without the upload.
  authToken: process.env.SENTRY_AUTH_TOKEN,
  widenClientFileUpload: true,

  // Only print source map upload logs in CI
  silent: !process.env.CI,
});
