import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 18 (B18-LAPTOP-OAUTH-FALLBACK-3D-LOGIN-RESPONSIVE): same-tab OAuth 2.0
 * redirect fallback (state nonce, synchronous fragment scrub, OAuth CSRF,
 * identity checks, memory-only token), the CSS-only 3D /login, and the
 * breakpoint-scoped responsive editor (desktop >= 1280 px untouched).
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search) }));

import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { useDrive } from "@/store/drive";
import { DEFAULT_WORKSPACE_DOMAIN, OAUTH_SCOPES } from "@/lib/drive/config";
import { readSession, type GoogleOAuth2 } from "@/lib/drive/auth";
import {
  AUTH_ENDPOINT,
  OAUTH_RETURN_SCRIPT,
  REDIRECT_STATE_KEY,
  REDIRECT_TTL_MS,
  RETURN_SLOT,
  buildAuthUrl,
  clearRedirectCallback,
  consumeRedirectCallback,
  randomState,
  redirectNav,
  safeEqual,
  startRedirectSignIn,
  takeRedirectCallback,
} from "@/lib/drive/redirect";
import * as rt from "@/components/editor/drive/driveRuntime";
import LoginScreen, { FALLBACK_LABEL, MAX_TILT_DEG, OFFLINE_MESSAGE } from "@/components/login/LoginScreen";
import { buildCsp, securityHeaders } from "@/lib/securityHeaders";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
const DOMAIN = "kahanievents.in"; // Batch 20: the only Workspace
const ORIGIN = "https://kanvas.example";

let fake: ReturnType<typeof createFakeDrive>;
let fetchSpy: ReturnType<typeof vi.fn>;
let gisRevoked: string[];
let gisMode: "ok" | "blocked";
let inClick = false;
let gisSync: boolean[];

function installGis() {
  gisRevoked = [];
  gisSync = [];
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return {
        requestAccessToken() {
          gisSync.push(inClick);
          setTimeout(
            () => (gisMode === "blocked" ? cfg.error_callback?.({ type: "popup_failed_to_open", message: "Failed to open popup window" }) : cfg.callback({ access_token: FAKE_TOKEN, expires_in: 3599, scope: cfg.scope })),
            0,
          );
        },
      };
    },
    revoke(t, done) {
      gisRevoked.push(t);
      done?.();
    },
  };
  window.google = { accounts: { oauth2 } };
}
function click(el: Element) {
  inClick = true;
  try {
    (el as HTMLElement).click();
  } finally {
    inClick = false;
  }
}
const flush = async (ms = 60) => {
  for (let i = 0; i < 8; i++) await act(async () => void (await new Promise((r) => setTimeout(r, ms / 8))));
};
let root: Root | null = null;
let host: HTMLDivElement;
function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(LoginScreen)));
}
const buttons = () => [...host.querySelectorAll("button")];
const fallbackBtn = () => buttons().find((b) => b.hasAttribute("data-login-redirect"))!;
const signInBtn = () => buttons().find((b) => /Sign in with Google/.test(b.textContent ?? ""))!;

/** A Google redirect back to /login with this fragment (the record a real start would have stored). */
function arrive(frag: Record<string, string>, record?: { state: string; next: string; ts: number } | null) {
  if (record) sessionStorage.setItem(REDIRECT_STATE_KEY, JSON.stringify(record));
  window.history.replaceState(null, "", `/login#${new URLSearchParams(frag).toString()}`);
}
const STATE = "s".repeat(43);
const tokenFrag = (state = STATE, extra: Record<string, string> = {}) => ({ access_token: FAKE_TOKEN, token_type: "Bearer", expires_in: "3599", scope: OAUTH_SCOPES, state, ...extra });

const assigned: string[] = [];
const realAssign = redirectNav.assign;

