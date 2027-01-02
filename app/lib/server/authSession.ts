/**
 * Batch 26: the signed-in session survives a refresh (F5) without the token ever
 * being readable by page script at rest.
 *
 * `/api/auth/session`:
 * - POST `{ accessToken, expiresAt, scopes }` (same-origin, JSON, <= 8 KB). The token
 *   is re-verified here with Google's userinfo (`email_verified === true`,
 *   `hd === "kahanievents.in"`, an exact @kahanievents.in address) before anything is
 *   stored. The verified identity and the token are sealed with AES-256-GCM (random
 *   12-byte IV, 16-byte tag, fixed AAD) into the `kanvas_session` cookie:
 *   `HttpOnly; SameSite=Lax; Path=/; Max-Age=<seconds left>` (+ `Secure` on HTTPS / Vercel).
 * - GET (same-origin only) opens the cookie and returns the session to this origin's
 *   own page, which puts it back in memory (lib/drive/session) and re-runs every
 *   browser-side identity check (driveRuntime.connect). A tampered, expired (< 30 s left)
 *   or non-company cookie answers `{ authenticated: false }` and is cleared.
 * - DELETE (same-origin) clears the cookie (`Max-Age=0`): sign-out, revocation, mismatch.
 *
 * Key: `AUTH_SESSION_SECRET` (server-only, >= 32 characters, stretched with SHA-256).
 * Off Vercel without one, a CSPRNG key generated once per server process (sessions end
 * when the process restarts). On Vercel (`VERCEL=1`) without a usable secret nothing is
 * stored: POST answers `{ persisted: false, mode: "hint_fallback" }`, and the page falls
 * back to Google's silent `prompt=none` sign-in. No key is ever derived from a
 * `NEXT_PUBLIC_*` value, and none of it is ever sent to the browser.
 *
 * Every request also needs the `x-kanvas-session: 1` header: a cross-site page cannot
 * send it without a CORS preflight (which this route never grants), so neither a form
 * post nor a top-level navigation can reach it.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { USERINFO_URL, isAllowedWorkspaceEmail, isAllowedWorkspaceIdentity, normalizeEmail, safeAvatarUrl } from "../drive/config";
import { RateLimiter, clientKey } from "../security";
import { crossSite } from "./pixabay";
import { googleJson, readCapped, type FetchLike } from "./shareEmail";
import { recentlyLoggedIn, recordAuditEvent } from "./auditLog";

export const SESSION_COOKIE = "kanvas_session";
export const SESSION_HEADER = "x-kanvas-session";
export const SESSION_MAX_BYTES = 8 * 1024;
/** A session with less than this left is not restored (the page would sign in again at once). */
export const RESTORE_MIN_MS = 30_000;
/** Google access tokens live an hour; a client claim is never trusted beyond that. */
export const MAX_TOKEN_MS = 3600_000;
/** Browsers keep cookies up to 4096 bytes (name + value + attributes). */
const MAX_COOKIE_VALUE = 3800;
const AAD = Buffer.from("kanvas_session.v1");
const PREFIX = "v1.";
const TOKEN_RE = /^[A-Za-z0-9._~+/-]+=*$/;

export interface SessionEnv {
  AUTH_SESSION_SECRET?: string;
  VERCEL?: string;
}

export interface PersistedSession {
  accessToken: string;
  expiresAt: number;
  email: string;
  name: string;
  picture: string | null;
  scopes: string;
}

export interface SessionResult {
  status: number;
  body: string;
  headers: Record<string, string>;
}

export interface SessionDeps {
  env?: SessionEnv;
  fetch?: FetchLike;
  now?: () => number;
  limiter?: RateLimiter;
  timeoutMs?: number;
}

const BASE_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow", "cross-origin-resource-policy": "same-origin", vary: "Cookie" };
const reply = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}): SessionResult => ({ status, body: JSON.stringify(body), headers: { ...BASE_HEADERS, ...extra } });
const fail = (status: number, code: string, extra: Record<string, string> = {}) => reply(status, { ok: false, code }, extra);

let processKey: Buffer | null = null;

/**
 * The 32-byte AES key, or null when sessions can't be stored safely (Vercel without
 * a secret of at least 32 characters). Never from a NEXT_PUBLIC_* value.
 */
