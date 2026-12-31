import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDrive, FAKE_CLIENT_ID, FAKE_GIS_SCRIPT } from "../scripts/fake-drive.mjs";
import { SCHEMA_VERSION, type EditorElement, type ImageElement, type Page } from "@/lib/schema";
import { createImage, createShape, createText } from "@/lib/factory";
import { parseDocument, serializeDocument } from "@/lib/io";
import { useEditor, getActivePage } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { useApp, showToast, editorKeysBlocked } from "@/store/app";
import { DESIGN_MIME, viewUrl } from "@/lib/drive/config";
import { DriveClient } from "@/lib/drive/client";
import { DriveRepo } from "@/lib/drive/repo";
import { QUICK_CREATE, accountStatus, designTypeLabel, homeDesigns, initials, matchesQuery, parseCustomSize, type HomeDesignsInput } from "@/lib/home";
import { applyPaletteToPage, contextMenuModel, contrast, extractPalette, imageAsBackground, imageSource, normalizeLink, placeMenu } from "@/lib/contextMenu";
import { TEMPLATES } from "@/lib/templates";
import * as rt from "@/components/editor/drive/driveRuntime";
import { copyDesignLink, copyWithToast } from "@/components/editor/drive/AccountPopover";
import { runContextAction } from "@/components/editor/ContextMenu";
import { createDesign, goEditor, goHome, startFromTemplate } from "@/components/home/homeActions";
import { readSession } from "@/lib/drive/auth";

type Fake = ReturnType<typeof createFakeDrive>;
let fake: Fake;
const steps = () => useEditor.temporal.getState().pastStates.length;
const page = () => getActivePage();
const add = (el: EditorElement) => {
  useEditor.getState().addElement(el);
  return el.id;
};
const IMG = "data:image/png;base64,iVBORw0KGgo=";

beforeEach(() => {
  fake = createFakeDrive();
  sessionStorage.clear();
  localStorage.clear();
  useEditor.getState().newDocument();
  useApp.setState({ view: "editor", homeMode: "home", ctxMenu: null, toast: null });
});

// ---------------------------------------------------------------- 1. dev indicator

describe("dev indicator", () => {
  it("next.config hides the dev-tools N badge (devIndicators: false)", async () => {
    const cfg = (await import("../next.config")).default as { devIndicators?: unknown };
    expect(cfg.devIndicators).toBe(false);
  });
});

// ---------------------------------------------------------------- schema

describe("schema stays backwards-compatible", () => {
  it("alt and link are optional, link schemes are checked, schemaVersion stays 1", () => {
    expect(SCHEMA_VERSION).toBe(1);
    const legacy = serializeDocument(useEditor.getState().doc);
    expect(parseDocument(legacy).ok).toBe(true);
    const id = add(createShape("rect", 50, 50));
    useEditor.getState().updateElements([id], { alt: "Blue box", link: "https://example.com/" });
    const r = parseDocument(serializeDocument(useEditor.getState().doc));
    expect(r.ok && r.doc.pages[0].elements[0]).toMatchObject({ alt: "Blue box", link: "https://example.com/" });
    const bad = JSON.parse(serializeDocument(useEditor.getState().doc));
    bad.pages[0].elements[0].link = "javascript:alert(1)";
    expect(parseDocument(JSON.stringify(bad)).ok).toBe(false);
  });
});

// ---------------------------------------------------------------- 2. Home dashboard model

const base = (o: Partial<HomeDesignsInput> = {}): HomeDesignsInput => ({
  status: "signedOut",
  sync: "local",
  driveFiles: null,
  driveError: null,
  local: { title: "Spring launch", updatedAt: "2026-12-19T10:00:00.000Z", width: 1920, height: 1080, hasContent: true },
  openFileId: null,
  query: "",
  ...o,
});

