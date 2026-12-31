/* eslint-disable @typescript-eslint/no-explicit-any -- route answers are read as loose JSON in assertions */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { InFlightLimiter, RateLimiter } from "@/lib/security";
import {
  AUDIT_FILE_NAME,
  GoogleTeamDriver,
  IdentityCache,
  LocalTeamDriver,
  SEARCH_Q_MAX,
  SYSTEM_FOLDER_NAME,
  TeamDriveService,
  cleanSearchQuery,
  handleTeamDrive,
  teamSearchQuery,
  type TeamDeps,
} from "@/lib/server/teamDrive";
import { createDocument, createShape } from "@/lib/factory";
import { parseDocument } from "@/lib/io";
import { accountStatus } from "@/lib/home";
import { useEditor } from "@/store/editor";
import { useApp } from "@/store/app";
import { useDrive } from "@/store/drive";
import { DEFAULT_PREFS, PREFS_KEY, STARS_KEY, parsePrefs, parseStars, starKey, toggleStarIn, useWorkspace, useWorkspaceNav } from "@/store/workspace";
import { VERSION_LIMIT, addVersion, listVersions, memoryVersionStore, parseVersions, saveVersion, setVersionStore } from "@/lib/versionHistory";
import { photoCanvasSize } from "@/components/home/homeActions";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

/**
 * Batch 34 (B34-ACCOUNT-REBRAND-NAME-SEARCH-FILE-MENU-CANVA-HOME):
 * 1. GET /api/team-drive/search: recursive name search, exact breadcrumbs, `_kanvas_system` / audit log hidden,
 *    anti-IDOR containment, auth / cross-site / rate-limit / q clamp / Drive quote escaping / no secret leaks.
 * 2. Version history (cap 20, one atomic undo step), Star persistence, workspace prefs, Photo editor sizing,
 *    the Canva-style File menu (items present, no desktop-app bloat) and the clean account popover.
 */

const IDS: Record<string, Record<string, unknown>> = {
  "tok-a-1234567890": { email: "a@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Asha" },
  "tok-gmail-1234567": { email: "x@gmail.com", email_verified: true, name: "X" },
};
const A = "tok-a-1234567890";
const GMAIL = "tok-gmail-1234567";
const userinfoFetch = vi.fn(async (_url: string, init?: RequestInit) => {
  const t = (new Headers(init?.headers).get("authorization") ?? "").slice(7);
  return IDS[t] ? new Response(JSON.stringify({ sub: "1", ...IDS[t] }), { status: 200 }) : new Response("{}", { status: 401 });
});

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const URL0 = "http://127.0.0.1:3101";
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));

let deps: TeamDeps;
let svc: TeamDriveService;
let driver: LocalTeamDriver;
let ids: Record<string, string>;

async function tree() {
  const dir = mkdtempSync(join(tmpdir(), "kanvas-b34-"));
  dirs.push(dir);
  driver = new LocalTeamDriver(dir);
  svc = new TeamDriveService(driver);
  const caller = { email: "a@kahanievents.in", name: "Asha", admin: false };
  const root = await driver.rootId();
  const clientA = await svc.createFolder(root, "Client A", caller);
  const wedding = await svc.createFolder(clientA.id, "Wedding", caller);
  const invite = await svc.saveDesign(wedding.id, "invite", { ...createDocument(800, 600), title: "invite" }, caller);
  const mandap = await driver.createFile(wedding.id, "mandap.png", "image/png", PNG, { kind: "upload", creatorEmail: caller.email, creatorName: "Asha" });
  const up = await svc.uploadImage(PNG, "image/png", "wedding-venue.png", caller);
  // Hidden system data (the audit log) and its subtree; something outside the library entirely.
  const sys = await driver.createFolder(root, SYSTEM_FOLDER_NAME, { kind: "system", creatorEmail: "system@kahanievents.in" });
  await driver.createFile(sys.id, AUDIT_FILE_NAME, "application/json", new TextEncoder().encode("[]"), { kind: "system", creatorEmail: "system@kahanievents.in" });
  await driver.createFolder(sys.id, "Wedding audit archive", { kind: "folder", creatorEmail: "system@kahanievents.in" });
  await driver.createFolder("outsideParent00001", "Wedding outside", { kind: "folder", creatorEmail: "x@kahanievents.in" });
  ids = { root, clientA: clientA.id, wedding: wedding.id, invite: invite.id, mandap: mandap.id, upload: up.id, sys: sys.id };
  deps = {
    env: { KANVAS_TEAM_DRIVE_LOCAL_DIR: dir, KANVAS_TEAM_ADMIN_EMAILS: "boss@kahanievents.in", AUTH_SESSION_SECRET: "s".repeat(40) },
    fetch: userinfoFetch as unknown as TeamDeps["fetch"],
    service: svc,
    ipLimiter: new RateLimiter(100000, 60_000),
    fileLimiter: new RateLimiter(100000, 60_000),
    writeLimiter: new RateLimiter(100000, 60_000),
    searchLimiter: new RateLimiter(100000, 60_000),
    inFlight: new InFlightLimiter(16),
    identityCache: new IdentityCache(),
  };
}

