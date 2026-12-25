/**
 * Batch 8: small, dependency-free security helpers shared by the client and
 * the route handlers. Every function is pure (no DOM, no network) so the
 * red-team tests in tests/batch8-security-hardening.test.ts exercise them
 * directly.
 */

// ---------------------------------------------------------------- Google Drive `q=` expressions

/**
 * Escape a value for use inside a single-quoted Drive query string literal.
 * Drive's query language escapes `\` and `'` with a backslash; nothing else
 * can end the literal, so a crafted file or folder name can't add clauses.
 */
export function escapeDriveQuery(value: string): string {
  return String(value).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

/** A quoted Drive query literal: `'…'`. */
export const driveQueryLiteral = (value: string) => `'${escapeDriveQuery(value)}'`;

// ---------------------------------------------------------------- post-login redirect (open-redirect defence)

const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The `?next=` target after sign-in: a same-origin relative path only.
 * Anything else (`//evil.com`, `/\evil.com`, `https:`, `javascript:`, encoded
 * variants, control characters) becomes "/".
 */
export function safeNextPath(raw: string | null | undefined, fallback = "/"): string {
  if (typeof raw !== "string" || !raw || raw.length > 2048) return fallback;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return fallback;
  }
  for (const v of [raw, decoded]) {
    if (!v.startsWith("/") || v.startsWith("//") || v.includes("\\") || CONTROL.test(v)) return fallback;
  }
  try {
    const base = "https://easel.invalid";
    const u = new URL(raw, base);
    if (u.origin !== base) return fallback;
    const out = `${u.pathname}${u.search}${u.hash}`;
    // Never bounce back into the login page itself.
    return out.startsWith("/login") ? fallback : out;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------- element links

/** Schemes an element link may use (view-only links open them in a new tab). */
export const LINK_SCHEMES = ["https:", "http:", "mailto:", "tel:"] as const;

/** A link URL that is safe to put in an `<a href>`, or null (`javascript:`, `data:`, `vbscript:`, …). */
export function safeLinkUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const v = raw.trim();
  if (!v || v.length > 2048 || CONTROL.test(v) || /\s/.test(v)) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return null;
  }
  if (!(LINK_SCHEMES as readonly string[]).includes(u.protocol)) return null;
  if ((u.protocol === "http:" || u.protocol === "https:") && (!u.hostname || u.username || u.password)) return null;
  return v;
}

/** rel for every external link Easel renders. */
export const EXTERNAL_REL = "noopener noreferrer";

// ---------------------------------------------------------------- filenames

const RESERVED_WIN = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/i;

/**
 * A file name safe for local downloads and Drive uploads: no path
 * separators or traversal, no control or Windows-reserved characters, no
 * leading dots, not a reserved device name, at most `max` characters.
 */
export function sanitizeFilename(name: string, fallback = "design", max = 180): string {
  let s = String(name ?? "")
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[.\-\s]+/, "")
    .replace(/[.\s]+$/, "");
  if (RESERVED_WIN.test(s)) s = `_${s}`;
  s = s.slice(0, max).trim();
  return s || fallback;
}

