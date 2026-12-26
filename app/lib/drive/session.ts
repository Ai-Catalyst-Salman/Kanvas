/**
 * Batch 8 / 17: the one place the Google access token is held: this module's
 * memory, with its expiry. Never sessionStorage, localStorage, IndexedDB, a
 * cookie, window.name, a URL, a log or an error message. Kept separate from
 * lib/drive/auth (re-exported there) so the `/` auth gate can check for a live
 * session without loading the GIS / OAuth code.
 */

export const SESSION_KEY = "easel:drive:session:v1";
/** Treat tokens as expired this long before Google does. */
export const EXPIRY_MARGIN_MS = 60_000;

export interface DriveSession {
  accessToken: string;
  /** Epoch ms. */
  expiresAt: number;
  scope: string;
}

/** Batch 8: the one place the token is held (memory only). */
let memSession: DriveSession | null = null;

/** Remove a token an older build left in sessionStorage. */
function dropLegacyStoredToken() {
  try {
    if (typeof window !== "undefined") window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* storage unavailable */
  }
}
dropLegacyStoredToken();

/** The in-memory session if it is still valid (with the safety margin). */
export function readSession(now = Date.now()): DriveSession | null {
  const s = memSession;
  if (!s || typeof s.accessToken !== "string" || typeof s.expiresAt !== "number") return null;
  return s.expiresAt - EXPIRY_MARGIN_MS > now ? s : null;
}

export function saveSession(s: DriveSession) {
  memSession = { accessToken: s.accessToken, expiresAt: s.expiresAt, scope: s.scope };
}

export function clearSession() {
  memSession = null;
  dropLegacyStoredToken();
}