async function search(q: string, o: { token?: string; site?: string; extra?: Partial<TeamDeps>; method?: string } = {}) {
  const h: Record<string, string> = { "sec-fetch-site": o.site ?? "same-origin", host: "127.0.0.1:3101" };
  if (o.token !== undefined) h.authorization = `Bearer ${o.token}`;
  const r = await handleTeamDrive(new Request(`${URL0}/api/team-drive/search?q=${encodeURIComponent(q)}`, { method: o.method ?? "GET", headers: h }), "search", null, { ...deps, ...(o.extra ?? {}) });
  const text = typeof r.body === "string" ? r.body : "";
  return { status: r.status, headers: r.headers, body: text, json: text ? (JSON.parse(text) as Record<string, any>) : null };
}

// ---------------------------------------------------------------- 1. search

describe("Batch 34 · recursive Kahani Team name search (GET /api/team-drive/search)", () => {
  beforeEach(async () => {
    await tree();
  });

  it("finds a nested design, upload and folder with exact breadcrumbs from Kanvas", async () => {
    const r = await search("invite", { token: A });
    expect(r.status).toBe(200);
    expect(r.json!.total).toBe(1);
    const hit = r.json!.items[0];
    expect(hit).toMatchObject({ id: ids.invite, name: "invite", kind: "design", parentId: ids.wedding, creatorName: "Asha" });
    expect(hit.path).toEqual(["Kanvas", "Client A", "Wedding"]);
    expect(hit.pathIds).toEqual([ids.root, ids.clientA, ids.wedding]);

    const m = await search("mandap", { token: A });
    expect(m.json!.items.map((i: any) => [i.kind, i.path])).toEqual([["upload", ["Kanvas", "Client A", "Wedding"]]]);
    const u = await search("venue", { token: A });
    expect(u.json!.items.map((i: any) => [i.name, i.path])).toEqual([["wedding-venue.png", ["Kanvas", "Uploads"]]]);

    // "wedding": the folder (exact, ranked first) and the upload; never the system or outside copies.
    const w = await search("Wedding", { token: A });
    expect(w.json!.items.map((i: any) => i.name)).toEqual(["Wedding", "wedding-venue.png"]);
    expect(w.json!.items[0]).toMatchObject({ kind: "folder", path: ["Kanvas", "Client A"] });
    expect(r.headers["cache-control"]).toBe("private, no-store");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("_kanvas_system, the audit log and everything under them are never returned (0 matches)", async () => {
    for (const q of ["_kanvas", "_kanvas_system", "audit", "_kanvas_audit_log.json", "archive", "kanvas_audit"]) {
      const r = await search(q, { token: A });
      expect(r.status, q).toBe(200);
      expect(r.json!.total, q).toBe(0);
      expect(r.body, q).not.toContain(ids.sys);
    }
  });

  it("anti-IDOR: an item whose parent chain doesn't reach the root (or loops) is dropped", async () => {
    const loopA = await driver.createFolder("loopParentB00001", "Wedding loop", { kind: "folder", creatorEmail: "x@kahanievents.in" });
    expect(loopA.name).toBe("Wedding loop");
    const r = await search("wedding", { token: A });
    expect(r.json!.items.map((i: any) => i.name)).not.toContain("Wedding outside");
    expect(r.json!.items.map((i: any) => i.name)).not.toContain("Wedding loop");
    expect(r.json!.items.map((i: any) => i.name)).not.toContain("Wedding audit archive");
  });

  it("auth: none → 401, @gmail.com → 403, cross-site → 403, POST → 405", async () => {
    expect((await search("invite")).status).toBe(401);
    expect((await search("invite", { token: GMAIL })).json).toEqual({ ok: false, code: "NOT_WORKSPACE" });
    expect((await search("invite", { token: GMAIL })).status).toBe(403);
    expect((await search("invite", { token: A, site: "cross-site" })).json).toEqual({ ok: false, code: "CROSS_SITE" });
    expect((await search("invite", { token: A, method: "POST" })).status).toBe(405);
  });

  it("q: trimmed, control characters dropped, clamped to 100; empty q answers [] without scanning", async () => {
    expect(cleanSearchQuery("  in\u0000vi\nte  ")).toBe("in vi te");
    expect(cleanSearchQuery("x".repeat(500))).toHaveLength(SEARCH_Q_MAX);
    expect(cleanSearchQuery(42)).toBe("");
    const spy = vi.spyOn(driver, "searchName");
    const empty = await search("   ", { token: A });
    expect(empty.json).toMatchObject({ items: [], total: 0 });
    expect(spy).not.toHaveBeenCalled();
    await search(`invite${"z".repeat(300)}`, { token: A });
    expect(spy.mock.calls[0][0]).toHaveLength(SEARCH_Q_MAX);
  });

  it("Drive q= is always an escaped literal (quote / backslash injection can't add clauses)", () => {
    expect(teamSearchQuery("a' or '1'='1")).toBe("name contains 'a\\' or \\'1\\'=\\'1' and trashed = false");
    expect(teamSearchQuery("x\\' or trashed = true or name contains '")).toBe("name contains 'x\\\\\\' or trashed = true or name contains \\'' and trashed = false");
  });

  it("per-user rate limit: 60 / 10 min → 429 + Retry-After", async () => {
    const searchLimiter = new RateLimiter(2, 10 * 60_000);
    expect((await search("invite", { token: A, extra: { searchLimiter } })).status).toBe(200);
    expect((await search("invite", { token: A, extra: { searchLimiter } })).status).toBe(200);
    const third = await search("invite", { token: A, extra: { searchLimiter } });
    expect(third.status).toBe(429);
    expect(Number(third.headers["retry-after"])).toBeGreaterThan(0);
    const src = readFileSync(join(__dirname, "../lib/server/teamDrive.ts"), "utf8");
    expect(src).toContain("teamSearchLimiter = new RateLimiter(60, 10 * 60_000)");
    expect(readFileSync(join(__dirname, "../app/api/team-drive/search/route.ts"), "utf8")).not.toMatch(/export const runtime/);
  });

  it("Google driver: one escaped allDrives query; foreign / system hits dropped; Drive errors are bare codes, no secrets", async () => {
    const ROOT = "rootFolder00001";
    const F = "application/vnd.google-apps.folder";
    const files: Record<string, any> = {
      clientA00000001: { id: "clientA00000001", name: "Client A", mimeType: F, parents: [ROOT] },
      wedding00000001: { id: "wedding00000001", name: "Wedding", mimeType: F, parents: ["clientA00000001"] },
      invite000000001: { id: "invite000000001", name: "invite.kanvas.json", mimeType: "application/json", parents: ["wedding00000001"], appProperties: { kanvasKind: "design", kanvasUploaderEmail: "a@kahanievents.in" } },
      system000000001: { id: "system000000001", name: "_kanvas_system", mimeType: F, parents: [ROOT], appProperties: { kanvasKind: "system" } },
      inviteSys000001: { id: "inviteSys000001", name: "invite notes.kanvas.json", mimeType: "application/json", parents: ["system000000001"], appProperties: { kanvasKind: "design" } },
      foreign00000001: { id: "foreign00000001", name: "invite.kanvas.json", mimeType: "application/json", parents: ["elsewhere000001"] },
    };
    const seenQ: string[] = [];
    const f = vi.fn(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "ya29.SECRET-ACCESS", expires_in: 3600 }), { status: 200 });
      const u = new URL(url);
      const m = /\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
      if (m) return files[m[1]] ? new Response(JSON.stringify(files[m[1]])) : new Response("{}", { status: 404 });
      const q = u.searchParams.get("q") ?? "";
      seenQ.push(`${q}|${u.searchParams.get("corpora")}|${u.searchParams.get("supportsAllDrives")}|${u.searchParams.get("includeItemsFromAllDrives")}`);
      if (q.includes("boom")) return new Response("ya29.SECRET-ACCESS stack trace", { status: 500 });
      const term = /^name contains '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1").toLowerCase() ?? "";
      return new Response(JSON.stringify({ files: Object.values(files).filter((x) => x.name.toLowerCase().includes(term)) }));
    });
    const g = new TeamDriveService(new GoogleTeamDriver({ rootId: ROOT, clientId: "123-abc.apps.googleusercontent.com", clientSecret: "GOCSPX-secret", refreshToken: "1//refresh-token-value-0001" }, f as never));
    const r = await g.search("invite", { email: "a@kahanievents.in", name: "Asha", admin: false });
    expect(r.items.map((i) => [i.id, i.path])).toEqual([["invite000000001", ["Kanvas", "Client A", "Wedding"]]]);
    expect(seenQ[0]).toBe("name contains 'invite' and trashed = false|allDrives|true|true");
    await g.search("o'brien", { email: "a@kahanievents.in", name: "Asha", admin: false });
    expect(seenQ[1].split("|")[0]).toBe("name contains 'o\\'brien' and trashed = false");
    const bad = await search("boom", { token: A, extra: { service: g } });
    expect(bad.json).toEqual({ ok: false, code: "STORAGE_ERROR" });
    expect(bad.body).not.toMatch(/ya29|SECRET|GOCSPX|refresh-token|stack/);
  });
});