beforeEach(async () => {
  fake = createFakeDrive();
  fetchSpy = vi.fn(fake.fetch);
  vi.stubGlobal("fetch", fetchSpy);
  gisMode = "ok";
  installGis();
  window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: DOMAIN };
  rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]);
  await rt.signOut();
  localStorage.clear();
  sessionStorage.clear();
  clearRedirectCallback();
  router.replace.mockClear();
  assigned.length = 0;
  redirectNav.assign = (u: string) => void assigned.push(u);
  window.history.replaceState({}, "", "/");
  fetchSpy.mockClear();
});
afterEach(async () => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  await rt.signOut();
  clearRedirectCallback();
  redirectNav.assign = realAssign;
  vi.unstubAllGlobals();
  delete window.__EASEL_GOOGLE__;
  delete window.google;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
});

// ------------------------------------------------------------------ 1. starting the same-tab sign-in

describe("same-tab OAuth redirect: start", () => {
  it("state nonce: >= 24 random bytes from crypto.getRandomValues, base64url, never repeated", () => {
    const spy = vi.spyOn(crypto, "getRandomValues");
    const a = randomState();
    const b = randomState();
    expect(spy).toHaveBeenCalledTimes(2);
    expect((spy.mock.calls[0][0] as Uint8Array).length).toBeGreaterThanOrEqual(24);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(() => randomState(16)).toThrow();
    spy.mockRestore();
  });

  it("stores ONLY { state, next, ts } (no token) and navigates to Google's exact authorization URL", () => {
    const ok = startRedirectSignIn("/?view=editor", { clientId: FAKE_CLIENT_ID, domain: DEFAULT_WORKSPACE_DOMAIN, origin: ORIGIN, now: 1000 });
    expect(ok).toBe(true);
    const rec = JSON.parse(sessionStorage.getItem(REDIRECT_STATE_KEY)!);
    expect(Object.keys(rec).sort()).toEqual(["next", "state", "ts"]);
    expect(rec).toMatchObject({ next: "/?view=editor", ts: 1000 });
    expect(rec.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(JSON.stringify({ ...sessionStorage })).not.toMatch(/access_token|ya29|fake-access-token/);
    expect(assigned).toHaveLength(1);
    const u = new URL(assigned[0]);
    expect(`${u.origin}${u.pathname}`).toBe(AUTH_ENDPOINT);
    expect(AUTH_ENDPOINT).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(u.searchParams)).toEqual({
      client_id: FAKE_CLIENT_ID,
      redirect_uri: `${ORIGIN}/login`,
      response_type: "token",
      scope: OAUTH_SCOPES,
      include_granted_scopes: "true",
      hd: "kahanievents.in",
      prompt: "select_account",
      state: rec.state,
    });
  });

  it("hostile next values are neutralised before they are stored", () => {
    for (const n of ["//evil.com", "/\\evil.com", "https://evil.com", "javascript:alert(1)"]) {
      sessionStorage.clear();
      startRedirectSignIn(n, { clientId: FAKE_CLIENT_ID, domain: DOMAIN, origin: ORIGIN });
      expect(JSON.parse(sessionStorage.getItem(REDIRECT_STATE_KEY)!).next).toBe("/");
    }
  });

  it("no client id or no sessionStorage: nothing is stored and the tab stays", () => {
    expect(startRedirectSignIn("/", { clientId: null, domain: DOMAIN, origin: ORIGIN })).toBe(false);
    expect(startRedirectSignIn("/", { clientId: FAKE_CLIENT_ID, domain: DOMAIN, origin: ORIGIN, storage: null })).toBe(false);
    expect(sessionStorage.length).toBe(0);
    expect(assigned).toEqual([]);
  });

  it("buildAuthUrl adds login_hint only when given", () => {
    expect(new URL(buildAuthUrl({ clientId: "c", redirectUri: "r", domain: "d", state: "s", hint: "a@d" })).searchParams.get("login_hint")).toBe("a@d");
    expect(new URL(buildAuthUrl({ clientId: "c", redirectUri: "r", domain: "d", state: "s" })).searchParams.has("login_hint")).toBe(false);
  });
});

// ------------------------------------------------------------------ 2. coming back: scrub, CSRF, validation