describe("Home dashboard data", () => {
  it("quick create has the exact preset sizes; custom sizes are validated", () => {
    const sizes = Object.fromEntries(QUICK_CREATE.map((p) => [p.id, `${p.width}x${p.height}`]));
    expect(sizes).toEqual({
      presentation: "1920x1080",
      "instagram-post": "1080x1080",
      "instagram-story": "1080x1920",
      "mobile-video": "1080x1920",
      a4: "794x1123",
      logo: "500x500",
      "youtube-thumbnail": "1280x720",
    });
    expect(parseCustomSize("1200", "628")).toEqual({ width: 1200, height: 628 });
    expect(parseCustomSize("12", "628")).toBeNull();
    expect(parseCustomSize("abc", "100")).toBeNull();
    expect(parseCustomSize(20000, 100)).toBeNull();
  });

  it("design type labels and search", () => {
    expect(designTypeLabel(1920, 1080)).toBe("Presentation");
    expect(designTypeLabel("1080", "1080")).toBe("Instagram Post");
    expect(designTypeLabel(794, 1123)).toBe("A4 Document");
    expect(designTypeLabel(1200, 628)).toBe("1200 × 628 px");
    expect(designTypeLabel(undefined, undefined)).toBe("Design");
    expect(matchesQuery("Q4 Review Presentation", "review q4")).toBe(true);
    expect(matchesQuery("Q4 Review", "q3")).toBe(false);
  });

  it("signed out / unconfigured / expired / connecting fall back to the browser design with a reason", () => {
    for (const [status, re] of [
      ["signedOut", /Sign in with Google/],
      ["unconfigured", /isn't set up/],
      ["expired", /Reconnect/],
      ["connecting", /Connecting/],
    ] as const) {
      const d = homeDesigns(base({ status }));
      expect(d.source).toBe("browser");
      expect(d.notice).toMatch(re);
      expect(d.cards).toEqual([{ id: "local", title: "Spring launch", type: "Presentation", editedAt: "2026-12-19T10:00:00.000Z", source: "browser", kind: "Presentation (PPT)" }]);
    }
  });

  it("signed in: loading, then Drive cards (newest first, type from appProperties); offline and errors fall back", () => {
    expect(homeDesigns(base({ status: "signedIn" })).source).toBe("loading");
    const files = [
      { id: "a", name: "Q4 Review", modifiedTime: "2026-12-20T09:00:00Z", appProperties: { w: "1920", h: "1080" } },
      { id: "b", name: "Story", modifiedTime: "2026-12-19T09:00:00Z", appProperties: { w: "1080", h: "1920" } },
    ];
    const d = homeDesigns(base({ status: "signedIn", driveFiles: files, openFileId: "a" }));
    expect(d.source).toBe("drive");
    expect(d.notice).toBeNull();
    expect(d.cards.map((c) => [c.id, c.type, c.source])).toEqual([
      ["a", "Presentation", "drive"],
      ["b", "Story / Reel", "drive"],
    ]);
    // The open design isn't on Drive (e.g. just trashed): it is still offered first.
    expect(homeDesigns(base({ status: "signedIn", driveFiles: files })).cards[0].id).toBe("local");
    expect(homeDesigns(base({ status: "signedIn", driveFiles: files, query: "story" })).cards.map((c) => c.id)).toEqual(["b"]);
    const off = homeDesigns(base({ status: "signedIn", sync: "offline", driveFiles: files }));
    expect([off.source, off.cards[0].id]).toEqual(["browser", "local"]);
    expect(off.notice).toMatch(/offline/);
    expect(homeDesigns(base({ status: "signedIn", driveError: "Google Drive is busy" })).notice).toMatch(/Couldn't load/);
    expect(homeDesigns(base({ query: "nothing here" })).cards).toEqual([]);
  });

  it("listRecentDesigns: designs only, untrashed, newest first, with size appProperties", async () => {
    const repo = new DriveRepo(new DriveClient({ token: () => "fake-access-token", fetch: fake.fetch as typeof fetch, sleep: async () => {} }));
    fake.addToken?.("fake-access-token");
    const doc = useEditor.getState().doc;
    const a = await repo.saveDesign({ ...doc, id: "doc-a", title: "Older" });
    await new Promise((r) => setTimeout(r, 5));
    const b = await repo.saveDesign({ ...doc, id: "doc-b", title: "Newer", size: { width: 1080, height: 1920 } });
    const c = await repo.saveDesign({ ...doc, id: "doc-c", title: "Trashed" });
    await repo.trash(c.id);
    await repo.createFolder("Not a design", await repo.ensureRoot());
    const list = await repo.listRecentDesigns();
    expect(list.map((f) => f.id)).toEqual([b.id, a.id]);
    expect(list.every((f) => f.mimeType === DESIGN_MIME)).toBe(true);
    expect(list[0].appProperties).toMatchObject({ w: "1080", h: "1920", pages: "1" });
  });
});

describe("Home ↔ editor and creating designs (0 undo steps)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("goHome / goEditor switch views without touching history; shortcuts are blocked on Home", () => {
    add(createShape("rect", 10, 10));
    const n = steps();
    useEditor.getState().select([page().elements[0].id]);
    goHome();
    expect(useApp.getState().view).toBe("home");
    expect(editorKeysBlocked()).toBe(true);
    goHome("templates");
    expect(useApp.getState().homeMode).toBe("templates");
    goEditor("brand");
    expect(useApp.getState().view).toBe("editor");
    expect(useEditor.getState()).toMatchObject({ railTab: "brand", drawerOpen: true });
    expect(editorKeysBlocked()).toBe(false);
    expect(steps()).toBe(n);
  });

  it("quick create (signed out) makes a design of that exact size with a fresh history; a cancelled confirm keeps the work", async () => {
    add(createShape("rect", 10, 10));
    vi.stubGlobal("confirm", () => false);
    expect(await createDesign({ width: 1280, height: 720 })).toBe(false);
    expect(page().elements).toHaveLength(1);
    vi.stubGlobal("confirm", () => true);
    goHome();
    expect(await createDesign({ width: 1280, height: 720 })).toBe(true);
    expect(useEditor.getState().doc.size).toEqual({ width: 1280, height: 720 });
    expect(page().elements).toHaveLength(0);
    expect(steps()).toBe(0);
    expect(useApp.getState().view).toBe("editor");
  });

  it("Use template: a new design at the template's size with all its pages and its name", async () => {
    const t = TEMPLATES.find((x) => x.build().length > 1) ?? TEMPLATES[0];
    expect(await startFromTemplate(t)).toBe(true);
    const d = useEditor.getState().doc;
    expect(d.size).toEqual({ width: t.width, height: t.height });
    expect(d.pages).toHaveLength(t.build().length);
    expect(d.title).toBe(t.name);
    expect(steps()).toBe(0);
  });
});

