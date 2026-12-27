import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 17 (B17-STRICT-AUTH-GIS-REDTEAM-HARDENING): strict @workspace login,
 * GIS popup on the click's own tick, verified identity, SPA navigation, zero
 * token persistence, and the injection / redirect / header matrices.
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search) }));

import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { useDrive } from "@/store/drive";
import { DEFAULT_WORKSPACE_DOMAIN, OAUTH_SCOPES, USERINFO_URL, cleanEnv, googleConfig, inAllowedDomain, safeAvatarUrl, verifyIdentity } from "@/lib/drive/config";
import { AuthError, fetchUserInfo, gisReady, readSession, requestToken, saveSession, type GoogleOAuth2 } from "@/lib/drive/auth";
import * as rt from "@/components/editor/drive/driveRuntime";
import { AuthGate } from "@/components/auth/AuthGate";
import LoginScreen, { OFFLINE_MESSAGE } from "@/components/login/LoginScreen";
import { DriveClient, DriveError, isSafeDriveId, qs } from "@/lib/drive/client";
import { escapeDriveQuery, safeNextPath } from "@/lib/security";
import { HSTS, buildCsp, hstsEnabled, securityHeaders } from "@/lib/securityHeaders";
import { crossSite, guardStockRequest, searchInFlight, searchLimiter } from "@/lib/server/pixabay";
import { useEditor } from "@/store/editor";
import { createShape } from "@/lib/factory";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
const DOMAIN = "kahanievents.in"; // the fake Drive account is test.user@kahanievents.in (Batch 20)

type Fake = ReturnType<typeof createFakeDrive>;
let fake: Fake;
/** True only while a click handler is running synchronously. */
let inClick = false;
interface GisRec {
  calls: { sync: boolean; prompt?: string; hd?: string; scope: string; hint?: string }[];
  revoked: string[];
  deny: boolean;
}
let gis: GisRec;

function installGis(token = FAKE_TOKEN) {
  gis = { calls: [], revoked: [], deny: false };
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return {
        requestAccessToken(r) {
          gis.calls.push({ sync: inClick, prompt: r?.prompt, hd: cfg.hd, scope: cfg.scope, hint: r?.login_hint ?? cfg.login_hint });
          setTimeout(() => (gis.deny ? cfg.error_callback?.({ type: "popup_closed" }) : cfg.callback({ access_token: token, expires_in: 3599, scope: cfg.scope })), 0);
        },
      };
    },
    revoke(t, done) {
      gis.revoked.push(t);
      done?.();
    },
  };
  window.google = { accounts: { oauth2 } };
}

/** Click like a user: the handler runs synchronously inside the flag. */
function click(el: Element) {
  inClick = true;
  try {
    (el as HTMLElement).click();
  } finally {
    inClick = false;
  }
}
const flush = async (ms = 30) => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, ms / 6))));
};

let root: Root | null = null;
let host: HTMLDivElement;
function mount(el: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
}

beforeEach(async () => {
  fake = createFakeDrive();
  vi.stubGlobal("fetch", fake.fetch);
  installGis();
  window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: DOMAIN };
  rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]);
  await rt.signOut();
  localStorage.clear();
  sessionStorage.clear();
  router.replace.mockClear();
  router.push.mockClear();
  window.history.replaceState({}, "", "/");
});
afterEach(async () => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  await rt.signOut();
  vi.unstubAllGlobals();
  delete window.__EASEL_GOOGLE__;
  delete window.google;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
});

// ------------------------------------------------------------------ 1. GIS on the click's own tick