describe("same-tab OAuth redirect: return (fragment scrubbed first, state enforced)", () => {
  it("scrubs the fragment with history.replaceState BEFORE reading the state record, then accepts a valid response once", () => {
    const order: string[] = [];
    const storage = {
      getItem: (k: string) => (order.push("getItem"), sessionStorage.getItem(k)),
      removeItem: (k: string) => (order.push("removeItem"), sessionStorage.removeItem(k)),
    } as unknown as Storage;
    const history = { replaceState: (_s: unknown, _t: string, u?: string | URL | null) => void order.push(`replaceState:${u}`) };
    sessionStorage.setItem(REDIRECT_STATE_KEY, JSON.stringify({ state: STATE, next: "/?view=editor", ts: 5000 }));
    const hash = `#${new URLSearchParams(tokenFrag()).toString()}`;
    const r = consumeRedirectCallback({ hash, history, storage, now: 6000 });
    expect(order).toEqual(["replaceState:/login", "getItem", "removeItem"]);
    expect(r).toMatchObject({ kind: "token", next: "/?view=editor", session: { accessToken: FAKE_TOKEN, scope: OAUTH_SCOPES } });
    // Single use: the same response replayed is rejected.
    expect(consumeRedirectCallback({ hash, history, storage, now: 6000 })).toMatchObject({ kind: "error", reason: "state" });
  });

  it("the real URL loses #access_token synchronously on the first pass, even when the response is rejected", () => {
    arrive(tokenFrag("x".repeat(43)), { state: STATE, next: "/", ts: Date.now() });
    const r = consumeRedirectCallback();
    expect(window.location.hash).toBe("");
    expect(window.location.href).not.toMatch(/access_token/);
    expect(window.location.pathname).toBe("/login");
    expect(r).toMatchObject({ kind: "error", reason: "state" });
    expect(sessionStorage.getItem(REDIRECT_STATE_KEY)).toBeNull();
  });

  it("OAuth CSRF: missing, mismatched, short, expired or future state records are all rejected", () => {
    const now = 10 * REDIRECT_TTL_MS;
    const cases: [Record<string, unknown> | null, string, string][] = [
      [null, STATE, "state"],
      [{ state: STATE, next: "/", ts: now }, "t".repeat(43), "state"],
      [{ state: STATE, next: "/", ts: now }, "", "state"],
      [{ state: "short", next: "/", ts: now }, "short", "state"],
      [{ state: STATE, next: "/", ts: now - REDIRECT_TTL_MS - 1 }, STATE, "expired"],
      [{ state: STATE, next: "/", ts: now + 5 * 60_000 }, STATE, "expired"],
      [{ state: STATE, next: "/" }, STATE, "expired"],
    ];
    for (const [rec, state, reason] of cases) {
      sessionStorage.clear();
      if (rec) sessionStorage.setItem(REDIRECT_STATE_KEY, JSON.stringify(rec));
      const r = consumeRedirectCallback({ hash: `#${new URLSearchParams(tokenFrag(state))}`, history: { replaceState() {} }, now });
      expect(r, JSON.stringify(rec)).toMatchObject({ kind: "error", reason });
      expect(JSON.stringify(r)).not.toContain(FAKE_TOKEN);
      expect(sessionStorage.getItem(REDIRECT_STATE_KEY)).toBeNull();
    }
    sessionStorage.setItem(REDIRECT_STATE_KEY, "{not json");
    expect(consumeRedirectCallback({ hash: `#${new URLSearchParams(tokenFrag())}`, history: { replaceState() {} } })).toMatchObject({ kind: "error", reason: "state" });
  });

  it("errors, odd tokens, foreign token types and a missing drive.file grant are rejected", () => {
    const now = Date.now();
    const run = (frag: Record<string, string>) => {
      sessionStorage.setItem(REDIRECT_STATE_KEY, JSON.stringify({ state: STATE, next: "/", ts: now }));
      return consumeRedirectCallback({ hash: `#${new URLSearchParams(frag)}`, history: { replaceState() {} }, now });
    };
    expect(run({ error: "access_denied", state: STATE })).toMatchObject({ kind: "error", reason: "denied" });
    expect(run(tokenFrag(STATE, { access_token: "<script>" }))).toMatchObject({ kind: "error", reason: "invalid" });
    expect(run(tokenFrag(STATE, { access_token: "a".repeat(5000) }))).toMatchObject({ kind: "error", reason: "invalid" });
    expect(run(tokenFrag(STATE, { token_type: "mac" }))).toMatchObject({ kind: "error", reason: "invalid" });
    expect(run(tokenFrag(STATE, { scope: "openid email" }))).toMatchObject({ kind: "error", reason: "invalid" });
    expect(run(tokenFrag(STATE, { expires_in: "999999999" }))).toMatchObject({ kind: "token", session: { expiresAt: now + 24 * 3600 * 1000 } });
  });

  it("a tampered stored next is neutralised on return (//evil.com, /\\evil.com → /)", () => {
    for (const next of ["//evil.com", "/\\evil.com", "https://evil.com/x"]) {
      sessionStorage.setItem(REDIRECT_STATE_KEY, JSON.stringify({ state: STATE, next, ts: Date.now() }));
      expect(consumeRedirectCallback({ hash: `#${new URLSearchParams(tokenFrag())}`, history: { replaceState() {} } })).toMatchObject({ kind: "token", next: "/" });
    }
  });

  it("URLs without an OAuth response are left alone", () => {
    const history = { replaceState: vi.fn() };
    expect(consumeRedirectCallback({ hash: "", history })).toEqual({ kind: "none" });
    expect(consumeRedirectCallback({ hash: "#section-2", history })).toEqual({ kind: "none" });
    expect(history.replaceState).not.toHaveBeenCalled();
  });

  it("constant-time compare", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });

  it("the pre-hydration inline script moves the fragment to a non-enumerable memory slot and scrubs the URL (only on /login)", () => {
    window.history.replaceState(null, "", "/view#access_token=abc&state=s");
    new Function(OAUTH_RETURN_SCRIPT)();
    expect(window.location.hash).toBe("#access_token=abc&state=s"); // other pages: untouched
    arrive(tokenFrag(), { state: STATE, next: "/?view=editor", ts: Date.now() });
    new Function(OAUTH_RETURN_SCRIPT)();
    expect(window.location.href).toBe(`${window.location.origin}/login`);
    expect(Object.keys(window)).not.toContain(RETURN_SLOT);
    expect(typeof (window as unknown as Record<string, unknown>)[RETURN_SLOT]).toBe("string");
    const r = takeRedirectCallback();
    expect(RETURN_SLOT in window).toBe(false); // taken once, deleted
    expect(r).toMatchObject({ kind: "token", next: "/?view=editor" });
    expect(JSON.stringify({ ...sessionStorage, ...localStorage })).not.toContain(FAKE_TOKEN);
  });

  it("the root layout inlines that script in <head> (parsed before any app JS or router state)", () => {
    const layout = src("app/layout.tsx");
    expect(layout).toMatch(/<head>[\s\S]*<script id="kv-oauth-return" dangerouslySetInnerHTML=\{\{ __html: OAUTH_RETURN_SCRIPT \}\}/);
    expect(layout).not.toMatch(/next\/script/);
    expect(src("components/login/ClientLogin.tsx")).toMatch(/takeRedirectCallback\(\)/);
  });
});

