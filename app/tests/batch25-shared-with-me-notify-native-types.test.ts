import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 25 (B25-SHARED-WITH-ME-SMART-NOTIFY-NATIVE-DRIVE-TYPES):
 * 1. a share always emails the person: the branded Kanvas email when the server
 *    has SMTP (Drive's off), otherwise Drive's own email with the Kanvas link;
 *    GET /api/share/notify says only `{ smtpConfigured }`;
 * 2. "Shared with me" in Home and Projects (drive.readonly at sign-in), Batch 21
 *    roles: Can view → /view/<id>, Can edit → the editor as "editor", no delete;
 * 3. every design carries its type, description and thumbnail in Drive, and the
 *    owner's saves keep a native .pptx / .pdf companion next to it (never listed
 *    in Kanvas, never on the keystroke autosave path).
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search), usePathname: () => window.location.pathname }));

import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { useDrive } from "@/store/drive";
import { useEditor } from "@/store/editor";
import { useApp } from "@/store/app";
import { DESIGN_MIME, DRIVE_FULL_SCOPE, DRIVE_READONLY_SCOPE, KANVAS_APP_ORIGIN, OAUTH_SCOPES, WORKSPACE_DOMAIN, kanvasViewLink } from "@/lib/drive/config";
import type { GoogleOAuth2 } from "@/lib/drive/auth";
import { base64Url, designDescription, isCompanion, visibleFolderOf } from "@/lib/drive/repo";
import { DESIGN_TYPES, PDF_MIME, PPTX_MIME, classifyDesignType, designTypeOfFile, type NativeFile } from "@/lib/designType";
import { InFlightLimiter, RateLimiter } from "@/lib/security";
import { handleShareNotifyRequest, handleShareNotifyStatus } from "@/lib/server/shareEmail";
import * as rt from "@/components/editor/drive/driveRuntime";
import { ProjectsPanel } from "@/components/editor/panels/ProjectsPanel";
import { SHARED_EMPTY, SharedWithMeList, type SharedState } from "@/components/home/SharedWithMe";
import { createDocument, createShape } from "@/lib/factory";
import { serializeDocument } from "@/lib/io";
import type { EditorDocument } from "@/lib/schema";

/** Batch 26: the first bytes of a real .pptx (zip) / .pdf / .png. */
const NATIVE_HEAD: Record<string, Uint8Array<ArrayBuffer>> = { ".pptx": new Uint8Array([0x50, 0x4b, 0x03, 0x04]), ".pdf": new TextEncoder().encode("%PDF-1.7\n"), ".png": new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) };

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
const MIS = { displayName: "MIS Executive", emailAddress: "mis.executive@kahanievents.in" };
const OWNER = "yogesh.mulani@kahanievents.in";
const MATE = "salman.shaikh@kahanievents.in";
const SMTP_ENV = { SMTP_USER: "kanvas.bot@kahanievents.in", SMTP_PASS: "abcd efgh ijkl mnop", SMTP_HOST: "smtp.secret-host.example" };

// ------------------------------------------------------------------ harness

let fake: ReturnType<typeof createFakeDrive>;
type Call = { method: string; url: string };
let calls: Call[];
let gisCalls: string[];
/** What GET /api/share/notify answers in the browser tests (the real handler, this env). */
let probeEnv: Record<string, string>;
let notifyPosts: number;

