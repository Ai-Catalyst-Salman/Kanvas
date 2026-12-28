import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 19 (B19-SHARING-END-TO-END-HISTORY-GUARD-SIGNOUT-CONFIRM):
 * 1. /view/<id> end to end: public link through the hardened /api/share/view
 *    proxy (id validation, fixed upstream, per-hop SSRF allow-list, 4 MB
 *    streamed cap, rate / in-flight limits, AUTH_REQUIRED for Google's walls,
 *    schema + markup scrub), sign-in card, no-access card, Can view / Can edit;
 * 2. back / forward lock on the signed-in editor and on /login after sign-out;
 * 3. "Sign out of Kanvas?" confirmation (Cancel / Esc keep the session).
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search) }));
// The real Viewer (canvas rendering) is exercised in the browser runs; here it shows its header actions only.
vi.mock("@/components/viewer/Viewer", () => ({
  default: ({ actions, source }: { actions?: unknown; source?: { id: string } }) => createElement("div", { "data-mock-viewer": source?.id ?? "" }, actions as never),
}));

import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { useDrive } from "@/store/drive";
import { DRIVE_FULL_SCOPE, DRIVE_READONLY_SCOPE, DRIVE_SCOPE, oauthScopes, scopeCovers } from "@/lib/drive/config";
import { DriveClient } from "@/lib/drive/client";
import { readSession, type GoogleOAuth2 } from "@/lib/drive/auth";
import { REDIRECT_STATE_KEY, redirectNav } from "@/lib/drive/redirect";
import { InFlightLimiter, RateLimiter } from "@/lib/security";
import { DRIVE_DOWNLOAD_BASE, SHARE_MAX_BYTES, cleanSharedDesign, fetchSharedDesign, handleShareRequest, isAllowedShareHop, isValidShareId } from "@/lib/server/shareView";
import { scrubRichText, scrubSvg } from "@/lib/server/shareMarkup";
import { loadSharedDesign, viaPublic } from "@/lib/sharedDesign";
import { GUARD_KEY, historyLocked, lockHistory, releaseHistoryGuard } from "@/lib/historyGuard";
import * as rt from "@/components/editor/drive/driveRuntime";
import SharedDesignView, { REDIRECT_LABEL, SIGNIN_SUBTITLE, SIGNIN_TITLE } from "@/components/viewer/SharedDesignView";
import { AccountPopover } from "@/components/editor/drive/AccountPopover";
import { SAVED_TEXT, SIGN_OUT_TITLE, SignOutDialogHost, UNSAVED_TEXT, useSignOutDialog } from "@/components/editor/drive/SignOutDialog";
import { AuthGate } from "@/components/auth/AuthGate";
import LoginScreen from "@/components/login/LoginScreen";
import { createDocument } from "@/lib/factory";
import { serializeDocument } from "@/lib/io";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
const DOMAIN = "kahanievents.in";
const MIS = { displayName: "MIS", emailAddress: "mis@kahanievents.in" };
const OWNER = "salman.shaikh@kahanievents.in";
const ID = "1AbC_shared-Design_0042";

// ------------------------------------------------------------------ fixtures

function design(title = "Shared deck", pages = 2) {
  const d = createDocument();
  const extra = Array.from({ length: pages - 1 }, (_, i) => ({ ...d.pages[0], id: `p${i + 2}`, title: `Page ${i + 2}` }));
  return { ...d, title, pages: [{ ...d.pages[0], title: "Page 1" }, ...extra] };
}
const DESIGN = serializeDocument(design());

type Fx = { body?: string; type?: string; status?: number; location?: string; private?: boolean; bytes?: number; html?: boolean };
/** Stand-in for Google Drive's public download endpoint (records every request the proxy made). */
function upstream(fx: Record<string, Fx>) {
  const calls: string[] = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(url);
    expect(init?.redirect).toBe("manual");
    const u = new URL(url);
    const id = u.searchParams.get("id") ?? "";
    const x = fx[id];
    if (u.hostname === "drive.google.com") {
      if (!x) return new Response("<html>Not Found</html>", { status: 404, headers: { "content-type": "text/html" } });
      if (x.location) return new Response(null, { status: 302, headers: { location: x.location } });
      if (x.private) return new Response(null, { status: 302, headers: { location: "https://accounts.google.com/ServiceLogin?continue=x" } });
      return new Response(null, { status: 303, headers: { location: `https://drive.usercontent.google.com/download?id=${id}&export=download` } });
    }
    if (!x) return new Response("<html>gone</html>", { status: 404, headers: { "content-type": "text/html" } });
    if (x.bytes) {
      let sent = 0;
      const chunk = new Uint8Array(65536).fill(32);
      return new Response(
        new ReadableStream({
          pull(c) {
            if (sent >= x.bytes!) return c.close();
            sent += chunk.length;
            c.enqueue(chunk);
          },
        }),
        { status: 200, headers: { "content-type": "application/octet-stream" } },
      );
    }
    return new Response(x.body ?? "", { status: x.status ?? 200, headers: { "content-type": x.type ?? "application/octet-stream" } });
  });
  return Object.assign(f, { calls });
}
const req = (q: string, headers: Record<string, string> = {}) => new Request(`http://127.0.0.1:3101/api/share/view${q}`, { headers });
const fresh = () => ({ limiter: new RateLimiter(1000, 60_000), inFlight: new InFlightLimiter(16) });
const body = (r: { body: string }) => JSON.parse(r.body);

