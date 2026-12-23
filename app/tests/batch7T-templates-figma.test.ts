import { beforeEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createFakeDrive, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { DocumentSchema, PageSchema, SCHEMA_VERSION, type Page } from "@/lib/schema";
import { convertFrame, editableLayers, gradientOf, resolveFigmaFont, unrotatedSize, type ConvertCtx, type FNode } from "@/lib/figma/convert";
import { findFont, fontStack, nearestWeight, parseFontManifest, registerFontManifest } from "@/lib/fonts";
import { isImageSrcAllowed, parseDocument } from "@/lib/io";
import { builtinEntries, parsePack, parseTemplateManifest, searchCatalogTemplates, TEMPLATE_CHIPS } from "@/lib/templateCatalog";
import { parseThreeDManifest, setThreeDManifest } from "@/lib/threeDLibrary";
import { categoryById, categoryOfKey, catalogItem, searchCatalog } from "@/lib/elements";
import { itemPayload } from "@/components/editor/panels/elements/payloads";
import {
  SAVED_TEMPLATES_KEY,
  TemplateStorageError,
  makeSavedTemplate,
  parseSavedTemplate,
  readLocalTemplates,
  searchSavedTemplates,
  templatePages,
  writeLocalTemplates,
} from "@/lib/savedTemplates";
import { DriveClient } from "@/lib/drive/client";
import { DriveRepo } from "@/lib/drive/repo";
import { FOLDER_MIME } from "@/lib/drive/config";
import { useEditor } from "@/store/editor";
import { deleteSavedTemplate, loadSavedTemplates, saveAsTemplate, templateDrive, useSavedTemplates } from "@/store/savedTemplates";
import { applySavedTemplate } from "@/components/editor/panels/TemplatesPanel";
import { createShape } from "@/lib/factory";

const ROOT = join(__dirname, "..");
const PUBLIC = join(ROOT, "public");

// ---------------------------------------------------------------- Figma fixtures (REST shapes)

const color = (r: number, g: number, b: number, a = 1) => ({ r, g, b, a });
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

function fixture(): FNode {
  return {
    id: "1:1",
    name: "Instagram Post",
    type: "FRAME",
    absoluteBoundingBox: box(1000, 2000, 1080, 1080),
    fills: [{ type: "SOLID", color: color(1, 0.9411764706, 0.8784313725) }],
    children: [
      {
        id: "1:2",
        name: "Headline",
        type: "TEXT",
        absoluteBoundingBox: box(1100, 2100, 600, 120),
        characters: "Grand Opening\nSale",
        fills: [{ type: "SOLID", color: color(0.0666, 0.0941, 0.1529) }],
        style: { fontFamily: "Playfair Display", fontWeight: 700, fontSize: 72, textAlignHorizontal: "CENTER", letterSpacing: 2, lineHeightPx: 86.4, textCase: "UPPER" },
        characterStyleOverrides: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1],
        styleOverrideTable: { "1": { fontWeight: 400, fills: [{ type: "SOLID", color: color(1, 0, 0) }] } },
      },
      { id: "1:3", name: "Card", type: "RECTANGLE", absoluteBoundingBox: box(1100, 2300, 400, 200), cornerRadius: 24, fills: [{ type: "SOLID", color: color(0, 0, 1), opacity: 0.5 }], strokes: [{ type: "SOLID", color: color(0, 0, 0) }], strokeWeight: 4 },
      { id: "1:4", name: "Dot", type: "ELLIPSE", absoluteBoundingBox: box(1600, 2300, 100, 100), fills: [{ type: "GRADIENT_LINEAR", gradientHandlePositions: [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }], gradientStops: [{ position: 0, color: color(1, 0, 0) }, { position: 1, color: color(0, 0, 1) }] }] },
      { id: "1:5", name: "Photo", type: "RECTANGLE", absoluteBoundingBox: box(1100, 2600, 500, 300), fills: [{ type: "IMAGE", imageRef: "abc123", scaleMode: "FILL" }] },
      { id: "1:6", name: "Avatar", type: "ELLIPSE", absoluteBoundingBox: box(1700, 2600, 200, 200), fills: [{ type: "IMAGE", imageRef: "abc123", scaleMode: "FILL" }] },
      { id: "1:7", name: "Logo", type: "VECTOR", absoluteBoundingBox: box(1100, 2950, 80, 80), absoluteRenderBounds: box(1098, 2948, 84, 84), fills: [{ type: "SOLID", color: color(0, 0, 0) }] },
      { id: "1:8", name: "Hidden", type: "TEXT", visible: false, absoluteBoundingBox: box(0, 0, 10, 10), characters: "x", style: {} },
      {
        id: "1:9",
        name: "Badge group",
        type: "GROUP",
        absoluteBoundingBox: box(1800, 2100, 100, 100),
        children: [{ id: "1:10", name: "Star", type: "STAR", absoluteBoundingBox: box(1800, 2100, 100, 100), fills: [{ type: "SOLID", color: color(1, 1, 0) }] }],
      },
      { id: "1:11", name: "Rule", type: "LINE", absoluteBoundingBox: box(1100, 2280, 300, 0), strokes: [{ type: "SOLID", color: color(0.2, 0.2, 0.2) }], strokeWeight: 3 },
      { id: "1:12", name: "Tilted", type: "RECTANGLE", rotation: Math.PI / 2, absoluteBoundingBox: box(1500, 2000, 50, 200), fills: [{ type: "SOLID", color: color(0, 1, 0) }] },
    ],
  };
}

