import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 26 (B26-REFRESH-SESSION-SHARED-EDIT-NATIVE-DRIVE-404):
 * 1. a shared "Can edit" design opens in one click (drive at sign-in; a legacy session
 *    without it goes same-tab to Google and back to /?file=<id>), Batch 21 roles intact;
 * 2. F5 keeps the session: an HttpOnly AES-256-GCM `kanvas_session` cookie minted by
 *    POST /api/auth/session after Google's own userinfo check (@kahanievents.in only);
 *    the token is never in JS-readable storage; sign-out destroys it;
 * 3. the editable JSON lives in `<folder>/.easel/`, the real .pptx / .pdf / .png in the
 *    folder itself, uploaded as bytes (magic-checked by fake-drive), status never silent;
 * 4. a branded 404 that goes to Kanvas Home after 3 s unless "Stay here".
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search), usePathname: () => window.location.pathname }));

import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN, NATIVE_MAGIC } from "../scripts/fake-drive.mjs";
import { useDrive } from "@/store/drive";
import { useEditor } from "@/store/editor";
import { useApp } from "@/store/app";
import { DESIGN_MIME, DRIVE_FULL_SCOPE, DRIVE_SCOPE, OAUTH_SCOPES, SOURCE_FOLDER_NAME, SYSTEM_FOLDER_NAME, WORKSPACE_DOMAIN } from "@/lib/drive/config";
import type { GoogleOAuth2 } from "@/lib/drive/auth";
import { clearSession, readSession } from "@/lib/drive/session";
import { redirectNav } from "@/lib/drive/redirect";
import { DriveClient } from "@/lib/drive/client";
import { visibleFolderOf } from "@/lib/drive/repo";
import { DESIGN_TYPES, PNG_MIME, PDF_MIME, PPTX_MIME, classifyDesignType, hasNativeMagic, nativeFileFor, nativeFileName } from "@/lib/designType";
import { SESSION_HINT_KEY, readSessionHint, saveSessionHint } from "@/lib/drive/persist";
import { SESSION_COOKIE, clearedCookie, handleAuthSession, openSession, readCookie, sealSession, sessionKey, type PersistedSession } from "@/lib/server/authSession";
import { RateLimiter } from "@/lib/security";
import * as rt from "@/components/editor/drive/driveRuntime";
import { openSharedDesign } from "@/components/home/homeActions";
import { syncFileUrl } from "@/components/editor/Editor";
import { SaveStatus } from "@/components/editor/drive/DriveUI";
import { NotFoundRedirect, NOT_FOUND_REDIRECT_SECONDS } from "@/components/NotFoundRedirect";
import NotFound from "@/app/not-found";
import { createDocument, createShape } from "@/lib/factory";
import { serializeDocument } from "@/lib/io";
import type { EditorDocument } from "@/lib/schema";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
const MIS = { displayName: "MIS Executive", emailAddress: "mis.executive@kahanievents.in" };
const OWNER = "yogesh.mulani@kahanievents.in";
const ORIGIN = "http://127.0.0.1:3101";
const NOW = Date.UTC(2026, 11, 28, 10, 0, 0);
const TOKEN = "ya29.a0-company-token_value";
const SECRET = "x".repeat(40);
const COMPANY = { sub: "1", email: "salman.shaikh@kahanievents.in", email_verified: true, hd: WORKSPACE_DOMAIN, name: "Salman Shaikh" };

// ------------------------------------------------------------------ 1. POST / GET / DELETE /api/auth/session (server)

const sameOrigin = { "sec-fetch-site": "same-origin", "x-kanvas-session": "1", origin: ORIGIN, host: "127.0.0.1:3101" };
const post = (body: unknown, h: Record<string, string> = {}) =>
  new Request(`${ORIGIN}/api/auth/session`, { method: "POST", headers: { ...sameOrigin, "content-type": "application/json", ...h }, body: typeof body === "string" ? body : JSON.stringify(body) });
const req = (method: string, h: Record<string, string> = {}) => new Request(`${ORIGIN}/api/auth/session`, { method, headers: { ...sameOrigin, ...h } });
const google = (who: Record<string, unknown> | number) => {
  const f = vi.fn(async (url: string) => (typeof who === "number" ? new Response("{}", { status: who }) : Response.json(who, { headers: { "x-seen": url } })));
  return f;
};
const deps = (who: Record<string, unknown> | number = COMPANY, env: Record<string, string> = { AUTH_SESSION_SECRET: SECRET }) => ({ env, fetch: google(who), now: () => NOW, limiter: new RateLimiter(1000, 60_000) });
const good = { accessToken: TOKEN, expiresAt: NOW + 3599_000, scopes: `${DRIVE_SCOPE} ${DRIVE_FULL_SCOPE} openid email` };

