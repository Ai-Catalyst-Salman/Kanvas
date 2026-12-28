import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createFakeDrive, FAKE_API_KEY, FAKE_CLIENT_ID, FAKE_GIS_SCRIPT, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { SCHEMA_VERSION } from "@/lib/schema";
import { createShape } from "@/lib/factory";
import { parseDocument } from "@/lib/io";
import { useEditor } from "@/store/editor";
import { useBrand } from "@/store/brand";
import { useDrive } from "@/store/drive";
import { getMediaStore } from "@/lib/media";
import { createKit, defaultBrandData, type BrandData } from "@/lib/brand";
import { DESIGN_MIME, FOLDER_MIME, ROOT_FOLDER_NAME, googleConfig, inAllowedDomain, isDriveId, viewUrl } from "@/lib/drive/config";
import { DriveClient, DriveError, describeDriveError, qs } from "@/lib/drive/client";
import { DriveRepo, base64Url, designName, visibleFolderOf } from "@/lib/drive/repo";
import { AuthError, EXPIRY_MARGIN_MS, SESSION_KEY, readAccountHint, readSession, saveAccountHint, saveSession, sessionFromResponse } from "@/lib/drive/auth";
import { isPristineKit, pullBrand, pullFontRecents, pullRecents, pushBrand } from "@/lib/drive/sync";
import { driveViewSource } from "@/lib/viewSource";
import * as rt from "@/components/editor/drive/driveRuntime";

type Fake = ReturnType<typeof createFakeDrive>;
let fake: Fake;
const client = (o: Partial<ConstructorParameters<typeof DriveClient>[0]> = {}) => new DriveClient({ token: () => FAKE_TOKEN, fetch: fake.fetch as typeof fetch, sleep: async () => {}, ...o });
const repo = () => new DriveRepo(client());
const steps = () => useEditor.temporal.getState().pastStates.length;
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

beforeEach(() => {
  fake = createFakeDrive();
  sessionStorage.clear();
  localStorage.clear();
  useEditor.getState().newDocument();
});

describe("batch 5 invariants", () => {
  it("schemaVersion stays 1 and documents carry no Drive fields", () => {
    expect(SCHEMA_VERSION).toBe(1);
    const doc = useEditor.getState().doc;
    expect(Object.keys(doc).sort()).toEqual(["createdAt", "id", "pages", "schemaVersion", "size", "title", "updatedAt"]);
  });

  it("no Supabase anywhere in the app (dependencies or source)", () => {
    const root = join(__dirname, "..");
    const pkg = readFileSync(join(root, "package.json"), "utf8");
    expect(pkg).not.toMatch(/supabase/i);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        if (["node_modules", ".next", ".smoke"].includes(n)) continue;
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|mts|js|json)$/.test(n) && n !== "batch5.test.ts" && /supabase/i.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    for (const d of ["app", "components", "lib", "store", "hooks", "scripts"]) walk(join(root, d));
    expect(hits).toEqual([]);
  });
});