function installGis() {
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return {
        requestAccessToken() {
          gisCalls.push(cfg.scope);
          const s = cfg.scope.split(" ");
          const tok = FAKE_TOKEN + (s.includes(DRIVE_FULL_SCOPE) ? "~rw" : s.includes(DRIVE_READONLY_SCOPE) ? "~ro" : "");
          setTimeout(() => cfg.callback({ access_token: tok, expires_in: 3599, scope: cfg.scope }), 0);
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
const btn = (re: RegExp, scope: ParentNode = document.body) => [...scope.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? ""));
const deck = (title: string, w = 1920, h = 1080): EditorDocument => {
  const d = createDocument();
  return { ...d, title, size: { width: w, height: h }, pages: [{ ...d.pages[0], elements: [createShape("rect", 10, 10)] }] };
};
const sharedFile = (name: string, role: "writer" | "reader", appProperties?: Record<string, string>) =>
  fake.addForeignFile({ name, owner: OWNER, ownerName: "Yogesh Mulani", content: serializeDocument(deck(name)), shares: [{ email: MIS.emailAddress, role }], appProperties });
async function signIn() {
  await rt.signIn();
  expect(useDrive.getState().status, String(useDrive.getState().authError)).toBe("signedIn");
}
/** Every request whose URL matches. */
const hits = (re: RegExp, method?: string) => calls.filter((c) => re.test(c.url) && (!method || c.method === method));

beforeEach(async () => {
  fake = createFakeDrive({ user: { ...MIS } });
  calls = [];
  gisCalls = [];
  probeEnv = { ...SMTP_ENV };
  notifyPosts = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url });
      if (url === "/api/share/notify") {
        if (method === "GET") {
          const r = handleShareNotifyStatus(new Request("http://127.0.0.1:3101/api/share/notify", { headers: { "sec-fetch-site": "same-origin" } }), { env: probeEnv, ipLimiter: new RateLimiter(1000, 60_000) });
          return new Response(r.body, { status: r.status, headers: r.headers });
        }
        notifyPosts++;
        return Response.json({ sent: true });
      }
      return fake.fetch(url, init);
    }),
  );
  installGis();
  window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: WORKSPACE_DOMAIN };
  rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0xfb, 0xff, 0xfe]);
  // Batch 26: a stand-in export that starts with the real magic bytes (fake-drive rejects anything else).
  rt.companionExport.build = async (_doc, native) => new Blob([NATIVE_HEAD[native.ext], "native-bytes"], { type: native.mime });
  await rt.signOut();
  useEditor.getState().newDocument();
  localStorage.clear();
  router.push.mockClear();
  router.replace.mockClear();
});
afterEach(async () => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  await rt.signOut();
  vi.unstubAllGlobals();
  delete window.__EASEL_GOOGLE__;
  delete window.google;
  document.body.innerHTML = "";
});

// ------------------------------------------------------------------ 1. guaranteed share notifications

describe("1. GET /api/share/notify: { smtpConfigured } only", () => {
  const get = (env: Record<string, string>, headers: Record<string, string> = {}, method = "GET") =>
    handleShareNotifyStatus(new Request("http://127.0.0.1:3101/api/share/notify", { method, headers }), { env, ipLimiter: new RateLimiter(1000, 60_000) });

  it("false without SMTP_USER / SMTP_PASS, true with both; the body is exactly that boolean (no env value)", () => {
    for (const [env, want] of [[{}, false], [{ SMTP_USER: "kanvas.bot@kahanievents.in" }, false], [{ SMTP_PASS: "x" }, false], [SMTP_ENV, true]] as const) {
      const r = get(env);
      expect(r.status).toBe(200);
      expect(r.body).toBe(JSON.stringify({ smtpConfigured: want }));
    }
    const body = get(SMTP_ENV).body;
    for (const secret of Object.values(SMTP_ENV)) expect(body).not.toContain(secret);
    expect(Object.keys(JSON.parse(body))).toEqual(["smtpConfigured"]);
    expect(body).not.toMatch(/host|user|pass|kanvas\.bot|secret|465|587/i);
  });

  it("private, no-store, nosniff; a cross-site browser request is refused (403) without saying anything", () => {
    const ok = get(SMTP_ENV, { "sec-fetch-site": "same-origin" });
    expect(ok.headers).toMatchObject({ "cache-control": "private, no-store", "x-content-type-options": "nosniff" });
    const x = get(SMTP_ENV, { "sec-fetch-site": "cross-site" });
    expect([x.status, x.body]).toEqual([403, JSON.stringify({ sent: false, code: "CROSS_SITE" })]);
    expect(x.headers["cache-control"]).toBe("private, no-store");
  });

  it("the POST handler is unchanged: GET never reaches it (405 there), and the route sends GET to the probe only", async () => {
    const r = await handleShareNotifyRequest(new Request("http://127.0.0.1:3101/api/share/notify", { method: "GET" }), { env: SMTP_ENV, ipLimiter: new RateLimiter(1000, 60_000), inFlight: new InFlightLimiter(8) });
    expect(r.status).toBe(405);
    const route = src("app/api/share/notify/route.ts");
    expect(route).toContain("export const GET = status;");
    expect(route).toContain("export const POST = send;");
    expect(src("lib/server/shareEmail.ts")).toMatch(/return reply\(200, \{ smtpConfigured: smtpConfig\(deps\.env \?\? process\.env\) !== null \}\);/);
  });
});