describe("1. /api/auth/session: an HttpOnly AES-256-GCM cookie, minted only for a verified @kahanievents.in account", () => {
  it("POST verifies with Google first, then sets kanvas_session: HttpOnly; SameSite=Lax; Path=/; Max-Age, no-store + nosniff; the value is ciphertext", async () => {
    const d = deps();
    const r = await handleAuthSession(post(good), d);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ persisted: true, email: COMPANY.email, expiresAt: good.expiresAt });
    expect(d.fetch).toHaveBeenCalledTimes(1);
    expect(String(d.fetch.mock.calls[0][0])).toBe("https://www.googleapis.com/oauth2/v3/userinfo");
    const c = r.headers["set-cookie"];
    expect(c).toMatch(/^kanvas_session=v1\.[A-Za-z0-9_-]+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=3599$/); // plain-http loopback: no Secure
    expect(r.headers).toMatchObject({ "cache-control": "private, no-store", "x-content-type-options": "nosniff" });
    expect(c).not.toContain(TOKEN);
    expect(Buffer.from(c.split("=")[1].split(";")[0].slice(3), "base64url").toString("latin1")).not.toContain(TOKEN.slice(0, 12));
    expect(r.body).not.toContain(TOKEN);
    // Secure on Vercel / HTTPS.
    const v = await handleAuthSession(post(good), deps(COMPANY, { AUTH_SESSION_SECRET: SECRET, VERCEL: "1" }));
    expect(v.headers["set-cookie"]).toMatch(/; HttpOnly; SameSite=Lax; Max-Age=3599; Secure$/);
    const h = await handleAuthSession(new Request("https://kanvas.example/api/auth/session", { method: "POST", headers: { "sec-fetch-site": "same-origin", "x-kanvas-session": "1", "content-type": "application/json" }, body: JSON.stringify(good) }), deps());
    expect(h.headers["set-cookie"]).toMatch(/; Secure$/);
    // The lifetime never outlives the token (and is capped at 1 h).
    const long = await handleAuthSession(post({ ...good, expiresAt: NOW + 86_400_000 }), deps());
    expect(long.headers["set-cookie"]).toMatch(/Max-Age=3600(;|$)/);
  });

  it("refuses personal Gmail, an unverified address, a missing or wrong hd (403 NOT_WORKSPACE, clears the cookie, never mints)", async () => {
    for (const who of [
      { ...COMPANY, email: "someone@gmail.com", hd: undefined },
      { ...COMPANY, email: "someone@gmail.com" },
      { ...COMPANY, email_verified: false },
      { ...COMPANY, hd: undefined },
      { ...COMPANY, hd: "gmail.com" },
      { ...COMPANY, email: "x@kahanievents.in.evil.com" },
    ]) {
      const r = await handleAuthSession(post(good), deps(who));
      expect(r.status, JSON.stringify(who)).toBe(403);
      expect(JSON.parse(r.body)).toEqual({ ok: false, code: "NOT_WORKSPACE" });
      expect(r.headers["set-cookie"]).toBe(clearedCookie(false));
    }
    expect((await handleAuthSession(post(good), deps(401))).status).toBe(401);
    expect((await handleAuthSession(post(good), deps(500))).status).toBe(502);
  });

  it("same-origin only: cross-site / cross-origin / missing header → 403 before Google is asked; 405 / 415 / 413 / 400", async () => {
    for (const h of <Record<string, string>[]>[{ "sec-fetch-site": "cross-site" }, { "sec-fetch-site": "same-site" }, { origin: "https://evil.example" }, { origin: "null" }, { "x-kanvas-session": "0" }]) {
      const d = deps();
      const r = await handleAuthSession(post(good, h), d);
      expect(r.status, JSON.stringify(h)).toBe(403);
      expect(d.fetch).not.toHaveBeenCalled();
    }
    expect((await handleAuthSession(req("GET", { "sec-fetch-site": "cross-site" }), deps())).status).toBe(403);
    expect((await handleAuthSession(req("PUT"), deps())).status).toBe(405);
    expect((await handleAuthSession(post(good, { "content-type": "text/plain" }), deps())).status).toBe(415);
    expect((await handleAuthSession(post(JSON.stringify({ ...good, pad: "x".repeat(9000) })), deps())).status).toBe(413);
    expect((await handleAuthSession(post("{oops"), deps())).status).toBe(400);
    expect((await handleAuthSession(post({ ...good, accessToken: "bad token\n" }), deps())).status).toBe(400);
    expect((await handleAuthSession(post({ ...good, expiresAt: NOW + 5_000 }), deps())).status).toBe(400);
  });

  it("GET restores a valid cookie; tampered, foreign-key, expired or non-company values are refused and cleared; DELETE → Max-Age=0", async () => {
    const key = sessionKey({ AUTH_SESSION_SECRET: SECRET })!;
    const s: PersistedSession = { accessToken: TOKEN, expiresAt: NOW + 1800_000, email: COMPANY.email, name: "Salman", picture: null, scopes: OAUTH_SCOPES };
    const sealed = sealSession(s, key);
    const get = (v: string) => handleAuthSession(req("GET", { cookie: `other=1; ${SESSION_COOKIE}=${v}` }), deps());
    const ok = await get(sealed);
    expect(JSON.parse(ok.body)).toEqual({ authenticated: true, session: s });
    expect(ok.headers["set-cookie"]).toBeUndefined();
    const flip = sealed.slice(0, -3) + (sealed.at(-3) === "A" ? "B" : "A") + sealed.slice(-2);
    const otherKey = sealSession(s, sessionKey({ AUTH_SESSION_SECRET: "y".repeat(40) })!);
    for (const bad of [flip, otherKey, sealSession({ ...s, expiresAt: NOW + 10_000 }, key), sealSession({ ...s, email: "a@gmail.com" }, key), "v1.AAAA", "garbage"]) {
      const r = await get(bad);
      expect(JSON.parse(r.body)).toEqual({ authenticated: false });
      expect(r.headers["set-cookie"]).toMatch(/^kanvas_session=; Path=\/; HttpOnly; SameSite=Lax; Max-Age=0$/);
    }
    expect(openSession(flip, key)).toBeNull();
    expect(JSON.parse((await handleAuthSession(req("GET"), deps())).body)).toEqual({ authenticated: false });
    const del = await handleAuthSession(req("DELETE"), deps());
    expect(JSON.parse(del.body)).toEqual({ cleared: true });
    expect(del.headers["set-cookie"]).toMatch(/Max-Age=0/);
    expect(readCookie(`a=1; ${SESSION_COOKIE}=v1.x`)).toBe("v1.x");
  });

  it("the key: AUTH_SESSION_SECRET (≥ 32 chars); Vercel without one → no cookie (hint fallback); never NEXT_PUBLIC_*; no runtime export", async () => {
    expect(sessionKey({ VERCEL: "1" })).toBeNull();
    expect(sessionKey({ AUTH_SESSION_SECRET: "short" })).toBeNull();
    expect(sessionKey({})).toHaveLength(32); // local dev / test: a random per-process key
    expect(sessionKey({ AUTH_SESSION_SECRET: SECRET })!.equals(sessionKey({ AUTH_SESSION_SECRET: SECRET })!)).toBe(true);
    const d = deps(COMPANY, { VERCEL: "1" });
    const r = await handleAuthSession(post(good), d);
    expect(JSON.parse(r.body)).toEqual({ persisted: false, mode: "hint_fallback" });
    expect(r.headers["set-cookie"]).toBeUndefined();
    expect(d.fetch).not.toHaveBeenCalled();
    const code = src("lib/server/authSession.ts");
    expect(code).not.toMatch(/env\.NEXT_PUBLIC_|\[["']NEXT_PUBLIC_/); // (only a comment names it)
    expect(code).toMatch(/aes-256-gcm/);
    expect(code).toMatch(/randomBytes\(12\)/);
    expect(src("app/api/auth/session/route.ts")).not.toMatch(/export const runtime/);
    expect(src("lib/drive/persist.ts")).not.toMatch(/from "@\/lib\/server\/|process\.env\.AUTH_SESSION_SECRET/); // the browser half never imports the server half
  });
});

// ------------------------------------------------------------------ browser harness (fake GIS + fake Drive + the real session route)

let fake: ReturnType<typeof createFakeDrive>;
let gisCalls: string[];
let gisDecline: string[];
let gisError: string | null;
let jar: string | null;
const assigned: string[] = [];
const realAssign = redirectNav.assign;
const sessionCalls: string[] = [];

function installGis() {
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return {
        requestAccessToken() {
          gisCalls.push(cfg.scope);
          if (gisError) return void setTimeout(() => cfg.error_callback?.({ type: gisError! }), 0);
          const s = cfg.scope.split(" ").filter((x) => !gisDecline.includes(x));
          const tok = FAKE_TOKEN + (s.includes(DRIVE_FULL_SCOPE) ? "~rw" : "~ro");
          setTimeout(() => cfg.callback({ access_token: tok, expires_in: 3599, scope: s.join(" ") }), 0);
        },
      };
    },
    revoke(_t, done) {
      done?.();
    },
  };
  window.google = { accounts: { oauth2 } };
}
const flush = async (ms = 80) => {
  for (let i = 0; i < 10; i++) await act(async () => void (await new Promise((r) => setTimeout(r, ms / 10))));
};
let root: Root | null = null;
let host: HTMLDivElement;
function mount(el: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
}
const btn = (re: RegExp) => [...document.body.querySelectorAll("button")].find((b) => re.test(b.textContent ?? ""));
const deck = (title: string, w = 1920, h = 1080, pages = 1): EditorDocument => {
  const d = createDocument();
  return { ...d, title, size: { width: w, height: h }, pages: Array.from({ length: pages }, (_, i) => ({ ...d.pages[0], id: `${d.pages[0].id}-${i}`, elements: [createShape("rect", 10, 10)] })) };
};
const sharedFile = (name: string, role: "writer" | "reader") =>
  fake.addForeignFile({ name, owner: OWNER, ownerName: "Yogesh Mulani", content: serializeDocument(deck(name)), shares: [{ email: MIS.emailAddress, role }] });