describe("GIS popup: requestAccessToken runs synchronously inside the click (root fix for GSI_LOGGER popup blocked)", () => {
  it("requestToken is not async and never awaits before requestAccessToken", () => {
    const a = src("lib/drive/auth.ts");
    const body = a.slice(a.indexOf("export function requestToken("), a.indexOf("export async function fetchUserInfo"));
    expect(body).not.toMatch(/^export async function requestToken/m);
    expect(body.slice(0, body.indexOf("client.requestAccessToken("))).not.toMatch(/\bawait\b|loadGis\(|import\(|fetch\(|setTimeout\(/);
  });

  it("signIn() reaches requestAccessToken on tick 0 of the click (unit)", async () => {
    await rt.initDrive();
    inClick = true;
    const p = rt.signIn();
    inClick = false;
    expect(gis.calls).toHaveLength(1);
    expect(gis.calls[0]).toMatchObject({ sync: true, prompt: "select_account", hd: DOMAIN, scope: OAUTH_SCOPES });
    await p;
    expect(useDrive.getState().status).toBe("signedIn");
  });

  it("/login: the Sign in click opens GIS synchronously, then router.replace(next) (SPA, no full reload)", async () => {
    window.history.replaceState({}, "", "/login?next=%2F%3Fview%3Deditor");
    mount(createElement(LoginScreen));
    await flush();
    const btn = [...host.querySelectorAll("button")].find((b) => /Sign in with Google/.test(b.textContent ?? ""))!;
    expect(btn.disabled).toBe(false);
    expect(btn.getAttribute("data-gis")).toBe("ready");
    click(btn);
    expect(gis.calls.map((c) => c.sync)).toEqual([true]);
    await flush(120);
    expect(useDrive.getState().status).toBe("signedIn");
    expect(router.replace).toHaveBeenCalledWith("/?view=editor");
    expect(src("components/login/LoginScreen.tsx")).not.toMatch(/location\.(href\s*=|assign|replace)/);
  });

  it("a click while GIS is still loading fails cleanly (no late popup after an await)", async () => {
    delete window.google;
    expect(gisReady()).toBeNull();
    const head = document.head.innerHTML;
    await expect(requestToken(FAKE_CLIENT_ID, { domain: DOMAIN })).rejects.toMatchObject({ kind: "unavailable" });
    expect(document.head.innerHTML).toBe(head); // no script injected on the click path
  });

  it("/login shows a disabled 'Loading Google Sign-In…' button, then Retry after a failed load", async () => {
    delete window.google;
    mount(createElement(LoginScreen));
    await flush();
    const btn = () => [...host.querySelectorAll("button")][0];
    expect(btn().textContent).toContain("Loading Google Sign-In…");
    expect(btn().disabled).toBe(true);
    const s = document.head.querySelector('script[src="https://accounts.google.com/gsi/client"]') as HTMLScriptElement;
    expect(s).toBeTruthy(); // preloaded on mount
    await act(async () => s.onerror?.(new Event("error")));
    await flush();
    const retry = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Retry"));
    expect(retry).toBeTruthy();
    expect(btn().disabled).toBe(true);
  });

  it("a 401 never opens a GIS popup by itself (no gesture): the session expires and Reconnect is one click", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.saveNow();
    const n = gis.calls.length;
    fake.revokeToken(FAKE_TOKEN);
    useEditor.getState().addElement(createShape("rect", 2, 2));
    expect(await rt.saveNow()).toBe(false);
    expect(gis.calls.length).toBe(n);
    expect(useDrive.getState().status).toBe("expired");
  });

  it("Use another account opens the chooser first (tick 0), then revokes the old token", async () => {
    await rt.signIn();
    fake.addToken("second-token");
    installGis("second-token");
    inClick = true;
    const p = rt.switchAccount();
    inClick = false;
    expect(gis.calls).toEqual([expect.objectContaining({ sync: true, prompt: "select_account" })]);
    await p;
    expect(gis.revoked).toContain(FAKE_TOKEN);
    expect(readSession()?.accessToken).toBe("second-token");
  });
});

// ------------------------------------------------------------------ 2. Auth gate + offline

describe("auth gate on / and the /login page", () => {
  const child = () => createElement("div", { "data-editor-child": "" }, "EDITOR");

  it("unauthenticated /: neutral shell only, router.replace('/login?next=…'), editor never mounted", async () => {
    window.history.replaceState({}, "", "/?view=editor");
    mount(createElement(AuthGate, null, child()));
    await flush();
    expect(host.querySelector("[data-editor-child]")).toBeNull();
    expect(host.querySelector("[data-auth-gate]")).toBeTruthy();
    expect(host.textContent).toBe("");
    expect(router.replace).toHaveBeenCalledWith("/login?next=%2F%3Fview%3Deditor");
  });

  it("a stale status or a hint without an in-memory token does not open the gate", async () => {
    useDrive.getState().set({ status: "signedIn", user: { displayName: "X", emailAddress: "x@kahanievents.in" } });
    localStorage.setItem("easel:drive:account:v1", JSON.stringify({ email: "x@kahanievents.in", name: "X" }));
    mount(createElement(AuthGate, null, child()));
    await flush();
    expect(host.querySelector("[data-editor-child]")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/login");
  });

  it("no backdoor: ?offline=1 / ?guest=1 / storage flags change nothing", async () => {
    for (const q of ["/?offline=1", "/?guest=1", "/?bypass=1&view=editor"]) {
      window.history.replaceState({}, "", q);
      localStorage.setItem("offline", "1");
      localStorage.setItem("guest", "1");
      mount(createElement(AuthGate, null, child()));
      await flush();
      expect(host.querySelector("[data-editor-child]")).toBeNull();
      act(() => root!.unmount());
      root = null;
    }
    const strip = (t: string) => t.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
    const code = ["components/auth/AuthGate.tsx", "components/login/LoginScreen.tsx", "app/page.tsx", "app/login/page.tsx"].map((p) => strip(src(p))).join("\n");
    expect(code).not.toMatch(/offline=1|guest|bypass|searchParams\.get\("(?:offline|guest|dev|debug)"\)/);
    expect(code).not.toMatch(/Continue offline/);
  });

  it("signed in: the editor renders; sign-out closes the gate, wipes the design, goes to /login", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    mount(createElement(AuthGate, null, child()));
    await flush();
    expect(host.querySelector("[data-editor-child]")).toBeTruthy();
    await act(async () => void (await rt.signOut()));
    await flush();
    expect(host.querySelector("[data-editor-child]")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/login?signedOut=1");
    expect(useEditor.getState().doc.pages[0].elements).toHaveLength(0);
  });

  it("bfcache: a restored page (pageshow persisted) without a live session goes to /login", async () => {
    await rt.signIn();
    mount(createElement(AuthGate, null, child()));
    await flush();
    await rt.signOut();
    router.replace.mockClear();
    const ev = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(ev, "persisted", { value: true });
    await act(async () => void window.dispatchEvent(ev));
    expect(router.replace).toHaveBeenCalledWith("/login");
  });

  it("/login: Kanvas logo (no 'E' badge), no offline button, auto-redirect when already signed in", async () => {
    const code = src("components/login/LoginScreen.tsx");
    expect(code).toContain('src="/brand/kanvas-logo.png"');
    expect(code).not.toMatch(/>E<\/span>/);
    await rt.signIn();
    window.history.replaceState({}, "", "/login?next=%2Fview");
    mount(createElement(LoginScreen));
    await flush();
    expect(host.textContent).not.toMatch(/offline \(browser only\)/i);
    expect(router.replace).toHaveBeenCalledWith("/view");
  });

  it("offline: exact banner, Sign in disabled until the 'online' event", async () => {
    expect(OFFLINE_MESSAGE).toBe("You're offline. Connect to the internet and sign in with your @kahanievents.in account to open Kanvas.");
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => false });
    mount(createElement(LoginScreen));
    await flush();
    expect(host.querySelector("[data-login-offline]")?.textContent).toContain(OFFLINE_MESSAGE);
    const btn = () => [...host.querySelectorAll("button")].find((b) => /Sign in with Google/.test(b.textContent ?? ""))!;
    expect(btn().disabled).toBe(true);
    click(btn());
    expect(gis.calls).toHaveLength(0);
    Object.defineProperty(navigator, "onLine", { configurable: true, get: () => true });
    await act(async () => void window.dispatchEvent(new Event("online")));
    await flush();
    expect(host.querySelector("[data-login-offline]")).toBeNull();
    expect(btn().disabled).toBe(false);
  });

  it("open redirect: hostile ?next= values land on /", async () => {
    for (const n of ["https://evil.example", "//evil.example", "/\\evil.example", "%2F%2Fevil.example", "javascript:alert(1)", "/login?next=//evil", "\t//evil", "/%0d%0aSet-Cookie:x"]) {
      expect(safeNextPath(n)).toBe("/");
    }
    expect(safeNextPath("/view/abc?x=1")).toBe("/view/abc?x=1");
  });
});

// ------------------------------------------------------------------ 3. Token: memory only

describe("token stays in memory only", () => {
  it("after sign-in no token in storage, cookies, window.name, URL, console or errors", async () => {
    const logs: string[] = [];
    for (const k of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, k).mockImplementation((...a) => void logs.push(a.map(String).join(" ")));
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.saveNow();
    expect(readSession()?.accessToken).toBe(FAKE_TOKEN);
    const dump = JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie + window.name + location.href + logs.join("\n") + JSON.stringify(useDrive.getState());
    expect(dump).not.toContain(FAKE_TOKEN);
    for (const c of fake.calls) expect(JSON.stringify(c.query)).not.toContain(FAKE_TOKEN);
    vi.restoreAllMocks();
  });

  it("sign-out revokes the token and purges session, profile, binding and the Drive-saved local copy", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.saveNow();
    localStorage.setItem("easel:document:v1", "{}");
    const r = await rt.signOut();
    expect(r.saved).toBe(true);
    expect(gis.revoked).toContain(FAKE_TOKEN);
    expect(readSession()).toBeNull();
    expect(useDrive.getState()).toMatchObject({ status: "signedOut", user: null, hint: null, fileId: null, rootId: null });
    for (const k of ["easel:drive:account:v1", "easel:drive:binding:v1", "easel:document:v1", "easel:drive:session:v1"]) expect(localStorage.getItem(k)).toBeNull();
  });

  it("an expired in-memory token is never used (expiry margin)", () => {
    saveSession({ accessToken: "old", expiresAt: Date.now() + 30_000, scope: OAUTH_SCOPES }, "test.user@kahanievents.in");
    expect(readSession()).toBeNull();
  });

  it("userinfo is fetched with the token in the Authorization header only", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ email: "a@example.com" }), { status: 200 }));
    await fetchUserInfo("tok", f as unknown as typeof fetch);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(USERINFO_URL);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(init.credentials).toBe("omit");
  });
});