// ------------------------------------------------------------------ browser test harness

let fake: ReturnType<typeof createFakeDrive>;
let share: ReturnType<typeof upstream>;
let fetchSpy: ReturnType<typeof vi.fn>;
let gisMode: "ok" | "blocked";
let inClick = false;
let gisCalls: { sync: boolean; scope: string; prompt?: string }[];
let gisRevoked: string[];
/** Batch 25: scopes the user unticks on Google's consent screen (granted = requested minus these). */
let gisDecline: string[] = [];
/** Batch 26: every sign-in asks for `drive` (one-click Can edit), so the token /login gets is the "~rw" one. */
const LOGIN_TOKEN = `${FAKE_TOKEN}~rw`;

function installGis() {
  gisCalls = [];
  gisRevoked = [];
  gisDecline = [];
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return {
        requestAccessToken(r) {
          gisCalls.push({ sync: inClick, scope: cfg.scope, prompt: r?.prompt });
          const s = cfg.scope.split(" ").filter((x) => !gisDecline.includes(x));
          const tok = FAKE_TOKEN + (s.includes(DRIVE_FULL_SCOPE) ? "~rw" : s.includes(DRIVE_READONLY_SCOPE) ? "~ro" : "");
          setTimeout(() => (gisMode === "blocked" ? cfg.error_callback?.({ type: "popup_failed_to_open" }) : cfg.callback({ access_token: tok, expires_in: 3599, scope: s.join(" ") })), 0);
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
function click(el: Element | null | undefined) {
  if (!el) throw new Error("no element to click");
  inClick = true;
  try {
    (el as HTMLElement).click();
  } finally {
    inClick = false;
  }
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
const btn = (re: RegExp, scope: ParentNode = document.body) => [...scope.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? ""));
const assigned: string[] = [];
const realAssign = redirectNav.assign;

async function signInAs(scopes: string[] = []) {
  const p = rt.signIn({ scopes });
  await p;
  expect(useDrive.getState().status, String(useDrive.getState().authError)).toBe("signedIn");
}

beforeEach(async () => {
  fake = createFakeDrive({ user: MIS });
  share = upstream({ PUBLIC_design_01: { body: DESIGN }, [ID]: { private: true } });
  fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith("/api/share/view")) {
      const r = await handleShareRequest(req(url.slice("/api/share/view".length)), { fetch: share, ...fresh() });
      return new Response(r.body, { status: r.status, headers: r.headers });
    }
    return fake.fetch(url, init);
  });
  vi.stubGlobal("fetch", fetchSpy);
  gisMode = "ok";
  installGis();
  window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: DOMAIN };
  rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]);
  await rt.signOut();
  localStorage.clear();
  sessionStorage.clear();
  router.replace.mockClear();
  router.push.mockClear();
  assigned.length = 0;
  redirectNav.assign = (u: string) => void assigned.push(u);
  releaseHistoryGuard();
  window.history.replaceState({}, "", "/");
  useSignOutDialog.getState().close();
});
afterEach(async () => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  releaseHistoryGuard();
  await rt.signOut();
  redirectNav.assign = realAssign;
  vi.unstubAllGlobals();
  delete window.__EASEL_GOOGLE__;
  delete window.google;
  document.body.innerHTML = "";
});

// ------------------------------------------------------------------ 1. the public share proxy