/** Every string a page script can read: storage, cookies, the URL. */
const jsReadable = () => [document.cookie, location.href, ...[localStorage, sessionStorage].flatMap((st) => Object.keys(st).map((k) => `${k}=${st.getItem(k)}`))].join("\n");
const HEAD: Record<string, Uint8Array<ArrayBuffer>> = { ".pptx": new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0xff, 0x80]), ".pdf": new TextEncoder().encode("%PDF-1.7\n%\u00e2\u00e3"), ".png": new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xfe]) };
/** Pretend F5: the page's memory is gone (the cookie and the sessionStorage hint survive). */
function reload() {
  clearSession();
  useDrive.getState().set({ status: "signedOut", user: null, fileId: null, access: null, sessionLost: false });
}

beforeEach(async () => {
  fake = createFakeDrive({ user: { ...MIS } });
  fake.setUserInfo({ sub: "1", email: MIS.emailAddress, email_verified: true, hd: WORKSPACE_DOMAIN, name: MIS.displayName });
  gisCalls = [];
  gisDecline = [];
  gisError = null;
  jar = null;
  assigned.length = 0;
  sessionCalls.length = 0;
  redirectNav.assign = (u: string) => void assigned.push(u);
  const env = { AUTH_SESSION_SECRET: SECRET };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url === "/api/auth/session") {
        // The real route handler, with a cookie jar standing in for the browser (HttpOnly: never in document.cookie).
        const headers = new Headers(init?.headers);
        headers.set("sec-fetch-site", "same-origin");
        if (jar) headers.set("cookie", `${SESSION_COOKIE}=${jar}`);
        sessionCalls.push(`${init?.method ?? "GET"} ${init?.credentials} ${headers.get("x-kanvas-session")}`);
        const r = await handleAuthSession(new Request(`${ORIGIN}${url}`, { method: init?.method, headers, body: init?.body }), { env, fetch: (u, i) => fake.fetch(u, i), limiter: new RateLimiter(1000, 60_000) });
        const set = r.headers["set-cookie"];
        if (set) jar = /Max-Age=0/.test(set) ? null : set.split(";")[0].slice(SESSION_COOKIE.length + 1);
        return new Response(r.body, { status: r.status, headers: r.headers });
      }
      return fake.fetch(url, init);
    }),
  );
  installGis();
  window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: WORKSPACE_DOMAIN };
  rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  rt.companionExport.build = async (_doc, native) => new Blob([HEAD[native.ext], "native-bytes"], { type: native.mime });
  await rt.signOut();
  useEditor.getState().newDocument();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, "", "/");
  router.push.mockClear();
  router.replace.mockClear();
});
afterEach(async () => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  vi.useRealTimers();
  await rt.signOut();
  redirectNav.assign = realAssign;
  vi.unstubAllGlobals();
  delete window.__EASEL_GOOGLE__;
  delete window.google;
  document.body.innerHTML = "";
});