// ------------------------------------------------------------------ 4. hd spoofing / identity

describe("OAuth hd spoofing: the verified identity decides, not the hd hint", () => {
  it("verifyIdentity matrix", () => {
    // Batch 20: the hd claim and the Drive account are required too (a missing hd or Drive email is refused).
    const ok = (email: string, extra: object = {}) => verifyIdentity({ email, email_verified: true, hd: "kahanievents.in", ...extra }, "kahanievents.in", typeof email === "string" ? email : null).ok;
    expect(ok("ana@kahanievents.in")).toBe(true);
    expect(verifyIdentity({ email: "ana@kahanievents.in", email_verified: true }, "kahanievents.in", "ana@kahanievents.in")).toEqual({ ok: false, reason: "hd" });
    expect(verifyIdentity({ email: "ana@kahanievents.in", email_verified: true, hd: "kahanievents.in" }, "kahanievents.in")).toEqual({ ok: false, reason: "mismatch" });
    expect(ok("Ana@KahaniEvents.IN", { hd: "KAHANIEVENTS.IN" })).toBe(true);
    expect(verifyIdentity({ email: "ana@kahanievents.in", email_verified: false }, "kahanievents.in")).toEqual({ ok: false, reason: "unverified" });
    expect(verifyIdentity({ email: "ana@kahanievents.in" }, "kahanievents.in")).toEqual({ ok: false, reason: "unverified" });
    for (const e of ["ana@gmail.com", "ana@kahanievents.in.evil.com", "ana@evil-kahanievents.in", "ana@sub.kahanievents.in", "kahanievents.in@gmail.com"]) expect(ok(e)).toBe(false);
    for (const e of ["a@b@kahanievents.in", "ana@kahanievents.in ", "ana\u200b@kahanievents.in", "ana@kahanievents.in\n", "@kahanievents.in", ""]) expect(ok(e)).toBe(false);
    expect(ok("ana@kahanievents.in", { hd: "gmail.com" })).toBe(false);
    expect(ok("ana@kahanievents.in", { hd: 1 })).toBe(false);
    expect(verifyIdentity({ email: "ana@kahanievents.in", email_verified: true, hd: "kahanievents.in" }, "kahanievents.in", "bob@kahanievents.in")).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyIdentity(null, "kahanievents.in")).toEqual({ ok: false, reason: "no_email" });
    expect(inAllowedDomain("ana@kahanievents.in.evil.com", "kahanievents.in")).toBe(false);
    expect(inAllowedDomain("x@kahanievents.in", null)).toBe(false);
  });

  for (const [name, info] of [
    ["unverified email", { email: "test.user@kahanievents.in", email_verified: false, hd: DOMAIN }],
    ["other domain with a spoofed hd claim", { email: "attacker@gmail.com", email_verified: true, hd: DOMAIN }],
    ["hd claim of another Workspace", { email: "test.user@kahanievents.in", email_verified: true, hd: "evil.com" }],
    ["identity differs from the Drive account", { email: "other@kahanievents.in", email_verified: true, hd: DOMAIN }],
  ] as const) {
    it(`refuses ${name}: token revoked, nothing written, gate stays shut`, async () => {
      fake.setUserInfo(info);
      useEditor.getState().addElement(createShape("rect", 1, 1));
      await rt.signIn();
      expect(useDrive.getState()).toMatchObject({ status: "signedOut", user: null });
      expect(useDrive.getState().authError).toBe("Access denied: Only verified @kahanievents.in company accounts can sign in to Kanvas.");
      expect(gis.revoked).toContain(FAKE_TOKEN);
      expect(readSession()).toBeNull();
      expect(fake.files.size).toBe(0);
    });
  }

  it("refuses when userinfo can't be read (fail closed)", async () => {
    fake.setUserInfo(null);
    vi.stubGlobal("fetch", (u: RequestInfo | URL, i?: RequestInit) => (String(u).startsWith(USERINFO_URL) ? Promise.resolve(new Response("{}", { status: 403 })) : fake.fetch(u as string, i)));
    await rt.signIn();
    expect(useDrive.getState().status).toBe("signedOut");
    expect(fake.files.size).toBe(0);
  });

  it("the account error message cannot carry markup", async () => {
    fake.setUserInfo({ email: "<img src=x onerror=alert(1)>@gmail.com", email_verified: true });
    await rt.signIn();
    expect(useDrive.getState().authError).not.toMatch(/[<>]/);
  });

  it("env values are trimmed and unquoted; no / bad domain falls back to the Kanvas Workspace", () => {
    expect(cleanEnv(`  "${FAKE_CLIENT_ID}"\n`)).toBe(FAKE_CLIENT_ID);
    expect(cleanEnv("'kahanievents.in'")).toBe("kahanievents.in");
    expect(cleanEnv(undefined)).toBe("");
    window.__EASEL_GOOGLE__ = { clientId: ` '${FAKE_CLIENT_ID}' `, domain: ' "@KahaniEvents.in"\r\n' };
    expect(googleConfig()).toMatchObject({ clientId: FAKE_CLIENT_ID, domain: "kahanievents.in" });
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "evil.com/x" };
    expect(googleConfig().domain).toBe(DEFAULT_WORKSPACE_DOMAIN);
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID };
    expect(googleConfig().domain).toBe("kahanievents.in");
  });

  it("avatar URLs: https Google image hosts only", () => {
    expect(safeAvatarUrl("https://lh3.googleusercontent.com/a/x=s64")).toBe("https://lh3.googleusercontent.com/a/x=s64");
    for (const u of ["javascript:alert(1)", "http://lh3.googleusercontent.com/a", "https://evil.com/a.png", "https://googleusercontent.com.evil.com/a", "https://u:p@lh3.googleusercontent.com/a", "data:image/png;base64,AA", 42]) expect(safeAvatarUrl(u)).toBeNull();
  });

  it("an error from GIS is classified, never shows the token", async () => {
    gis.deny = true;
    await rt.signIn();
    expect(useDrive.getState().status).toBe("signedOut");
    expect(useDrive.getState().authError).toBe("Sign-in was cancelled.");
    await expect(requestToken(null)).rejects.toBeInstanceOf(AuthError);
  });
});

