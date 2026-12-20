import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  // Batch 5B: the floating dev-tools "N" badge sat over the top-right Share / Google account controls.
  // Errors still surface as badges in `next dev`; only the idle indicator is hidden.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