// ------------------------------------------------------------------ 3. the full flow on /login

describe("/login: popup primary, same-tab fallback, identity checks", () => {
  it("a valid return signs in through connect(), keeps the token in memory only, and router.replace(next)", async () => {
    arrive(tokenFrag(), { state: STATE, next: "/?view=editor", ts: Date.now() });
    mount();
    expect(window.location.hash).toBe(""); // scrubbed on the first render pass
    await flush(200);
    expect(useDrive.getState().status).toBe("signedIn");
    expect(readSession()?.accessToken).toBe(FAKE_TOKEN);
    expect(router.replace).toHaveBeenCalledWith("/?view=editor");
    expect(sessionStorage.getItem(REDIRECT_STATE_KEY)).toBeNull();
    expect(JSON.stringify({ ...sessionStorage, ...localStorage }) + document.cookie + window.name + window.location.href).not.toContain(FAKE_TOKEN);
  });

  it("a forged state is refused before any Google call (no Drive / userinfo request with the token)", async () => {
    arrive(tokenFrag("f".repeat(43)), { state: STATE, next: "/", ts: Date.now() });
    mount();
    await flush(120);
    expect(useDrive.getState().status).not.toBe("signedIn");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(host.querySelector("[role=alert]")?.textContent).toMatch(/couldn't be verified/);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it.each([
    ["email_verified: false", { sub: "1", email: "test.user@kahanievents.in", email_verified: false, hd: DOMAIN }],
    ["another domain", { sub: "1", email: "test.user@evil.com", email_verified: true }],
    ["a different person than the Drive account", { sub: "2", email: "someone.else@kahanievents.in", email_verified: true, hd: DOMAIN }],
  ])("redirect token for %s is refused and revoked at once", async (_name, info) => {
    fake.setUserInfo(info);
    arrive(tokenFrag(), { state: STATE, next: "/?view=editor", ts: Date.now() });
    mount();
    await flush(200);
    expect(useDrive.getState().status).not.toBe("signedIn");
    expect(readSession()).toBeNull();
    expect(gisRevoked).toContain(FAKE_TOKEN);
    expect(router.replace).not.toHaveBeenCalledWith("/?view=editor");
  });

  it("popup_failed_to_open (desktop Chrome blocker): the GIS call stays synchronous, then the same-tab sign-in starts by itself", async () => {
    gisMode = "blocked";
    window.history.replaceState({}, "", "/login?next=%2F%3Fview%3Deditor");
    mount();
    await flush();
    click(signInBtn());
    expect(gisSync).toEqual([true]);
    await flush(120);
    expect(assigned).toHaveLength(1);
    const q = new URL(assigned[0]).searchParams;
    expect(q.get("response_type")).toBe("token");
    expect(q.get("hd")).toBe(DOMAIN);
    expect(JSON.parse(sessionStorage.getItem(REDIRECT_STATE_KEY)!)).toMatchObject({ next: "/?view=editor", state: q.get("state") });
  });

  it("'Pop-up blocked on laptop? Sign in in this tab' starts the redirect; disabled while offline", async () => {
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    mount();
    await flush();
    expect(fallbackBtn().textContent).toBe(FALLBACK_LABEL);
    expect(fallbackBtn().disabled).toBe(true);
    expect(signInBtn().disabled).toBe(true);
    expect(host.querySelector("[data-login-offline]")?.textContent).toContain(OFFLINE_MESSAGE);
    click(fallbackBtn());
    expect(assigned).toEqual([]);
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    await act(async () => void window.dispatchEvent(new Event("online")));
    await flush();
    click(fallbackBtn());
    expect(assigned).toHaveLength(1);
    await flush();
    expect(fallbackBtn().textContent).toMatch(/Opening Google sign-in in this tab/);
  });

  it("the fallback works even when the GIS script cannot load (no popup dependency)", async () => {
    delete window.google;
    mount();
    await flush();
    expect(signInBtn()).toBeUndefined(); // "Loading Google Sign-In…"
    expect(fallbackBtn().disabled).toBe(false);
    click(fallbackBtn());
    expect(assigned).toHaveLength(1);
  });

  it("troubleshooting names the exact redirect URI for Google Cloud Console", async () => {
    window.__EASEL_GOOGLE__ = { clientId: "", domain: DOMAIN };
    mount();
    await flush();
    expect(host.querySelector("[data-login-redirect-uri]")?.textContent).toBe(`${window.location.origin}/login`);
    expect(host.textContent).toMatch(/redirect_uri_mismatch/);
    expect(host.textContent).toMatch(/Authorised redirect URIs/);
  });

  it("the redirect path never touches window.location in LoginScreen (router.replace only) and stores no token", () => {
    const login = src("components/login/LoginScreen.tsx");
    expect(login).not.toMatch(/location\.(href\s*=|assign|replace)/);
    const red = src("lib/drive/redirect.ts");
    expect(red).not.toMatch(/setItem\([^)]*(access_token|accessToken|token\b)/);
    expect(red).toMatch(/setItem\(REDIRECT_STATE_KEY, JSON\.stringify\(record\)\)/);
    expect(red).toMatch(/const record: RedirectRecord = \{ state, next: safeNextPath\(next\), ts: /);
  });
});

// ------------------------------------------------------------------ 4. 3D /login integrity, deps, CSP

describe("3D /login studio: CSS only, accessible, no bypass", () => {
  it("renders the studio scene (decorative), logo, primary GIS button and the same-tab link; no offline way in", async () => {
    mount();
    await flush();
    const stage = host.querySelector("[data-login-stage]")!;
    expect(stage.getAttribute("aria-hidden")).toBe("true");
    for (const c of ["kv-l-artboard", "kv-l-palette", "kv-l-type", "kv-l-sync", "kv-l-cursor"]) expect(stage.querySelector(`.${c}`), c).toBeTruthy();
    expect(stage.querySelectorAll("button, a, input")).toHaveLength(0);
    expect(host.querySelectorAll("img[data-login-logo]")).toHaveLength(1);
    expect(host.querySelector("img[data-login-logo]")?.getAttribute("src")).toBe("/brand/kanvas-logo.png");
    expect(buttons()[0]).toBe(signInBtn());
    expect(host.textContent).toContain("Kahani Events Creative Studio");
    expect(host.textContent).toContain("Memory-only session · Drive files private to your Workspace");
    expect(host.textContent).not.toMatch(/Continue offline|guest/i);
    expect(MAX_TILT_DEG).toBe(8);
  });

  it("pointer tilt is rAF-throttled and off for reduced motion / coarse pointers; CSS honours prefers-reduced-motion", () => {
    const login = src("components/login/LoginScreen.tsx");
    const scene = login.slice(login.indexOf("function StudioScene"));
    expect(scene).toMatch(/requestAnimationFrame\(apply\)/);
    expect(scene).toMatch(/prefers-reduced-motion: reduce/);
    expect(scene).toMatch(/pointer: coarse/);
    expect(scene).not.toMatch(/useState|setState/); // no React render per pointer move
    const css = src("app/globals.css");
    const rm = css.slice(css.indexOf("@media (prefers-reduced-motion: reduce)"));
    expect(rm).toMatch(/\.kv-float[\s\S]*animation: none/);
    expect(css).toMatch(/\.kv-scene \{[^}]*transform-style: preserve-3d/);
    expect(css).toMatch(/\.kv-fit \{[^}]*perspective: 1200px/);
    const z = [...css.matchAll(/\.kv-l-\w+ \{[^}]*translateZ\((\d+)px\)/g)].map((m) => Number(m[1]));
    expect(z.length).toBe(5);
    expect(Math.min(...z)).toBe(20);
    expect(Math.max(...z)).toBe(75);
    // Keyframes animate transform only (GPU-composited, no layout).
    for (const k of css.matchAll(/@keyframes kv-[\w-]+ \{([\s\S]*?)\n\}/g)) expect(k[1]).not.toMatch(/\b(width|height|top|left|margin|padding)\s*:/);
  });

  it("zero heavy 3D / animation packages", () => {
    const pkg = JSON.parse(src("package.json"));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /^(three|@react-three\/|@splinetool\/|gsap|lottie-web|framer-motion|motion)$|^@react-three|^@splinetool/.test(d))).toEqual([]);
  });

  it("CSP and framing defenses unchanged (no unsafe-eval, no *, frame-ancestors 'none', XFO DENY, COOP allow-popups)", () => {
    const csp = buildCsp(false);
    expect(csp).not.toMatch(/'unsafe-eval'/);
    expect(csp).not.toMatch(/(^|\s)\*(\s|;|$)/);
    expect(csp).toMatch(/frame-ancestors 'none'/);
    const h = Object.fromEntries(securityHeaders(false, { hsts: true }).map((x) => [x.key.toLowerCase(), x.value]));
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
    expect(h["strict-transport-security"]).toBeTruthy();
  });
});