export function sessionKey(env: SessionEnv = process.env as SessionEnv): Buffer | null {
  const secret = env.AUTH_SESSION_SECRET;
  if (typeof secret === "string" && secret.length >= 32) return createHash("sha256").update("kanvas-session-key\0").update(secret, "utf8").digest();
  if (env.VERCEL === "1" || (typeof secret === "string" && secret.length > 0)) return null; // a short secret is a mistake, never a weak key
  processKey ??= randomBytes(32);
  return processKey;
}

const b64u = (b: Buffer) => b.toString("base64url");

/** AES-256-GCM: `v1.` + base64url(iv[12] | tag[16] | ciphertext). */
export function sealSession(s: PersistedSession, key: Buffer): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(AAD);
  const ct = Buffer.concat([c.update(JSON.stringify({ t: s.accessToken, e: s.expiresAt, m: s.email, n: s.name, p: s.picture, s: s.scopes }), "utf8"), c.final()]);
  return PREFIX + b64u(Buffer.concat([iv, c.getAuthTag(), ct]));
}

/** The decrypted fields of a sealed value (authenticated by the GCM tag), or null. */
function unseal(value: string | null | undefined, key: Buffer): Record<string, unknown> | null {
  if (typeof value !== "string" || !value.startsWith(PREFIX) || value.length > 4096) return null;
  try {
    const raw = Buffer.from(value.slice(PREFIX.length), "base64url");
    if (raw.length < 12 + 16 + 2) return null;
    const d = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    d.setAAD(AAD);
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Open a sealed value; null for anything tampered, truncated, sealed with another key or malformed. */
export function openSession(value: string | null | undefined, key: Buffer): PersistedSession | null {
  const j = unseal(value, key);
  const email = normalizeEmail(j?.m);
  if (!j || typeof j.t !== "string" || !TOKEN_RE.test(j.t) || typeof j.e !== "number" || !Number.isFinite(j.e) || !email || !isAllowedWorkspaceEmail(email)) return null;
  return { accessToken: j.t, expiresAt: j.e, email, name: typeof j.n === "string" ? j.n.slice(0, 200) : "", picture: safeAvatarUrl(j.p), scopes: typeof j.s === "string" ? j.s.slice(0, 2000) : "" };
}

/** Batch 37: who a live session cookie belongs to. `foreign`: authentic, but not a @kahanievents.in account. */
export function sessionIdentity(value: string | null | undefined, key: Buffer | null, now: number): { ok: true; email: string; name: string } | { ok: false; reason: "none" | "foreign" } {
  const s = key ? openSession(value, key) : null;
  if (s) return s.expiresAt > now ? { ok: true, email: s.email, name: s.name } : { ok: false, reason: "none" };
  const email = key ? normalizeEmail(unseal(value, key)?.m) : null;
  return { ok: false, reason: email && !isAllowedWorkspaceEmail(email) ? "foreign" : "none" };
}

/** The `kanvas_session` value from a Cookie header. */
export function readCookie(header: string | null, name = SESSION_COOKIE): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

/** HTTPS (or Vercel): the cookie is `Secure` too. Plain-http loopback (local dev / tests) can't keep a Secure cookie. */
function isSecure(request: Request, env: SessionEnv): boolean {
  if (env.VERCEL === "1") return true;
  try {
    if (new URL(request.url).protocol === "https:") return true;
  } catch {
    /* relative URL in tests */
  }
  return (request.headers.get("x-forwarded-proto") ?? "").split(",")[0].trim().toLowerCase() === "https";
}

export function sessionCookie(value: string, maxAgeSec: number, secure: boolean): string {
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${Math.max(0, Math.floor(maxAgeSec))}${secure ? "; Secure" : ""}`;
}
export const clearedCookie = (secure: boolean) => sessionCookie("", 0, secure);

const postLimiter = new RateLimiter(30, 60_000);

/**
 * Same-origin only: `Sec-Fetch-Site` (when the browser sends it) must be same-origin, and the
 * custom header must be present (a cross-site page can't add it without a preflight).
 */
function refused(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return true;
  // An Origin header (sent on POST / DELETE) must be this host.
  const origin = request.headers.get("origin");
  if (origin !== null) {
    try {
      const host = request.headers.get("host") ?? new URL(request.url).host;
      if (new URL(origin).host !== host) return true;
    } catch {
      return true;
    }
  }
  return crossSite(request.headers) || request.headers.get(SESSION_HEADER) !== "1";
}

export async function handleAuthSession(request: Request, deps: SessionDeps = {}): Promise<SessionResult> {
  const env = deps.env ?? (process.env as SessionEnv);
  const now = (deps.now ?? Date.now)();
  try {
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "POST" && method !== "DELETE") return fail(405, "METHOD_NOT_ALLOWED", { allow: "GET, POST, DELETE" });
    if (refused(request)) return fail(403, "CROSS_SITE");
    const secure = isSecure(request, env);
    const clear = { "set-cookie": clearedCookie(secure) };
    const key = sessionKey(env);

    if (method === "DELETE") {
      // Batch 37: a sign-out by a live session is activity too (identity from the sealed cookie only).
      const who = sessionIdentity(readCookie(request.headers.get("cookie")), key, now);
      if (who.ok) recordAuditEvent({ actorEmail: who.email, actorName: who.name, category: "auth", action: "logout", summary: "Signed out of Kanvas" });
      return reply(200, { cleared: true }, clear);
    }

    if (method === "GET") {
      const value = readCookie(request.headers.get("cookie"));
      if (!value) return reply(200, { authenticated: false });
      const s = key ? openSession(value, key) : null;
      if (!s || s.expiresAt - now < RESTORE_MIN_MS) return reply(200, { authenticated: false }, clear);
      return reply(200, { authenticated: true, session: s });
    }

    // POST
    const burst = (deps.limiter ?? postLimiter).check(clientKey(request.headers));
    if (!burst.ok) return fail(429, "RATE_LIMITED", { "retry-after": String(burst.retryAfter) });
    const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return fail(415, "UNSUPPORTED_MEDIA_TYPE");
    const text = await readCapped(request, SESSION_MAX_BYTES);
    if (text === null) return fail(413, "PAYLOAD_TOO_LARGE");
    let body: Record<string, unknown>;
    try {
      const v = JSON.parse(text) as unknown;
      if (!v || typeof v !== "object" || Array.isArray(v)) return fail(400, "INVALID_JSON");
      body = v as Record<string, unknown>;
    } catch {
      return fail(400, "INVALID_JSON");
    }
    const token = body.accessToken;
    const claimed = Number(body.expiresAt);
    const scopes = typeof body.scopes === "string" ? body.scopes.slice(0, 2000) : "";
    if (typeof token !== "string" || !token || token.length > 2048 || !TOKEN_RE.test(token)) return fail(400, "INVALID_TOKEN");
    if (!Number.isFinite(claimed) || claimed - now < 60_000) return fail(400, "INVALID_EXPIRY");
    if (!key) return reply(200, { persisted: false, mode: "hint_fallback" });

    const who = await googleJson(deps.fetch ?? (fetch as FetchLike), USERINFO_URL, token, deps.timeoutMs ?? 5000);
    if (who.status === 401 || who.status === 403) return fail(401, "UNAUTHENTICATED", { "www-authenticate": "Bearer", ...clear });
    if (!who.json) return fail(502, "UPSTREAM_ERROR");
    // Batch 20 rule on Google's own answer: verified, hd = kahanievents.in, an exact company address.
    const id = isAllowedWorkspaceIdentity({ email: who.json.email, emailVerified: who.json.email_verified, hd: who.json.hd, driveEmail: who.json.email });
    if (!id.ok) return fail(403, "NOT_WORKSPACE", clear);

    const expiresAt = Math.min(claimed, now + MAX_TOKEN_MS);
    const s: PersistedSession = { accessToken: token, expiresAt, email: id.email, name: typeof who.json.name === "string" ? who.json.name.slice(0, 200) : "", picture: safeAvatarUrl(who.json.picture), scopes };
    const sealed = sealSession(s, key);
    // Batch 33: admin activity log (identity only, never the token or cookie); an hourly token renewal isn't a new login.
    if (!recentlyLoggedIn(id.email)) recordAuditEvent({ actorEmail: id.email, actorName: s.name, category: "auth", action: "login", summary: "Signed in to Kanvas" });
    if (sealed.length > MAX_COOKIE_VALUE) return reply(200, { persisted: false, mode: "too_large" }); // Batch 37: after the log line, the sign-in did happen

    return reply(200, { persisted: true, email: id.email, expiresAt }, { "set-cookie": sessionCookie(sealed, (expiresAt - now) / 1000, secure) });
  } catch {
    return fail(500, "INTERNAL");
  }
}