const fontCat = { findFont, fontStack, nearestWeight };
function ctx(assets = true): ConvertCtx {
  let n = 0;
  return {
    image: (ref) => (assets ? { src: `/templates/assets/KEY123/${ref}.jpg`, width: 1200, height: 800 } : null),
    render: (id) => (assets ? { src: `/templates/assets/KEY123/r-${id.replace(/\W/g, "-")}.png`, width: 168, height: 168 } : null),
    font: (family, weight, italic) => resolveFigmaFont(family, weight, italic, fontCat),
    id: () => `t_${n++}`,
  };
}

beforeEach(() => {
  localStorage.clear();
  useEditor.getState().newDocument();
  templateDrive.repo = () => null;
  useSavedTemplates.setState({ items: [], loaded: false, loading: false, error: null, dialog: null });
});

describe("Figma node → Easel conversion", () => {
  it("plans image fills and renders, then emits a valid schemaVersion 1 page", () => {
    const plan = convertFrame(fixture(), ctx(false));
    expect(plan.needs.images).toEqual(["abc123"]);
    expect(plan.needs.renders.sort()).toEqual(["1:7", "1:9"]);
    const { page, width, height, stats } = convertFrame(fixture(), ctx());
    expect([width, height]).toEqual([1080, 1080]);
    expect(PageSchema.parse(page)).toBeTruthy();
    const doc = DocumentSchema.parse({ schemaVersion: SCHEMA_VERSION, id: "d", title: "t", size: { width, height }, pages: [page], createdAt: "x", updatedAt: "x" });
    expect(doc.schemaVersion).toBe(1);
    expect(parseDocument(JSON.stringify(doc)).ok).toBe(true);
    expect(stats.text).toBe(1);
    expect(editableLayers(stats)).toBeGreaterThanOrEqual(6);
    expect(page.background).toBe("#fff0e0");
  });

  it("maps text: content, position, font, weight, size, spacing, alignment, case and mixed runs", () => {
    const { page } = convertFrame(fixture(), ctx());
    const t = page.elements.find((e) => e.type === "text")!;
    if (t.type !== "text") throw new Error();
    expect(t.html).toContain("Grand ");
    expect(t.html).toContain("<br>");
    expect(t.html).toBe(`Grand <span style="color: #ff0000; font-weight: 400">Opening</span><br>Sale`);
    expect(t.fontFamily.startsWith('"Playfair Display"')).toBe(true);
    expect(t.fontWeight).toBe(700);
    expect(t.fontSize).toBe(72);
    expect(t.lineHeight).toBe(1.2);
    expect(t.letterSpacing).toBe(2);
    expect(t.align).toBe("center");
    expect(t.uppercase).toBe(true);
    expect(t.color).toBe("#111827");
    expect(t.y).toBe(100);
    // centred text grows around its centre (slack for fallback metrics)
    expect(t.x + t.width / 2).toBeCloseTo(100 + 300, 0);
    expect(page.elements.some((e) => e.name === "Hidden")).toBe(false);
  });

  it("maps shapes: rect fill/alpha/stroke/radius, gradient ellipse, line, rotation", () => {
    const { page } = convertFrame(fixture(), ctx());
    const card = page.elements.find((e) => e.name === "Card")!;
    if (card.type !== "shape") throw new Error();
    expect([card.shape, card.fill, card.stroke, card.strokeWidth, card.cornerRadius, card.opacity]).toEqual(["rect", "#0000ff", "#000000", 4, 24, 0.5]);
    expect([card.x, card.y, card.width, card.height]).toEqual([100, 300, 400, 200]);
    const dot = page.elements.find((e) => e.name === "Dot")!;
    if (dot.type !== "shape") throw new Error();
    expect(dot.shape).toBe("ellipse");
    expect(dot.gradient).toEqual({ type: "linear", angle: 0, stops: [{ offset: 0, color: "#ff0000" }, { offset: 1, color: "#0000ff" }] });
    const rule = page.elements.find((e) => e.name === "Rule")!;
    if (rule.type !== "shape") throw new Error();
    expect([rule.shape, rule.width, rule.stroke, rule.strokeWidth]).toEqual(["line", 300, "#333333", 3]);
    const tilted = page.elements.find((e) => e.name === "Tilted")!;
    expect([tilted.rotation, tilted.width, tilted.height]).toEqual([-90, 200, 50]);
  });

  it("maps image fills to local images / circle frames and vectors to local renders", () => {
    const { page } = convertFrame(fixture(), ctx());
    const photo = page.elements.find((e) => e.name === "Photo")!;
    if (photo.type !== "image") throw new Error();
    expect([photo.src, photo.fit, photo.naturalWidth]).toEqual(["/templates/assets/KEY123/abc123.jpg", "cover", 1200]);
    const avatar = page.elements.find((e) => e.name === "Avatar")!;
    if (avatar.type !== "frame") throw new Error();
    expect([avatar.mask, avatar.image?.src]).toEqual(["circle", "/templates/assets/KEY123/abc123.jpg"]);
    const logo = page.elements.find((e) => e.name === "Logo")!;
    if (logo.type !== "image") throw new Error();
    expect([logo.x, logo.y, logo.width, logo.height, logo.fit]).toEqual([98, 948, 84, 84, "fill"]);
    expect(logo.src).toMatch(/^\/templates\/assets\/KEY123\/r-/);
    // a vector-only group is one render, not one per child
    expect(page.elements.filter((e) => e.name === "Badge group")).toHaveLength(1);
    for (const e of page.elements) if (e.type === "image") expect(isImageSrcAllowed(e.src)).toBe(true);
  });

  it("geometry helpers: unrotated size and gradient angle", () => {
    expect(unrotatedSize(200, 50, 0)).toEqual({ w: 200, h: 50 });
    expect(unrotatedSize(50, 200, 90)).toEqual({ w: 200, h: 50 });
    const r = unrotatedSize(141.42, 141.42, 45);
    expect(r.w).toBeCloseTo(100, 0);
    const g = gradientOf({ type: "GRADIENT_LINEAR", gradientHandlePositions: [{ x: 0.5, y: 0 }, { x: 0.5, y: 1 }], gradientStops: [{ position: 0, color: color(0, 0, 0) }, { position: 1, color: color(1, 1, 1) }] }, 100, 100);
    expect(g?.angle).toBe(90);
  });

  it("font mapping: exact, variant suffix, and style-aware fallback", () => {
    registerFontManifest(parseFontManifest(JSON.parse(readFileSync(join(PUBLIC, "fonts/google-fonts-v1.json"), "utf8"))));
    const exact = resolveFigmaFont("Montserrat", 650, false, fontCat);
    expect([exact.stack.startsWith('"Montserrat"'), exact.weight, exact.fallback]).toEqual([true, 700, false]);
    const variant = resolveFigmaFont("Poppins SemiBold", 600, false, fontCat);
    expect([variant.stack.startsWith('"Poppins"'), variant.fallback]).toEqual([true, false]);
    const script = resolveFigmaFont("Brittany Signature Script", 400, false, fontCat);
    expect(script.fallback).toBe(true);
    expect(script.stack).toMatch(/^"(Great Vibes|Dancing Script|Parisienne)"/);
    const serif = resolveFigmaFont("Gilda Didot Proprietary", 400, false, fontCat);
    expect(serif.stack).toMatch(/^"(Playfair Display|Cormorant Garamond|Lora)"/);
    expect(resolveFigmaFont("SF Pro Rounded Weird", 400, false, fontCat).stack.startsWith('"Inter"')).toBe(true);
  });
});