async function signIn() {
  await rt.signIn();
  expect(useDrive.getState().status, String(useDrive.getState().authError)).toBe("signedIn");
  await flush(50); // the background POST /api/auth/session
}

// ------------------------------------------------------------------ 2. F5 keeps the session

describe("2. refresh persistence: the cookie restores the tab, nothing JS-readable holds the token", () => {
  it("sign-in → POST mints the cookie; F5 → GET restores the same verified account; the token is never in storage, cookies or the URL", async () => {
    await signIn();
    expect(jar).toMatch(/^v1\./);
    expect(sessionCalls.filter((c) => c.startsWith("POST"))).toEqual(["POST same-origin 1"]);
    expect(readSessionHint()?.email).toBe(MIS.emailAddress);
    expect(sessionStorage.getItem(SESSION_HINT_KEY)).not.toMatch(/token|ya29|fake-access/i);
    expect(jsReadable()).not.toContain(FAKE_TOKEN);
    expect(document.cookie).not.toContain(SESSION_COOKIE);
    reload();
    expect(readSession()).toBeNull();
    expect(await rt.restorePersistedSession()).toBe(true);
    expect(useDrive.getState()).toMatchObject({ status: "signedIn", user: { emailAddress: MIS.emailAddress } });
    expect(readSession()).toMatchObject({ email: MIS.emailAddress, accessToken: `${FAKE_TOKEN}~rw` });
    expect(rt.hasSessionScope(DRIVE_FULL_SCOPE)).toBe(true);
    expect(jsReadable()).not.toContain(FAKE_TOKEN);
  });

  it("sign-out: DELETE clears the cookie and the hint; a reload then has nothing to restore (stays on /login)", async () => {
    await signIn();
    await rt.signOut();
    expect(sessionCalls.at(-1)).toBe("DELETE same-origin 1");
    expect(jar).toBeNull();
    expect(readSessionHint()).toBeNull();
    reload();
    expect(await rt.restorePersistedSession()).toBe(false);
    expect(useDrive.getState().status).toBe("signedOut");
  });

  it("identity mismatch on restore (the token now answers for another account) → refused and the cookie destroyed", async () => {
    await signIn();
    reload();
    fake.setUserInfo({ sub: "9", email: "someone@gmail.com", email_verified: true });
    expect(await rt.restorePersistedSession()).toBe(false);
    expect(useDrive.getState().status).not.toBe("signedIn");
    expect(jar).toBeNull();
  });

  it("the hint is token-free, company-only and expires; the silent fallback is prompt=none with one attempt", () => {
    saveSessionHint("someone@gmail.com");
    expect(readSessionHint()).toBeNull();
    saveSessionHint(MIS.emailAddress, NOW);
    expect(readSessionHint(NOW + 1000)).toEqual({ email: MIS.emailAddress, ts: NOW });
    expect(readSessionHint(NOW + 13 * 3600_000)).toBeNull();
    const gate = src("components/auth/AuthGate.tsx");
    expect(gate).toMatch(/silentAttemptedRecently\(\)/);
    expect(gate).toMatch(/markSilentAttempt\(\);/);
    expect(gate).toMatch(/data-auth-restoring/);
    expect(src("lib/drive/redirect.ts")).toMatch(/silent \? "none"/);
  });
});

