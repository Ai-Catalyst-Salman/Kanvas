/**
 * Batch 6P: server half of the Pixabay integration (route handlers in
 * app/api/stock/*). The API key is read here only, from process.env, and is
 * never echoed, logged or placed in a response. Pure functions with an
 * injectable fetch so the unit tests run offline.
 *
 * Pixabay API terms honoured here: results are cached for 24 hours (bounded
 * LRU + Cache-Control), SafeSearch is always on, errors and 429s are never
 * cached, and images reach the canvas through the allowlisted proxy so saved
 * designs never hotlink an expiring Pixabay URL.
 */

import { InFlightLimiter, RateLimiter, clientKey, isBlockedHost, queryTooLong, sniffImageMime } from "../security";

export const PIXABAY_ENDPOINT = "https://pixabay.com/api/";
export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const CACHE_MAX_KEYS = 500;
/** Batch 16: 4 MB (was 15 MB): under Vercel's 4.5 MB function response cap; Pixabay large / web images are far smaller. */
export const PROXY_MAX_BYTES = 4 * 1024 * 1024;
export const CACHE_HEADER = "public, max-age=86400, s-maxage=86400";

export const IMAGE_TYPES = ["all", "photo", "illustration", "vector"] as const;
export const ORIENTATIONS = ["all", "horizontal", "vertical"] as const;
export const ORDERS = ["popular", "latest"] as const;
export const CATEGORIES = ["backgrounds", "fashion", "nature", "science", "education", "feelings", "health", "people", "religion", "places", "animals", "industry", "computer", "food", "sports", "transportation", "travel", "buildings", "business", "music"] as const;
export const COLORS = ["grayscale", "transparent", "red", "orange", "yellow", "green", "turquoise", "blue", "lilac", "pink", "white", "gray", "black", "brown"] as const;

export interface PixabayQuery {
  q: string;
  image_type: (typeof IMAGE_TYPES)[number];
  orientation: (typeof ORIENTATIONS)[number];
  category?: (typeof CATEGORIES)[number];
  colors?: string;
  editors_choice: boolean;
  order: (typeof ORDERS)[number];
  page: number;
  per_page: number;
}

export interface PixabayHitDto {
  id: number;
  pageURL: string;
  type: string;
  tags: string;
  previewURL: string;
  webformatURL: string;
  largeImageURL: string;
  width: number;
  height: number;
  user: string;
  userProfileURL: string;
}

export type SearchResult = { status: number; body: Record<string, unknown>; headers: Record<string, string> };

const pick = <T extends string>(v: string | null, allowed: readonly T[], fallback: T): T | null => {
  if (v === null || v === "") return fallback;
  return (allowed as readonly string[]).includes(v) ? (v as T) : null;
};

