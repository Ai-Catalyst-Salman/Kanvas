/**
 * Batch 26: browser side of the refresh-proof session (server: lib/server/authSession).
 *
 * - `persistSession` hands this tab's verified token to `POST /api/auth/session`, which
 *   re-verifies it with Google and keeps it in the HttpOnly, AES-256-GCM sealed
 *   `kanvas_session` cookie. Page script can never read that cookie.
 * - `fetchPersistedSession` asks `GET /api/auth/session` after a reload; the answer only
 *   goes into memory (lib/drive/session), and connect() re-runs every identity check.
 * - `forgetPersistedSession` clears the cookie (sign-out, revoked token, wrong account).
 * - The only thing in sessionStorage is a hint `{ email, ts }` (never a token). It lets
 *   AuthGate try one silent `prompt=none` Google sign-in when the server can't keep
 *   sessions (Vercel before AUTH_SESSION_SECRET is set). A one-shot guard stops loops.
 */
import { isAllowedWorkspaceEmail, normalizeEmail } from "./config";
import type { DriveSession } from "./session";

export const SESSION_ENDPOINT = "/api/auth/session";
export const SESSION_HINT_KEY = "kanvas:session:hint:v1";
export const SILENT_GUARD_KEY = "kanvas:session:silent:v1";
/** A hint older than this is ignored (Workspace sessions end; no stale silent sign-ins). */
export const HINT_TTL_MS = 12 * 3600_000;
/** One silent attempt per reload burst: none again within this window. */
export const SILENT_GUARD_MS = 2 * 60_000;

export interface RestoredSession {
  accessToken: string;
  expiresAt: number;
  email: string;
  name: string;
  picture: string | null;
  scopes: string;
}

const HEADERS = { "x-kanvas-session": "1" };
const OPTS: RequestInit = { credentials: "same-origin", cache: "no-store", referrerPolicy: "no-referrer" };

const store = (): Storage | null => {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
};

/** Batch 37: has the server got this browser's session cookie? (A restored session came from it: true without a POST.) */
let persisted: Promise<boolean> = Promise.resolve(true);
export const sessionPersisted = () => persisted;

/** Store the verified session server-side. Resolves true when the cookie was set (never throws). */
export function persistSession(s: DriveSession): Promise<boolean> {
  return (persisted = postSession(s));
}

async function postSession(s: DriveSession): Promise<boolean> {
  try {
    const res = await fetch(SESSION_ENDPOINT, {
      ...OPTS,
      method: "POST",
      headers: { ...HEADERS, "content-type": "application/json" },
      body: JSON.stringify({ accessToken: s.accessToken, expiresAt: s.expiresAt, scopes: s.scope }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return false;
    const j = (await res.json()) as { persisted?: unknown } | null;
    return j?.persisted === true;
  } catch {
    return false;
  }
}

/** The session the server kept for this browser, or null (none, expired, tampered, unreachable). */
export async function fetchPersistedSession(): Promise<RestoredSession | null> {
  try {
    const res = await fetch(SESSION_ENDPOINT, { ...OPTS, method: "GET", headers: HEADERS, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const j = (await res.json()) as { authenticated?: unknown; session?: Partial<RestoredSession> } | null;
    const s = j?.authenticated === true ? j.session : null;
    const email = normalizeEmail(s?.email);
    if (!s || typeof s.accessToken !== "string" || !s.accessToken || typeof s.expiresAt !== "number" || !email || !isAllowedWorkspaceEmail(email)) return null;
    return { accessToken: s.accessToken, expiresAt: s.expiresAt, email, name: typeof s.name === "string" ? s.name : "", picture: typeof s.picture === "string" ? s.picture : null, scopes: typeof s.scopes === "string" ? s.scopes : "" };
  } catch {
    return null;
  }
}

/** Clear the server-kept session (resolves once the server answered, or after 3 s). */
export async function forgetPersistedSession(): Promise<void> {
  try {
    await fetch(SESSION_ENDPOINT, { ...OPTS, method: "DELETE", headers: HEADERS, keepalive: true, signal: AbortSignal.timeout(3000) });
  } catch {
    /* offline: the cookie still expires with the token */
  }
}

export function saveSessionHint(email: string, now = Date.now()) {
  const e = normalizeEmail(email);
  if (!e || !isAllowedWorkspaceEmail(e)) return;
  try {
    store()?.setItem(SESSION_HINT_KEY, JSON.stringify({ email: e, ts: now }));
  } catch {
    /* storage unavailable */
  }
}

export function readSessionHint(now = Date.now()): { email: string; ts: number } | null {
  try {
    const j = JSON.parse(store()?.getItem(SESSION_HINT_KEY) ?? "null") as { email?: unknown; ts?: unknown } | null;
    const email = normalizeEmail(j?.email);
    if (!email || !isAllowedWorkspaceEmail(email) || typeof j?.ts !== "number" || now - j.ts > HINT_TTL_MS || j.ts - now > 60_000) return null;
    return { email, ts: j.ts };
  } catch {
    return null;
  }
}

export function clearSessionHint() {
  try {
    store()?.removeItem(SESSION_HINT_KEY);
    store()?.removeItem(SILENT_GUARD_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Has a silent sign-in been tried in the last SILENT_GUARD_MS? */
export function silentAttemptedRecently(now = Date.now()): boolean {
  const ts = Number(store()?.getItem(SILENT_GUARD_KEY) ?? NaN);
  return Number.isFinite(ts) && now - ts < SILENT_GUARD_MS && ts - now < 60_000;
}

export function markSilentAttempt(now = Date.now()) {
  try {
    store()?.setItem(SILENT_GUARD_KEY, String(now));
  } catch {
    /* storage unavailable */
  }
}