describe("/api/share/view proxy: input validation and SSRF", () => {
  it("400 for traversal / injection / encoded / oversize / duplicate ids, before any upstream request", async () => {
    const up = upstream({});
    for (const q of ["?id=../etc", "?id=..%2Fetc%2Fpasswd", `?id=${encodeURIComponent("abc?alt=media")}`, "?id=abc%2fdef", "?id=abc%2Fdef", `?id=${"a".repeat(129)}`, "?id=", "", "?id=a&id=b", "?id=a%00b", "?id=%E2%80%AEabc", "?id=a.b"]) {
      const r = await handleShareRequest(req(q), { fetch: up, ...fresh() });
      expect(r.status, q).toBe(400);
      expect(body(r)).toEqual({ code: "INVALID_ID", error: "INVALID_ID" });
    }
    expect(up).not.toHaveBeenCalled();
    expect(isValidShareId("a".repeat(128))).toBe(true);
    expect(isValidShareId("a".repeat(129))).toBe(false);
  });

  it("the upstream URL is only the fixed Drive download base + the validated id", async () => {
    const r = await fetchSharedDesign("PUBLIC_design_01", { fetch: share });
    expect(r.status).toBe(200);
    expect(share.calls[0]).toBe(`${DRIVE_DOWNLOAD_BASE}PUBLIC_design_01`);
    expect(DRIVE_DOWNLOAD_BASE).toBe("https://drive.google.com/uc?export=download&id=");
    expect(share.calls[1]).toMatch(/^https:\/\/drive\.usercontent\.google\.com\/download\?/);
  });

  it("every redirect hop is checked: loopback, metadata, private, foreign and non-HTTPS hops are refused (403) and never fetched", async () => {
    const hops = [
      "http://127.0.0.1:3101/api/share/view?id=x",
      "https://127.0.0.1/",
      "https://169.254.169.254/latest/meta-data/",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://[::1]/",
      "https://10.0.0.7/",
      "https://2130706433/",
      "https://evil.com/x",
      "https://drive.google.com.evil.com/x",
      "https://evilgoogleusercontent.com/x",
      "http://drive.usercontent.google.com/download?id=x",
      "https://drive.usercontent.google.com:8443/download",
      "https://user:pw@drive.usercontent.google.com/download",
      "javascript:alert(1)",
      "file:///etc/passwd",
    ];
    for (const location of hops) {
      const up = upstream({ X1: { location } });
      const r = await fetchSharedDesign("X1", { fetch: up });
      expect(r.status, location).toBe(403);
      expect(body(r).code, location).toBe("HOST_NOT_ALLOWED");
      expect(up.calls, location).toHaveLength(1); // only the fixed first hop
    }
    for (const ok of ["https://drive.usercontent.google.com/download?id=x", "https://doc-0s-1c-docs.googleusercontent.com/docs/x", "https://drive.google.com/uc?id=x"]) expect(isAllowedShareHop(ok), ok).toBe(true);
  });

  it("at most 3 redirect hops", async () => {
    let n = 0;
    const loop = vi.fn(async () => new Response(null, { status: 302, headers: { location: `https://drive.google.com/uc?export=download&id=L${++n}` } }));
    const r = await fetchSharedDesign("LOOP", { fetch: loop });
    expect(r.status).toBe(502);
    expect(loop).toHaveBeenCalledTimes(4);
  });

  it("Google's sign-in / permission walls become 403 { code: AUTH_REQUIRED }; raw HTML is never relayed", async () => {
    const wall = "<!DOCTYPE html><html><body>Sign in - Google Accounts<script>secret()</script></body></html>";
    const cases: Record<string, Fx> = {
      PRIV: { private: true },
      HTML: { body: wall, type: "text/html; charset=utf-8" },
      SNIFF: { body: `\uFEFF  ${wall}`, type: "application/octet-stream" },
      DENY: { body: wall, status: 403, type: "text/html" },
    };
    for (const id of Object.keys(cases)) {
      const r = await fetchSharedDesign(id, { fetch: upstream(cases) });
      expect(r.status, id).toBe(403);
      expect(body(r), id).toEqual({ code: "AUTH_REQUIRED", error: "AUTH_REQUIRED" });
      expect(r.body).not.toMatch(/html|script|Google Accounts/i);
    }
    const missing = await fetchSharedDesign("NOPE_404", { fetch: upstream({}) });
    expect(missing.status).toBe(404);
    expect(missing.body).not.toMatch(/html/i);
  });

  it("4 MB streamed cap: 413 JSON, reading stops at the cap (declared or not)", async () => {
    const big = upstream({ BIG: { bytes: SHARE_MAX_BYTES + 3 * 65536 } });
    const r = await fetchSharedDesign("BIG", { fetch: big });
    expect(r.status).toBe(413);
    expect(body(r).code).toBe("TOO_LARGE");
    const declared = vi.fn(async (url: string) =>
      url.includes("drive.google.com") ? new Response(null, { status: 303, headers: { location: "https://drive.usercontent.google.com/download?id=D" } }) : new Response("x", { headers: { "content-length": String(SHARE_MAX_BYTES + 1) } }),
    );
    expect((await fetchSharedDesign("D", { fetch: declared })).status).toBe(413);
    const small = await fetchSharedDesign("BIG", { fetch: upstream({ BIG: { bytes: 2 * 65536 } }), maxBytes: 65536 });
    expect(small.status).toBe(413);
  });

  it("rate limit 429 + Retry-After, in-flight cap 503, cross-site 403, query cap 414, timeout 502", async () => {
    const limiter = new RateLimiter(2, 60_000);
    const inFlight = new InFlightLimiter(16);
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push(await handleShareRequest(req("?id=PUBLIC_design_01"), { fetch: share, limiter, inFlight }));
    expect(statuses.map((s) => s.status)).toEqual([200, 200, 429]);
    expect(Number(statuses[2].headers["retry-after"])).toBeGreaterThan(0);
    expect(body(statuses[2]).code).toBe("RATE_LIMITED");

    const full = new InFlightLimiter(0);
    const busy = await handleShareRequest(req("?id=PUBLIC_design_01"), { fetch: share, limiter: new RateLimiter(9, 60_000), inFlight: full });
    expect(busy.status).toBe(503);
    expect(busy.headers["retry-after"]).toBe("2");

    expect((await handleShareRequest(req("?id=PUBLIC_design_01", { "sec-fetch-site": "cross-site" }), { fetch: share, ...fresh() })).status).toBe(403);
    expect((await handleShareRequest(req(`?id=PUBLIC_design_01&x=${"a".repeat(600)}`), { fetch: share, ...fresh() })).status).toBe(414);

    const hang = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("timeout", "TimeoutError")))));
    const slow = await fetchSharedDesign("SLOW", { fetch: hang, timeoutMs: 30 });
    expect(slow.status).toBe(502);
    expect(body(slow)).toEqual({ code: "UPSTREAM_ERROR", error: "UPSTREAM_ERROR" });
  });

  it("every answer is private, no-store, nosniff; errors carry only { code, error } (no stack, no upstream text)", async () => {
    const thrower = vi.fn(async () => {
      throw new Error("ECONNRESET at /srv/secret/path.js:12");
    });
    for (const r of [await fetchSharedDesign("PUBLIC_design_01", { fetch: share }), await fetchSharedDesign("PUBLIC_design_01", { fetch: thrower }), await handleShareRequest(req("?id=../x"), fresh())]) {
      expect(r.headers["cache-control"]).toBe("private, no-store");
      expect(r.headers["x-content-type-options"]).toBe("nosniff");
      expect(r.body).not.toMatch(/secret|ECONNRESET|\.js:/);
    }
  });
});