describe("config and auth", () => {
  afterEach(() => {
    delete window.__EASEL_GOOGLE__;
  });

  it("reads runtime config and rejects malformed ids", () => {
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, apiKey: FAKE_API_KEY };
    // Batch 17: an unset or malformed Workspace domain falls back to the Kanvas Workspace (never "any account").
    expect(googleConfig()).toEqual({ clientId: FAKE_CLIENT_ID, apiKey: FAKE_API_KEY, domain: "kahanievents.in" });
    window.__EASEL_GOOGLE__ = { clientId: "javascript:alert(1)", apiKey: "<x>", domain: "evil.com/x" };
    expect(googleConfig()).toEqual({ clientId: null, apiKey: null, domain: "kahanievents.in" });
    // Batch 20: the Workspace domain is a constant; a configured domain (valid or not) can't change it.
    window.__EASEL_GOOGLE__ = { clientId: ` ${FAKE_CLIENT_ID} `, domain: "@Example.ORG" };
    expect(googleConfig()).toEqual({ clientId: FAKE_CLIENT_ID, apiKey: null, domain: "kahanievents.in" });
    window.__EASEL_GOOGLE__ = {}; // runtime config replaces build-time values as a whole
    expect(googleConfig().clientId).toBeNull();
    expect(inAllowedDomain("a.b@KahaniEvents.in", "kahanievents.in")).toBe(true);
    expect(inAllowedDomain("a@notkahanievents.in", "kahanievents.in")).toBe(false);
    expect(inAllowedDomain("a@kahanievents.in.evil.com", "kahanievents.in")).toBe(false);
    expect(inAllowedDomain("a.b@example.org", "example.org")).toBe(false); // Batch 20: no other domain, whatever is passed
    // Batch 17: no domain no longer means "any account" (fail closed).
    expect(inAllowedDomain("anyone@gmail.com", null)).toBe(false);
    expect(viewUrl("abc_DEF-123", "https://easel.test")).toBe("https://easel.test/view/abc_DEF-123");
    expect(isDriveId("abc_DEF-123")).toBe(true);
    expect(isDriveId("../etc")).toBe(false);
  });

  it("token responses must grant drive.file; sessions expire early and live in memory only (Batch 8: no web storage)", () => {
    expect(() => sessionFromResponse({ access_token: "t", expires_in: 3600, scope: "email" })).toThrow(AuthError);
    expect(() => sessionFromResponse({ error: "access_denied" })).toThrow(/access_denied/);
    const s = sessionFromResponse({ access_token: "t", expires_in: 3600, scope: `email ${DRIVE_SCOPE}` }, 1_000);
    expect(s).toEqual({ accessToken: "t", expiresAt: 1_000 + 3_600_000, scope: `email ${DRIVE_SCOPE}` });
    saveSession(s, "a@kahanievents.in");
    expect(readSession(1_000)).toEqual({ ...s, email: "a@kahanievents.in" });
    expect(readSession(s.expiresAt - EXPIRY_MARGIN_MS + 1)).toBeNull();
    expect(localStorage.getItem(SESSION_KEY)).toBeNull();
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain("t\"");
    saveAccountHint({ email: "a@b.co", name: "A" });
    expect(readAccountHint()).toEqual({ email: "a@b.co", name: "A" });
  });
});

describe("Drive client", () => {
  it("retries 5xx with backoff, refreshes once on 401, classifies errors", async () => {
    fake.failNext(503, 503);
    expect((await client().about()).emailAddress).toBe("test.user@kahanievents.in");

    let refreshed = 0;
    let tok = "stale";
    fake.addToken("fresh");
    const c = client({ token: () => tok, refresh: async () => ((refreshed++, (tok = "fresh"))) });
    expect((await c.about()).displayName).toBe("Test User");
    expect(refreshed).toBe(1);

    const dead = client({ token: () => "stale", refresh: async () => null });
    await expect(dead.about()).rejects.toMatchObject({ kind: "auth" });
    await expect(client().get("nope")).rejects.toMatchObject({ kind: "notFound" });
    fake.failNext(403);
    await expect(client().about()).rejects.toMatchObject({ kind: "permission" });
    fake.setOffline(true);
    const off = await client().about().catch((e) => e);
    expect(off).toBeInstanceOf(DriveError);
    expect(off.kind).toBe("offline");
    expect(describeDriveError(off)).toMatch(/offline/i);
    expect(qs("it's \\ ok")).toBe("'it\\'s \\\\ ok'");
  });

  it("signed out without an API key never sends a request", async () => {
    const c = client({ token: () => null });
    await expect(c.about()).rejects.toMatchObject({ kind: "auth" });
    expect(fake.calls.length).toBe(0);
  });
});