const int = (v: string | null, min: number, max: number, fallback: number): number | null => {
  if (v === null || v === "") return fallback;
  if (!/^\d{1,3}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
};

/** Validate the client's query string; null + reason for anything outside the allowlists. */
export function parsePixabayQuery(sp: URLSearchParams): { ok: true; query: PixabayQuery } | { ok: false; error: string } {
  const q = (sp.get("q") ?? "").trim().replace(/\s+/g, " ");
  if (q.length > 100) return { ok: false, error: "q_too_long" };
  const image_type = pick(sp.get("image_type"), IMAGE_TYPES, "all");
  if (!image_type) return { ok: false, error: "bad_image_type" };
  const orientation = pick(sp.get("orientation"), ORIENTATIONS, "all");
  if (!orientation) return { ok: false, error: "bad_orientation" };
  const order = pick(sp.get("order"), ORDERS, "popular");
  if (!order) return { ok: false, error: "bad_order" };
  const catRaw = sp.get("category");
  const category = catRaw ? pick(catRaw, CATEGORIES, "backgrounds") : undefined;
  if (category === null) return { ok: false, error: "bad_category" };
  const colRaw = sp.get("colors");
  let colors: string | undefined;
  if (colRaw) {
    const list = [...new Set(colRaw.split(",").map((c) => c.trim()).filter(Boolean))];
    if (!list.length || list.length > 4 || list.some((c) => !(COLORS as readonly string[]).includes(c))) return { ok: false, error: "bad_colors" };
    colors = list.sort().join(",");
  }
  const ec = sp.get("editors_choice");
  if (ec !== null && ec !== "" && ec !== "true" && ec !== "false") return { ok: false, error: "bad_editors_choice" };
  const page = int(sp.get("page"), 1, 25, 1);
  if (page === null) return { ok: false, error: "bad_page" };
  const per_page = int(sp.get("per_page"), 3, 60, 24);
  if (per_page === null) return { ok: false, error: "bad_per_page" };
  return { ok: true, query: { q, image_type, orientation, category, colors, editors_choice: ec === "true", order, page, per_page } };
}

/** Stable cache key (never contains the API key). */
export function cacheKey(p: PixabayQuery): string {
  return [p.q.toLowerCase(), p.image_type, p.orientation, p.category ?? "", p.colors ?? "", p.editors_choice ? 1 : 0, p.order, p.page, p.per_page].join("|");
}

export function upstreamUrl(p: PixabayQuery, apiKey: string): string {
  const sp = new URLSearchParams({
    key: apiKey,
    q: p.q,
    image_type: p.image_type,
    orientation: p.orientation,
    order: p.order,
    page: String(p.page),
    per_page: String(p.per_page),
    safesearch: "true",
    editors_choice: String(p.editors_choice),
  });
  if (p.category) sp.set("category", p.category);
  if (p.colors) sp.set("colors", p.colors);
  return `${PIXABAY_ENDPOINT}?${sp}`;
}

const httpsPixabay = (u: unknown): string => (typeof u === "string" && isAllowedImageUrl(u) ? u : "");
const httpsAny = (u: unknown): string => (typeof u === "string" && /^https:\/\//i.test(u) ? u.slice(0, 500) : "");
const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** Pixabay JSON → the minimal client DTO (unknown fields dropped, URLs re-validated). */
export function mapPixabayResponse(json: unknown): { totalHits: number; hits: PixabayHitDto[] } {
  const j = (json ?? {}) as { totalHits?: unknown; hits?: unknown };
  const hits: PixabayHitDto[] = [];
  for (const raw of Array.isArray(j.hits) ? j.hits : []) {
    const h = (raw ?? {}) as Record<string, unknown>;
    const id = num(h.id);
    const webformatURL = httpsPixabay(h.webformatURL);
    const previewURL = httpsPixabay(h.previewURL) || webformatURL;
    if (!id || !webformatURL) continue;
    hits.push({
      id,
      pageURL: httpsAny(h.pageURL),
      type: str(h.type, 20),
      tags: str(h.tags, 300),
      previewURL,
      webformatURL,
      largeImageURL: httpsPixabay(h.largeImageURL) || webformatURL,
      width: num(h.imageWidth) || num(h.webformatWidth) || 640,
      height: num(h.imageHeight) || num(h.webformatHeight) || 480,
      user: str(h.user, 100),
      userProfileURL: h.user_id ? `https://pixabay.com/users/${encodeURIComponent(str(h.user, 100))}-${num(h.user_id)}/` : "",
    });
  }
  return { totalHits: num(j.totalHits), hits };
}

// ---------------------------------------------------------------- 24 h TTL LRU cache

interface Entry {
  at: number;
  body: Record<string, unknown>;
}

export class TtlLru {
  private map = new Map<string, Entry>();
  constructor(
    private max = CACHE_MAX_KEYS,
    private ttl = CACHE_TTL_MS,
  ) {}
  get(key: string, now = Date.now()): Record<string, unknown> | undefined {
    const e = this.map.get(key);
    if (!e) return undefined;
    if (now - e.at >= this.ttl) {
      this.map.delete(key);
      return undefined;
    }
    this.map.delete(key);
    this.map.set(key, e);
    return e.body;
  }
  set(key: string, body: Record<string, unknown>, now = Date.now()) {
    this.map.delete(key);
    this.map.set(key, { at: now, body });
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value!);
  }
  get size() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
}

export const searchCache = new TtlLru();

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * Handle GET /api/stock/pixabay. Unconfigured → 200 { configured: false } so
 * the panels fall back cleanly. Only successful upstream answers are cached.
 */
export async function handlePixabaySearch(sp: URLSearchParams, opts: { apiKey?: string; fetch?: FetchLike; cache?: TtlLru; now?: number; signal?: AbortSignal } = {}): Promise<SearchResult> {
  const noStore = { "cache-control": "no-store" };
  const apiKey = opts.apiKey?.trim();
  if (!apiKey) return { status: 200, body: { configured: false, hits: [], totalHits: 0 }, headers: noStore };
  // A local capability probe (no upstream request): lets the panels pick their layout before searching.
  if (sp.get("probe") === "1") return { status: 200, body: { configured: true, hits: [], totalHits: 0 }, headers: noStore };
  const parsed = parsePixabayQuery(sp);
  if (!parsed.ok) return { status: 400, body: { error: parsed.error }, headers: noStore };
  const cache = opts.cache ?? searchCache;
  const key = cacheKey(parsed.query);
  const hit = cache.get(key, opts.now);
  if (hit) return { status: 200, body: { ...hit, cached: true }, headers: { "cache-control": CACHE_HEADER } };
  let res: Response;
  try {
    res = await (opts.fetch ?? fetch)(upstreamUrl(parsed.query, apiKey), { signal: opts.signal ?? AbortSignal.timeout(10_000), headers: { accept: "application/json" }, cache: "no-store" });
  } catch {
    // Never surface the error object: it could carry the upstream URL (and so the key).
    return { status: 502, body: { error: "upstream_unavailable" }, headers: noStore };
  }
  if (res.status === 429) {
    const reset = Number(res.headers.get("retry-after") ?? res.headers.get("x-ratelimit-reset") ?? 60);
    const retryAfter = Number.isFinite(reset) && reset > 0 ? Math.min(3600, Math.ceil(reset)) : 60;
    return { status: 429, body: { error: "rate_limited", retryAfter }, headers: { ...noStore, "retry-after": String(retryAfter) } };
  }
  if (!res.ok) return { status: 502, body: { error: "upstream_error", upstreamStatus: res.status }, headers: noStore };
  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { status: 502, body: { error: "upstream_error" }, headers: noStore };
  }
  const body = { configured: true, ...mapPixabayResponse(json) };
  cache.set(key, body, opts.now);
  return { status: 200, body, headers: { "cache-control": CACHE_HEADER } };
}