describe("1. addPerson: exactly one email, never a silent share", () => {
  it("SMTP unset → Drive emails (sendNotificationEmail=true) with the direct Kanvas /view link; no branded POST", async () => {
    probeEnv = {};
    await signIn();
    useEditor.getState().loadDocument(deck("Trial"));
    const id = await rt.ensureSavedForSharing();
    const p = await rt.addPerson(id, MATE, "writer");
    expect(p.emailVia).toBe("drive");
    const create = hits(/\/permissions\?/, "POST");
    expect(create).toHaveLength(1);
    const q = new URL(create[0].url).searchParams;
    expect(q.get("sendNotificationEmail")).toBe("true");
    expect(q.get("emailMessage")).toBe(`Shared a Kanvas design with you.\n\nOpen directly in Kanvas:\n${KANVAS_APP_ORIGIN}/view/${id}`);
    expect(rt.driveShareMessage(id)).toContain(`https://kanvas-kahani.vercel.app/view/${id}`);
    expect(notifyPosts).toBe(0);
    expect(fake.files.get(id).permissions.find((x: { emailAddress?: string }) => x.emailAddress === MATE)).toMatchObject({ role: "writer", notified: true });
  });

  it("SMTP configured → Drive's email off (sendNotificationEmail=false, no emailMessage); the caller sends the branded one", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Trial"));
    const id = await rt.ensureSavedForSharing();
    expect((await rt.addPerson(id, MATE, "reader")).emailVia).toBe("kanvas");
    const q = new URL(hits(/\/permissions\?/, "POST")[0].url).searchParams;
    expect(q.get("sendNotificationEmail")).toBe("false");
    expect(q.has("emailMessage")).toBe(false);
    expect(await rt.notifyShareEmail(id, MATE, "reader", "Trial")).toBe("sent");
    expect(notifyPosts).toBe(1);
  });

  it("a probe failure (network / 5xx / junk) falls back to Drive's email, and isn't cached", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Trial"));
    const id = await rt.ensureSavedForSharing();
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => (input === "/api/share/notify" ? new Response("oops", { status: 500 }) : real(input, init))));
    expect(await rt.shareEmailCapability()).toBe(false);
    vi.stubGlobal("fetch", real);
    expect(await rt.shareEmailCapability()).toBe(true);
    expect((await rt.addPerson(id, MATE, "reader")).emailVia).toBe("kanvas");
  });

  it("Batch 20 / 21 still first: a non-company address or a non-owner never reaches the probe or Drive", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Trial"));
    const id = await rt.ensureSavedForSharing();
    const before = calls.length;
    await expect(rt.addPerson(id, "friend@gmail.com", "reader")).rejects.toMatchObject({ kind: "invalid" });
    const after = calls.slice(before);
    expect(after.filter((c) => c.url === "/api/share/notify" || /\/permissions/.test(c.url))).toEqual([]);
  });
});

// ------------------------------------------------------------------ 2. Shared with me

