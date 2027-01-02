/**
 * Batch 37: POST /api/activity (server-only): what a teammate does in their OWN Google Drive (a design created, saved
 * or exported, a PDF imported). The browser talks to Google directly for those, so without this the server, and the
 * admin's Team Activity, never heard of them.
 *
 * Gate order: method POST, same-origin (403), per-client burst (429), JSON type, size, identity, per-user quota
 * (120 / 10 min → 429), body. Identity is ONLY the sealed HttpOnly `kanvas_session` cookie (verified with Google when
 * it was sealed): 401 without one, 403 for a non-@kahanievents.in account. An actor, name, status, time or summary in
 * the body is ignored: the body only picks one of four actions, a short title and a known file format.
 */
import { RateLimiter, clientKey } from "../security";
import { recordAuditEvent } from "./auditLog";
import { SESSION_COOKIE, readCookie, sessionIdentity, sessionKey, type SessionEnv } from "./authSession";
import { notSameOrigin } from "./imageAi";
import { readCapped } from "./shareEmail";
import type { Env } from "./teamDrive";

export const ACTIVITY_MAX_BYTES = 2048;
export const ACTIVITY_TARGET_MAX = 120;
export const ACTIVITY_ACTIONS = ["design_created", "design_saved", "design_exported", "pdf_imported"] as const;
export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];
const FORMATS = ["png", "jpg", "pdf", "pptx", "svg", "gif", "json"];

export const activityUserLimiter = new RateLimiter(120, 10 * 60_000);
/** Before identity: a whole office may share one address. */
export const activityIpLimiter = new RateLimiter(1200, 10 * 60_000);

export interface ActivityDeps {
  env?: Env;
  now?: () => number;
  userLimiter?: RateLimiter;
  ipLimiter?: RateLimiter;
}
export type ActivityResult = { status: number; body: string; headers: Record<string, string> };

const HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow", "cross-origin-resource-policy": "same-origin", vary: "Cookie" };
const reply = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}): ActivityResult => ({ status, body: JSON.stringify(body), headers: { ...HEADERS, ...extra } });
const fail = (status: number, code: string, extra: Record<string, string> = {}) => reply(status, { ok: false, code }, extra);

/** One line, no control characters, at most 120 characters. */
export function cleanTarget(v: unknown): string {
  return typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim().slice(0, ACTIVITY_TARGET_MAX) : "";
}

const SUMMARY: Record<ActivityAction, (title: string, format: string) => string> = {
  design_created: (t) => `Created design "${t}" in their Drive`,
  design_saved: (t) => `Saved design "${t}" in their Drive`,
  design_exported: (t, f) => `Exported "${t}"${f ? ` as ${f}` : ""}`,
  pdf_imported: (t) => `Imported PDF pages into "${t}"`,
};

export async function handleActivity(request: Request, deps: ActivityDeps = {}): Promise<ActivityResult> {
  try {
    if (request.method.toUpperCase() !== "POST") return fail(405, "METHOD_NOT_ALLOWED", { allow: "POST" });
    if (notSameOrigin(request)) return fail(403, "CROSS_SITE");
    const env = deps.env ?? process.env;
    const burst = (deps.ipLimiter ?? activityIpLimiter).check(`act:${clientKey(request.headers, env)}`);
    if (!burst.ok) return fail(429, "RATE_LIMITED", { "retry-after": String(burst.retryAfter) });
    if ((request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase() !== "application/json") return fail(415, "UNSUPPORTED_MEDIA_TYPE");

    const who = sessionIdentity(readCookie(request.headers.get("cookie"), SESSION_COOKIE), sessionKey(env as SessionEnv), (deps.now ?? Date.now)());
    if (!who.ok) return who.reason === "foreign" ? fail(403, "NOT_WORKSPACE") : fail(401, "UNAUTHENTICATED");
    const quota = (deps.userLimiter ?? activityUserLimiter).check(`act:${who.email}`);
    if (!quota.ok) return fail(429, "RATE_LIMITED", { "retry-after": String(quota.retryAfter) });

    const text = await readCapped(request, ACTIVITY_MAX_BYTES);
    if (text === null) return fail(413, "PAYLOAD_TOO_LARGE");
    let body: { action?: unknown; target?: unknown; format?: unknown } | null;
    try {
      body = JSON.parse(text);
    } catch {
      return fail(400, "INVALID_JSON");
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail(400, "INVALID_JSON");
    const action = ACTIVITY_ACTIONS.find((a) => a === body.action);
    if (!action) return fail(400, "INVALID_ACTION");
    const target = cleanTarget(body.target) || "Untitled design";
    const format = typeof body.format === "string" && FORMATS.includes(body.format) ? body.format.toUpperCase() : "";
    recordAuditEvent({ actorEmail: who.email, actorName: who.name, category: "design", action, summary: SUMMARY[action](target, format), targetName: target, ...(format ? { meta: { format } } : {}) });
    return reply(202, { ok: true });
  } catch {
    return fail(500, "INTERNAL");
  }
}