// ---------------------------------------------------------------- image proxy (SSRF-safe)

export const PROXY_HOSTS = ["pixabay.com", "cdn.pixabay.com"] as const;

/** Only https://pixabay.com/* and https://cdn.pixabay.com/* (no credentials, no custom port). */
export function isAllowedImageUrl(raw: string): boolean {
  if (typeof raw !== "string" || raw.length > 2048) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  // Batch 8: the allowlist already excludes them, but private / loopback / metadata literals are refused explicitly too.
  if (isBlockedHost(host)) return false;
  return u.protocol === "https:" && !u.username && !u.password && (u.port === "" || u.port === "443") && (PROXY_HOSTS as readonly string[]).includes(host);
}

/**
 * Batch 8: per-client request budgets for the two API routes (in-memory, per
 * server instance). Generous for a person browsing, tight for a script.
 */
export const searchLimiter = new RateLimiter(120, 60_000);
export const proxyLimiter = new RateLimiter(300, 60_000);

/** 429 with Retry-After, or null when the client is within its budget. */
export function rateLimited(limiter: RateLimiter, key: string, now?: number): { status: 429; body: Record<string, unknown>; headers: Record<string, string> } | null {
  const d = limiter.check(key, now);
  if (d.ok) return null;
  return { status: 429, body: { error: "rate_limited", retryAfter: d.retryAfter }, headers: { "cache-control": "no-store", "retry-after": String(d.retryAfter) } };
}

export type ProxyResult = { status: number; body: Uint8Array | Record<string, unknown>; headers: Record<string, string> };