describe("/api/share/view proxy: document validation and sanitizing", () => {
  it("strips __proto__ / constructor.prototype and keeps only schema fields", () => {
    const raw = DESIGN.replace('"schemaVersion": 1,', '"schemaVersion": 1, "__proto__": { "polluted": true }, "constructor": { "prototype": { "polluted": true } }, "extra": "<script>",');
    const out = cleanSharedDesign(raw)!;
    expect(out).toBeTruthy();
    expect(out).not.toMatch(/__proto__|polluted|"constructor"|extra/);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(JSON.parse(out).schemaVersion).toBe(1);
  });

  it("rejects schemaVersion != 1, non-JSON and non-UTF-8 bodies (422 INVALID_DESIGN)", async () => {
    expect(cleanSharedDesign(DESIGN.replace('"schemaVersion": 1', '"schemaVersion": 2'))).toBeNull();
    expect(cleanSharedDesign("not json")).toBeNull();
    const r = await fetchSharedDesign("BAD", { fetch: upstream({ BAD: { body: '{"schemaVersion":2}' } }) });
    expect(r.status).toBe(422);
    expect(body(r).code).toBe("INVALID_DESIGN");
  });

  it("scrubs XSS from rich text and SVG (<img onerror>, javascript:, <script>, event handlers, external href)", async () => {
    expect(scrubRichText('<img src=x onerror="alert(1)">Hi <b style="color:red;background:url(javascript:x)">ok</b><script>alert(1)</script><a href="javascript:alert(1)">x</a>')).toBe('Hi <b style="color:red">ok</b>x');
    expect(scrubRichText('<span style="color: expression(alert(1))">a</span><svg onload=alert(1)><circle/></svg>&lt;b')).toBe("<span>a</span>&lt;b");
    expect(scrubRichText("<p onclick=x>1 < 2</p><style>*{}</style>")).toBe("<p>1 &lt; 2</p>");
    const svg = scrubSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)" viewBox="0 0 10 10"><script>alert(1)</script><a href="javascript:alert(1)"><rect fill="url(#g)" width="5"/></a><use href="https://evil.com/x.svg#a"/><use href="#g"/><foreignObject><img src=x onerror=alert(1)></foreignObject><image href="data:image/svg+xml,<svg onload=alert(1)>"/><animate attributeName="href" to="javascript:alert(1)"/><path d="M0 0L5 5" style="fill:red;behavior:url(x)"/></svg>',
    )!;
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 10 10">/);
    expect(svg).not.toMatch(/onload|onerror|script|javascript|evil\.com|foreignObject|data:|animate|behavior/i);
    expect(svg).toContain('<rect fill="url(#g)" width="5" />');
    expect(svg).toContain('<use href="#g" />');
    expect(scrubSvg("<div>not svg</div>")).toBeNull();
    // A whole hostile design through the proxy: rich text scrubbed; a javascript: link fails the schema (422).
    const d = design("Hostile", 1);
    const page = (el: unknown) => JSON.stringify({ ...d, pages: [{ ...d.pages[0], elements: [el] }] });
    const ok = await fetchSharedDesign("X", { fetch: upstream({ X: { body: page(JSON.parse(TEXT_EL)) } }) });
    expect(ok.status).toBe(200);
    expect(ok.body).toContain("<b>bold</b>");
    expect(ok.body).not.toMatch(/onerror|<script|javascript:/i);
    const evil = await fetchSharedDesign("E", { fetch: upstream({ E: { body: page({ ...JSON.parse(TEXT_EL), link: "javascript:alert(1)" }) } }) });
    expect(evil.status).toBe(422);
    expect(evil.body).not.toMatch(/javascript/);
  });
});

/** A text element with hostile rich text (built from the schema's own defaults in the editor factory). */
let TEXT_EL = "";
beforeEach(async () => {
  if (TEXT_EL) return;
  const { createText } = await import("@/lib/factory");
  const t = createText("body" as never, 200, 200, "x");
  TEXT_EL = JSON.stringify({ ...t, html: '<img src=x onerror="alert(1)"><b>bold</b><script>alert(1)</script>' });
});