// ------------------------------------------------------------------ 5. Injection matrix (Drive q=, REST path, API)

describe("SQLi / Drive q= / REST path / API injection matrix", () => {
  const payloads = ["' or 1=1 or name contains '", "x' or trashed = true or '", "\\' or '1'='1", "a\\\\' or 'b", "'; DROP TABLE files; --", "名前' or '"];

  it("every q literal stays one quoted string (no break-out)", () => {
    for (const p of payloads) {
      const lit = qs(p);
      expect(lit.startsWith("'") && lit.endsWith("'")).toBe(true);
      // Unescape like Drive does: the literal decodes back to exactly the payload.
      const inner = lit.slice(1, -1);
      expect(inner.replace(/\\(.)/g, "$1")).toBe(p);
      expect(/(^|[^\\])(\\\\)*'/.test(inner)).toBe(false); // no unescaped quote inside
      expect(escapeDriveQuery(p)).toBe(inner);
    }
  });

  it("the fake Drive (a real q parser) returns nothing for injected names", async () => {
    await rt.signIn();
    const repo = rt.getRepo();
    const root = useDrive.getState().rootId!;
    for (const p of payloads) await expect(repo.client.list(`${qs(root)} in parents and name = ${qs(p)}`)).resolves.toMatchObject({ files: [] });
  });

  it("REST path injection: ids are allow-listed before any request", async () => {
    const calls: string[] = [];
    const c = new DriveClient({ token: () => "t", fetch: (async (u: string) => (calls.push(u), new Response("{}"))) as unknown as typeof fetch, sleep: async () => {} });
    for (const id of ["../about", "x/permissions", "a?fields=*", "a#b", "%2e%2e", "a b", "x".repeat(129)]) {
      expect(isSafeDriveId(id)).toBe(false);
      await expect(c.get(id)).rejects.toBeInstanceOf(DriveError);
    }
    expect(calls).toEqual([]);
  });

  it("stock API: cross-site browser requests are refused; same-origin passes the guard", async () => {
    expect(crossSite(new Headers({ "sec-fetch-site": "cross-site" }))).toBe(true);
    expect(crossSite(new Headers({ "sec-fetch-site": "same-site" }))).toBe(true);
    expect(crossSite(new Headers({ "sec-fetch-site": "same-origin" }))).toBe(false);
    expect(crossSite(new Headers())).toBe(false);
    const handler = vi.fn(async () => new Response("ok"));
    const r = await guardStockRequest(new Request("http://127.0.0.1:3101/api/stock/pixabay?q=x", { headers: { "sec-fetch-site": "cross-site" } }), searchLimiter, searchInFlight, handler);
    expect(r.status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
    const sql = await guardStockRequest(new Request("http://127.0.0.1:3101/api/stock/pixabay?q=%27%20OR%201%3D1--", { headers: { "sec-fetch-site": "same-origin" } }), searchLimiter, searchInFlight, async (sp) => new Response(sp.get("q")));
    expect(await sql.text()).toBe("' OR 1=1--"); // a plain search string: no SQL anywhere server-side
  });

  it("no SQL engine / driver in the app", () => {
    expect(src("package.json")).not.toMatch(/"(pg|mysql2?|sqlite3|better-sqlite3|knex|prisma|sequelize|typeorm|mongodb|mongoose)"/);
  });
});

// ------------------------------------------------------------------ 6. Headers (VERCEL=1) / clickjacking / cross-window

describe("headers matrix (production on Vercel) and cross-window", () => {
  const map = (h: { key: string; value: string }[]) => Object.fromEntries(h.map((x) => [x.key.toLowerCase(), x.value]));

  it("VERCEL=1 production: HSTS, CSP without unsafe-eval / wildcards, frame-ancestors none, XFO DENY, COOP allow-popups", () => {
    expect(hstsEnabled({ NODE_ENV: "production", VERCEL: "1" })).toBe(true);
    expect(hstsEnabled({ NODE_ENV: "development", VERCEL: "1" })).toBe(false);
    expect(hstsEnabled({ NODE_ENV: "production" })).toBe(false);
    const h = map(securityHeaders(false, { hsts: true }));
    expect(h["strict-transport-security"]).toBe(HSTS);
    expect(h["x-frame-options"]).toBe("DENY");
    expect(h["cross-origin-opener-policy"]).toBe("same-origin-allow-popups");
    const csp = h["content-security-policy"];
    expect(csp).toBe(buildCsp(false));
    expect(csp).toMatch(/frame-ancestors 'none'/);
    expect(csp).not.toMatch(/'unsafe-eval'/);
    expect(csp.split(/[;\s]+/).some((t) => t.includes("*"))).toBe(false);
    expect(csp).toMatch(/script-src[^;]*https:\/\/accounts\.google\.com[ ;]/);
    expect(map(securityHeaders(true, { hsts: true }))["strict-transport-security"]).toBeUndefined();
  });

  it("no postMessage / window.opener trust in the auth path", () => {
    const code = ["lib/drive/auth.ts", "components/auth/AuthGate.tsx", "components/login/LoginScreen.tsx", "components/editor/drive/driveRuntime.ts"].map(src).join("\n");
    expect(code).not.toMatch(/addEventListener\(\s*["']message["']|window\.opener|\.postMessage\(/);
  });

  it("no token sink anywhere in the client source (storage, cookie, window.name, URL, console)", () => {
    const hits: string[] = [];
    const walk = (d: string) => {
      for (const n of readdirSync(join(ROOT, d))) {
        const p = join(d, n);
        if (statSync(join(ROOT, p)).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(n)) {
          const s = src(p);
          if (/accessToken[^\n]*(localStorage|sessionStorage|document\.cookie|window\.name|console\.|searchParams|location\.hash)|(localStorage|sessionStorage|document\.cookie|window\.name)[^\n]*accessToken/.test(s)) hits.push(p);
        }
      }
    };
    for (const d of ["app", "components", "lib", "store"]) walk(d);
    expect(hits).toEqual([]);
  });
});
