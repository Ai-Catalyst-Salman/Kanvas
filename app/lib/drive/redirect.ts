import { DRIVE_SCOPE, oauthScopes } from "./config";
import type { DriveSession } from "./session";
import { safeNextPath } from "../nextPath";

/**
 * Batch 18: same-tab Google OAuth 2.0 sign-in (implicit grant), the fallback
 * for desktop browsers where the GIS popup cannot open
 * ("[GSI_LOGGER] Failed to open popup window": an extension, profile policy or
 * pop-up blocker intercepts `window.open`).
 *
 * Out: `startRedirectSignIn()` stores ONLY `{ state, next, ts }` (never a token)
 * in sessionStorage and navigates this tab to Google's authorization endpoint.
 *
 * Back: Google returns to `/login#access_token=…&state=…`. `OAUTH_RETURN_SCRIPT`
 * (an inline `beforeInteractive` script in the root layout, so it runs before
 * Next.js reads `location` to seed its router, which would otherwise write the
 * fragment back with its own `replaceState`) moves the fragment into a
 * non-enumerable in-memory slot and calls `history.replaceState(null, "", "/login")`
 * synchronously, before any app code or await, so the token never stays in the
 * address bar or the history entry. `takeRedirectCallback()` (first client
 * code of /login) takes the slot, or scrubs `location.hash` itself if the
 * script did not run. The state is then checked against the stored one
 * (single use, 10 minute TTL, constant-time compare; any mismatch rejects the
 * response and drops the token: OAuth login CSRF). The token goes to memory
 * only, and connect() applies the same identity checks as the popup flow
 * (verified @domain userinfo, Drive account match, revoke on mismatch).
 *
 * Google Cloud Console: the OAuth client needs `${origin}/login` under
 * "Authorised redirect URIs" (besides the origin under "Authorised JavaScript origins").
 */

export const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const REDIRECT_PATH = "/login";
export const REDIRECT_STATE_KEY = "kanvas:oauth:redirect:v1";
export const REDIRECT_TTL_MS = 10 * 60_000;
/** Random bytes in the state nonce (>= 24 required; base64url, 43 characters). */
export const STATE_BYTES = 32;

export interface RedirectRecord {
  state: string;
  next: string;
  ts: number;
  /** Batch 26: a silent (`prompt=none`) refresh sign-in started by AuthGate. */
  silent?: boolean;
}

export type RedirectResult =
  | { kind: "none" }
  | { kind: "error"; reason: "state" | "expired" | "denied" | "invalid" | "silent"; message: string; next?: string }
  | { kind: "token"; session: DriveSession; next: string };

const NONE: RedirectResult = { kind: "none" };

/** In-memory slot (non-enumerable window property, deleted on read) for the scrubbed fragment. */
export const RETURN_SLOT = "__kvOAuthReturn";

/**
 * Inline, runs before hydration on every page but acts only on `/login` with an
 * OAuth response fragment. Never writes the fragment to storage.
 */
export const OAUTH_RETURN_SCRIPT = `(function(){try{var l=location;if(l.pathname!=="${REDIRECT_PATH}"||l.hash.length<2)return;var p=new URLSearchParams(l.hash.slice(1));if(!p.has("access_token")&&!p.has("error")&&!p.has("state"))return;var h=l.hash;history.replaceState(null,"","${REDIRECT_PATH}");Object.defineProperty(window,"${RETURN_SLOT}",{value:h,configurable:true,enumerable:false,writable:false})}catch(e){}})();`;