// ------------------------------------------------------------------ 2. /view/<id>: loader and UI

describe("/view/<id>: who sees what", () => {
  const signedOutDeps = { client: null, canReadShared: false, apiKey: null };

  it("B: a public link renders signed out through the proxy (no session, no Google call from the browser)", async () => {
    const r = await loadSharedDesign("PUBLIC_design_01", signedOutDeps);
    expect(r).toMatchObject({ kind: "doc", via: "public", canEdit: false });
    expect(r.kind === "doc" && r.doc.pages.length).toBe(2);
    // Batch 26: the only other request is this origin's own /api/auth/session (sign-out teardown); never Google.
    expect(fetchSpy.mock.calls.map((c) => String(c[0])).filter((u) => u !== "/api/auth/session")).toEqual(["/api/share/view?id=PUBLIC_design_01"]);
  });

  it("C: a restricted design asks for sign-in (and so does a 4 MB+ one)", async () => {
    expect(await loadSharedDesign(ID, signedOutDeps)).toEqual({ kind: "signin", reason: "private" });
    expect(await viaPublic("Nope_missing")).toEqual({ kind: "signin", reason: "private" });
    share = upstream({ BIGBIG: { bytes: SHARE_MAX_BYTES + 65536 } });
    expect(await viaPublic("BIGBIG")).toEqual({ kind: "signin", reason: "tooLarge" });
    expect(await loadSharedDesign("../etc", signedOutDeps)).toMatchObject({ kind: "error" });
  });

  it("A + E: signed in with drive.readonly, a design shared as Can view / Can edit opens with that role", async () => {
    const view = fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [{ email: MIS.emailAddress, role: "reader" }] });
    const edit = fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [{ email: MIS.emailAddress, role: "writer" }] });
    await signInAs([DRIVE_READONLY_SCOPE]);
    const deps = { client: rt.sessionClient(), canReadShared: rt.hasSessionScope(DRIVE_READONLY_SCOPE), apiKey: null };
    expect(deps.canReadShared).toBe(true);
    expect(await loadSharedDesign(view.id, deps)).toMatchObject({ kind: "doc", via: "token", canEdit: false });
    expect(await loadSharedDesign(edit.id, deps)).toMatchObject({ kind: "doc", via: "token", canEdit: true });
  });

  it("needScope / D: drive.file can't see a shared file; with drive.readonly but no share it's 'no access'", async () => {
    const other = fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [{ email: "someone@kahanievents.in", role: "reader" }] });
    const mine = fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [{ email: MIS.emailAddress, role: "reader" }] });
    // Batch 25 / 26: sign-in asks for drive (covers drive.readonly); a user who unticks it on Google's consent screen has drive.file only.
    gisDecline = [DRIVE_FULL_SCOPE, DRIVE_READONLY_SCOPE];
    await signInAs();
    expect(rt.hasSessionScope(DRIVE_READONLY_SCOPE)).toBe(false);
    gisDecline = [];
    expect(await loadSharedDesign(mine.id, { client: rt.sessionClient(), canReadShared: rt.hasSessionScope(DRIVE_READONLY_SCOPE), apiKey: null })).toEqual({ kind: "needScope" });
    await rt.signOut();
    await signInAs([DRIVE_READONLY_SCOPE]);
    expect(await loadSharedDesign(other.id, { client: rt.sessionClient(), canReadShared: true, apiKey: null })).toEqual({ kind: "noAccess" });
  });

  it("scopes: base sign-in is drive.file + drive (Batch 26: one-click Can edit, covers Shared with me) + openid email; drive covers drive.readonly", () => {
    expect(oauthScopes()).toBe(`${DRIVE_SCOPE} ${DRIVE_FULL_SCOPE} openid email`);
    expect(oauthScopes([DRIVE_FULL_SCOPE])).toBe(oauthScopes());
    expect(oauthScopes([DRIVE_READONLY_SCOPE])).toBe(`${DRIVE_SCOPE} ${DRIVE_FULL_SCOPE} openid email ${DRIVE_READONLY_SCOPE}`);
    expect(scopeCovers(`${DRIVE_SCOPE} ${DRIVE_FULL_SCOPE}`, DRIVE_READONLY_SCOPE)).toBe(true);
    expect(scopeCovers(`${DRIVE_SCOPE} ${DRIVE_READONLY_SCOPE}`, DRIVE_FULL_SCOPE)).toBe(false);
    expect(src("components/login/LoginScreen.tsx")).not.toMatch(/DRIVE_READONLY_SCOPE|DRIVE_FULL_SCOPE/);
  });
});