describe("2. Shared with me: data, scope and Batch 21 roles", () => {
  it("Batch 26: sign-in asks for drive (covers drive.readonly for Shared with me), so Can edit opens in one click", () => {
    expect(OAUTH_SCOPES.split(" ")).toEqual(["https://www.googleapis.com/auth/drive.file", DRIVE_FULL_SCOPE, "openid", "email"]);
    expect(OAUTH_SCOPES).not.toContain(DRIVE_READONLY_SCOPE);
  });

  it("listSharedWithMeDesigns: the exact safe query, newest first; companions and own files dropped; roles from rbac", async () => {
    const edit = sharedFile("Trial", "writer", { w: "1920", h: "1080", kanvasType: "presentation" });
    const view = sharedFile("Client poster", "reader", { w: "1414", h: "2000" });
    sharedFile("Trial.pptx", "reader", { kanvasCompanion: "true" }); // a companion that slipped in with the design MIME
    fake.addForeignFile({ name: "Not shared with me", owner: OWNER, content: "{}", shares: [{ email: "someone@kahanievents.in", role: "reader" }] });
    fake.addForeignFile({ name: "Link only", owner: OWNER, content: "{}", anyone: true });
    await signIn();
    const list = await rt.listSharedWithMe();
    const q = new URL(hits(/\/drive\/v3\/files\?/).find((c) => c.url.includes("sharedWithMe"))!.url).searchParams;
    expect(q.get("q")).toBe(`sharedWithMe = true and trashed = false and mimeType = '${DESIGN_MIME}'`);
    expect(q.get("orderBy")).toBe("modifiedTime desc");
    expect(q.get("fields")).toMatch(/ownedByMe,owners\(emailAddress,displayName\),capabilities\(canEdit/);
    expect(list.map((s) => [s.file.id, s.role, s.type.label, s.owner.name])).toEqual(
      expect.arrayContaining([
        [edit.id, "editor", "Presentation (PPT)", "Yogesh Mulani"],
        [view.id, "viewer", "Poster", "Yogesh Mulani"],
      ]),
    );
    expect(list).toHaveLength(2);
  });

  it("a drive.file-only token can't list anyone else's files (fake Drive, like real Drive)", async () => {
    sharedFile("Trial", "writer");
    const r = await fake.fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`sharedWithMe = true and mimeType = '${DESIGN_MIME}'`)}&fields=files(id)`, { headers: { authorization: `Bearer ${FAKE_TOKEN}` } });
    expect(r.status).toBe(200);
    expect((await r.json()).files).toEqual([]);
  });

  it("My designs (Home) is owned-only: a design shared with me is not listed there", async () => {
    sharedFile("Trial", "writer");
    await signIn();
    useEditor.getState().loadDocument(deck("Mine"));
    await rt.saveNow({ thumbnail: true });
    const mine = await rt.getRepo().listRecentDesigns();
    expect(mine.map((f) => f.name)).toEqual(["Mine"]);
    expect(hits(/'me' in owners/).length + hits(/%27me%27\+in\+owners|%27me%27%20in%20owners/).length).toBeGreaterThan(0);
  });

  it("Projects › Shared with me: owner name, type pill, Can edit / Can view badges, 0 delete / trash / rename / move / share controls", async () => {
    sharedFile("Trial", "writer", { w: "1920", h: "1080" });
    sharedFile("Client poster", "reader", { w: "1414", h: "2000" });
    await signIn();
    mount(createElement(ProjectsPanel));
    await flush();
    act(() => btn(/^Shared with me$/)!.click());
    await flush(150);
    const panel = document.querySelector("[data-shared-with-me]")!;
    const rows = [...panel.querySelectorAll("[data-shared-card]")];
    expect(rows).toHaveLength(2);
    expect(panel.textContent).toContain("Shared by Yogesh Mulani");
    expect([...panel.querySelectorAll("[data-shared-role]")].map((b) => b.textContent).sort()).toEqual(["Can edit", "Can view"]);
    expect(panel.querySelector('[data-shared-role="editor"]')!.className).toContain("bg-violet-100");
    expect([...panel.querySelectorAll("[data-design-type]")].map((b) => b.textContent).sort()).toEqual(["Poster", "Presentation (PPT)"]);
    const names = [...panel.querySelectorAll("button, [role=menuitem]")].map((b) => `${b.getAttribute("aria-label") ?? ""} ${b.textContent ?? ""}`);
    expect(names.filter((n) => /trash|delete|remove|rename|\bmove\b|\bshare\b|more options/i.test(n))).toEqual([]);
  });

  it("clicking Can view → /view/<id> (never the editor); Can edit → the editor as 'editor' in one click (Batch 26: no second popup)", async () => {
    const view = sharedFile("Client poster", "reader");
    const edit = sharedFile("Trial", "writer");
    await signIn();
    mount(createElement(ProjectsPanel));
    await flush();
    act(() => btn(/^Shared with me$/)!.click());
    await flush(150);
    act(() => btn(/^Open shared design Client poster$/)!.click());
    expect(router.push).toHaveBeenCalledWith(`/view/${view.id}`);
    expect(useDrive.getState().fileId).not.toBe(view.id);
    gisCalls = [];
    act(() => btn(/^Open shared design Trial$/)!.click());
    expect(gisCalls).toHaveLength(0); // drive came with sign-in: no consent popup on the click
    await flush(300);
    expect(useDrive.getState().fileId).toBe(edit.id);
    expect(rt.activeFileRole()).toBe("editor");
    expect(useApp.getState().view).toBe("editor");
    expect(router.push).not.toHaveBeenCalledWith(`/view/${edit.id}`);
  });

  it("SharedWithMeList (Home grid): empty state names the workspace domain; 'Allow access' when drive.readonly was declined", () => {
    const state = (o: Partial<SharedState>): SharedState => ({ items: [], error: null, loading: false, needsAccess: false, reload: () => undefined, ...o });
    mount(createElement(SharedWithMeList, { state: state({}), layout: "grid" }));
    expect(document.querySelector("[data-shared-empty]")!.textContent).toContain(SHARED_EMPTY);
    expect(SHARED_EMPTY).toBe("No designs shared with you yet. Designs teammates share with your @kahanievents.in account appear here.");
    act(() => root!.render(createElement(SharedWithMeList, { state: state({ needsAccess: true, items: null }), layout: "grid" })));
    expect(btn(/^Allow access$/)).toBeTruthy();
  });

  it("Home: 'My designs | Shared with me' tabs with a live count badge, the shared grid on the second tab", () => {
    const home = src("components/home/HomeDashboard.tsx");
    expect(home).toMatch(/role="tablist" aria-label="Your designs"/);
    expect(home).toMatch(/"My designs"[\s\S]{0,120}Shared<span className="max-sm:sr-only"> with me<\/span>/); // accessible name stays "Shared with me" at 375 px
    expect(home).toMatch(/data-shared-count=\{sharedCount\}/);
    expect(home).toContain('<SharedWithMeList state={shared} layout="grid" filter={query} newTab />'); // Batch 34: + name-only filter; Batch 35: opens in a new tab
    expect(src("components/editor/panels/ProjectsPanel.tsx")).toContain('<SharedWithMeList state={shared} layout="rows" filter={q} />');
    expect(src("components/home/SharedWithMe.tsx")).not.toMatch(/trashFile|deleteForever|removePermission|renameFile|moveFile|Trash2/);
  });
});

// ------------------------------------------------------------------ 3. types, metadata, native companion

describe("3. design type classifier", () => {
  it("16:9 → Presentation (PPT) / .pptx / the PowerPoint MIME; A4 / Letter → Document .pdf; square → Social Post; 9:16 → Story / Reel", () => {
    for (const [w, h] of [[1920, 1080], [1280, 720], [960, 540], [3840, 2160]]) expect(classifyDesignType({ width: w, height: h })).toEqual({ key: "presentation", label: "Presentation (PPT)", nativeExt: ".pptx", nativeMime: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
    expect(PPTX_MIME).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
    for (const [w, h] of [[794, 1123], [1123, 794], [816, 1056], [2480, 3508]]) expect(classifyDesignType({ width: w, height: h })).toMatchObject({ key: "document", nativeExt: ".pdf", nativeMime: PDF_MIME });
    // Batch 26: a single-page social post / story is a PNG (a multi-page one still gets a PDF: nativeFileFor).
    expect(classifyDesignType({ width: 1080, height: 1080 })).toMatchObject({ key: "social", label: "Social Post", nativeExt: ".png", nativeMime: "image/png" });
    expect(classifyDesignType({ width: 1080, height: 1920 })).toMatchObject({ key: "story", label: "Story / Reel", nativeExt: ".png" });
    expect(classifyDesignType({ width: 1414, height: 2000 }).label).toBe("Poster");
    expect(classifyDesignType({ width: 1275, height: 1650 }).label).toBe("Flyer");
    expect(classifyDesignType({ width: 1200, height: 628 }).label).toBe("Custom");
    for (const bad of [null, {}, { width: "x", height: 3 }, { width: -1, height: 5 }]) expect(classifyDesignType(bad as never)).toBe(DESIGN_TYPES.custom);
  });
  it("designTypeOfFile: the stored kanvasType wins (only known keys), else the stored w / h (old schemaVersion 1 files)", () => {
    expect(designTypeOfFile({ appProperties: { kanvasType: "document", w: "1920", h: "1080" } }).key).toBe("document");
    expect(designTypeOfFile({ appProperties: { kanvasType: "__proto__", w: "1920", h: "1080" } }).key).toBe("presentation");
    expect(designTypeOfFile({ appProperties: { w: "1080", h: "1920" } }).key).toBe("story");
    expect(designTypeOfFile(undefined).key).toBe("custom");
  });
});

describe("3. Drive metadata, thumbnail and the native companion", () => {
  it("a save writes kanvasType / kanvasLabel, the 'Open in Kanvas' description and a base64url Page-1 thumbnail; schemaVersion 1 content unchanged", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Trial"));
    await rt.saveNow({ thumbnail: true });
    const id = useDrive.getState().fileId!;
    const f = fake.files.get(id);
    expect(f.mimeType).toBe(DESIGN_MIME);
    expect(f.appProperties).toMatchObject({ easel: "design", schemaVersion: "1", kanvasApp: "true", kanvasType: "presentation", kanvasLabel: "Presentation (PPT)" });
    expect(f.description).toBe(`Kanvas Presentation (PPT) · Open in Kanvas: ${kanvasViewLink(id)}`);
    expect(designDescription(DESIGN_TYPES.presentation, id)).toBe(f.description);
    expect(f.thumbnailLink).toMatch(/^data:image\/png;base64,/);
    expect(JSON.parse(fake.text(id))).toMatchObject({ schemaVersion: 1, title: "Trial" });
    const enc = base64Url(new Uint8Array([0xfb, 0xff, 0xfe, 0x3e, 0x3f]));
    expect(enc).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("explicit Save / Share sync one <Title>.pptx (PowerPoint MIME, kanvasCompanion) next to the design, updated in place; never listed in Kanvas", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Trial"));
    await rt.saveWithFeedback();
    expect(await rt.syncCompanionNow()).toBe(true);
    const id = useDrive.getState().fileId!;
    const companions = () => [...fake.files.values()].filter((x) => x.appProperties?.kanvasCompanion === "true");
    expect(companions()).toHaveLength(1);
    const c = companions()[0];
    expect(c).toMatchObject({ name: "Trial.pptx", mimeType: PPTX_MIME, appProperties: { easel: "companion", kanvasCompanion: "true", kanvasSourceId: id, kanvasType: "presentation" } });
    // Batch 26: the native file sits in the visible folder; the JSON source in its .kanvas/.
    expect(c.parents).toEqual([visibleFolderOf(fake.files.get(id))]);
    expect(fake.files.get(fake.files.get(id).parents[0]).name).toBe(".kanvas");
    useEditor.getState().setTitle("Trial v2");
    await rt.saveNow();
    await rt.ensureSavedForSharing();
    await rt.syncCompanionNow();
    expect(companions()).toHaveLength(1);
    expect(companions()[0]).toMatchObject({ id: c.id, name: "Trial v2.pptx" });
    // Kanvas lists: no duplicate card for the companion.
    const root = useDrive.getState().folderId ?? useDrive.getState().rootId!;
    const listing = await rt.getRepo().listFolder(root);
    expect(listing.designs.map((d) => d.id)).toEqual([id]);
    expect((await rt.getRepo().listRecentDesigns()).map((d) => d.id)).toEqual([id]);
    expect(isCompanion(companions()[0])).toBe(true);
  });

  it("a non-presentation syncs a .pdf; a type change replaces the old companion (still one)", async () => {
    await signIn();
    useEditor.getState().loadDocument(deck("Menu card", 794, 1123));
    await rt.saveWithFeedback();
    await rt.syncCompanionNow();
    const companions = () => [...fake.files.values()].filter((x) => x.appProperties?.kanvasCompanion === "true");
    expect(companions().map((x) => [x.name, x.mimeType])).toEqual([["Menu card.pdf", PDF_MIME]]);
  });

  it("the keystroke autosave never exports inline: the companion waits for COMPANION_IDLE_MS (Batch 26: 4 s) after the last save", async () => {
    const build = vi.fn(async (_d: EditorDocument, t: NativeFile) => new Blob([NATIVE_HEAD[t.ext], "x"], { type: t.mime }));
    rt.companionExport.build = build;
    await signIn();
    useEditor.getState().loadDocument(deck("Trial"));
    await rt.saveNow();
    useEditor.getState().setTitle("Trial edited");
    await rt.saveNow();
    expect(build).not.toHaveBeenCalled();
    expect(rt.COMPANION_IDLE_MS).toBe(4_000);
    expect(src("components/editor/drive/driveRuntime.ts")).toMatch(/scheduleCompanionSync\(!fileId \|\| recreated \? FIRST_COMPANION_MS : COMPANION_IDLE_MS\)/);
  });

  it("export failure is isolated: the design save succeeds and stays 'saved', nothing is thrown", async () => {
    rt.companionExport.build = async () => {
      throw new Error("pptx exploded");
    };
    await signIn();
    useEditor.getState().loadDocument(deck("Trial"));
    expect(await rt.saveWithFeedback()).toBe(true);
    expect(await rt.syncCompanionNow()).toBe(false);
    expect(useDrive.getState()).toMatchObject({ sync: "saved", syncError: null });
    // Batch 26: never silent: the failure is recorded (and retried) for the status line.
    expect(useDrive.getState().native).toMatchObject({ state: "retrying", ext: "PPTX", error: expect.stringContaining("pptx exploded") });
    expect([...fake.files.values()].filter((x) => x.appProperties?.kanvasCompanion === "true")).toHaveLength(0);
  });

  it("owner only: an editor saving a teammate's shared design never creates a companion", async () => {
    const edit = sharedFile("Trial", "writer");
    await rt.signIn({ scopes: [DRIVE_FULL_SCOPE] });
    expect(await rt.openDesign(edit.id)).toBe("editor");
    expect(useDrive.getState().folderId).toBeNull(); // never the owner's private folder (no 404 probe of it)
    useEditor.getState().setTitle("Trial (edited by MIS)");
    expect(await rt.saveWithFeedback()).toBe(true);
    expect(useDrive.getState().folderId).toBeNull(); // the save didn't adopt the owner's folder either
    expect(hits(/\/files\/foreign-root/)).toEqual([]);
    expect(await rt.syncCompanionNow()).toBe(false);
    expect(await rt.syncNativeDriveCopy(useEditor.getState().doc, edit.id, "foreign-root")).toBe(false);
    expect([...fake.files.values()].filter((x) => x.appProperties?.kanvasCompanion === "true")).toHaveLength(0);
  });
});

describe("no new packages", () => {
  it("package.json dependencies are the Batch 23 set", () => {
    const p = JSON.parse(src("package.json")) as { dependencies: Record<string, string> };
    expect(Object.keys(p.dependencies).sort()).toEqual(["@imgly/background-removal", "@tesseract.js-data/eng", "dompurify", "gifenc", "jszip", "lucide-react", "nanoid", "next", "nodemailer", "pdf-lib", "pdfjs-dist", "pptxgenjs", "react", "react-dom", "tesseract.js", "zod", "zundo", "zustand"]); // Batch 35: + pdfjs-dist (lazy, self-hosted PDF import; the only package added)
  });
});