// ---------------------------------------------------------------- 2. version history, stars, prefs

describe("Batch 34 · Version history", () => {
  beforeEach(() => setVersionStore(memoryVersionStore()));
  afterEach(() => setVersionStore(null));

  it("keeps up to 20 newest-first snapshots and skips an identical newest one", () => {
    let list = addVersion([], createDocument(100, 100), "a", 1);
    const same = addVersion(list, JSON.parse(list[0].json), "dup", 2);
    expect(same).toHaveLength(1);
    for (let i = 0; i < 30; i++) list = addVersion(list, { ...createDocument(100, 100), title: `t${i}` }, `v${i}`, 10 + i);
    expect(list).toHaveLength(VERSION_LIMIT);
    expect(list[0].label).toBe("v29");
    expect(parseVersions([{ bogus: 1 }, ...list]).length).toBe(VERSION_LIMIT);
  });

  it("restore replaces the design in ONE undo step (Ctrl+Z brings the edit back), same doc id", async () => {
    const st = useEditor.getState();
    st.newDocument(800, 600);
    const docId = useEditor.getState().doc.id;
    st.addElement(createShape("rect", 10, 10));
    await saveVersion(useEditor.getState().doc, "one shape");
    st.addElement(createShape("ellipse", 50, 50));
    st.addElement(createShape("rect", 90, 90));
    expect(useEditor.getState().doc.pages[0].elements).toHaveLength(3);
    const [v] = await listVersions(docId);
    const parsed = parseDocument(v.json);
    expect(parsed.ok).toBe(true);
    const before = useEditor.temporal.getState().pastStates.length;
    useEditor.getState().restoreVersion((parsed as any).doc);
    expect(useEditor.temporal.getState().pastStates.length).toBe(before + 1);
    expect(useEditor.getState().doc.pages[0].elements).toHaveLength(1);
    expect(useEditor.getState().doc.id).toBe(docId);
    useEditor.temporal.getState().undo();
    expect(useEditor.getState().doc.pages[0].elements).toHaveLength(3);
  });
});