describe("/view/<id> UI", () => {
  const view = (id: string) => createElement(SharedDesignView, { fileId: id });
  /** Batch 26: a pre-Batch-26 session (drive.file + drive.readonly, no drive): the consent screen's drive box unticked. */
  const legacySignIn = async () => {
    gisDecline = [DRIVE_FULL_SCOPE];
    await signInAs([DRIVE_READONLY_SCOPE]);
    gisDecline = [];
    expect(rt.hasSessionScope(DRIVE_FULL_SCOPE)).toBe(false);
  };

  it("signed out + public: the read-only design, no sign-in", async () => {
    mount(view("PUBLIC_design_01"));
    await flush(200);
    expect(host.querySelector("[data-mock-viewer]")?.getAttribute("data-mock-viewer")).toBe("drive:PUBLIC_design_01");
    expect(btn(/Edit in Kanvas|Make a copy/, host)).toBeUndefined();
    expect(gisCalls).toHaveLength(0);
  });

  it("C: on-brand sign-in card; the popup opens on the click's tick asking for drive.readonly; then the design loads", async () => {
    fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [{ email: MIS.emailAddress, role: "reader" }] });
    const id = [...fake.files.values()].find((f) => f.foreign)!.id;
    share = upstream({ [id]: { private: true } });
    mount(view(id));
    await flush(200);
    expect(host.querySelector("[data-view-gate]")?.getAttribute("data-view-gate")).toBe("signin");
    expect(host.querySelector("h1")?.textContent).toBe(SIGNIN_TITLE);
    expect(host.textContent).toContain(SIGNIN_SUBTITLE);
    expect(btn(new RegExp(REDIRECT_LABEL.replace("?", "\\?")), host)).toBeTruthy();
    click(btn(/Sign in with Google/, host));
    expect(gisCalls).toEqual([expect.objectContaining({ sync: true, scope: oauthScopes([DRIVE_READONLY_SCOPE]) })]);
    await flush(300);
    expect(useDrive.getState().status).toBe("signedIn");
    expect(host.querySelector("[data-mock-viewer]")).toBeTruthy();
    expect(btn(/Make a copy to my Drive/, host)).toBeTruthy(); // Can view: read-only + copy
    expect(btn(/Edit in Kanvas/, host)).toBeUndefined();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage }) + document.cookie + location.href).not.toContain(FAKE_TOKEN);
  });

  it("C: pop-up blocked (or the in-tab button) → same-tab Google sign-in that returns to /view/<id>", async () => {
    gisMode = "blocked";
    mount(view(ID));
    await flush(200);
    click(btn(/Sign in with Google/, host));
    await flush(100);
    expect(assigned).toHaveLength(1);
    const u = new URL(assigned[0]);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")).toBe(oauthScopes([DRIVE_READONLY_SCOPE]));
    expect(u.searchParams.get("redirect_uri")).toMatch(/\/login$/);
    expect(JSON.parse(sessionStorage.getItem(REDIRECT_STATE_KEY)!).next).toBe(`/view/${ID}`);
    act(() => root!.unmount());
    root = null;
    assigned.length = 0;
    gisMode = "ok";
    mount(view(ID));
    await flush(200);
    click(host.querySelector("[data-view-redirect]"));
    expect(assigned).toHaveLength(1);
  });

  it("D: signed in without access → who is signed in, Switch account, Open Kanvas", async () => {
    const f = fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [] });
    share = upstream({ [f.id]: { private: true } });
    await signInAs([DRIVE_READONLY_SCOPE]);
    mount(view(f.id));
    await flush(250);
    expect(host.querySelector("[data-view-gate]")?.getAttribute("data-view-gate")).toBe("no-access");
    expect(host.textContent).toContain(`Signed in as ${MIS.emailAddress} — ask the owner to share this design with you, or switch accounts`);
    expect(btn(/Switch account/, host)).toBeTruthy();
    click(btn(/Open Kanvas/, host));
    expect(router.push).toHaveBeenCalledWith("/");
  });

  it("E: Can edit → 'Edit in Kanvas' asks for drive on that click (same account), then opens /?file=<id>", async () => {
    const f = fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [{ email: MIS.emailAddress, role: "writer" }] });
    await legacySignIn(); // Batch 26: a session from before drive was part of sign-in still gets the in-click upgrade
    mount(view(f.id));
    await flush(250);
    expect(btn(/Make a copy/, host)).toBeUndefined();
    gisCalls.length = 0;
    click(btn(/Edit in Kanvas/, host));
    expect(gisCalls).toEqual([expect.objectContaining({ sync: true, prompt: "", scope: oauthScopes([DRIVE_FULL_SCOPE]) })]);
    await flush(250);
    expect(rt.hasSessionScope(DRIVE_FULL_SCOPE)).toBe(true);
    expect(router.push).toHaveBeenCalledWith(`/?file=${f.id}`);
    expect(readSession()?.accessToken).toBe(`${FAKE_TOKEN}~rw`);
    // With drive, the recipient's edits save back to the owner's file.
    const repo = new DriveClient({ token: () => `${FAKE_TOKEN}~rw`, fetch: fake.fetch });
    await repo.updateContent(f.id, {}, DESIGN.replace("Shared deck", "Edited by MIS"), "application/vnd.easel.design+json");
    expect(fake.text(f.id)).toContain("Edited by MIS");
    // drive.readonly alone can't write (no silent "Can edit").
    await expect(new DriveClient({ token: () => `${FAKE_TOKEN}~ro`, fetch: fake.fetch, retries: 0 }).updateContent(f.id, {}, DESIGN, "application/vnd.easel.design+json")).rejects.toMatchObject({ kind: "permission" });
  });

  it("E: a grant for a different account is refused and revoked; the session is unchanged", async () => {
    const f = fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [{ email: MIS.emailAddress, role: "writer" }] });
    await legacySignIn();
    const before = readSession()?.accessToken;
    fake.setUserInfo({ sub: "2", email: "other@kahanievents.in", email_verified: true, hd: DOMAIN });
    mount(view(f.id));
    await flush(250);
    click(btn(/Edit in Kanvas/, host));
    await flush(250);
    expect(router.push).not.toHaveBeenCalled();
    expect(gisRevoked).toContain(`${FAKE_TOKEN}~rw`);
    expect(readSession()?.accessToken).toBe(before);
    expect(host.textContent).toMatch(/same Google account/);
  });

  it("E: Make a copy to my Drive saves a new file of my own and opens it", async () => {
    const f = fake.addForeignFile({ owner: OWNER, content: DESIGN, shares: [{ email: MIS.emailAddress, role: "reader" }] });
    await signInAs([DRIVE_READONLY_SCOPE]);
    mount(view(f.id));
    await flush(250);
    click(btn(/Make a copy to my Drive/, host));
    await flush(300);
    const copy = fake.byRole("design").find((x) => !x.foreign);
    expect(copy?.name).toMatch(/^Copy of Shared design/); // the Drive name wins over the title stored inside
    expect(router.push).toHaveBeenCalledWith(`/?file=${copy!.id}`);
  });
});