// ---------------------------------------------------------------- Account popover

describe("Account popover", () => {
  beforeEach(async () => {
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "kahanievents.in" };
    (window as unknown as { __FAKE_GIS__: object }).__FAKE_GIS__ = { revoked: [] };
    new Function(FAKE_GIS_SCRIPT)();
    rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]);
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

  const clip = () => {
    let text = "";
    const api = { writeText: vi.fn(async (t: string) => void (text = t)), readText: async () => text };
    vi.stubGlobal("navigator", { ...navigator, clipboard: api, onLine: true });
    return { api, text: () => text };
  };

  it("status line for every Drive state", () => {
    expect(accountStatus("signedIn", "saved")).toEqual({ tone: "ok", text: "Kanvas Drive ready" }); // Batch 34 label
    expect(accountStatus("signedIn", "offline").text).toMatch(/Offline/);
    expect(accountStatus("signedIn", "error").tone).toBe("warn");
    expect(accountStatus("expired", "local").text).toMatch(/expired/);
    expect(accountStatus("signedOut", "local")).toMatchObject({ tone: "off" });
    expect(accountStatus("unconfigured", "local").text).toMatch(/isn't set up/);
    expect(initials("Test User")).toBe("TU");
    expect(initials("ada@example.com")).toBe("AE");
  });

  it("Copy email and Copy view-only link confirm with a toast; a blocked clipboard is reported", async () => {
    const c = clip();
    await rt.signIn();
    expect(await copyWithToast(useDrive.getState().user!.emailAddress, "Email copied")).toBe(true);
    expect(c.text()).toBe("test.user@kahanievents.in");
    expect(useApp.getState().toast?.text).toBe("Email copied");

    // The open design has no Drive file yet: it is saved first, then its /view link is copied.
    add(createShape("rect", 10, 10));
    const n = steps();
    expect(await copyDesignLink()).toBe(true);
    const fileId = useDrive.getState().fileId!;
    expect(fileId).toBeTruthy();
    expect(c.text()).toBe(viewUrl(fileId));
    expect(c.text()).toMatch(/\/view\/[\w-]+$/);
    expect(useApp.getState().toast?.text).toBe("View-only link copied");
    expect(steps()).toBe(n);

    c.api.writeText.mockRejectedValueOnce(new Error("denied"));
    expect(await copyWithToast("x", "Email copied")).toBe(false);
    expect(useApp.getState().toast?.text).toMatch(/Couldn't copy/);
  });

  it("Sign out revokes the session token and the status says signed out", async () => {
    await rt.signIn();
    // Batch 8: the token lives in memory only (never sessionStorage); sign-out wipes it.
    expect(readSession()).not.toBeNull();
    expect(JSON.stringify({ ...sessionStorage })).not.toContain(readSession()!.accessToken);
    await rt.signOut();
    expect(readSession()).toBeNull();
    const d = useDrive.getState();
    expect(d.status).toBe("signedOut");
    expect(accountStatus(d.status, d.sync).text).toMatch(/Signed out/);
    expect(Object.keys(sessionStorage).some((k) => k.includes("session"))).toBe(false);
    expect((window as unknown as { __FAKE_GIS__: { revoked: string[] } }).__FAKE_GIS__.revoked.length).toBeGreaterThan(0);
  });

  it("toasts replace each other", () => {
    showToast("One");
    const a = useApp.getState().toast!;
    showToast("Two");
    expect(useApp.getState().toast).toMatchObject({ text: "Two" });
    expect(useApp.getState().toast!.id).toBeGreaterThan(a.id);
  });
});

// ---------------------------------------------------------------- 3. context menu

describe("context menu model and placement", () => {
  const shape = () => createShape("rect", 10, 10);
  const img = () => createImage(IMG, 400, 300, 200, 200, 1920, 1080);

  it("groups, labels, shortcuts and disabled states", () => {
    const g = contextMenuModel([shape()], { canPaste: false });
    // Batch 6S: a single shape also gets its Shape group (Download selection).
    expect(g.map((x) => x.id)).toEqual(["edit", "layer", "element", "shape"]);
    expect(g[3].items.map((i) => i.label)).toEqual(["Download selection"]);
    expect(g[0].items.map((i) => i.label)).toEqual(["Copy", "Copy style", "Paste", "Duplicate", "Delete"]);
    expect(g[1].items.map((i) => i.label)).toEqual(["Bring forward", "Send backward", "Bring to front", "Send to back"]);
    expect(g[2].items.map((i) => i.label)).toEqual(["Lock", "Link", "Comment", "Alternative text", "Show element timing"]);
    expect(g[0].items.find((i) => i.id === "paste")?.disabled).toBe(true);
    expect(g[0].items.find((i) => i.id === "copy")?.shortcut).toBe("Ctrl+C");
    expect(g[1].items.find((i) => i.id === "front")?.shortcut).toBe("Ctrl+Shift+]");
    expect(contextMenuModel([shape()], { canPaste: true, mac: true })[0].items.find((i) => i.id === "duplicate")?.shortcut).toBe("⌘D");

    const imageGroups = contextMenuModel([img()], { canPaste: true });
    expect(imageGroups.at(-1)?.items.map((i) => i.label)).toEqual(["Set image as background", "Apply colours to page", "Download selection", "Info"]);
    expect(contextMenuModel([img(), shape()], { canPaste: true }).some((x) => x.id === "image")).toBe(false);

    const locked = { ...shape(), locked: true };
    const lg = contextMenuModel([locked], { canPaste: false });
    expect(lg[2].items[0].label).toBe("Unlock");
    expect(lg[0].items.find((i) => i.id === "delete")?.disabled).toBe(true);
    expect(contextMenuModel([{ ...shape(), link: "https://a.io" }], { canPaste: false })[2].items[1].label).toBe("Edit link");
  });

  it("placement: below-right by default, flips near the right / bottom edges, clamps to the viewport", () => {
    expect(placeMenu(100, 100, 256, 400, 1280, 800)).toEqual({ left: 100, top: 100, flipX: false, flipY: false });
    expect(placeMenu(1200, 100, 256, 400, 1280, 800)).toMatchObject({ left: 944, top: 100, flipX: true });
    expect(placeMenu(100, 700, 256, 400, 1280, 800)).toMatchObject({ top: 300, flipY: true });
    const tiny = placeMenu(50, 50, 256, 700, 300, 400);
    expect(tiny.left).toBeGreaterThanOrEqual(8);
    expect(tiny.top).toBe(8);
  });

  it("links: https / mailto / tel; bare domains get https; other schemes refused", () => {
    expect(normalizeLink("example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(normalizeLink("https://easel.app")).toBe("https://easel.app/");
    expect(normalizeLink("mailto:hi@example.com")).toBe("mailto:hi@example.com");
    expect(normalizeLink("tel:+911234567890")).toBe("tel:+911234567890");
    expect(normalizeLink("  ")).toBeNull();
    expect(normalizeLink("javascript:alert(1)")).toBeUndefined();
    expect(normalizeLink("data:text/html,x")).toBeUndefined();
    expect(normalizeLink("not a link")).toBeUndefined();
  });

  it("palette extraction, contrast and the page transforms", () => {
    const px: number[] = [];
    for (let i = 0; i < 70; i++) px.push(20, 40, 120, 255);
    for (let i = 0; i < 25; i++) px.push(250, 220, 90, 255);
    for (let i = 0; i < 5; i++) px.push(0, 0, 0, 0); // transparent: ignored
    const pal = extractPalette(px, 4);
    expect(pal).toEqual(["#142878", "#fadc5a"]);
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);

    const t = createText("body", 100, 100, "Hi");
    const s = createShape("rect", 10, 10);
    const im = createImage(IMG, 400, 300, 300, 300, 1920, 1080);
    const lockedShape = { ...createShape("ellipse", 5, 5), locked: true };
    const p: Page = { ...page(), elements: [t, s, im, lockedShape] };
    const q = applyPaletteToPage(p, pal, im.id);
    expect(q.background).toBe("#142878");
    expect((q.elements[0] as typeof t).color).toBe("#fadc5a");
    expect((q.elements[1] as typeof s).fill).toBe("#fadc5a");
    expect(q.elements[2]).toBe(im);
    expect(q.elements[3]).toBe(lockedShape);

    const b = imageAsBackground(p, im.id, { width: 1920, height: 1080 });
    expect(b.elements[0]).toMatchObject({ id: im.id, x: 0, y: 0, width: 1920, height: 1080, rotation: 0, locked: true, fit: "cover" });
    expect(b.elements).toHaveLength(4);
    expect(imageSource(IMG)).toBe("Uploaded to this design");
    expect(imageSource("https://images.example.com/a.jpg")).toBe("images.example.com");
  });
});

describe("context menu actions: each canvas change is exactly one undo step", () => {
  afterEach(() => vi.unstubAllGlobals());

  const setup = () => {
    const a = add(createShape("rect", 100, 100));
    const b = add(createShape("ellipse", 300, 300));
    const im = add(createImage(IMG, 400, 300, 600, 400, 1920, 1080));
    useEditor.temporal.getState().clear();
    return { a, b, im };
  };
  const one = async (id: Parameters<typeof runContextAction>[0]) => {
    const n = steps();
    await runContextAction(id);
    return steps() - n;
  };
  const ids = () => page().elements.map((e) => e.id);

  it("clipboard, layer and lock actions", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: async () => {} } });
    const { a, b, im } = setup();
    useEditor.getState().select([a]);
    expect(await one("copy")).toBe(0);
    expect(useEditor.getState().clipboard).toHaveLength(1);
    expect(await one("paste")).toBe(1);
    expect(page().elements).toHaveLength(4);
    useEditor.getState().select([a]);
    expect(await one("duplicate")).toBe(1);
    expect(page().elements).toHaveLength(5);
    useEditor.getState().select([a]);
    expect(await one("front")).toBe(1);
    expect(ids().at(-1)).toBe(a);
    expect(await one("back")).toBe(1);
    expect(ids()[0]).toBe(a);
    expect(await one("forward")).toBe(1);
    expect(ids()[1]).toBe(a);
    expect(await one("backward")).toBe(1);
    expect(ids()[0]).toBe(a);
    useEditor.getState().select([a, b]);
    expect(await one("lock")).toBe(1);
    expect(page().elements.filter((e) => [a, b].includes(e.id)).every((e) => e.locked)).toBe(true);
    expect(await one("lock")).toBe(1);
    expect(page().elements.find((e) => e.id === a)?.locked).toBe(false);
    useEditor.getState().select([im]);
    expect(await one("delete")).toBe(1);
    expect(ids()).not.toContain(im);
    useEditor.temporal.getState().undo();
    expect(ids()).toContain(im);
  });

  it("UI-only actions add no undo step", async () => {
    const { a } = setup();
    useEditor.getState().select([a]);
    const opened: string[] = [];
    for (const id of ["link", "alt"] as const) {
      const n = steps();
      await runContextAction(id, (d) => d && opened.push(d.kind));
      expect(steps()).toBe(n);
    }
    expect(opened).toEqual(["link", "alt"]);
    expect(await one("timing")).toBe(0);
    expect(useEditor.getState().animateTab).toBe("element");
    expect(await one("copyStyle")).toBe(0);
    expect(useEditor.getState().styleSource).toBeTruthy();
    useEditor.getState().cancelCopyStyle();
    useApp.getState().set({ ctxMenu: { x: 10, y: 10 } });
    expect(editorKeysBlocked()).toBe(true);
    useApp.getState().set({ ctxMenu: null });
    expect(steps()).toBe(0);
  });

  it("Link and Alternative text saves are one step each (undo restores)", () => {
    const { a } = setup();
    useEditor.getState().updateElements([a], { link: normalizeLink("easel.app")! });
    expect(steps()).toBe(1);
    useEditor.getState().updateElements([a], { alt: "Logo" });
    expect(steps()).toBe(2);
    expect(page().elements.find((e) => e.id === a)).toMatchObject({ link: "https://easel.app/", alt: "Logo" });
    useEditor.temporal.getState().undo();
    expect(page().elements.find((e) => e.id === a)?.alt).toBeUndefined();
  });

  it("Set image as background and Apply colours (page transform) are one step each", async () => {
    const { im } = setup();
    useEditor.getState().select([im]);
    expect(await one("asBackground")).toBe(1);
    expect(page().elements[0]).toMatchObject({ id: im, x: 0, y: 0, width: 1920, height: 1080, locked: true });
    const n = steps();
    useEditor.getState().editPage(useEditor.getState().activePageId, (p) => applyPaletteToPage(p, ["#123456", "#fedcba"], im));
    expect(steps()).toBe(n + 1);
    expect(page().background).toBe("#123456");
    useEditor.temporal.getState().undo();
    useEditor.temporal.getState().undo();
    expect((page().elements.find((e) => e.id === im) as ImageElement).locked).toBe(false);
  });
});