describe("Drive layout and design CRUD", () => {
  it("provisions Easel Designs once (found again by appProperties, even after a rename) with Uploads and .easel inside", async () => {
    const r = repo();
    const root = await r.ensureRoot();
    expect(await r.ensureRoot()).toBe(root);
    fake.files.get(root)!.name = "My renamed folder";
    expect(await repo().ensureRoot()).toBe(root);
    const up = await r.ensureUploads();
    const sys = await r.ensureSystem();
    expect(fake.files.get(up)!.parents).toEqual([root]);
    expect(fake.files.get(sys)!.parents).toEqual([root]);
    expect(fake.byRole("root")).toHaveLength(1);
    expect(fake.files.get(root)!.mimeType).toBe(FOLDER_MIME);
    expect(ROOT_FOLDER_NAME).toBe("Easel Designs");
  });

  it("save creates then overwrites one file with content, name, appProperties and thumbnail", async () => {
    const r = repo();
    const doc = { ...useEditor.getState().doc, title: "Launch deck" };
    const f = await r.saveDesign(doc, { thumbnail: new Uint8Array([137, 80, 78, 71]) });
    expect(f).toMatchObject({ name: "Launch deck", mimeType: DESIGN_MIME, appProperties: { easel: "design", schemaVersion: "1", docId: doc.id } });
    // Batch 26: the editable source lives in Easel Designs/.easel/ (the system folder); it shows in Easel Designs.
    expect(f.parents).toEqual([await r.ensureSystem()]);
    expect(f.appProperties?.kanvasFolder).toBe(await r.ensureRoot());
    expect(visibleFolderOf(f)).toBe(await r.ensureRoot());
    expect(f.thumbnailLink).toBe("data:image/png;base64,iVBORw==");
    const f2 = await r.saveDesign({ ...doc, title: "Launch deck v2" }, { fileId: f.id });
    expect(f2.id).toBe(f.id);
    expect(fake.byRole("design")).toHaveLength(1);
    const parsed = parseDocument(fake.text(f.id));
    expect(parsed.ok && parsed.doc.title).toBe("Launch deck v2");
    expect(designName("  ")).toBe("Untitled design");
    expect(base64Url(new Uint8Array([251, 255]))).toBe("-_8");
  });

  it("open validates content; the Drive name wins; invalid or trashed files are refused", async () => {
    const r = repo();
    const doc = useEditor.getState().doc;
    const f = await r.saveDesign(doc);
    await r.rename(f.id, "Renamed in Drive");
    const opened = await r.openDesign(f.id);
    expect(opened.doc.title).toBe("Renamed in Drive");
    expect(opened.doc.id).toBe(doc.id);
    const bad = await client().createFile({ name: "x", mimeType: DESIGN_MIME, parents: [await r.ensureRoot()] }, "{\"not\":\"a design\"}", DESIGN_MIME);
    await expect(r.openDesign(bad.id)).rejects.toMatchObject({ kind: "invalid" });
    await r.trash(f.id);
    await expect(r.openDesign(f.id)).rejects.toMatchObject({ kind: "notFound" });
  });

  it("folders: create, list, move (single parent), trash with children, restore, delete forever, copy", async () => {
    const r = repo();
    const root = await r.ensureRoot();
    const a = await r.createFolder("Clients", root);
    const b = await r.createFolder("Acme", a.id);
    const d = await r.saveDesign(useEditor.getState().doc, { parentId: root });
    let l = await r.listFolder(root);
    expect(l.folders.map((x) => x.name)).toEqual(["Clients"]);
    expect(l.designs.map((x) => x.id)).toEqual([d.id]);
    await r.move(d.id, b.id);
    // Batch 26: into Acme/.easel/ (created lazily), shown in Acme.
    const src = fake.files.get(d.id)!.parents![0];
    expect(fake.files.get(src)).toMatchObject({ name: ".easel", parents: [b.id], appProperties: { easel: "source" } });
    expect(fake.files.get(d.id)!.appProperties.kanvasFolder).toBe(b.id);
    expect((await r.listFolder(b.id)).designs.map((x) => x.id)).toEqual([d.id]);
    expect((await r.listFolder(b.id)).folders).toEqual([]); // .easel/ is never listed
    expect((await r.listFolder(root)).designs).toHaveLength(0);
    await expect(r.move(a.id, a.id)).rejects.toMatchObject({ kind: "invalid" });
    expect((await r.listAllFolders()).map((x) => x.name)).toEqual(["Acme", "Clients"]);

    await r.trash(a.id);
    expect(fake.files.get(d.id)!.trashed).toBe(true);
    const trash = await r.listTrash();
    expect(trash.map((x) => x.id)).toEqual([a.id]); // children are implicitly trashed, not listed
    await r.restore(a.id);
    expect(fake.files.get(d.id)!.trashed).toBe(false);

    const copy = await r.duplicate(d.id, "Copy of it");
    expect(fake.files.get(copy.id)).toMatchObject({ name: "Copy of it", parents: [src], mimeType: DESIGN_MIME, appProperties: { kanvasFolder: b.id } }); // Batch 26: next to the original, in Acme/.easel/
    await r.trash(copy.id);
    await r.deleteForever(copy.id);
    expect(fake.files.has(copy.id)).toBe(false);
    l = await r.listFolder(b.id);
    expect(l.designs.map((x) => x.id)).toEqual([d.id]);
  });

  it("media lives in Uploads; settings in .easel", async () => {
    const r = repo();
    const m = await r.uploadMedia(new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), "logo.png", { width: 10, height: 20 });
    expect(fake.files.get(m.id)).toMatchObject({ parents: [await r.ensureUploads()], appProperties: { easel: "media", w: "10", h: "20" }, mimeType: "image/png" });
    expect((await r.listMedia()).map((x) => x.id)).toEqual([m.id]);
    await r.writeSettings("recents", "{\"version\":1,\"items\":[]}");
    await r.writeSettings("recents", "{\"version\":1,\"items\":[],\"x\":1}");
    const s = fake.byRole("settings");
    expect(s).toHaveLength(1);
    expect(s[0].parents).toEqual([await r.ensureSystem()]);
    expect(await r.readSettings("recents")).toContain("\"x\":1");
    expect(await repo().readSettings("brand")).toBeNull();
  });
});