// ------------------------------------------------------------------ 3. back / forward lock

describe("history lock", () => {
  function fakeWin() {
    const entries: unknown[] = [{ __NA: true }];
    const listeners = new Set<() => void>();
    const win = {
      location: { href: "http://x/" },
      history: {
        get state() {
          return entries[entries.length - 1];
        },
        pushState: vi.fn((s: unknown) => void entries.push(s)),
      },
      addEventListener: (_: string, f: () => void) => listeners.add(f),
      removeEventListener: (_: string, f: () => void) => listeners.delete(f),
      back() {
        entries.pop();
        for (const f of [...listeners]) f();
      },
      entries,
    };
    return win;
  }

  it("pushes one same-URL guard entry (copying the router's state) and re-pushes it on every Back", () => {
    const w = fakeWin();
    const release = lockHistory(w as never);
    expect(w.entries).toHaveLength(2);
    expect(w.entries[1]).toMatchObject({ __NA: true, [GUARD_KEY]: 1 });
    for (let i = 0; i < 5; i++) w.back();
    expect(w.entries).toHaveLength(2); // never walks below the base entry
    expect(historyLocked()).toBe(true);
    release();
    expect(historyLocked()).toBe(false);
    w.back();
    expect(w.entries).toHaveLength(1); // released: Back works normally again
    lockHistory(w as never);
    lockHistory(w as never); // idempotent on a guard entry
    expect(w.entries).toHaveLength(2);
  });

  it("AuthGate locks / while signed in and releases the lock before sending a signed-out tab to /login", async () => {
    await signInAs();
    const len = window.history.length;
    mount(createElement(AuthGate, null, createElement("div", { id: "canvas" })));
    await flush(50);
    expect(historyLocked()).toBe(true);
    expect(window.history.length).toBe(len + 1);
    expect((window.history.state as Record<string, unknown>)[GUARD_KEY]).toBe(1);
    await act(async () => void (await rt.signOut()));
    await flush(50);
    expect(historyLocked()).toBe(false);
    expect(router.replace).toHaveBeenCalledWith("/login?signedOut=1");
  });

  it("/login while signed in never renders the form and bounces with router.replace(next) (mount, popstate, pageshow)", async () => {
    await signInAs();
    window.history.replaceState(null, "", "/login?next=%2F%3Fview%3Deditor");
    mount(createElement(LoginScreen));
    await flush(50);
    expect(host.querySelector("[data-login-bounce]")).toBeTruthy();
    expect(btn(/Sign in with Google/, host)).toBeUndefined();
    expect(router.replace).toHaveBeenCalledWith("/?view=editor");
    router.replace.mockClear();
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new Event("pageshow"));
    expect(router.replace).toHaveBeenCalledTimes(2);
  });

  it("/login after sign-out holds the lock (Back stays on /login)", async () => {
    window.history.replaceState(null, "", "/login?signedOut=1");
    mount(createElement(LoginScreen));
    await flush(50);
    expect(host.querySelector("[data-signed-out]")).toBeTruthy();
    expect(historyLocked()).toBe(true);
  });
});

// ------------------------------------------------------------------ 4. sign-out confirmation