// ------------------------------------------------------------------ 3. shared "Can edit" / "Can view"

describe("3. shared designs: Can edit opens in one click, Can view stays read-only (Batch 21)", () => {
  it("Can edit: drive came with sign-in → no popup, the editor as 'editor', the URL is /?file=<id>, edits save to the owner's file", async () => {
    const f = sharedFile("Trial", "writer");
    await signIn();
    const nav = vi.fn();
    gisCalls = [];
    await openSharedDesign({ file: f, role: "editor" } as never, nav);
    await flush(150);
    expect(gisCalls).toEqual([]);
    expect(nav).not.toHaveBeenCalled();
    expect(useDrive.getState().fileId).toBe(f.id);
    expect(rt.activeFileRole()).toBe("editor");
    expect(useApp.getState().view).toBe("editor");
    syncFileUrl();
    expect(location.pathname + location.search).toBe(`/?file=${f.id}`);
    useEditor.getState().setTitle("Trial (edited)");
    expect(await rt.saveWithFeedback()).toBe(true);
    expect(fake.text(f.id)).toContain("Trial (edited)");
    expect(useDrive.getState().native).toBeNull(); // an editor never writes the owner's native copy
  });

  it("Can view → /view/<id>, never the editor, even with drive granted", async () => {
    const f = sharedFile("Client poster", "reader");
    await signIn();
    const nav = vi.fn();
    await openSharedDesign({ file: f, role: "viewer" } as never, nav);
    expect(nav).toHaveBeenCalledWith(`/view/${f.id}`);
    expect(useDrive.getState().fileId).not.toBe(f.id);
  });

  it("legacy session (no drive) + blocked popup → same-tab Google sign-in that returns to /?file=<id>", async () => {
    const f = sharedFile("Trial", "writer");
    gisDecline = [DRIVE_FULL_SCOPE];
    await signIn();
    expect(rt.hasSessionScope(DRIVE_FULL_SCOPE)).toBe(false);
    gisError = "popup_failed_to_open";
    void openSharedDesign({ file: f, role: "editor" } as never, vi.fn());
    expect(gisCalls.at(-1)!.split(" ")).toContain(DRIVE_FULL_SCOPE); // on the click itself
    await flush(100);
    expect(assigned).toHaveLength(1);
    const u = new URL(assigned[0]);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")!.split(" ")).toContain(DRIVE_FULL_SCOPE);
    expect(u.searchParams.get("login_hint")).toBe(MIS.emailAddress);
    expect(u.searchParams.get("state")).toMatch(/^[A-Za-z0-9_-]{16,}$/);
    expect(JSON.stringify(sessionStorage)).toContain(`/?file=${f.id}`);
  });

  it("syncFileUrl: editor on / mirrors ?file=<id>; Home drops it; other paths and unsafe ids are left alone", () => {
    const calls: string[] = [];
    const win = (path: string, search = "") => ({ location: { pathname: path, search } as Location, history: { state: null, replaceState: (_s: unknown, _t: string, u: string) => void calls.push(u) } as unknown as History });
    useDrive.getState().set({ status: "signedIn", fileId: "1AbCdEfGhIjKlMnOpQrStUv" });
    useApp.setState({ view: "editor" });
    syncFileUrl(win("/"));
    useApp.setState({ view: "home" });
    syncFileUrl(win("/", "?file=1AbCdEfGhIjKlMnOpQrStUv"));
    syncFileUrl(win("/view/abc"));
    useDrive.getState().set({ fileId: "../etc" });
    useApp.setState({ view: "editor" });
    syncFileUrl(win("/"));
    expect(calls).toEqual(["/?file=1AbCdEfGhIjKlMnOpQrStUv", "/"]);
  });
});