describe("sync hooks", () => {
  const kit = (name: string, at: string) => ({ ...createKit(name), updatedAt: at });

  it("brand kits merge per kit (last writer wins); push is authoritative so deletions stick", async () => {
    const r = repo();
    const shared = kit("Shared", "2026-12-01T00:00:00Z");
    const remote: BrandData = { version: 1, activeKitId: shared.id, kits: [{ ...shared, name: "Shared (newer)", updatedAt: "2026-12-05T00:00:00Z" }, kit("Remote only", "2026-12-02T00:00:00Z")] };
    await pushBrand(r, remote);
    const localOnly = kit("Local only", "2026-12-03T00:00:00Z");
    const pulled = await pullBrand(r, { version: 1, activeKitId: localOnly.id, kits: [shared, localOnly] });
    expect(pulled.value.kits.map((k) => k.name).sort()).toEqual(["Local only", "Remote only", "Shared (newer)"]);
    expect(pulled.value.activeKitId).toBe(localOnly.id);
    expect(pulled.wrote).toBe(true);
    // Delete a kit locally and push: it must not come back on the next pull.
    const afterDelete = { ...pulled.value, kits: pulled.value.kits.filter((k) => k.name !== "Remote only") };
    await pushBrand(r, afterDelete);
    expect((await pullBrand(r, afterDelete)).value.kits.map((k) => k.name).sort()).toEqual(["Local only", "Shared (newer)"]);
  });

  it("a new browser's untouched starter kit is not added to Drive; an edited one is", async () => {
    const r = repo();
    const remoteKit = kit("Agency", "2026-12-01T00:00:00Z");
    await pushBrand(r, { version: 1, activeKitId: remoteKit.id, kits: [remoteKit] });
    const fresh = defaultBrandData();
    expect(isPristineKit(fresh.kits[0])).toBe(true);
    const pulled = await pullBrand(r, fresh);
    expect(pulled.value.kits.map((k) => k.name)).toEqual(["Agency"]);
    expect(pulled.value.activeKitId).toBe(remoteKit.id);
    const edited = { ...fresh.kits[0], colors: [...fresh.kits[0].colors, { id: "c_x", hex: "#0b7a75", name: "" }] };
    expect(isPristineKit(edited)).toBe(false);
    expect((await pullBrand(r, { ...fresh, kits: [edited] })).value.kits).toHaveLength(2);
  });

  it("recents and font recents merge local-first through the prepared hooks", async () => {
    const r = repo();
    const item = (key: string) => ({ key, label: key, payload: { kind: "shape", shape: "rect" } });
    await r.writeSettings("recents", JSON.stringify({ version: 1, items: [item("b"), item("c")] }));
    const rec = await pullRecents(r, [item("a"), item("b")], 3);
    expect(rec.value.map((x) => x.key)).toEqual(["a", "b", "c"]);
    expect(JSON.parse((await r.readSettings("recents"))!).items.map((x: { key: string }) => x.key)).toEqual(["a", "b", "c"]);
    const fonts = await pullFontRecents(r, [{ family: "Inter" }]);
    expect(fonts.value.map((f) => f.family)).toEqual(["Inter"]);
    expect((await pullFontRecents(r, [])).value.map((f) => f.family)).toEqual(["Inter"]);
  });
});