describe("Batch 34 · Star, workspace prefs, Photo editor, Kanvas AI", () => {
  beforeEach(() => {
    localStorage.clear();
    useWorkspace.setState({ stars: [], prefs: { ...DEFAULT_PREFS } });
  });

  it("a star set in one place is one shared, persisted list (File menu, Home card, Starred tab)", () => {
    const on = useWorkspace.getState().toggleStar({ source: "drive", id: "file123", title: "Deck" });
    expect(on).toBe(true);
    expect(parseStars(localStorage.getItem(STARS_KEY)).map((s) => s.key)).toEqual([starKey("drive", "file123")]);
    // A reload reads the same list back; a second toggle (from anywhere) unstars it.
    expect(parseStars(localStorage.getItem(STARS_KEY))[0]).toMatchObject({ id: "file123", source: "drive", title: "Deck" });
    expect(useWorkspace.getState().toggleStar({ source: "drive", id: "file123", title: "Deck" })).toBe(false);
    expect(parseStars(localStorage.getItem(STARS_KEY))).toEqual([]);
    expect(toggleStarIn([], { source: "team", id: "t1", title: "x" }, 5)[0]).toMatchObject({ key: "team:t1", at: 5 });
    expect(parseStars('[{"id":"a","source":"evil"},{"id":"b","source":"local","title":1}]').map((s) => s.key)).toEqual(["local:b"]);
  });

  it("workspace prefs default to light / guides shown / snap + auto-save on, and persist", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(DEFAULT_PREFS.homeTheme).toBe("light");
    useWorkspace.getState().setPrefs({ homeTheme: "dark", lockGuides: true });
    expect(parsePrefs(localStorage.getItem(PREFS_KEY))).toMatchObject({ homeTheme: "dark", lockGuides: true, snap: true });
    expect(parsePrefs('{"homeTheme":"neon","snap":"yes"}')).toEqual(DEFAULT_PREFS);
  });

  it("Page view / Show margins are editor view state; Photo editor sizes the canvas to the photo", () => {
    const st = useEditor.getState();
    st.setGridView(true);
    expect(useEditor.getState().gridView).toBe(true);
    st.setGridView(false);
    st.setShowStrip(false);
    expect(useEditor.getState().showStrip).toBe(false);
    st.setShowStrip(true);
    st.setView({ margins: true });
    expect(useEditor.getState().view.margins).toBe(true);
    st.setView({ margins: false });
    expect(photoCanvasSize(1200, 800)).toEqual({ width: 1200, height: 800 });
    expect(photoCanvasSize(8000, 4000)).toEqual({ width: 4000, height: 2000 });
    expect(photoCanvasSize(5, 3)).toEqual({ width: 16, height: 16 });
  });

  it("Kanvas AI on Home opens the editor straight into the AI panel", async () => {
    const { goEditor } = await import("@/components/home/homeActions");
    useApp.getState().set({ view: "home" });
    goEditor("ai");
    expect(useApp.getState().view).toBe("editor");
    expect(useEditor.getState()).toMatchObject({ railTab: "ai", drawerOpen: true });
  });
});