// ------------------------------------------------------------------ 4. native Drive files

describe("4. native files: JSON in .easel/, the real .pptx / .pdf / .png next to it, uploaded as bytes", () => {
  it("classifier: 16:9 (±0.05), 4:3 and every deck preset → .pptx; documents → .pdf; one-page social / story → .png, multi-page → .pdf; names never doubled", () => {
    for (const [w, h] of [[1920, 1080], [1280, 720], [960, 540], [1900, 1080], [1024, 768], [1600, 1200]]) expect(classifyDesignType({ width: w, height: h }).key, `${w}x${h}`).toBe("presentation");
    expect(nativeFileFor(DESIGN_TYPES.presentation, 40)).toEqual({ ext: ".pptx", mime: PPTX_MIME, format: "pptx" });
    for (const t of Object.values(DESIGN_TYPES)) if (!["presentation", "social", "story"].includes(t.key)) expect(nativeFileFor(t, 1).ext, t.key).toBe(".pdf");
    expect(nativeFileFor(DESIGN_TYPES.social, 1)).toEqual({ ext: ".png", mime: PNG_MIME, format: "png" });
    expect(nativeFileFor(DESIGN_TYPES.story, 1).ext).toBe(".png");
    expect(nativeFileFor(DESIGN_TYPES.social, 3)).toEqual({ ext: ".pdf", mime: PDF_MIME, format: "pdf" });
    expect(nativeFileName("Trial", ".pptx")).toBe("Trial.pptx");
    expect(nativeFileName("Trial.pptx", ".pptx")).toBe("Trial.pptx");
    expect(nativeFileName("Trial.pptx.pptx", ".pptx")).toBe("Trial.pptx");
    expect(nativeFileName("Menu.pdf", ".png")).toBe("Menu.png");
    expect(hasNativeMagic(HEAD[".pptx"], ".pptx")).toBe(true);
    expect(hasNativeMagic(new TextEncoder().encode("PK\u0003\u0004"), ".pptx")).toBe(true);
    expect(hasNativeMagic(new TextEncoder().encode("\u0089PNG"), ".png")).toBe(false); // UTF-8 mangled
  });

  it("an owner's 16:9 'Pitch Deck': JSON in Easel Designs/.easel/, 'Pitch Deck.pptx' (PowerPoint MIME, exact bytes) in Easel Designs; one of each", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Pitch Deck", 1920, 1080, 3));
    expect(await rt.saveWithFeedback()).toBe(true);
    const id = useDrive.getState().fileId!;
    const json = fake.files.get(id);
    const rootId = useDrive.getState().rootId!;
    expect(json.mimeType).toBe(DESIGN_MIME);
    expect(fake.files.get(json.parents[0])).toMatchObject({ name: SYSTEM_FOLDER_NAME, parents: [rootId] });
    expect(SOURCE_FOLDER_NAME).toBe(".easel");
    expect(visibleFolderOf(json)).toBe(rootId);
    await flush(50);
    const natives = [...fake.files.values()].filter((x) => x.appProperties?.kanvasCompanion === "true");
    expect(natives).toHaveLength(1);
    const n = natives[0];
    expect(n).toMatchObject({ name: "Pitch Deck.pptx", mimeType: PPTX_MIME, parents: [rootId], appProperties: { kanvasCompanion: "true", kanvasSourceId: id, kanvasType: "presentation" } });
    expect([...n.content.slice(0, 8)]).toEqual([...HEAD[".pptx"]]); // 0xff / 0x80 survive: binary, not UTF-8
    expect(useDrive.getState().native).toMatchObject({ state: "synced", ext: "PPTX", fileId: n.id });
    // Kanvas lists the design once; the native file and .easel/ never appear as cards / folders.
    const l = await rt.getRepo().listFolder(rootId);
    expect(l.designs.map((d) => d.id)).toEqual([id]);
    expect(l.folders.map((f) => f.name)).not.toContain(".easel");
    // A second save updates the same native file in place.
    useEditor.getState().setTitle("Pitch Deck.pptx");
    await rt.saveWithFeedback();
    const again = [...fake.files.values()].filter((x) => x.appProperties?.kanvasCompanion === "true");
    expect(again.map((x) => [x.id, x.name])).toEqual([[n.id, "Pitch Deck.pptx"]]);
  });

  it("the first save of a new design syncs the native copy in the background within ~2 s (no Ctrl+S needed)", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Story", 1080, 1920));
    await rt.saveNow();
    expect([...fake.files.values()].filter((x) => x.appProperties?.kanvasCompanion === "true")).toHaveLength(0);
    await flush(2200);
    const n = [...fake.files.values()].filter((x) => x.appProperties?.kanvasCompanion === "true");
    expect(n.map((x) => [x.name, x.mimeType])).toEqual([["Story.png", PNG_MIME]]);
    expect(rt.FIRST_COMPANION_MS).toBeLessThanOrEqual(3000);
    expect(rt.COMPANION_IDLE_MS).toBe(4000);
  });

  it("fake-drive refuses a corrupt native upload (UTF-8-mangled bytes) and broken multipart framing", async () => {
    const c = new DriveClient({ token: () => `${FAKE_TOKEN}~rw`, fetch: fake.fetch, retries: 0 });
    const ap = { easel: "companion", kanvasCompanion: "true", kanvasSourceId: "src" };
    // A binary PPTX turned into a string: the 0x03 0x04 survive but a real zip can't start with "\uFFFD".
    await expect(c.createFile({ name: "x.png", mimeType: PNG_MIME, parents: ["root"], appProperties: ap }, new TextDecoder().decode(HEAD[".png"]), PNG_MIME)).rejects.toMatchObject({ kind: expect.any(String) });
    await expect(c.createFile({ name: "x.pptx", mimeType: PPTX_MIME, parents: ["root"], appProperties: ap }, new Blob(["not a zip"]), PPTX_MIME)).rejects.toBeTruthy();
    await expect(c.createFile({ name: "x.json", mimeType: "application/json", parents: ["root"], appProperties: ap }, "{}", "application/json")).rejects.toBeTruthy();
    const ok = await c.createFile({ name: "x.pdf", mimeType: PDF_MIME, parents: ["root"], appProperties: ap }, new Blob([HEAD[".pdf"]]), PDF_MIME);
    expect(ok.id).toBeTruthy();
    expect(Object.keys(NATIVE_MAGIC)).toEqual([PPTX_MIME, PDF_MIME, PNG_MIME]);
    const raw = (body: string, type = "multipart/related; boundary=b") =>
      fake.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", { method: "POST", headers: { authorization: `Bearer ${FAKE_TOKEN}~rw`, "content-type": type }, body });
    const part = '--b\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{"name":"y"}\r\n--b\r\nContent-Type: text/plain\r\n\r\nhi\r\n';
    expect((await raw(part + "--b--")).status).toBe(200);
    expect((await raw(part)).status).toBe(400); // no closing delimiter
    expect((await raw("junk" + part + "--b--")).status).toBe(400); // no opening delimiter
    expect((await raw(part + "--b--", "multipart/form-data; boundary=b")).status).toBe(400);
  });

  it("legacy designs saved straight in Easel Designs (before .easel/) are still listed and open", async () => {
    await signIn();
    const rootId = useDrive.getState().rootId!;
    const c = new DriveClient({ token: () => readSession()!.accessToken, fetch: fake.fetch });
    const legacy = await c.createFile({ name: "Old deck", mimeType: DESIGN_MIME, parents: [rootId], appProperties: { easel: "design", schemaVersion: "1" } }, serializeDocument(deck("Old deck")), DESIGN_MIME);
    useEditor.getState().loadDocument(deck("New deck"));
    await rt.saveWithFeedback();
    const l = await rt.getRepo().listFolder(rootId);
    expect(l.designs.map((d) => d.name).sort()).toEqual(["New deck", "Old deck"]);
    expect(visibleFolderOf(fake.files.get(legacy.id))).toBe(rootId);
    expect(await rt.openDesign(legacy.id)).toBe("owner");
    expect(useEditor.getState().doc.title).toBe("Old deck");
  });

  it("Save As keeps working in the visible folder (never .easel/); switching designs clears the native status", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Pitch Deck"));
    await rt.saveWithFeedback();
    await flush(50);
    expect(useDrive.getState().native?.state).toBe("synced");
    const rootId = useDrive.getState().rootId!;
    await rt.saveAs("Pitch Deck copy");
    const copy = fake.files.get(useDrive.getState().fileId!);
    expect(copy.name).toBe("Pitch Deck copy");
    expect(fake.files.get(copy.parents[0]).name).toBe(".easel");
    expect(useDrive.getState().folderId).toBe(rootId);
    expect(useDrive.getState().native).toBeNull();
  });

  it("status line: 'Saved to Easel Designs (PPTX synced)' / '(PPTX sync retrying… why)', same fixed width", async () => {
    useDrive.getState().set({ status: "signedIn", sync: "saved", folderName: "Easel Designs", native: { state: "synced", ext: "PPTX", fileId: "n1" } });
    mount(createElement(SaveStatus, { local: "saved" }));
    const s = host.querySelector("[role=status]")!;
    expect(s.getAttribute("title")).toBe("Saved to Easel Designs (PPTX synced)");
    expect(s.getAttribute("data-native")).toBe("synced");
    expect(s.className).toContain("w-[200px]");
    act(() => useDrive.getState().set({ native: { state: "retrying", ext: "PPTX", error: "Drive is busy." } }));
    expect(s.getAttribute("title")).toBe("Saved to Easel Designs (PPTX sync retrying… Drive is busy.)");
    expect(s.textContent).toContain("Saved to Easel Designs");
  });
});

