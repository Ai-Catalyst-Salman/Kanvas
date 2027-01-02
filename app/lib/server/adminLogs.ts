/**
 * Batch 33: /api/admin/status and /api/admin/logs (server-only).
 *
 * Gate order (both): method GET, same-origin (403 CROSS_SITE), per-client burst (60 / 10 min → 429 + Retry-After),
 * identity, then admin. Identity is the team-drive one (lib/server/teamDrive resolveCaller): an
 * `Authorization: Bearer <Google token>` verified with Google's userinfo (email_verified, hd = kahanievents.in, an
 * exact company address) or the sealed HttpOnly `kanvas_session` cookie. Admin = an exact, case-insensitive match
 * in KANVAS_TEAM_ADMIN_EMAILS (company addresses only); unset or empty means nobody (fail closed).
 *
 * - status answers `{ isAdmin }` for any verified teammate: never the admin list, never anything else.
 * - logs answers 403 ADMIN_ONLY to every non-admin; admins get `{ storageMode, health, stats, people, events }`
 *   (health = booleans and the storage mode name only), or `?format=csv` as a formula-injection-safe attachment.
 *   Batch 37: always read fresh from storage, with `storageHealth` (mode, counts, times and a bare error code only).
 * Every answer: `Cache-Control: private, no-store`, `nosniff`; no token, key, folder id or upstream text.
 */
import { RateLimiter, clientKey } from "../security";
import { imageAiConfigured, notSameOrigin } from "./imageAi";
import { resolveCaller, teamDriveMode, type Env, type IdentityCache, type TeamDeps } from "./teamDrive";
import { auditStorageMode, formatAuditCsv, queryAuditLogs } from "./auditLog";
import type { FetchLike } from "./shareEmail";

export type AdminResult = { status: number; body: string; headers: Record<string, string> };

const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow", "cross-origin-resource-policy": "same-origin", vary: "Authorization, Cookie" };
const reply = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}): AdminResult => ({ status, body: JSON.stringify(body), headers: { ...HEADERS, ...extra } });
const fail = (status: number, code: string, extra: Record<string, string> = {}) => reply(status, { ok: false, code }, extra);

export const adminLogsLimiter = new RateLimiter(60, 10 * 60_000);
export const adminStatusLimiter = new RateLimiter(60, 10 * 60_000);

export interface AdminDeps {
  env?: Env;
  fetch?: FetchLike;
  now?: () => number;
  limiter?: RateLimiter;
  identityCache?: IdentityCache;
}

type Gate = { ok: true; email: string; admin: boolean } | { ok: false; result: AdminResult };

async function gate(request: Request, deps: AdminDeps, limiter: RateLimiter, tag: string): Promise<Gate> {
  if (request.method.toUpperCase() !== "GET") return { ok: false, result: fail(405, "METHOD_NOT_ALLOWED", { allow: "GET" }) };
  if (notSameOrigin(request)) return { ok: false, result: fail(403, "CROSS_SITE") };
  const env = deps.env ?? process.env;
  const burst = limiter.check(`${tag}:${clientKey(request.headers, env)}`);
  if (!burst.ok) return { ok: false, result: fail(429, "RATE_LIMITED", { "retry-after": String(burst.retryAfter) }) };
  const td: TeamDeps = { env, fetch: deps.fetch, now: deps.now, identityCache: deps.identityCache };
  const who = await resolveCaller(request, td, true);
  if (!who.ok) return { ok: false, result: fail(who.status, who.code, who.status === 401 ? { "www-authenticate": "Bearer" } : {}) };
  return { ok: true, email: who.caller.email, admin: who.caller.admin };
}

/** GET /api/admin/status → `{ isAdmin }` for a verified teammate. */
export async function handleAdminStatus(request: Request, deps: AdminDeps = {}): Promise<AdminResult> {
  try {
    const g = await gate(request, deps, deps.limiter ?? adminStatusLimiter, "as");
    if (!g.ok) return g.result;
    return reply(200, { isAdmin: g.admin });
  } catch {
    return fail(500, "INTERNAL");
  }
}

/** Integrations health for the dashboard: names and booleans only. */
export function adminHealth(env: Env = process.env) {
  const ai = imageAiConfigured(env);
  return { teamDriveDriver: teamDriveMode(env), gemini: ai.gemini, cloudflare: ai.cloudflare, modal: ai.modal, ocrSpace: ai.ocrSpace };
}

/** GET /api/admin/logs[?search=&actor=&category=&status=&range=&limit=&format=csv] — admins only. */
export async function handleAdminLogs(request: Request, deps: AdminDeps = {}): Promise<AdminResult> {
  try {
    const g = await gate(request, deps, deps.limiter ?? adminLogsLimiter, "al");
    if (!g.ok) return g.result;
    if (!g.admin) return fail(403, "ADMIN_ONLY");
    const env = deps.env ?? process.env;
    const q = new URL(request.url, "http://local").searchParams;
    const csv = q.get("format") === "csv";
    const r = await queryAuditLogs(
      { search: q.get("search") ?? "", actorEmail: q.get("actor") ?? "", category: q.get("category") ?? "all", status: q.get("status") ?? "", range: q.get("range") ?? "all", limit: Number(q.get("limit") ?? 100) },
      env,
      (deps.now ?? Date.now)(),
    );
    if (csv)
      return {
        status: 200,
        body: formatAuditCsv(r.allMatching),
        headers: { ...HEADERS, "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="kanvas-activity-logs.csv"', "x-kanvas-audit-storage": r.storageHealth.mode },
      };
    return reply(200, { ok: true, storageMode: auditStorageMode(env), storageHealth: r.storageHealth, health: adminHealth(env), range: r.range, total: r.total, stats: r.stats, people: r.people, events: r.events });
  } catch {
    return fail(500, "INTERNAL");
  }
}
