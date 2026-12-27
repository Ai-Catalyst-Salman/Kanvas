import { DRIVE_SCOPE, GIS_SCRIPT_URL, USERINFO_URL, oauthScopes, type UserInfo } from "./config";
import { clearSession, type DriveSession } from "./session";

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

export { SESSION_KEY, EXPIRY_MARGIN_MS, readSession, saveSession, clearSession, type DriveSession } from "./session";
export const ACCOUNT_KEY = "easel:drive:account:v1";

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
      return "The sign-in pop-up was blocked by this browser. Continue with \"Sign in in this tab\" (no pop-up needed), or allow pop-ups for this site.";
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
    /** Batch 19: keep scopes granted earlier when asking for more (incremental authorization). */
    include_granted_scopes?: boolean;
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

/** Batch 17: the GIS OAuth API if its script has already loaded (synchronous: no await on the click path). */
export function gisReady(): GoogleOAuth2 | null {
  return typeof window === "undefined" ? null : (window.google?.accounts?.oauth2 ?? null);
}

/**
 * Ask GIS for an access token. `prompt: ""` reuses an existing grant (the
 * popup closes by itself); "consent" / "select_account" force the chooser.
 *
 * Batch 17 (root fix for "[GSI_LOGGER] Failed to open popup window"): this is
 * NOT async. `initTokenClient` + `requestAccessToken` (which opens the popup
 * with `window.open`) run synchronously, on the same tick as the click that
 * called it, so the browser's transient user activation is still there. The
 * GIS script is preloaded by /login; when it isn't ready the call fails
 * cleanly ("unavailable") instead of loading it and firing a popup after an
 * await that the browser blocks.
 */
export function requestToken(clientId: string | null, o: { prompt?: "" | "consent" | "select_account"; hint?: string; domain?: string | null; scopes?: readonly string[] } = {}): Promise<DriveSession> {
  if (!clientId) return Promise.reject(new AuthError("unconfigured", "Missing client id"));
  const gis = gisReady();
  if (!gis) return Promise.reject(new AuthError("unavailable", "Google sign-in is still loading."));
  let resolve!: (s: DriveSession) => void;
  let reject!: (e: unknown) => void;
  const p = new Promise<DriveSession>((a, b) => {
    resolve = a;
    reject = b;
  });
  try {
    const client = gis.initTokenClient({
      client_id: clientId,
      // Batch 19: base scopes plus any incremental ones (include_granted_scopes keeps earlier grants).
      scope: oauthScopes(o.scopes),
      include_granted_scopes: true,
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
  } catch {
    reject(new AuthError("unavailable", "Google sign-in could not start."));
  }
  return p;
}

/** Batch 17: Google's view of the signed-in identity (token in the Authorization header, never in a URL). */
export async function fetchUserInfo(token: string, f: typeof fetch = fetch): Promise<UserInfo | null> {
  try {
    const res = await f(USERINFO_URL, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
    if (!res.ok) return null;
    const j = (await res.json()) as unknown;
    return j && typeof j === "object" ? (j as UserInfo) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- storage

const store = (kind: "session" | "local"): Storage | null => {
  try {
    return typeof window === "undefined" ? null : kind === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
};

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
  await revokeToken(token);
}

/** Batch 19: revoke one token with Google (best effort) without touching this tab's session. */
export async function revokeToken(token: string | null) {
  if (!token) return;
  try {
    const gis = window.google?.accounts?.oauth2;
    if (gis?.revoke) await new Promise<void>((r) => gis.revoke!(token, () => r()));
    else await fetch(REVOKE_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), credentials: "omit", referrerPolicy: "no-referrer" });
  } catch {
    /* already revoked / offline: the token expires within the hour anyway */
  }
}