// ---------------------------------------------------------------- 3. File menu + account popover (rendered)

let root: Root | null = null;
let host: HTMLElement | null = null;
function mount(el: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
}
afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
});
const texts = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].map((e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim());

describe("Batch 34 · Canva File menu and the clean account popover", () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  it("File menu: editable title + metadata, every group, no desktop-app bloat; Star toggles from the menu", async () => {
    const { FileMenu } = await import("@/components/editor/FileMenu");
    useEditor.getState().newDocument(1920, 1080);
    useEditor.getState().setTitle("Launch deck");
    mount(createElement(FileMenu, { onAddGuides: () => undefined }));
    const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="File"]')!;
    act(() => trigger.click());
    const title = document.querySelector<HTMLInputElement>("[data-file-title]")!;
    expect(title.value).toBe("Launch deck");
    expect(document.querySelector("[data-file-meta]")!.textContent).toMatch(/Presentation.*1920px × 1080px/);
    const items = texts('[data-file-menu] [role^="menuitem"]');
    for (const want of ["Create new design", "Upload files", "Make a copy…", "Page view", "Rulers and guides", "Save", "Save as Brand Template…", "Star", "Move", "Download", "Print", "Version history", "Move to trash", "Find and replace text", "Settings", "Accessibility", "Help"])
      expect(items.some((t) => t.startsWith(want)), want).toBe(true);
    expect(items.join("|")).not.toMatch(/desktop app|offline/i);
    const star = [...document.querySelectorAll<HTMLButtonElement>('[data-file-menu] [role="menuitem"]')].find((b) => b.textContent?.startsWith("Star"))!;
    act(() => star.click());
    expect(useWorkspace.getState().stars.map((s) => s.key)).toContain("local:local");
    act(() => trigger.click());
    expect(texts('[data-file-menu] [role^="menuitem"]').some((t) => t.startsWith("Starred ★"))).toBe(true);
    // Settings keeps Import / Export JSON (no legacy capability lost).
    const settings = [...document.querySelectorAll<HTMLButtonElement>('[data-file-menu] [role="menuitem"]')].find((b) => b.textContent?.startsWith("Settings"))!;
    act(() => settings.click());
    expect(texts('[data-kv-submenu] [role^="menuitem"]').join("|")).toMatch(/Snap to guides.*Auto-save.*Import JSON….*Export JSON/);
  });

  it("account popover: profile card, Kanvas status, no Copy email / view-only link / Open Projects / Back to the editor / Easel", async () => {
    const { AccountPopover } = await import("@/components/editor/drive/AccountPopover");
    useDrive.getState().set({ status: "signedIn", sync: "saved", user: { displayName: "Test User", emailAddress: "test.user@kahanievents.in" } as any });
    mount(createElement(AccountPopover, { onClose: () => undefined }));
    const pop = document.querySelector("[data-account-popover]")!;
    const text = pop.textContent ?? "";
    expect(text).toContain("Test User");
    expect(text).toContain("test.user@kahanievents.in");
    expect(pop.querySelector("[data-drive-sync]")!.textContent).toBe("Kanvas Drive ready");
    expect(text).toContain("Use another account");
    expect(text).toContain("Sign out");
    expect(text).toContain("Signing out keeps unsaved changes in this browser.");
    expect(text).not.toMatch(/Copy email|Copy view-only link|Open Projects|Back to the editor|Easel/);
    expect(accountStatus("signedIn", "saved").text).not.toMatch(/Easel/);
    useDrive.getState().set({ status: "signedOut", user: null });
  });

  it("Projects tab strip never truncates; Team actions never clip (no `truncate`, nowrap, flex)", () => {
    const src = readFileSync(join(__dirname, "../components/editor/panels/ProjectsPanel.tsx"), "utf8");
    expect(src).toMatch(/data-projects-tab=\{v\}[\s\S]{0,300}min-w-fit flex-auto whitespace-nowrap/);
    expect(src).not.toMatch(/"truncate rounded-md px-1 text-sm/);
    const team = readFileSync(join(__dirname, "../components/editor/drive/TeamDrive.tsx"), "utf8");
    expect(team).toMatch(/data-team-save=""\s+className="[^"]*whitespace-nowrap/);
    expect(useWorkspaceNav.getState().projectsTab).toBe("designs");
  });
});