describe("view-only links (/view/<fileId>)", () => {
  afterEach(() => {
    delete window.__EASEL_GOOGLE__;
  });

  it("anyone-with-link designs open signed out with the API key; restricted ones give a clear message", async () => {
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, apiKey: FAKE_API_KEY };
    const r = repo();
    const f = await r.saveDesign({ ...useEditor.getState().doc, title: "Public deck" });
    const src = driveViewSource(f.id, { fetch: fake.fetch as typeof fetch });
    await expect(src.load()).rejects.toThrow(/isn't shared with you/);
    await client().createPermission(f.id, { type: "anyone", role: "reader" });
    expect((await src.load()).title).toBe("Public deck");
    expect(fake.calls.at(-1)!.query.key).toBe(FAKE_API_KEY);
    await expect(driveViewSource("../x").load()).rejects.toThrow(/isn't valid/);
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "kahanievents.in" };
    await expect(driveViewSource(f.id, { fetch: fake.fetch as typeof fetch }).load()).rejects.toThrow(/Sign in/);
  });

  it("a signed-in viewer uses this tab's session", async () => {
    const f = await repo().saveDesign({ ...useEditor.getState().doc, title: "Team deck" });
    saveSession({ accessToken: FAKE_TOKEN, expiresAt: Date.now() + 3_600_000, scope: DRIVE_SCOPE }, "test.user@kahanievents.in");
    expect((await driveViewSource(f.id, { fetch: fake.fetch as typeof fetch }).load()).title).toBe("Team deck");
  });
});

