/**
 * Batch 19: server half of the public share link (`GET /api/share/view?id=`).
 *
 * A design shared in Drive as "Anyone with the link can view" is fetched
 * anonymously from Google Drive's public download endpoint and served to the
 * signed-out viewer (/view/<id>) as a validated Kanvas document. Nothing else:
 * - `id` must match /^[A-Za-z0-9_-]{1,128}$/ (400 otherwise); the upstream URL
 *   is built only from the fixed DRIVE_DOWNLOAD_BASE + that id;
 * - every redirect hop (manual, at most 3) must stay on HTTPS Google Drive
 *   download hosts; private / loopback / metadata hosts, other sites and
 *   plain HTTP are refused (403) before any request is made to them;
 * - the server holds no Google credentials and sends none: a private or
 *   restricted file can only ever come back as Google's sign-in / permission
 *   wall, which is answered with 403 { code: "AUTH_REQUIRED" } (the raw HTML
 *   is never relayed). Private files are opened in the browser with the
 *   recipient's own OAuth token, never here;
 * - 4 MB streamed byte cap (413), upstream timeout, per-client rate limit
 *   (429 + Retry-After) and an in-flight cap (503), `private, no-store`,
 *   `nosniff`;
 * - the JSON is parsed without `__proto__` / `constructor` / `prototype`,
 *   validated against the Kanvas Document schema (schemaVersion 1, image
 *   sources allow-listed) and its markup scrubbed (lib/server/shareMarkup)
 *   before it is re-serialized. The browser re-validates with DOMPurify.
 */

import { InFlightLimiter, RateLimiter, clientKey, isBlockedHost, queryTooLong, safeJsonParse } from "../security";
import { DocumentSchema } from "../schema";
import { isImageSrcAllowed, elementImageSrcs } from "../io";
import { crossSite } from "./pixabay";
import { scrubRichText, scrubSvg } from "./shareMarkup";

export const SHARE_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const DRIVE_DOWNLOAD_BASE = "https://drive.google.com/uc?export=download&id=";
export const SHARE_MAX_BYTES = 4 * 1024 * 1024;
export const SHARE_MAX_HOPS = 3;
export const SHARE_TIMEOUT_MS = 10_000;
export const SHARE_HOSTS = ["drive.google.com", "drive.usercontent.google.com"] as const;
/** Google's sign-in hosts: a hop there means the file is not public. */
const SIGN_IN_HOSTS = new Set(["accounts.google.com", "accounts.youtube.com"]);

export const shareLimiter = new RateLimiter(60, 60_000);
export const shareInFlight = new InFlightLimiter(16);

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type ShareCode = "INVALID_ID" | "AUTH_REQUIRED" | "NOT_FOUND" | "HOST_NOT_ALLOWED" | "TOO_LARGE" | "INVALID_DESIGN" | "UPSTREAM_ERROR" | "RATE_LIMITED" | "BUSY" | "CROSS_SITE" | "QUERY_TOO_LONG" | "INTERNAL";
export type ShareResult = { status: number; body: string; headers: Record<string, string> };

const BASE_HEADERS = { "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow", "cross-origin-resource-policy": "same-origin" };
/** Error answers carry both `code` and `error` (the same value) and nothing else from upstream. */
export const shareError = (status: number, code: ShareCode, extra: Record<string, string> = {}): ShareResult => ({
  status,
  body: JSON.stringify({ code, error: code }),
  headers: { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8", ...extra },
});

export const isValidShareId = (id: unknown): id is string => typeof id === "string" && SHARE_ID.test(id);

/** HTTPS on the default port, no credentials in the URL, and a Google Drive download host. */
export function isAllowedShareHop(raw: string): boolean {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  const h = u.hostname.toLowerCase();
  if (isBlockedHost(h)) return false;
  return (SHARE_HOSTS as readonly string[]).includes(h) || (h.endsWith(".googleusercontent.com") && /^[a-z0-9-]+(\.[a-z0-9-]+)*\.googleusercontent\.com$/.test(h));
}

const isSignInHop = (raw: string) => {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && SIGN_IN_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
};

/** Walk the validated document: scrub every markup field, drop script URLs anywhere. */
function scrubDeep(v: unknown, key = "", depth = 0): unknown {
  if (depth > 64) return undefined;
  if (typeof v === "string") {
    if (key === "html") return scrubRichText(v);
    if (key === "markup") return scrubSvg(v);
    return /^[\s\u0000-\u001f]*(javascript|vbscript):/i.test(v) ? "" : v;
  }
  if (Array.isArray(v)) return v.map((x) => scrubDeep(x, "", depth + 1)).filter((x) => x !== undefined);
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      // SVG elements whose markup scrubs to nothing are dropped by the caller.
      o[k] = scrubDeep(x, k, depth + 1);
    }
    return o;
  }
  return v;
}

/** Validate a downloaded design (schemaVersion 1 + Kanvas schema + image allow-list) and return clean JSON, or null. */
export function cleanSharedDesign(text: string): string | null {
  const parsed = safeJsonParse(text, SHARE_MAX_BYTES);
  if (!parsed.ok) return null;
  const raw = parsed.value as { schemaVersion?: unknown } | null;
  if (!raw || typeof raw !== "object" || raw.schemaVersion !== 1) return null;
  const r = DocumentSchema.safeParse(raw);
  if (!r.success) return null;
  for (const p of r.data.pages) for (const e of p.elements) if (!elementImageSrcs(e).every(isImageSrcAllowed)) return null;
  const doc = scrubDeep(r.data) as { pages: { elements: { type: string; markup?: unknown }[] }[] };
  for (const p of doc.pages) p.elements = p.elements.filter((e) => e.type !== "svg" || typeof e.markup === "string");
  // Re-check after scrubbing (e.g. a rich-text field must still be a string).
  return DocumentSchema.safeParse(doc).success ? JSON.stringify(doc) : null;
}