describe("imported assets on disk", () => {
  const tplManifest = JSON.parse(readFileSync(join(PUBLIC, "templates/templates-v1.json"), "utf8"));
  const d3Manifest = JSON.parse(readFileSync(join(PUBLIC, "3d/3d-v1.json"), "utf8"));
  const walk = (dir: string, out: string[] = []) => {
    if (!existsSync(dir)) return out;
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (statSync(p).isDirectory()) walk(p, out);
      else out.push(p);
    }
    return out;
  };

  it("every imported template's pack and thumbnail exist and validate", () => {
    const list = parseTemplateManifest(tplManifest);
    expect(list.length).toBe(tplManifest.templates.length);
    for (const t of list) {
      expect(existsSync(join(PUBLIC, t.packFile!))).toBe(true);
      if (t.thumbUrl) expect(existsSync(join(PUBLIC, t.thumbUrl))).toBe(true);
      const pages = parsePack(JSON.parse(readFileSync(join(PUBLIC, t.packFile!), "utf8")));
      expect(pages?.length).toBe(t.pageCount);
      for (const p of pages!) for (const e of p.elements) if (e.type === "image") expect(existsSync(join(PUBLIC, e.src))).toBe(true);
    }
    // every source is accounted for (ok, or pending with a resume command)
    expect(tplManifest.sources.map((s: { fileKey: string }) => s.fileKey).sort()).toEqual(["f26HXiMHYz2uUbMuNnR2ds", "hbS6JolgiQvslkLZWY6Qyz", "ofDlduUPN4NXZ1UPnoDfOn", "tIWVA6E1AXmtZaVYUDQ2pM"].sort());
    for (const s of tplManifest.sources) expect(s.status === "ok" || (s.status === "pending" && s.notes.join(" ").includes(`--source ${s.fileKey}`))).toBe(true);
  });

  it("the 3D pack: every icon exists locally as a 512 px PNG", () => {
    const m = parseThreeDManifest(d3Manifest)!;
    expect(m.items.length).toBeGreaterThanOrEqual(20);
    expect(m.items.length).toBeLessThanOrEqual(48);
    for (const i of m.items) {
      const buf = readFileSync(join(PUBLIC, i.src));
      expect(buf.subarray(1, 4).toString()).toBe("PNG");
      expect(buf.readUInt32BE(16)).toBe(512);
      expect(isImageSrcAllowed(i.src)).toBe(true);
    }
  });

  it("no expiring Figma / S3 URLs and no secrets in generated or script files", () => {
    const files = [...walk(join(PUBLIC, "templates")), ...walk(join(PUBLIC, "3d")), ...walk(join(ROOT, "scripts")), ...walk(join(ROOT, "lib/figma"))].filter((f) => /\.(json|mjs|ts|js)$/.test(f));
    for (const f of files) {
      const s = readFileSync(f, "utf8");
      expect(s, f).not.toMatch(/s3\.amazonaws\.com|s3-alpha|figma-alpha-api/);
      expect(s, f).not.toMatch(/figd_[A-Za-z0-9_-]{8,}|GOCSPX-[A-Za-z0-9_-]{8,}/);
    }
    const assetBytes = [...walk(join(PUBLIC, "templates")), ...walk(join(PUBLIC, "3d"))].reduce((a, f) => a + statSync(f).size, 0);
    expect(assetBytes).toBeLessThan(25 * 1024 * 1024);
  });

  it("static asset sources are narrow: same-origin template / 3D images only", () => {
    expect(isImageSrcAllowed("/3d/assets/business-3d-icon-pack/rocket.png")).toBe(true);
    expect(isImageSrcAllowed("/templates/assets/abc/thumbs/1-2.jpg")).toBe(true);
    expect(isImageSrcAllowed("/templates/assets/../secret.png")).toBe(false);
    expect(isImageSrcAllowed("/templates/packs/x.json")).toBe(false);
    expect(isImageSrcAllowed("/etc/passwd.png")).toBe(false);
    expect(isImageSrcAllowed("/3d/assets/x.svg")).toBe(false);
  });
});