const b64url = (bytes: Uint8Array) => {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** A fresh unguessable state nonce (`crypto.getRandomValues`, base64url). */
export function randomState(bytes = STATE_BYTES): string {
  if (bytes < 24) throw new Error("state nonce too short");
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** Constant-time string compare (same length required). */
export function safeEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export const redirectUriFor = (origin: string) => `${origin}${REDIRECT_PATH}`;

export function buildAuthUrl(o: { clientId: string; redirectUri: string; domain: string; state: string; hint?: string; scopes?: readonly string[]; prompt?: "select_account" | "none" }): string {
  const q = new URLSearchParams({
    client_id: o.clientId,
    redirect_uri: o.redirectUri,
    response_type: "token",
    scope: oauthScopes(o.scopes),
    include_granted_scopes: "true",
    hd: o.domain,
    // Batch 26: "none" = the silent refresh (no Google UI; login_required if Google has no session).
    prompt: o.prompt ?? "select_account",
    state: o.state,
  });
  if (o.hint) q.set("login_hint", o.hint);
  return `${AUTH_ENDPOINT}?${q.toString()}`;
}

/**
 * The same-tab hop to Google (a full navigation; jsdom tests replace it to observe the URL). Batch 35:
 * `location.replace`, never `assign`: the page that started the sign-in is swapped for Google's, so after signing
 * in, Back never lands on it (or loops through /login) again.
 */
export const redirectNav = { assign: (url: string) => window.location.replace(url) };

const sessionStore = (): Storage | null => {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
};

/**
 * Leave for Google's sign-in page in this tab. Returns false (and goes nowhere)
 * without a client id or sessionStorage (the state could not be checked on return).
 */
export function startRedirectSignIn(
  next: string | null | undefined,
  o: { clientId: string | null; domain: string; hint?: string; scopes?: readonly string[]; origin?: string; storage?: Storage | null; assign?: (url: string) => void; now?: number; silent?: boolean },
): boolean {
  const storage = o.storage === undefined ? sessionStore() : o.storage;
  if (!o.clientId || !storage) return false;
  // Batch 26: a silent sign-in must name the account (login_hint); without one it is not attempted.
  if (o.silent && !o.hint) return false;
  const state = randomState();
  const record: RedirectRecord = { state, next: safeNextPath(next), ts: o.now ?? Date.now(), ...(o.silent ? { silent: true } : {}) };
  try {
    storage.setItem(REDIRECT_STATE_KEY, JSON.stringify(record));
  } catch {
    return false;
  }
  const url = buildAuthUrl({ clientId: o.clientId, redirectUri: redirectUriFor(o.origin ?? window.location.origin), domain: o.domain, state, hint: o.hint, scopes: o.scopes, prompt: o.silent ? "none" : "select_account" });
  (o.assign ?? redirectNav.assign)(url);
  return true;
}

const TOKEN_RE = /^[A-Za-z0-9._~+/-]+=*$/;

/**
 * Read (and immediately scrub) a Google redirect response in the URL fragment.
 * The scrub is the first thing that happens, whatever the outcome.
 */
export function consumeRedirectCallback(o: { hash?: string; location?: Pick<Location, "hash">; history?: Pick<History, "replaceState">; storage?: Storage | null; now?: number } = {}): RedirectResult {
  const loc = o.location ?? (typeof window === "undefined" ? null : window.location);
  const hash = o.hash ?? loc?.hash ?? "";
  if (hash.length < 2) return NONE;
  const p = new URLSearchParams(hash.slice(1));
  if (!p.has("access_token") && !p.has("error") && !p.has("state")) return NONE;

  // 1. Synchronous scrub: the token leaves the address bar and this history entry now.
  try {
    (o.history ?? window.history).replaceState(null, "", REDIRECT_PATH);
  } catch {
    /* no history API (tests): nothing else to scrub */
  }

  // 2. Single-use state record: read and delete before anything is decided.
  const storage = o.storage === undefined ? sessionStore() : o.storage;
  let saved: Partial<RedirectRecord> | null = null;
  try {
    const raw = storage?.getItem(REDIRECT_STATE_KEY) ?? null;
    storage?.removeItem(REDIRECT_STATE_KEY);
    saved = raw ? (JSON.parse(raw) as Partial<RedirectRecord>) : null;
  } catch {
    saved = null;
  }
  const state = p.get("state") ?? "";
  const verify = "Sign-in couldn't be verified (it didn't start in this tab, or it was used already). Please sign in again.";
  if (!saved || typeof saved.state !== "string" || saved.state.length < 32 || !safeEqual(saved.state, state)) return { kind: "error", reason: "state", message: verify };
  const now = o.now ?? Date.now();
  if (typeof saved.ts !== "number" || !Number.isFinite(saved.ts) || now - saved.ts > REDIRECT_TTL_MS || saved.ts - now > 60_000)
    return { kind: "error", reason: "expired", message: "The sign-in request expired. Please sign in again." };

  const error = p.get("error");
  // Batch 26: the silent refresh found no Google session (login_required / interaction_required /
  // consent_required …): not an error for the user, just the normal sign-in screen.
  if (error && saved.silent === true) return { kind: "error", reason: "silent", message: "", next: safeNextPath(saved.next) };
  if (error)
    return {
      kind: "error",
      reason: "denied",
      message: error === "access_denied" ? "Google sign-in was cancelled or denied." : "Google sign-in didn't complete. Please try again.",
    };
  const token = p.get("access_token") ?? "";
  const type = p.get("token_type");
  const scope = p.get("scope") ?? "";
  if (!token || token.length > 4096 || !TOKEN_RE.test(token) || (type !== null && type.toLowerCase() !== "bearer"))
    return { kind: "error", reason: "invalid", message: "Google returned an unexpected response. Please sign in again." };
  if (!scope.split(/\s+/).includes(DRIVE_SCOPE))
    return { kind: "error", reason: "invalid", message: "Kanvas needs permission to see and save the files it creates in your Google Drive. Tick the Drive box when signing in." };
  const seconds = Math.max(60, Math.min(24 * 3600, Number(p.get("expires_in")) || 3600));
  return { kind: "token", session: { accessToken: token, expiresAt: now + seconds * 1000, scope }, next: safeNextPath(saved.next) };
}

let pending: RedirectResult | null = null;

/**
 * Idempotent entry point for /login: scrubs and validates once, then keeps the
 * result in memory until the sign-in screen has handled it.
 */
export function takeRedirectCallback(): RedirectResult {
  if (typeof window === "undefined") return NONE;
  const w = window as unknown as Record<string, unknown>;
  const stashed = typeof w[RETURN_SLOT] === "string" ? (w[RETURN_SLOT] as string) : undefined;
  if (stashed !== undefined) delete w[RETURN_SLOT];
  const r = consumeRedirectCallback(stashed !== undefined ? { hash: stashed } : {});
  if (r.kind !== "none") pending = r;
  return pending ?? r;
}

export function clearRedirectCallback() {
  pending = null;
}