// ------------------------------------------------------------------ 5. responsive editor: additive, desktop untouched

describe("responsive editor: breakpoint-scoped, desktop >= 1280 px untouched", () => {
  const css = src("app/globals.css");
  const widths: number[] = [];
  /** The stylesheet with every max-width media block removed (their widths go to `widths`). */
  const outsideSmallMedia = (() => {
    let out = "";
    let i = 0;
    const re = /@media \(max-width: (\d+(?:\.\d+)?)px\) \{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css))) {
      widths.push(Number(m[1]));
      out += css.slice(i, m.index);
      let depth = 1;
      let j = m.index + m[0].length;
      while (depth && j < css.length) {
        if (css[j] === "{") depth++;
        else if (css[j] === "}") depth--;
        j++;
      }
      i = j;
      re.lastIndex = j;
    }
    return out + css.slice(i);
  })();

  it("every editor layout rule lives inside a max-width media query below 1280 px", () => {
    expect(widths.length).toBeGreaterThanOrEqual(4);
    for (const w of widths) expect(w).toBeLessThan(1280);
    expect(outsideSmallMedia).not.toMatch(/\[data-kv-|#rail-panel|\.kv-label|\[role="dialog"\]/);
    expect(css).toMatch(/@media \(max-width: 1279\.98px\)/);
    expect(css).toMatch(/@media \(max-width: 1023\.98px\)/);
    expect(css).toMatch(/@media \(max-width: 767\.98px\)/);
  });

  it("mobile: bottom dock with safe-area padding and a slide-up sheet; modals clamp to the viewport", () => {
    const mobile = css.slice(css.indexOf("@media (max-width: 767.98px)"));
    expect(mobile).toMatch(/\[data-kv-rail\] \{[^}]*position: fixed;[^}]*bottom: 0;[^}]*padding-bottom: env\(safe-area-inset-bottom\)/);
    expect(mobile).toMatch(/#rail-panel \{[^}]*position: fixed;[^}]*height: 60dvh/);
    expect(mobile).toMatch(/\[role="dialog"\]:not\(\.fixed\) \{[^}]*max-width: calc\(100vw - 24px\)/);
    expect(mobile).toMatch(/max-height: 85dvh/);
    expect(src("app/layout.tsx")).toMatch(/viewportFit: "cover"/);
  });

  it("hooks are data attributes only; accessible names are unchanged", () => {
    expect(src("components/editor/TopBar.tsx")).toMatch(/data-kv-topbar=""/);
    expect(src("components/editor/TopBar.tsx")).toMatch(/aria-label="Present"[\s\S]{0,400}<span className="kv-label">Present<\/span>/);
    expect(src("components/editor/SharePopover.tsx")).toMatch(/aria-label="Share"[\s\S]{0,400}<span className="kv-label">Share<\/span>/);
    expect(src("components/editor/LeftRail.tsx")).toMatch(/data-kv-rail=""/);
    expect(src("components/editor/Editor.tsx")).toMatch(/data-kv-editor=""/);
  });

  it("tap-outside closes the floating panel only below 1024 px; the stage re-fits on resize only below 1280 px", () => {
    const rail = src("components/editor/LeftRail.tsx");
    expect(rail).toMatch(/if \(window\.innerWidth >= 1024\) return;/);
    expect(rail).toMatch(/if \(window\.innerWidth < 768\) useEditor\.getState\(\)\.setDrawerOpen\(false\);/);
    const stage = src("components/editor/Stage.tsx");
    expect(stage).toMatch(/if \(window\.innerWidth >= 1280\) return;[\s\S]{0,120}requestAnimationFrame\(\(\) => fit\(\)\)/);
  });
});