describe("Templates catalogue", () => {
  it("keeps the 10 built-ins, folds them into the Canva shelves and searches", () => {
    const all = builtinEntries(() => 1);
    expect(all).toHaveLength(10);
    expect([...TEMPLATE_CHIPS]).toEqual(["All", "Events & Wedding", "Social Media", "Presentations", "Business", "Brand / Saved"]);
    expect(new Set(all.map((t) => t.shelf)).size).toBeGreaterThanOrEqual(3);
    expect(searchCatalogTemplates(all, "resume", "Business").length).toBe(1);
    expect(searchCatalogTemplates(all, "", "Events & Wedding").some((t) => t.id === "wedding-invitation")).toBe(true);
  });

  it("rejects malformed manifest entries and unsafe pack / thumb paths", () => {
    const ok = { id: "fig-x-1", title: "A", category: "Social Media", tags: [], width: 1080, height: 1080, pageCount: 1, thumbUrl: "/templates/assets/k/thumbs/a.jpg", packFile: "/templates/packs/fig-x-1.json" };
    const list = parseTemplateManifest({ version: 1, templates: [ok, { ...ok, id: "../bad" }, { ...ok, id: "fig-x-2", packFile: "https://evil.example/p.json" }, { ...ok, id: "fig-x-3", thumbUrl: "javascript:alert(1)", category: "Odd" }] });
    expect(list.map((t) => t.id)).toEqual(["fig-x-1", "fig-x-3"]);
    expect(list[1].thumbUrl).toBeUndefined();
    expect(list[1].shelf).toBe("Business");
    const page: Page = { id: "p", title: "", background: "#fff", notes: "", elements: [{ ...createShape("rect", 10, 10) }], guides: [], comments: [] };
    expect(parsePack({ version: 1, id: "x", width: 100, height: 100, pages: [page] })).toHaveLength(1);
    expect(parsePack({ version: 2, id: "x", width: 100, height: 100, pages: [page] })).toBeNull();
  });
});