const looksLikeHtml = (type: string, head: string) => /html|xml/.test(type) || /^\s*</.test(head.replace(/^\uFEFF/, ""));

/** Fetch a public Drive design by id. Pure apart from the injected fetch (unit tests run offline). */
export async function fetchSharedDesign(id: unknown, opts: { fetch?: FetchLike; maxBytes?: number; signal?: AbortSignal; timeoutMs?: number } = {}): Promise<ShareResult> {
  if (!isValidShareId(id)) return shareError(400, "INVALID_ID");
  const max = opts.maxBytes ?? SHARE_MAX_BYTES;
  const signal = opts.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(opts.timeoutMs ?? SHARE_TIMEOUT_MS)]) : AbortSignal.timeout(opts.timeoutMs ?? SHARE_TIMEOUT_MS);
  let target = DRIVE_DOWNLOAD_BASE + id;
  let res: Response | null = null;
  for (let hop = 0; hop <= SHARE_MAX_HOPS; hop++) {
    if (!isAllowedShareHop(target)) return shareError(403, "HOST_NOT_ALLOWED");
    try {
      res = await (opts.fetch ?? fetch)(target, { redirect: "manual", signal, cache: "no-store", credentials: "omit", headers: { accept: "application/json, application/octet-stream;q=0.9, */*;q=0.1" } });
    } catch {
      return shareError(502, "UPSTREAM_ERROR");
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined);
      let next = "";
      try {
        next = new URL(res.headers.get("location") ?? "", target).toString();
      } catch {
        next = "";
      }
      if (!res.headers.get("location") || !next) return shareError(502, "UPSTREAM_ERROR");
      // Google sends private / restricted files to its sign-in page.
      if (isSignInHop(next)) return shareError(403, "AUTH_REQUIRED");
      if (hop === SHARE_MAX_HOPS) return shareError(502, "UPSTREAM_ERROR");
      target = next;
      res = null;
      continue;
    }
    break;
  }
  if (!res) return shareError(502, "UPSTREAM_ERROR");
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel().catch(() => undefined);
    return shareError(403, "AUTH_REQUIRED");
  }
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel().catch(() => undefined);
    return shareError(404, "NOT_FOUND");
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return shareError(502, "UPSTREAM_ERROR");
  }
  const type = (res.headers.get("content-type") ?? "").toLowerCase();
  if (/html/.test(type)) {
    await res.body?.cancel().catch(() => undefined);
    return shareError(403, "AUTH_REQUIRED");
  }
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > max) {
    await res.body?.cancel().catch(() => undefined);
    return shareError(413, "TOO_LARGE");
  }
  const reader = res.body?.getReader();
  if (!reader) return shareError(502, "UPSTREAM_ERROR");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await reader.read();
    } catch {
      return shareError(502, "UPSTREAM_ERROR");
    }
    if (step.done) break;
    size += step.value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return shareError(413, "TOO_LARGE");
    }
    chunks.push(step.value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return shareError(422, "INVALID_DESIGN");
  }
  // A sign-in / permission / virus-scan page served with a non-HTML type is still a wall, never relayed.
  if (looksLikeHtml(type, text.slice(0, 256))) return shareError(403, "AUTH_REQUIRED");
  const clean = cleanSharedDesign(text);
  if (!clean) return shareError(422, "INVALID_DESIGN");
  return { status: 200, body: clean, headers: { ...BASE_HEADERS, "content-type": "application/json; charset=utf-8", "content-disposition": "inline" } };
}

/**
 * The whole route: query-length cap (414), cross-site browser requests (403),
 * rate limit (429 + Retry-After), in-flight cap (503 + Retry-After), and a
 * minimal 500 for anything unexpected (no stack, no upstream text).
 */
export async function handleShareRequest(
  request: Request,
  deps: { fetch?: FetchLike; limiter?: RateLimiter; inFlight?: InFlightLimiter; maxBytes?: number; timeoutMs?: number } = {},
): Promise<ShareResult> {
  try {
    if (queryTooLong(request.url, 512)) return shareError(414, "QUERY_TOO_LONG");
    if (crossSite(request.headers)) return shareError(403, "CROSS_SITE");
    const d = (deps.limiter ?? shareLimiter).check(clientKey(request.headers));
    if (!d.ok) return shareError(429, "RATE_LIMITED", { "retry-after": String(d.retryAfter) });
    const ids = new URL(request.url).searchParams.getAll("id");
    if (ids.length !== 1 || !isValidShareId(ids[0])) return shareError(400, "INVALID_ID");
    const release = (deps.inFlight ?? shareInFlight).acquire();
    if (!release) return shareError(503, "BUSY", { "retry-after": "2" });
    try {
      return await fetchSharedDesign(ids[0], { fetch: deps.fetch, maxBytes: deps.maxBytes, timeoutMs: deps.timeoutMs, signal: request.signal });
    } finally {
      release();
    }
  } catch {
    return shareError(500, "INTERNAL");
  }
}
