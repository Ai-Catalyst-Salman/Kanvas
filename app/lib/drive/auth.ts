import { DRIVE_SCOPE, GIS_SCRIPT_URL } from "./config";

/**
 * Batch 5: Google Identity Services (OAuth 2.0 token model) with the
 * `drive.file` scope only.
 *
 * Session handling:
 * - Batch 8: the access token lives in memory only (this module), with its
 *   expiry. It is never written to sessionStorage, localStorage, a URL, a log,
 *   the document, Drive or any server. A reload therefore asks for one
 *   "Reconnect" click (no account chooser: the hint pre-selects the account).
 * - localStorage keeps only an account hint (`{ email, name }`), so the badge can
 *   offer "Reconnect as …" and GIS can pre-select the account.
 * - Sign out revokes the token with Google and clears both.
 */

export const SESSION_KEY = "easel:drive:session:v1";
export const ACCOUNT_KEY = "easel:drive:account:v1";
/** Treat tokens as expired this long before Google does. */
export const EXPIRY_MARGIN_MS = 60_000;

export interface DriveSession {
  accessToken: string;
  /** Epoch ms. */
  expiresAt: number;
  scope: string;
}

export interface AccountHint {
  email: string;
  name: string;
}

export type AuthErrorKind = "unconfigured" | "unavailable" | "popup_closed" | "popup_blocked" | "denied" | "scope" | "domain";

export class AuthError extends Error {
  constructor(
    public kind: AuthErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "AuthError";
  }
}

export function describeAuthError(e: unknown): string {
  if (!(e instanceof AuthError)) return (e as Error)?.message || "Google sign-in failed.";
  switch (e.kind) {
    case "unconfigured":
      return "Google sign-in isn't set up for this site (missing OAuth client id).";
    case "unavailable":
      return "Couldn't reach Google sign-in. Check your connection and try again.";
    case "popup_closed":
      return "Sign-in was cancelled.";
    case "popup_blocked":
      return "The sign-in window was blocked. Allow pop-ups for this site and try again.";
    case "denied":
      return "Google sign-in was denied.";
    case "scope":
      return "Easel needs permission to see and save the files it creates in your Google Drive. Tick the Drive box when signing in.";
    case "domain":
      return e.message;
  }
}

// ---------------------------------------------------------------- GIS types (the parts we use)

interface TokenResponse {
  access_token?: string;
  expires_in?: number | string;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(o?: { prompt?: string; login_hint?: string }): void;
}

/** Google Identity Services "Sign in with Google" (id) API: only disableAutoSelect is used, at sign-out. */
export interface GoogleId {
  disableAutoSelect?(): void;
}

export interface GoogleOAuth2 {
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    callback: (r: TokenResponse) => void;
    error_callback?: (e: { type?: string; message?: string }) => void;
    /** Preselects this account (skips the chooser when it is signed in). */
    login_hint?: string;
    /** Workspace domain hint: the chooser offers only that domain's accounts. */
    hd?: string;
  }): TokenClient;
  hasGrantedAllScopes?(r: TokenResponse, ...scopes: string[]): boolean;
  revoke?(token: string, done?: () => void): void;
}

declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2; id?: GoogleId } };
  }
}

let gisPromise: Promise<GoogleOAuth2> | null = null;

