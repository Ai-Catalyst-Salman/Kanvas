import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DocumentSchema, PageSchema, SCHEMA_VERSION, type Page } from "@/lib/schema";
import { isImageSrcAllowed } from "@/lib/io";
import { sanitizeSvg } from "@/lib/sanitize";
import { findFont, parseFontManifest, primaryFamily, registerFontManifest } from "@/lib/fonts";
import { TEMPLATES } from "@/lib/templates";
import { builtinEntries, parseTemplateManifest, TEMPLATE_CHIPS } from "@/lib/templateCatalog";
import {
  LEGACY_CATEGORY,
  STUDIO_CATEGORIES,
  TEMPLATE_STARS_KEY,
  filterGallery,
  formatsOf,
  loadStudioIndex,
  loadStudioPages,
  parseStars,
  resetTemplateStarsForTests,
  starredTemplates,
  studioPagesNow,
  toggleTemplateStar,
  type StudioMeta,
} from "@/lib/templates/index";
import { STUDIO_TEMPLATES } from "@/lib/templates/manifest";
import { applyBrandStyle, canApplyBrandStyle } from "@/lib/templates/brandStyle";
import { useEditor } from "@/store/editor";
import { applySavedTemplate, applyStudioTemplate, galleryItems, CHUNK, TEMPLATE_PANEL_CHIPS } from "@/components/editor/panels/TemplatesPanel";

const ROOT = join(__dirname, "..");
const past = () => useEditor.temporal.getState().pastStates.length;
const built = new Map<string, Page[]>();
const byId = (id: string) => STUDIO_TEMPLATES.find((t) => t.id === id)!;

