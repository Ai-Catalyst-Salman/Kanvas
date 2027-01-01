import type { NextConfig } from "next";
import { hstsEnabled, securityHeaders } from "./lib/securityHeaders";

const nextConfig: NextConfig = {
  // Batch 8: CSP, nosniff, DENY framing, referrer / permissions policy and COOP (same-origin-allow-popups for GIS) on every route.
  poweredByHeader: false,
  async headers() {
    // Batch 16: Strict-Transport-Security only on production HTTPS hosts (Vercel / KANVAS_HSTS=1), never on http://localhost.
    return [
      { source: "/:path*", headers: securityHeaders(process.env.NODE_ENV !== "production", { hsts: hstsEnabled() }) },
      // Batch 35: the sign-in page is never cached (nor kept for Back); a signed-in tab is sent on by its client guard.
      { source: "/login", headers: [{ key: "Cache-Control", value: "no-store, no-cache, must-revalidate" }] },
    ];
  },
  /* config options here */
  // Batch 5B: the floating dev-tools "N" badge sat over the top-right Share / Google account controls.
  // Errors still surface as badges in `next dev`; only the idle indicator is hidden.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // Batch 8: no `stream` / `util` polyfills in the browser (JSZip only needs them for Node streams); keeps the CSP eval-free.
    resolveAlias: {
      stream: { browser: "./lib/shims/empty-stream.ts" },
    },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
