/**
 * Batch 8: HTTP security headers for every route (next.config.ts `headers()`).
 *
 * The CSP is as strict as the features allow:
 * - scripts: same origin + Google Identity Services; `'unsafe-inline'` because
 *   Next.js streams its RSC payload in inline <script> tags (no per-request
 *   nonce on prerendered pages); `'wasm-unsafe-eval'` for the lazy BG Remover
 *   (ONNX WASM), whose runtime loads from staticimgly.com. `'unsafe-eval'` only
 *   in `next dev` (React refresh).
 * - connect: https: because Openverse photos come from many hosts and the
 *   Google Fonts / Iconify / Drive APIs are fetched directly; never http:.
 * - images: data:/blob: (canvas, exports, uploads) and https: (stock previews,
 *   Google profile photos, Drive thumbnails).
 * - frames: only Google sign-in; nobody may frame Easel (`frame-ancestors 'none'`).
 *
 * Cross-Origin-Opener-Policy must stay `same-origin-allow-popups`: GIS signs in
 * through a popup that posts the token back to this window.
 */

export const COOP = "same-origin-allow-popups";

export function buildCsp(dev = false): string {
  const d: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", "'wasm-unsafe-eval'", ...(dev ? ["'unsafe-eval'"] : []), "https://accounts.google.com", "https://staticimgly.com"],
    "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com", "https://accounts.google.com"],
    "font-src": ["'self'", "data:", "blob:", "https://fonts.gstatic.com"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "media-src": ["'self'", "data:", "blob:"],
    "connect-src": ["'self'", "https:", "data:", "blob:", ...(dev ? ["ws:", "http://localhost:*"] : [])],
    "worker-src": ["'self'", "blob:"],
    "frame-src": ["https://accounts.google.com"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  return Object.entries(d)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}

/** Batch 16: HSTS value (no `preload` yet: that is a one-way commitment for the whole domain). */
export const HSTS = "max-age=31536000; includeSubDomains";

/**
 * Batch 16: emit HSTS only for production HTTPS deployments: on Vercel
 * (`VERCEL=1`, always HTTPS) or when the host opts in with `KANVAS_HSTS=1`
 * (HTTPS behind Cloudflare / another TLS proxy). Never for `next dev` or a
 * plain `next start` on http://localhost / 127.0.0.1, which HSTS would lock out.
 */
export function hstsEnabled(env: { readonly [k: string]: string | undefined } = process.env): boolean {
  return env.NODE_ENV === "production" && (env.VERCEL === "1" || env.KANVAS_HSTS === "1");
}

export function securityHeaders(dev = false, opts: { hsts?: boolean } = {}): { key: string; value: string }[] {
  return [
    ...(opts.hsts && !dev ? [{ key: "Strict-Transport-Security", value: HSTS }] : []),
    { key: "Content-Security-Policy", value: buildCsp(dev) },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
    { key: "Cross-Origin-Opener-Policy", value: COOP },
    { key: "X-DNS-Prefetch-Control", value: "off" },
  ];
}