/** Fetch an allowlisted Pixabay image; redirects are re-validated, type and size are enforced. */
export async function handleImageProxy(raw: string | null, opts: { fetch?: FetchLike; maxBytes?: number; signal?: AbortSignal } = {}): Promise<ProxyResult> {
  const err = (status: number, error: string): ProxyResult => ({ status, body: { error }, headers: { "cache-control": "no-store" } });
  if (!raw) return err(400, "missing_url");
  let target = raw;
  if (!isAllowedImageUrl(target)) return err(403, "host_not_allowed");
  // Batch 16: fetch exactly the URL that was validated (WHATWG-normalized), never the raw string.
  target = new URL(target).toString();
  const max = opts.maxBytes ?? PROXY_MAX_BYTES;
  let res: Response | null = null;
  for (let hop = 0; hop < 3; hop++) {
    try {
      res = await (opts.fetch ?? fetch)(target, { redirect: "manual", signal: opts.signal ?? AbortSignal.timeout(15_000), headers: { accept: "image/*" }, cache: "no-store" });
    } catch {
      return err(502, "upstream_unavailable");
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      let next = "";
      try {
        // Batch 16: a malformed Location header is a refusal, never an uncaught URL TypeError (500).
        next = loc ? new URL(loc, target).toString() : "";
      } catch {
        next = "";
      }
      if (!next || !isAllowedImageUrl(next)) return err(403, "redirect_not_allowed");
      target = next;
      res = null;
      continue;
    }
    break;
  }
  if (!res) return err(502, "too_many_redirects");
  if (!res.ok) return err(502, "upstream_error");
  const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
  // Never SVG (scriptable) or anything that isn't a raster image.
  if (!/^image\/(png|jpeg|jpg|webp|gif|avif)$/.test(type)) return err(415, "not_an_image");
  const declared = Number(res.headers.get("content-length") ?? 0);
  if (declared > max) return err(413, "too_large");
  const reader = res.body?.getReader();
  if (!reader) return err(502, "upstream_error");
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await reader.read();
    } catch {
      // Upstream reset / timeout mid-body (Batch 16): a clean 502, never an unhandled rejection.
      return err(502, "upstream_error");
    }
    const { done, value } = step;
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return err(413, "too_large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  // Batch 8: trust the bytes, not the header: an HTML or SVG payload labelled image/png is refused.
  const sniffed = sniffImageMime(bytes);
  if (!sniffed) return err(415, "not_an_image");
  return {
    status: 200,
    body: bytes,
    headers: {
      "content-type": sniffed,
      "content-length": String(size),
      "cache-control": CACHE_HEADER,
      "x-content-type-options": "nosniff",
      "content-disposition": "inline",
      "cross-origin-resource-policy": "same-origin",
    },
  };
}

// ---------------------------------------------------------------- Batch 16: route guard (L7 flood bounds)

/** Concurrent upstream requests per server instance (slow-upstream / socket starvation bound). */
export const searchInFlight = new InFlightLimiter(16);
export const proxyInFlight = new InFlightLimiter(32);

const noStoreJson = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra } });

/**
 * Every /api/stock/* request: oversized query -> 414, over the client's budget
 * -> 429 + Retry-After, too many upstream requests in flight -> 503 +
 * Retry-After, and any unexpected throw -> a minimal 500 JSON (no stack, no path).
 */
/** Batch 17: a browser request started by another site (absent header = not a browser fetch; still rate limited). */
export function crossSite(headers: Headers): boolean {
  const site = headers.get("sec-fetch-site");
  return site !== null && site !== "same-origin" && site !== "none";
}

export async function guardStockRequest(
  request: Request,
  limiter: RateLimiter,
  inFlight: InFlightLimiter,
  handler: (searchParams: URLSearchParams) => Promise<Response>,
): Promise<Response> {
  if (queryTooLong(request.url)) return noStoreJson(414, { error: "query_too_long" });
  // Batch 17: only Kanvas's own pages call these (browsers send Sec-Fetch-Site); other sites can't spend the quota.
  if (crossSite(request.headers)) return noStoreJson(403, { error: "cross_site" });
  const limited = rateLimited(limiter, clientKey(request.headers));
  if (limited) return noStoreJson(limited.status, limited.body, limited.headers);
  const release = inFlight.acquire();
  if (!release) return noStoreJson(503, { error: "busy", retryAfter: 2 }, { "retry-after": "2" });
  try {
    return await handler(new URL(request.url).searchParams);
  } catch {
    return noStoreJson(500, { error: "internal_error" });
  } finally {
    release();
  }
}