describe("Save as template + Brand / Saved", () => {
  const seed = () => {
    useEditor.getState().addElement(createShape("rect", 300, 300));
    return useEditor.getState().doc;
  };

  it("freezes a deep copy (later edits don't change the template)", () => {
    const doc = seed();
    const t = makeSavedTemplate(doc, { title: "  Brand  card ", category: "Business", brand: true });
    expect([t.title, t.category, t.brand, t.doc.schemaVersion]).toEqual(["Brand card", "Business", true, 1]);
    useEditor.getState().updateElements([doc.pages[0].elements[0].id], { x: 999 });
    expect(t.doc.pages[0].elements[0].x).not.toBe(999);
    expect(templatePages(t)[0]).not.toBe(t.doc.pages[0]);
    expect(parseSavedTemplate(JSON.parse(JSON.stringify(t)))?.id).toBe(t.id);
    expect(makeSavedTemplate(doc, { title: "x", category: "Nope", brand: false }).category).toBe("Other");
    expect(searchSavedTemplates([t], "brand").length).toBe(1);
  });

  it("browser storage: round trip, quota guard and size guard", () => {
    const t = makeSavedTemplate(seed(), { title: "A", category: "Business", brand: false });
    writeLocalTemplates([t]);
    expect(readLocalTemplates().map((x) => x.id)).toEqual([t.id]);
    const full = { setItem: () => { throw new DOMException("full", "QuotaExceededError"); }, removeItem: () => {} };
    expect(() => writeLocalTemplates([t], full)).toThrow(TemplateStorageError);
    expect(readLocalTemplates().map((x) => x.id)).toEqual([t.id]); // nothing lost
    localStorage.setItem(SAVED_TEMPLATES_KEY, "{not json");
    expect(readLocalTemplates()).toEqual([]);
  });

  it("signed out: Save as template persists locally; Use template applies a fresh copy in one undo step", async () => {
    const doc = seed();
    const t = await saveAsTemplate(doc, { title: "Promo", category: "Social Media", brand: true });
    expect(readLocalTemplates()).toHaveLength(1);
    const savedJson = JSON.stringify(useSavedTemplates.getState().items[0].doc);
    useEditor.getState().newDocument();
    const before = useEditor.temporal.getState().pastStates.length;
    await applySavedTemplate(useSavedTemplates.getState().items[0]);
    const after = useEditor.getState().doc;
    expect(useEditor.temporal.getState().pastStates.length).toBe(before + 1);
    expect(after.pages[0].elements).toHaveLength(1);
    expect(after.pages[0].elements[0].id).not.toBe(t.doc.pages[0].elements[0].id);
    expect(after.pages[0].id).not.toBe(t.doc.pages[0].id);
    // editing the copy never touches the saved template
    useEditor.getState().updateElements([after.pages[0].elements[0].id], { x: 5 });
    expect(JSON.stringify(useSavedTemplates.getState().items[0].doc)).toBe(savedJson);
    expect(JSON.stringify(readLocalTemplates()[0].doc)).toBe(savedJson);
  });

  it("signed in: syncs to Drive .easel/templates (no folder until the first save), uploads local ones, deletes", async () => {
    const fake = createFakeDrive();
    const repo = new DriveRepo(new DriveClient({ token: () => FAKE_TOKEN, fetch: fake.fetch as typeof fetch, sleep: async () => {} }));
    const folders = () => [...fake.files.values()].filter((f: { mimeType: string; trashed?: boolean }) => f.mimeType === FOLDER_MIME && !f.trashed);
    // a signed-in user with nothing saved: listing creates nothing
    templateDrive.repo = () => repo;
    await loadSavedTemplates();
    expect(folders()).toHaveLength(0);
    // saved while signed out, then sign in: uploaded on load
    templateDrive.repo = () => null;
    const local = await saveAsTemplate(seed(), { title: "Offline one", category: "Business", brand: false });
    templateDrive.repo = () => repo;
    await loadSavedTemplates();
    const names = () => [...fake.files.values()].filter((f: { trashed?: boolean }) => !f.trashed).map((f: { name: string }) => f.name).sort();
    expect(names()).toEqual([".easel", "Easel Designs", "Offline one.easel-template.json", "templates"]);
    const sys = [...fake.files.values()].find((f: { name: string }) => f.name === "templates") as { parents: string[]; appProperties: Record<string, string> };
    expect(sys.appProperties.easel).toBe("templates");
    // a template saved signed in goes straight to Drive
    const t2 = await saveAsTemplate(seed(), { title: "Brand deck", category: "Presentations", brand: true });
    expect(t2.driveId).toBeTruthy();
    const listed = await repo.listTemplates();
    expect(listed.map((x) => x.template.title).sort()).toEqual(["Brand deck", "Offline one"]);
    expect(listed.find((x) => x.template.id === t2.id)?.file.appProperties?.brand).toBe("1");
    // a fresh browser pulls them from Drive
    localStorage.clear();
    useSavedTemplates.setState({ items: [] });
    await loadSavedTemplates();
    expect(useSavedTemplates.getState().items.map((x) => x.title)).toEqual(["Brand deck", "Offline one"]); // brand first
    await deleteSavedTemplate(local.id);
    expect((await repo.listTemplates()).map((x) => x.template.title)).toEqual(["Brand deck"]);
  });
});