// ------------------------------------------------------------------ 5. branded 404

describe("5. not-found: branded card, 3 s countdown to Kanvas Home, Stay here / Go back", () => {
  it("renders the Kanvas card and replaces to / after 3 s", () => {
    vi.useFakeTimers();
    mount(createElement(NotFound));
    expect(host.querySelector("img")!.getAttribute("src")).toBe("/brand/kanvas-logo.png");
    expect(host.textContent).toContain("404");
    expect(host.querySelector("h1")!.textContent).toBe("This page doesn't exist");
    expect(host.querySelector("main")!.className).toContain("bg-[#f4f5f8]");
    expect(host.innerHTML).toContain("from-violet-700 to-indigo-600");
    expect(host.textContent).toContain("Redirecting to Kanvas Home in 3s…");
    expect(NOT_FOUND_REDIRECT_SECONDS).toBe(3);
    act(() => void vi.advanceTimersByTime(1000));
    expect(host.textContent).toContain("in 2s…");
    act(() => void vi.advanceTimersByTime(1000));
    expect(router.replace).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(1000));
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(router.push).not.toHaveBeenCalled();
  });

  it("'Stay here' cancels; 'Go to Kanvas Home' goes now; 'Go back' goes back", () => {
    vi.useFakeTimers();
    mount(createElement(NotFoundRedirect));
    act(() => btn(/^Stay here$/)!.click());
    act(() => void vi.advanceTimersByTime(10_000));
    expect(router.replace).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Redirect cancelled");
    expect(btn(/^Stay here$/)).toBeUndefined();
    act(() => btn(/^Go to Kanvas Home$/)!.click());
    expect(router.replace).toHaveBeenCalledWith("/");
    act(() => btn(/^Go back$/)!.click());
    expect(router.back.mock.calls.length + router.replace.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("the page: no runtime export, noindex, no animation without motion-safe, no inline handlers", () => {
    const page = src("app/not-found.tsx");
    expect(page).not.toMatch(/export const runtime/);
    expect(page).toMatch(/robots: \{ index: false/);
    expect(page + src("components/NotFoundRedirect.tsx")).not.toMatch(/animate-(?!none)/);
    expect(src("components/NotFoundRedirect.tsx")).toMatch(/router\.replace\("\/"\)/);
  });
});
