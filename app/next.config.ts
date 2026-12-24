import type { NextConfig } from "next";
import { securityHeaders } from "./lib/securityHeaders";

const nextConfig: NextConfig = {
  // Batch 8: CSP, nosniff, DENY framing, referrer / permissions policy and COOP (same-origin-allow-popups for GIS) on every route.
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders(process.env.NODE_ENV !== "production") }];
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