describe("Sign out of Kanvas? confirmation", () => {
  async function openDialog(sync?: "error") {
    await signInAs();
    if (sync) useDrive.getState().set({ sync });
    const onClose = vi.fn();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
    const trigger = document.createElement("button");
    trigger.setAttribute("aria-label", "Google account: MIS");
    document.body.appendChild(trigger);
    trigger.focus();
    // The account card closes itself (as in the app) when the dialog opens.
    function Harness() {
      const [open, setOpen] = useState(true);
      return createElement("div", null, open && createElement(AccountPopover, { onClose: () => (onClose(), setOpen(false)) }), createElement(SignOutDialogHost));
    }
    act(() => root!.render(createElement(Harness)));
    click(btn(/^\s*Sign out\s*$/, host.querySelector("[data-account-popover]")!));
    await flush(30);
    return { onClose, trigger };
  }
  const dialog = () => document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');

  it("the account card's Sign out only opens the dialog: email + saved state, Cancel focused, nothing revoked", async () => {
    const { onClose } = await openDialog();
    expect(onClose).toHaveBeenCalled();
    expect(dialog()?.querySelector("h2")?.textContent).toBe(SIGN_OUT_TITLE);
    expect(dialog()?.textContent).toContain(MIS.emailAddress);
    expect(dialog()?.textContent).toContain(SAVED_TEXT);
    expect(dialog()?.className).toMatch(/max-w-\[calc\(100vw-24px\)\]/);
    expect(document.querySelector("[data-signout-backdrop]")?.className).toMatch(/backdrop-blur/);
    expect(document.activeElement?.textContent).toBe("Cancel");
    expect(gisRevoked).toHaveLength(0);
    expect(readSession()).not.toBeNull();
    expect(useDrive.getState().status).toBe("signedIn");
  });

  it("Cancel and Esc keep the session and return focus", async () => {
    const { trigger } = await openDialog();
    click(btn(/^Cancel$/, dialog()!));
    await flush(20);
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    useSignOutDialog.getState().open("signout");
    await flush(20);
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await flush(20);
    expect(dialog()).toBeNull();
    expect(gisRevoked).toHaveLength(0);
    expect(useDrive.getState().status).toBe("signedIn");
    expect(readSession()).not.toBeNull();
  });

  it("focus is trapped inside the dialog", async () => {
    await openDialog();
    const [cancel, confirm] = [...dialog()!.querySelectorAll("button")];
    confirm.focus();
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true })));
    expect(document.activeElement).toBe(cancel);
    act(() => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true })));
    expect(document.activeElement).toBe(confirm);
  });

  it("unsaved Drive changes are spelled out", async () => {
    await openDialog("error");
    expect(dialog()?.textContent).toContain(UNSAVED_TEXT);
  });

  it("only the confirm revokes, clears the session, releases the lock and replaces to /login", async () => {
    lockHistory();
    await openDialog();
    expect(historyLocked()).toBe(true);
    click(dialog()!.querySelector("[data-signout-confirm]"));
    await flush(200);
    expect(historyLocked()).toBe(false);
    expect(gisRevoked).toContain(LOGIN_TOKEN);
    expect(readSession()).toBeNull();
    expect(useDrive.getState().status).toBe("signedOut");
    expect(router.replace).toHaveBeenCalledWith("/login?signedOut=1");
    expect(dialog()).toBeNull();
  });

  it("Use another account with unsaved changes asks first (no silent drop); without, the chooser opens at once", async () => {
    await signInAs();
    useDrive.getState().set({ sync: "error" });
    const onClose = vi.fn();
    mount(createElement("div", null, createElement(AccountPopover, { onClose }), createElement(SignOutDialogHost)));
    gisCalls.length = 0;
    click(btn(/Use another account/, host));
    await flush(20);
    expect(gisCalls).toHaveLength(0);
    expect(dialog()?.querySelector("h2")?.textContent).toBe("Use another account?");
    expect(dialog()?.textContent).toContain(UNSAVED_TEXT);
    click(btn(/Choose account/, dialog()!));
    expect(gisCalls).toEqual([expect.objectContaining({ sync: true, prompt: "select_account" })]);
  });
});

// ------------------------------------------------------------------ 5. invariants kept

describe("invariants", () => {
  it("the route is a thin wrapper; the proxy never sends credentials and has no fetch of user-supplied URLs", () => {
    const route = src("app/api/share/view/route.ts");
    expect(route).toMatch(/handleShareRequest\(request\)/);
    const s = src("lib/server/shareView.ts");
    expect(s).toMatch(/redirect: "manual"/);
    expect(s).toMatch(/credentials: "omit"/);
    expect(s).not.toMatch(/authorization|process\.env\.(GOOGLE|NEXT_PUBLIC)/i);
    expect(s).toMatch(/let target = DRIVE_DOWNLOAD_BASE \+ id;/);
  });

  it("tokens stay memory-only; no auth backdoor or 'Continue offline' was added", () => {
    for (const f of ["components/viewer/SharedDesignView.tsx", "lib/sharedDesign.ts", "components/editor/drive/SignOutDialog.tsx", "lib/historyGuard.ts"]) {
      const s = src(f);
      expect(s, f).not.toMatch(/localStorage\.setItem|sessionStorage\.setItem|document\.cookie|console\./);
      expect(s, f).not.toMatch(/Continue offline/);
    }
    expect(src("components/auth/AuthGate.tsx")).not.toMatch(/searchParams|\?bypass|NODE_ENV/);
  });
});