describe("Elements › 3D", () => {
  it("3D is a ready nested category whose pack items search, star and insert as images", () => {
    expect(categoryById("3d")?.status).toBe("ready");
    const m = parseThreeDManifest(JSON.parse(readFileSync(join(PUBLIC, "3d/3d-v1.json"), "utf8")))!;
    setThreeDManifest(m);
    const rocket = searchCatalog({ category: "3d", query: "rocket" });
    expect(rocket).toHaveLength(1);
    expect(rocket[0].kind).toBe("model3d");
    expect(categoryOfKey(rocket[0].key)).toBe("3d");
    expect(categoryOfKey("3d:anything")).toBe("3d");
    expect(searchCatalog({ query: "rocket" }).some((i) => i.kind === "model3d")).toBe(true);
    expect(catalogItem(rocket[0].key)?.title).toBe("Rocket");
    const payload = itemPayload(rocket[0]);
    expect(payload).toEqual({ kind: "image", src: "/3d/assets/business-3d-icon-pack/rocket.png", width: 512, height: 512, name: "Rocket 3D" });
    expect(searchCatalog({ category: "3d", chip: "business-3d-icon-pack" })).toHaveLength(m.items.length);
    setThreeDManifest(null);
  });

  it("parseThreeDManifest drops entries with foreign or unsafe sources", () => {
    const ok = { id: "3d-a", n: "A", t: "", src: "/3d/assets/p/a.png", w: 512, h: 512, pack: "p" };
    const m = parseThreeDManifest({ version: 1, packs: [], items: [ok, { ...ok, id: "3d-b", src: "https://x.example/a.png" }, { ...ok, id: "3d-c", src: "/3d/assets/../a.png" }] });
    expect(m?.items.map((i) => i.id)).toEqual(["3d-a"]);
  });
});