describe("editor runtime: sign-in, autosave, CRUD, sharing (fake GIS + fake Drive)", () => {
  beforeEach(async () => {
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "kahanievents.in" };
    (window as unknown as { __FAKE_GIS__: object }).__FAKE_GIS__ = { revoked: [] }; // fresh token / deny flags per test
    new Function(FAKE_GIS_SCRIPT)();
    rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]); // jsdom has no canvas
    vi.stubGlobal("fetch", fake.fetch);
    await rt.signOut();
    useEditor.getState().newDocument();
    useEditor.temporal.getState().clear();
  });
  afterEach(async () => {
    await rt.signOut();
    vi.unstubAllGlobals();
    delete window.__EASEL_GOOGLE__;
  });

  it("unconfigured without a client id; signed out by default", async () => {
    delete window.__EASEL_GOOGLE__;
    await rt.initDrive();
    expect(useDrive.getState().status).toBe("unconfigured");
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "kahanievents.in" };
    await rt.initDrive();
    expect(useDrive.getState().status).toBe("signedOut");
  });

  it("sign in provisions the root, swaps the media store and never touches undo history", async () => {
    useEditor.getState().addElement(createShape("rect", 10, 10));
    const before = steps();
    await rt.signIn();
    const d = useDrive.getState();
    expect(d.status).toBe("signedIn");
    expect(d.user?.emailAddress).toBe("test.user@kahanievents.in");
    expect(d.rootId).toBe(fake.byRole("root")[0].id);
    expect(getMediaStore().kind).toBe("drive");
    await rt.saveNow();
    expect(useDrive.getState().fileId).toBe(fake.byRole("design")[0].id); // a design with content is saved on sign-in
    expect(steps()).toBe(before);
    // Batch 8: the token is held in memory only, never in sessionStorage / localStorage.
    expect(readSession()?.accessToken).toBe(FAKE_TOKEN);
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(FAKE_TOKEN);
    expect(JSON.stringify({ ...localStorage })).not.toContain(FAKE_TOKEN);
  });

  it("Workspace domain: hd + login_hint go to Google; other accounts are refused before any Drive write", async () => {
    type Gis = { lastHd?: string; lastLoginHint?: string; revoked: string[] };
    const gis = () => (window as unknown as { __FAKE_GIS__: Gis }).__FAKE_GIS__;
    // Batch 20: a personal Google account, even with a runtime domain naming it, is refused.
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "gmail.com" };
    fake.user.emailAddress = "shaikh.test@gmail.com";
    await rt.initDrive();
    expect(useDrive.getState().domain).toBe("kahanievents.in");
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.signIn();
    expect(gis().lastHd).toBe("kahanievents.in");
    expect(useDrive.getState()).toMatchObject({ status: "signedOut", user: null, hint: null });
    expect(useDrive.getState().authError).toBe("Access denied: Only verified @kahanievents.in company accounts can sign in to Kanvas.");
    expect(fake.files.size).toBe(0); // no root folder, no design
    expect(gis().revoked).toContain(FAKE_TOKEN);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(getMediaStore().kind).toBe("local");

    fake.user.emailAddress = "test.user@kahanievents.in";
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "kahanievents.in" };
    await rt.initDrive();
    await rt.signIn();
    expect(useDrive.getState().status).toBe("signedIn");
    expect(gis().lastHd).toBe("kahanievents.in");
    // Reconnect preselects the remembered account through login_hint. Batch 17: a 401 never opens a GIS popup
    // by itself (no user gesture: the browser blocks it); the session expires and the Reconnect click asks GIS.
    fake.revokeToken(FAKE_TOKEN);
    fake.addToken("renewed-token");
    (window as unknown as { __FAKE_GIS__: { token: string; requests: number } }).__FAKE_GIS__.token = "renewed-token";
    const reqs = (gis() as unknown as { requests: number }).requests;
    useEditor.getState().addElement(createShape("ellipse", 2, 2));
    expect(await rt.saveNow()).toBe(false);
    expect(useDrive.getState().status).toBe("expired");
    expect((gis() as unknown as { requests: number }).requests).toBe(reqs);
    await rt.signIn();
    expect(useDrive.getState().status).toBe("signedIn");
    expect(gis().lastLoginHint).toBe("test.user@kahanievents.in");
    expect(await rt.saveNow()).toBe(true);
  });

  it("autosave writes one file; later saves update it; changes during a save trigger exactly one more", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 10, 10));
    const p = rt.saveNow();
    useEditor.getState().addElement(createShape("ellipse", 20, 20));
    await rt.saveNow();
    await p;
    const designs = fake.byRole("design");
    expect(designs).toHaveLength(1);
    const saved = parseDocument(fake.text(designs[0].id));
    expect(saved.ok && saved.doc.pages[0].elements).toHaveLength(2);
    expect(useDrive.getState().sync).toBe("saved");
    const patches = fake.calls.filter((c) => c.method === "PATCH" && c.path.includes(designs[0].id)).length;
    await rt.saveNow(); // unchanged: no request
    expect(fake.calls.filter((c) => c.method === "PATCH" && c.path.includes(designs[0].id)).length).toBe(patches);
    // A title change renames the Drive file and refreshes open Projects lists; a content-only save doesn't.
    const v0 = useDrive.getState().listVersion;
    useEditor.getState().addElement(createShape("rect", 30, 30));
    await rt.saveNow();
    expect(useDrive.getState().listVersion).toBe(v0);
    useEditor.getState().setTitle("Renamed by title");
    await rt.saveNow();
    expect(fake.files.get(designs[0].id)!.name).toBe("Renamed by title");
    expect(useDrive.getState().listVersion).toBe(v0 + 1);
  });

  it("open loads the Drive copy with a fresh history; rename of the open design is one undo step", async () => {
    await rt.signIn();
    const r = new DriveRepo(client());
    const other = await r.saveDesign({ ...useEditor.getState().doc, id: "doc_other", title: "Other" }, { parentId: useDrive.getState().rootId });
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.openDesign(other.id);
    expect(useEditor.getState().doc.id).toBe("doc_other");
    expect(useDrive.getState().fileId).toBe(other.id);
    expect(steps()).toBe(0);
    expect(fake.byRole("design")).toHaveLength(2); // the previous design was saved before switching
    await rt.renameFile(other.id, "Q4 plan");
    expect(steps()).toBe(1);
    expect(useEditor.getState().doc.title).toBe("Q4 plan");
    expect(fake.files.get(other.id)!.name).toBe("Q4 plan");
  });

  it("Save As copies with a new id; trash unbinds the open design; sign out revokes and forgets", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.saveNow();
    const first = useDrive.getState().fileId!;
    const firstDoc = useEditor.getState().doc.id;
    await rt.saveAs("Copy of deck");
    const second = useDrive.getState().fileId!;
    expect(second).not.toBe(first);
    expect(useEditor.getState().doc.id).not.toBe(firstDoc);
    expect(fake.files.get(second)!.name).toBe("Copy of deck");
    await rt.trashFile(second);
    expect(useDrive.getState().fileId).toBeNull();
    expect(fake.files.get(second)!.trashed).toBe(true);
    await rt.signOut();
    expect(useDrive.getState()).toMatchObject({ status: "signedOut", user: null, fileId: null });
    expect(getMediaStore().kind).toBe("local");
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect((window as unknown as { __FAKE_GIS__: { revoked: string[] } }).__FAKE_GIS__.revoked).toContain(FAKE_TOKEN);
  });

  it("offline keeps working locally and catches up; an expired token is renewed with one Reconnect click", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    fake.setOffline(true);
    expect(await rt.saveNow()).toBe(false);
    expect(useDrive.getState().sync).toBe("offline");
    fake.setOffline(false);
    expect(await rt.saveNow()).toBe(true);
    expect(useDrive.getState().sync).toBe("saved");

    fake.revokeToken(FAKE_TOKEN);
    fake.addToken("renewed-token");
    (window as unknown as { __FAKE_GIS__: { token: string } }).__FAKE_GIS__.token = "renewed-token";
    useEditor.getState().addElement(createShape("ellipse", 2, 2));
    expect(await rt.saveNow()).toBe(false);
    expect(useDrive.getState().status).toBe("expired");
    await rt.signIn();
    expect(await rt.saveNow()).toBe(true);
    expect(useDrive.getState().status).toBe("signedIn");
  });

  it("a session lost for good shows Reconnect and keeps the browser copy", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.saveNow();
    fake.revokeToken(FAKE_TOKEN);
    (window as unknown as { __FAKE_GIS__: { deny: boolean } }).__FAKE_GIS__.deny = true;
    useEditor.getState().addElement(createShape("ellipse", 2, 2));
    expect(await rt.saveNow()).toBe(false);
    expect(useDrive.getState().status).toBe("expired");
    expect(useDrive.getState().syncError).toMatch(/expired/);
    expect(getMediaStore().kind).toBe("local");
    (window as unknown as { __FAKE_GIS__: { deny: boolean } }).__FAKE_GIS__.deny = false;
  });

  it("sharing: anyone-with-link toggles and people permissions", async () => {
    await rt.signIn();
    const id = await rt.ensureSavedForSharing();
    let perms = await rt.listPermissions(id);
    expect(perms.map((p) => p.role)).toEqual(["owner"]);
    await rt.setLinkAccess(id, true, perms);
    await rt.addPerson(id, "Friend@KahaniEvents.in", "writer");
    // Batch 20: company addresses only; refused before any Drive request.
    await expect(rt.addPerson(id, "friend@example.com", "reader")).rejects.toMatchObject({ kind: "invalid", message: "Only @kahanievents.in company emails can be added." });
    await expect(rt.addPerson(id, "not an email", "reader")).rejects.toMatchObject({ kind: "invalid" });
    perms = await rt.listPermissions(id);
    expect(perms.find((p) => p.type === "anyone")?.role).toBe("reader");
    expect(perms.find((p) => p.emailAddress === "friend@kahanievents.in")).toMatchObject({ role: "writer" });
    await rt.setLinkAccess(id, false, perms);
    await rt.removePermission(id, perms.find((p) => p.emailAddress === "friend@kahanievents.in")!.id);
    expect((await rt.listPermissions(id)).map((p) => p.type)).toEqual(["user"]);
  });

  it("pull merges brand kits into the store without an undo step", async () => {
    const r = new DriveRepo(client());
    const remoteKit = createKit("From another browser");
    await r.writeSettings("brand", JSON.stringify({ version: 1, activeKitId: remoteKit.id, kits: [remoteKit] }));
    const before = steps();
    await rt.signIn();
    await rt.pullAll();
    expect(useBrand.getState().kits.some((k) => k.name === "From another browser")).toBe(true);
    expect(steps()).toBe(before);
  });
});