/** `stem.ext` with a sanitized stem and a fixed, known extension. */
export function exportFilename(title: string, ext: string): string {
  const stem = sanitizeFilename(title.replace(/\.[A-Za-z0-9]{2,5}$/, ""), "design");
  return `${stem}.${ext.replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
}

// ---------------------------------------------------------------- JSON (deserialization)

/** Keys that could reach an object prototype through a careless merge / spread. */
export const POLLUTION_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/** Largest design / template JSON Easel parses (embedded images make designs big). */
export const MAX_JSON_CHARS = 64 * 1024 * 1024;

export type SafeJson = { ok: true; value: unknown } | { ok: false; error: string };

/** JSON.parse with a size cap, dropping `__proto__` / `constructor` / `prototype` keys at every depth. */
export function safeJsonParse(text: string, maxChars = MAX_JSON_CHARS): SafeJson {
  if (typeof text !== "string") return { ok: false, error: "File is not valid JSON." };
  if (text.length > maxChars) return { ok: false, error: `File is too large (over ${Math.round(maxChars / 1024 / 1024)} MB).` };
  try {
    return { ok: true, value: JSON.parse(text, (key, value) => (POLLUTION_KEYS.has(key) ? undefined : value)) };
  } catch {
    return { ok: false, error: "File is not valid JSON." };
  }
}

// ---------------------------------------------------------------- SSRF: hosts that must never be fetched server-side

function ipv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const p = m.slice(1).map(Number);
  return p.every((n) => n <= 255) ? p : null;
}

function privateV4([a, b]: number[]): boolean {
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}

/**
 * True for loopback, private, link-local, CGNAT, multicast, unspecified and
 * cloud-metadata addresses (IPv4, IPv6 and IPv4-mapped IPv6 literals) and for
 * local-only names. The image proxy refuses these before any request.
 */
export function isBlockedHost(hostname: string): boolean {
  let h = String(hostname ?? "").toLowerCase().trim();
  if (!h) return true;
  if (h.startsWith("[") && h.endsWith("]")) h = h.slice(1, -1);
  if (h.endsWith(".")) h = h.slice(0, -1);
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || h === "metadata" || h === "metadata.google.internal") return true;
  const v4 = ipv4(h);
  if (v4) return privateV4(v4);
  // Integer / hex / octal IPv4 spellings (http://2130706433/) are never legitimate here.
  if (/^(0x[0-9a-f]+|\d+)$/.test(h) || /^(0[0-7]*|0x[0-9a-f]+)(\.(0[0-7]*|0x[0-9a-f]+|\d+)){1,3}$/.test(h)) return true;
  if (h.includes(":")) {
    if (h === "::" || h === "::1") return true;
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(h);
    if (mapped) return privateV4(ipv4(mapped[1]) ?? [0]);
    if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/.test(h)) return true;
    if (/^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h) || /^ff[0-9a-f]{2}:/.test(h)) return true;
    return false;
  }
  return false;
}

// ---------------------------------------------------------------- image bytes

export type SniffedImage = "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif";

/** The real image type from magic bytes (never SVG, HTML or anything scriptable). */
export function sniffImageMime(b: Uint8Array): SniffedImage | null {
  if (!b || b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return "image/png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38 && (b[4] === 0x37 || b[4] === 0x39) && b[5] === 0x61) return "image/gif";
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return "image/webp";
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]);
    if (brand === "avif" || brand === "avis") return "image/avif";
  }
  return null;
}

// ---------------------------------------------------------------- rate limiting (in-memory, per server instance)

export interface RateDecision {
  ok: boolean;
  /** Seconds until the window resets (for Retry-After). */
  retryAfter: number;
  remaining: number;
}

/** Fixed-window limiter keyed by client; bounded so a flood of keys can't grow memory without limit. */
export class RateLimiter {
  private hits = new Map<string, { start: number; count: number }>();
  constructor(
    public readonly limit: number,
    public readonly windowMs: number,
    private readonly maxKeys = 5000,
  ) {}
  check(key: string, now = Date.now()): RateDecision {
    let e = this.hits.get(key);
    if (!e || now - e.start >= this.windowMs) {
      e = { start: now, count: 0 };
      this.hits.delete(key);
      this.hits.set(key, e);
      while (this.hits.size > this.maxKeys) this.hits.delete(this.hits.keys().next().value!);
    }
    e.count++;
    const retryAfter = Math.max(1, Math.ceil((e.start + this.windowMs - now) / 1000));
    return { ok: e.count <= this.limit, retryAfter, remaining: Math.max(0, this.limit - e.count) };
  }
  reset() {
    this.hits.clear();
  }
}

/** Batch 16: an IP literal as a proxy reports it (IPv4 / IPv6 characters only), else null. */
function ipToken(v: string | null | undefined): string | null {
  const t = (v ?? "").trim();
  return t && t.length <= 45 && /^[0-9A-Fa-f:.]+$/.test(t) ? t.toLowerCase() : null;
}

export type ClientKeyEnv = { readonly [k: string]: string | undefined };

/**
 * Batch 16: client key for rate limiting. Client-supplied forwarding headers
 * are trusted only where a known edge sets them, so rotating a spoofed
 * `X-Forwarded-For` can no longer mint a fresh budget per request:
 * - Vercel (`VERCEL=1`): `x-vercel-forwarded-for` (set by Vercel's edge, client values overwritten);
 * - Cloudflare in front (`KANVAS_TRUST_CLOUDFLARE=1`, origin reachable only through Cloudflare): `cf-connecting-ip`;
 * - another reverse proxy (`KANVAS_TRUST_PROXY=1`): the last `X-Forwarded-For` hop, the one that proxy appended.
 * Otherwise (bare `next start`) every request shares one "local" bucket.
 */
export function clientKey(headers: Headers, env: ClientKeyEnv = process.env): string {
  if (env.KANVAS_TRUST_CLOUDFLARE === "1") {
    const cf = ipToken(headers.get("cf-connecting-ip"));
    if (cf) return `cf:${cf}`;
  }
  if (env.VERCEL === "1") {
    const v = ipToken(headers.get("x-vercel-forwarded-for")?.split(",")[0]) ?? ipToken(headers.get("x-real-ip"));
    if (v) return `vercel:${v}`;
  }
  if (env.KANVAS_TRUST_PROXY === "1") {
    const hops = (headers.get("x-forwarded-for") ?? "").split(",");
    const last = ipToken(hops[hops.length - 1]);
    if (last) return `proxy:${last}`;
  }
  return "local";
}

// ---------------------------------------------------------------- L7 flood bounds (Batch 16)

/** Longest query string the /api/stock/* routes accept (the longest legitimate one is ~300 chars). */
export const MAX_QUERY_CHARS = 2048;

/** True when the request URL's query string is over MAX_QUERY_CHARS (answer 414 before any work). */
export function queryTooLong(url: string, max = MAX_QUERY_CHARS): boolean {
  const i = url.indexOf("?");
  return i >= 0 && url.length - i - 1 > max;
}

/**
 * Bounded number of concurrent upstream requests per server instance: slow
 * upstream answers can't pile up sockets and memory (connection-pool
 * starvation). `acquire()` returns a release function, or null when full.
 */
export class InFlightLimiter {
  private n = 0;
  constructor(public readonly max: number) {}
  acquire(): (() => void) | null {
    if (this.n >= this.max) return null;
    this.n++;
    let done = false;
    return () => {
      if (!done) {
        done = true;
        this.n--;
      }
    };
  }
  get active() {
    return this.n;
  }
}

// ---------------------------------------------------------------- XML exports (Batch 16)

/** Characters XML 1.0 forbids anywhere (C0 controls except tab / LF / CR, U+FFFE / U+FFFF, lone surrogates). */
const XML_ILLEGAL_TEST = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const XML_ILLEGAL = new RegExp(XML_ILLEGAL_TEST.source, "g");

/** Drop XML-illegal characters (a pasted \u0001 used to make PowerPoint refuse the .pptx). */
export const stripXmlIllegal = (s: string): string => (XML_ILLEGAL_TEST.test(s) ? s.replace(XML_ILLEGAL, "") : s);

/** stripXmlIllegal on every string of a JSON-like value (new objects only where something changed). */
export function xmlSafeDeep<T>(v: T, depth = 0): T {
  if (typeof v === "string") return stripXmlIllegal(v) as T;
  if (!v || typeof v !== "object" || depth > 64) return v;
  if (Array.isArray(v)) {
    let changed = false;
    const out = v.map((x) => {
      const y = xmlSafeDeep(x, depth + 1);
      if (y !== x) changed = true;
      return y;
    });
    return (changed ? out : v) as T;
  }
  if (Object.getPrototypeOf(v) !== Object.prototype) return v;
  let out: Record<string, unknown> | null = null;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const y = xmlSafeDeep(x, depth + 1);
    if (y !== x) (out ??= { ...(v as Record<string, unknown>) })[k] = y;
  }
  return (out ?? v) as T;
}