/** Load the GIS script once. */
export function loadGis(timeoutMs = 15_000): Promise<GoogleOAuth2> {
  if (typeof window === "undefined") return Promise.reject(new AuthError("unavailable", "No window"));
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google.accounts.oauth2);
  if (gisPromise) return gisPromise;
  gisPromise = new Promise<GoogleOAuth2>((resolve, reject) => {
    const s = document.createElement("script");
    s.src = GIS_SCRIPT_URL;
    s.async = true;
    s.defer = true;
    const timer = setTimeout(() => fail(), timeoutMs);
    const fail = () => {
      clearTimeout(timer);
      gisPromise = null;
      s.remove();
      reject(new AuthError("unavailable", "Google sign-in could not be loaded."));
    };
    s.onerror = fail;
    s.onload = () => {
      clearTimeout(timer);
      const o = window.google?.accounts?.oauth2;
      if (o) resolve(o);
      else fail();
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

/** Turn a GIS token response into a session (or throw a classified AuthError). */
export function sessionFromResponse(r: TokenResponse, now = Date.now(), gis?: GoogleOAuth2): DriveSession {
  if (r.error) throw new AuthError("denied", r.error_description || r.error);
  if (!r.access_token) throw new AuthError("denied", "No access token returned.");
  const scope = r.scope ?? "";
  const granted = gis?.hasGrantedAllScopes ? gis.hasGrantedAllScopes(r, DRIVE_SCOPE) : scope.split(/\s+/).includes(DRIVE_SCOPE);
  if (!granted) throw new AuthError("scope", "drive.file was not granted.");
  const seconds = Math.max(60, Number(r.expires_in) || 3600);
  return { accessToken: r.access_token, expiresAt: now + seconds * 1000, scope };
}

/**
 * Ask GIS for an access token. `prompt: ""` reuses an existing grant (the
 * popup closes by itself); "consent" / "select_account" force the chooser.
 */
export async function requestToken(clientId: string | null, o: { prompt?: "" | "consent" | "select_account"; hint?: string; domain?: string | null } = {}): Promise<DriveSession> {
  if (!clientId) throw new AuthError("unconfigured", "Missing client id");
  const gis = await loadGis();
  return new Promise<DriveSession>((resolve, reject) => {
    const client = gis.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      login_hint: o.hint,
      hd: o.domain ?? undefined,
      callback: (r) => {
        try {
          resolve(sessionFromResponse(r, Date.now(), gis));
        } catch (e) {
          reject(e);
        }
      },
      error_callback: (e) => reject(new AuthError(e?.type === "popup_failed_to_open" ? "popup_blocked" : e?.type === "popup_closed" ? "popup_closed" : "unavailable", e?.message || "Sign-in failed")),
    });
    client.requestAccessToken({ prompt: o.prompt ?? "", login_hint: o.hint });
  });
}

// ---------------------------------------------------------------- storage

const store = (kind: "session" | "local"): Storage | null => {
  try {
    return typeof window === "undefined" ? null : kind === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
};

/** Batch 8: the one place the token is held (memory only). */
let memSession: DriveSession | null = null;

/** Remove a token an older build left in sessionStorage. */
function dropLegacyStoredToken() {
  try {
    store("session")?.removeItem(SESSION_KEY);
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

export function readAccountHint(): AccountHint | null {
  try {
    const a = JSON.parse(store("local")?.getItem(ACCOUNT_KEY) ?? "null") as AccountHint | null;
    return a && typeof a.email === "string" && typeof a.name === "string" ? { email: a.email.slice(0, 200), name: a.name.slice(0, 200) } : null;
  } catch {
    return null;
  }
}

export function saveAccountHint(a: AccountHint | null) {
  const s = store("local");
  if (!s) return;
  if (a) s.setItem(ACCOUNT_KEY, JSON.stringify({ email: a.email, name: a.name }));
  else s.removeItem(ACCOUNT_KEY);
}

export const REVOKE_URL = "https://oauth2.googleapis.com/revoke";

/**
 * Revoke with Google (best effort), stop GIS auto-select, and forget the
 * session and hint. Without the GIS script, the token is revoked through
 * Google's OAuth revoke endpoint directly (form POST, token in the body,
 * never in a URL).
 */
export async function revokeSession(token: string | null) {
  clearSession();
  saveAccountHint(null);
  try {
    window.google?.accounts?.id?.disableAutoSelect?.();
  } catch {
    /* GIS id API not loaded */
  }
  if (!token) return;
  try {
    const gis = window.google?.accounts?.oauth2;
    if (gis?.revoke) await new Promise<void>((r) => gis.revoke!(token, () => r()));
    else await fetch(REVOKE_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), credentials: "omit", referrerPolicy: "no-referrer" });
  } catch {
    /* already revoked / offline: the token expires within the hour anyway */
  }
}