/** Everything Batch 15 forbids inside a template payload. Returns human-readable problems. */
function problems(meta: Pick<StudioMeta, "id" | "width" | "height" | "pageCount">, pages: Page[]): string[] {
  const out: string[] = [];
  if (pages.length !== meta.pageCount) out.push(`${meta.id}: ${pages.length} pages, index says ${meta.pageCount}`);
  const doc = DocumentSchema.safeParse({ schemaVersion: SCHEMA_VERSION, id: "d", title: meta.id, size: { width: meta.width, height: meta.height }, pages, createdAt: "2027-01-01T00:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" });
  if (!doc.success) out.push(`${meta.id}: schema ${doc.error.issues[0]?.path.join(".")} ${doc.error.issues[0]?.message}`);
  const json = JSON.stringify(pages);
  if (/lorem|ipsum/i.test(json)) out.push(`${meta.id}: placeholder copy`);
  const walk = (v: unknown, key = ""): void => {
    if (typeof v === "string") {
      if ((key === "src" || key === "url" || key === "href") && /^(https?:)?\/\//i.test(v)) out.push(`${meta.id}: external ${key} ${v.slice(0, 40)}`);
      if (key === "src" && !isImageSrcAllowed(v)) out.push(`${meta.id}: src not allowed`);
      if (key === "markup") {
        if (sanitizeSvg(v) === null || /<script|\son\w+\s*=|javascript:|<foreignObject/i.test(v)) out.push(`${meta.id}: unsafe svg`);
      }
      if (/^data:image\/svg\+xml/.test(v) && /<script|\son\w+\s*=|javascript:|href=["'](?!#)/i.test(decodeURIComponent(v))) out.push(`${meta.id}: unsafe svg data url`);
    } else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(pages);
  for (const p of pages)
    for (const e of p.elements) {
      const r = (e.rotation ?? 0) === 0;
      if (r && (e.x + e.width < -2 || e.y + e.height < -2 || e.x > meta.width + 2 || e.y > meta.height + 2)) out.push(`${meta.id}: element ${e.type} fully off the page`);
    }
  return out;
}

/** Layout fingerprint of the first page: element kinds and coarse positions. */
const fingerprint = (p: Page, w: number, h: number) => p.elements.map((e) => `${e.type}@${Math.round((e.x / w) * 10)},${Math.round((e.y / h) * 10)}`).join("|");

beforeAll(async () => {
  registerFontManifest(parseFontManifest(JSON.parse(readFileSync(join(ROOT, "public/fonts/google-fonts-v1.json"), "utf8"))));
  for (const m of STUDIO_TEMPLATES) built.set(m.id, await loadStudioPages(m));
});

beforeEach(() => {
  useEditor.getState().newDocument();
  useEditor.temporal.getState().clear();
  localStorage.clear();
  resetTemplateStarsForTests();
});

describe("B15 catalogue scale and coverage", () => {
  const legacyPages = TEMPLATES.reduce((n, t) => n + t.build().length, 0);
  const all = [...STUDIO_TEMPLATES.map((t) => ({ id: t.id, category: t.category, pages: t.pageCount })), ...TEMPLATES.map((t) => ({ id: t.id, category: LEGACY_CATEGORY[t.id], pages: t.build().length }))];

  it("has 84+ unique templates and 160+ pages", () => {
    expect(all.length).toBeGreaterThanOrEqual(84);
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
    expect(all.reduce((n, t) => n + t.pages, 0)).toBeGreaterThanOrEqual(160);
    expect(legacyPages).toBe(23);
  });

  it("meets every category minimum (legacy built-ins mapped into the new categories)", () => {
    const min: Record<string, number> = { "Events & Wedding": 14, Presentations: 12, "Social Media": 14, Business: 12, "Posters & Flyers": 12, "Invitations & Cards": 8, "Menus & Forms": 6, Infographics: 6 };
    for (const c of STUDIO_CATEGORIES) expect(all.filter((t) => t.category === c).length, c).toBeGreaterThanOrEqual(min[c]);
    for (const t of TEMPLATES) expect(STUDIO_CATEGORIES).toContain(LEGACY_CATEGORY[t.id]);
  });

  it("index matches the lazily built payloads (pages, schema v1, size)", () => {
    for (const m of STUDIO_TEMPLATES) {
      expect(problems(m, built.get(m.id)!), m.id).toEqual([]);
      for (const p of built.get(m.id)!) expect(() => PageSchema.parse(p)).not.toThrow();
    }
    expect(SCHEMA_VERSION).toBe(1);
  });

  it("every font is a bundled or Google family, and the index palette / fonts are really used", () => {
    for (const m of STUDIO_TEMPLATES) {
      const json = JSON.stringify(built.get(m.id)).toLowerCase();
      const fams = new Set<string>();
      for (const p of built.get(m.id)!) for (const e of p.elements) if ("fontFamily" in e && typeof e.fontFamily === "string") fams.add(primaryFamily(e.fontFamily));
      for (const f of fams) expect(findFont(f), `${m.id} ${f}`).toBeTruthy();
      expect(fams.has(m.fonts[0]) || fams.has(m.fonts[1]), m.id).toBe(true);
      expect(json.includes(m.palette[2].toLowerCase()) || json.includes(m.palette[3].toLowerCase()), `${m.id} accent`).toBe(true);
    }
  });

  it("no two templates share a first-page layout (not colour swaps of one boilerplate)", () => {
    const seen = new Map<string, string>();
    for (const m of STUDIO_TEMPLATES) {
      const f = fingerprint(built.get(m.id)![0], m.width, m.height);
      expect(seen.get(f), `${m.id} duplicates ${seen.get(f)}`).toBeUndefined();
      seen.set(f, m.id);
    }
  });

  it("uses real modules: charts, tables, sheets, forms, frames, grids, 3D", () => {
    const types = new Set(STUDIO_TEMPLATES.flatMap((m) => built.get(m.id)!.flatMap((p) => p.elements.map((e) => e.type))));
    for (const t of ["chart", "table", "frame", "grid", "svg", "text", "shape"]) expect(types, t).toContain(t);
    const json = JSON.stringify([...built.values()]);
    expect(json).toContain('"type":"form"');
    expect(json).toMatch(/"scale_1_10"/);
    expect(json).toMatch(/"material3d"/);
    expect(json).toContain("=ROUND(");
  });
});

describe("B15 security and laziness", () => {
  const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
  const files = ["lib/templates/index.ts", "lib/templates/manifest.ts", "lib/templates/palettes.ts", "lib/templates/primitives.ts", "lib/templates/brandStyle.ts", ...readdirSync(join(ROOT, "lib/templates/builders")).map((f) => `lib/templates/builders/${f}`), "components/editor/panels/TemplatesPanel.tsx"];

  it("no eval / new Function / raw zod / external image hosts / secrets", () => {
    for (const f of files) {
      const s = src(f);
      expect(s, f).not.toMatch(/\beval\s*\(|new Function\s*\(/);
      expect(s, f).not.toMatch(/from ["']zod["']/);
      expect(s, f).not.toMatch(/unsplash|pixabay\.com|figma-alpha|amazonaws|https?:\/\/(?!www\.w3\.org\/)/i);
      expect(s, f).not.toMatch(/GOCSPX-|PIXABAY_API_KEY|FIGMA_ACCESS_TOKEN|figd_/);
      expect(s, f).not.toMatch(/[\u00c3\u00c2][\u0080-\u00bf]|\u00e2\u20ac|\u00e2\u201a\u00b9/);
    }
  });

  it("the eager index never statically imports the manifest or builders", () => {
    const s = src("lib/templates/index.ts");
    expect(s).not.toMatch(/^import\s+(?!type)[^;]*from\s+["']\.\/(manifest|builders|primitives|palettes)/m);
    expect(s).toMatch(/import\(["']\.\/manifest["']\)/);
    expect((s.match(/import\(["']\.\/builders\//g) ?? []).length).toBe(8);
    const panel = src("components/editor/panels/TemplatesPanel.tsx");
    expect(panel).not.toMatch(/from ["']@\/lib\/templates\/(manifest|builders|primitives|palettes)/);
  });

  it("the index loads lazily and pages are cached after the first build", async () => {
    const list = await loadStudioIndex();
    expect(list).toHaveLength(STUDIO_TEMPLATES.length);
    expect(studioPagesNow("startup-investor-pitch")).toBe(built.get("startup-investor-pitch"));
    await expect(loadStudioPages({ id: "nope", module: "events" })).rejects.toThrow();
  });
});

describe("B15 filters, formats and stars", () => {
  const items = galleryItems(STUDIO_TEMPLATES, [], (t) => t.build().length);

  it("search covers title, category, tags, format and page count", () => {
    for (const q of ["wedding", "gst", "pitch", "1080", "resume", "form", "diwali", "a4", "6 pages"]) expect(filterGallery(items, q, "All", "All sizes").length, q).toBeGreaterThan(0);
    expect(filterGallery(items, "gst", "All", "All sizes").map((t) => t.id)).toContain("gst-tax-invoice");
    expect(filterGallery(items, "zzzz-nothing", "All", "All sizes")).toEqual([]);
  });

  it("category and format chips", () => {
    expect(TEMPLATE_PANEL_CHIPS).toEqual(["All", ...STUDIO_CATEGORIES, "Brand / Saved", "Starred"]);
    expect(filterGallery(items, "", "Business", "All sizes").length).toBe(13);
    for (const t of filterGallery(items, "", "All", "16:9 Deck")) expect(Math.abs(t.width / t.height - 16 / 9)).toBeLessThan(0.05);
    for (const t of filterGallery(items, "", "All", "1:1 Post")) expect(t.width).toBe(t.height);
    for (const t of filterGallery(items, "", "All", "9:16 Story")) expect(t.height).toBeGreaterThan(t.width);
    for (const t of filterGallery(items, "", "All", "Multi-page")) expect(t.pageCount).toBeGreaterThan(1);
    expect(filterGallery(items, "", "All", "A4 / Print").map((t) => t.id)).toEqual(expect.arrayContaining(["gst-tax-invoice", "modern-business-card", "executive-resume"]));
    expect(formatsOf({ width: 1920, height: 1080, pageCount: 6 })).toEqual(["16:9 Deck", "Multi-page"]);
    expect(filterGallery(items, "", "All", "All sizes").length).toBeGreaterThan(CHUNK);
  });

  it("stars persist, toggle and filter", () => {
    expect(toggleTemplateStar("gst-tax-invoice")).toBe(true);
    expect(JSON.parse(localStorage.getItem(TEMPLATE_STARS_KEY)!)).toEqual({ version: 1, ids: ["gst-tax-invoice"] });
    expect(filterGallery(items, "", "Starred", "All sizes", starredTemplates()).map((t) => t.id)).toEqual(["gst-tax-invoice"]);
    expect(toggleTemplateStar("gst-tax-invoice")).toBe(false);
    expect(starredTemplates().size).toBe(0);
    expect(parseStars("{bad")).toEqual(new Set());
    expect(parseStars('{"version":1,"ids":["a", 3, "b"]}')).toEqual(new Set(["a", "b"]));
  });
});

describe("B15 apply: one undo step each", () => {
  const deck = () => byId("startup-investor-pitch");

  it("Apply all N pages replaces and a blank design adopts the template size", async () => {
    await applyStudioTemplate(deck(), "all-replace");
    expect(past()).toBe(1);
    expect(useEditor.getState().doc.pages).toHaveLength(6);
    expect(useEditor.getState().doc.size).toEqual({ width: 1920, height: 1080 });
  });

  it("Add as new pages appends; one page inserts; shift replaces", async () => {
    await applyStudioTemplate(byId("flash-sale-promo"), { page: 0 });
    expect(past()).toBe(1);
    await applyStudioTemplate(deck(), "all-append");
    expect(past()).toBe(2);
    expect(useEditor.getState().doc.pages).toHaveLength(7);
    await applyStudioTemplate(deck(), { page: 3 });
    expect(past()).toBe(3);
    expect(useEditor.getState().doc.pages).toHaveLength(8);
    await applyStudioTemplate(deck(), { page: 1, replace: true });
    expect(past()).toBe(4);
    expect(useEditor.getState().doc.pages).toHaveLength(8);
    // template sources stay untouched (fresh ids every time)
    const ids = new Set(built.get(deck().id)!.flatMap((p) => p.elements.map((e) => e.id)));
    expect(useEditor.getState().doc.pages.flatMap((p) => p.elements).some((e) => ids.has(e.id))).toBe(false);
  });

  it("Apply Brand Kit style maps colours and fonts in the same single step; geometry unchanged", async () => {
    const kit = { colors: [{ id: "c1", hex: "#ff3366", name: "" }, { id: "c2", hex: "#22aa88", name: "" }], fonts: { heading: "Poppins", subheading: null, body: "Lora" } };
    expect(canApplyBrandStyle(kit)).toBe(true);
    const m = byId("gst-tax-invoice");
    const styled = applyBrandStyle(built.get(m.id)!, m, kit);
    const json = JSON.stringify(styled).toLowerCase();
    expect(json).not.toContain(m.palette[2].toLowerCase());
    expect(json).toContain("#ff3366");
    expect(json).toMatch(/poppins|lora/);
    expect(styled[0].elements.map((e) => [e.x, e.y, e.width, e.height])).toEqual(built.get(m.id)![0].elements.map((e) => [e.x, e.y, e.width, e.height]));
    expect(JSON.stringify(built.get(m.id))).toContain(m.palette[2]); // source never mutated
    await applyStudioTemplate(m, "all-replace", kit);
    expect(past()).toBe(1);
    expect(JSON.stringify(useEditor.getState().doc.pages).toLowerCase()).toContain("#ff3366");
    expect(canApplyBrandStyle({ colors: [], fonts: { heading: null, subheading: null, body: null } })).toBe(false);
  });
});

describe("B15 compatibility", () => {
  it("legacy built-ins, chips and Figma manifest contract are unchanged", () => {
    expect(TEMPLATES.map((t) => t.id)).toEqual(["luxury-event-pitch", "moodboard-decor", "corporate-event-proposal", "grand-opening-post", "save-the-date-story", "jazz-night-poster", "harvest-market-flyer", "quarterly-review", "event-producer-resume", "wedding-invitation"]);
    expect(builtinEntries(() => 1)).toHaveLength(10);
    expect(TEMPLATE_CHIPS).toEqual(["All", "Events & Wedding", "Social Media", "Presentations", "Business", "Brand / Saved"]);
    for (const id of TEMPLATES.map((t) => t.id)) expect(STUDIO_TEMPLATES.some((s) => s.id === id)).toBe(false);
    expect(typeof applySavedTemplate).toBe("function");
  });

  it("imported Figma templates join the gallery under their shelf, deduplicated", () => {
    const manifest = parseTemplateManifest({ version: 1, templates: [{ id: "fig-a", title: "Fixture Card", shelf: "Events & Wedding", tags: ["fixture"], width: 1050, height: 1500, pageCount: 1, pack: "/templates/packs/a.json", thumb: "/templates/thumbs/a.png" }] });
    const g = galleryItems(STUDIO_TEMPLATES, manifest, (t) => t.build().length);
    expect(g).toHaveLength(STUDIO_TEMPLATES.length + 10 + manifest.length);
    if (manifest.length) expect(g.find((t) => t.id === manifest[0].id)?.kind).toBe("imported");
    expect(galleryItems(STUDIO_TEMPLATES, [...manifest, ...manifest], (t) => t.build().length)).toHaveLength(g.length);
  });
});

describe("B15 mutation sanity (the checks really catch regressions)", () => {
  const m = byId("flash-sale-promo");
  const clone = () => JSON.parse(JSON.stringify(built.get(m.id))) as Page[];
  const firstText = (p: Page[]) => p[0].elements.find((e) => e.type === "text") as unknown as { html: string };

  it("flags placeholder copy, external images, unsafe SVG, wrong page counts and off-page elements", () => {
    expect(problems(m, clone())).toEqual([]);
    const a = clone();
    firstText(a).html = "<p>Lorem ipsum dolor</p>";
    expect(problems(m, a).join()).toMatch(/placeholder/);
    const b = clone();
    const img = STUDIO_TEMPLATES.flatMap((t) => built.get(t.id)!).flatMap((p) => p.elements).find((e) => e.type === "image")!;
    b[0].elements.push({ ...JSON.parse(JSON.stringify(img)), src: "https://images.unsplash.com/x.jpg" });
    expect(problems(m, b).join()).toMatch(/external src/);
    const c = clone();
    const svg = c[0].elements.find((e) => e.type === "svg") as { markup: string } | undefined;
    if (svg) svg.markup = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    expect(problems(m, c).join()).toMatch(/unsafe svg/);
    expect(problems({ ...m, pageCount: 2 }, clone()).join()).toMatch(/1 pages, index says 2/);
    const d = clone();
    d[0].elements[0] = { ...d[0].elements[0], x: 99999, rotation: 0 };
    expect(problems(m, d).join()).toMatch(/off the page/);
    const e = clone();
    (e[0] as unknown as { background: number }).background = 5;
    expect(problems(m, e).join()).toMatch(/schema/);
  });

  it("flags a duplicated layout", () => {
    const p = built.get(m.id)![0];
    expect(fingerprint(p, m.width, m.height)).toBe(fingerprint(JSON.parse(JSON.stringify(p)), m.width, m.height));
  });
});
