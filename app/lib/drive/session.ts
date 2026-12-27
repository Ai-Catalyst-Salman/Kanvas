/**
 * Batch 8 / 17: the one place the Google access token is held: this module's
 * memory, with its expiry. Never sessionStorage, localStorage, IndexedDB, a
 * cookie, window.name, a URL, a log or an error message. Kept separate from
 * lib/drive/auth (re-exported there) so the `/` auth gate can check for a live
 * session without loading the GIS / OAuth code.
 */

import { ACCESS_DENIED_MESSAGE, isAllowedWorkspaceEmail } from "./config";

export const SESSION_KEY = "easel:drive:session:v1";
/** Treat tokens as expired this long before Google does. */
export const EXPIRY_MARGIN_MS = 60_000;

export interface DriveSession {
  accessToken: string;
  /** Epoch ms. */
  expiresAt: number;
  scope: string;
}

/** Batch 20: a stored session always names the verified @kahanievents.in account it belongs to. */
export interface VerifiedSession extends DriveSession {
  email: string;
}

/** Batch 8: the one place the token is held (memory only). */
let memSession: VerifiedSession | null = null;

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
export function readSession(now = Date.now()): VerifiedSession | null {
  const s = memSession;
  if (!s || typeof s.accessToken !== "string" || typeof s.expiresAt !== "number") return null;
  // Batch 20 invariant (defence in depth): a session for anything but a company address is never returned.
  if (!isAllowedWorkspaceEmail(s.email)) {
    memSession = null;
    return null;
  }
  return s.expiresAt - EXPIRY_MARGIN_MS > now ? s : null;
}

/**
 * Batch 20: store a session only for the identity driveRuntime verified
 * (`isAllowedWorkspaceIdentity`). Anything else is refused fail-closed: the
 * current session is wiped too and an error is thrown, so a bug or a spoofed
 * call can never leave a non-@kahanievents.in token behind.
 */
export function saveSession(s: DriveSession, email: string) {
  if (!isAllowedWorkspaceEmail(email) || typeof s?.accessToken !== "string" || !s.accessToken) {
    clearSession();
    throw new Error(ACCESS_DENIED_MESSAGE);
  }
  memSession = { accessToken: s.accessToken, expiresAt: s.expiresAt, scope: s.scope, email: email.toLowerCase() };
}

/** Batch 20 alias: the same guarded setter. */
export const setSession = saveSession;

export function clearSession() {
  memSession = null;
  dropLegacyStoredToken();
}
