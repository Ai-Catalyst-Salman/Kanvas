import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { DocumentSchema, SCHEMA_VERSION, type Page, type SvgElement } from "@/lib/schema";
import { getActivePage, redo, undo, useEditor } from "@/store/editor";
import { ROOT_NAV, useElements } from "@/store/elements";
import { createSvg } from "@/lib/factory";
import {
  FEATURED_SECTION,
  GRAPHIC_SECTIONS,
  graphicsManifest,
  libGraphicMarkup,
  loadGraphicsManifest,
  loadGraphicsPack,
  sectionGraphics,
  setGraphicsFetcher,
  type GraphicsManifest,
} from "@/lib/graphicsLibrary";
import { MAX_GRAPHIC_SLOTS, applySvgPalette, colorValueToHex, effectivePalette, flipSvgMarkup, graphicSlots, hasColorOverrides, svgPalette } from "@/lib/svgPalette";
import { sanitizeSvg } from "@/lib/sanitize";
import { DEFAULT_FILTERS, catalogItem, categoryById, elementCatalog, searchCatalog } from "@/lib/elements";
import { extractStyle, stylePatch } from "@/lib/copyStyle";
import { contextMenuModel } from "@/lib/contextMenu";
import { pptxPlan } from "@/lib/exportFormats";
import { pageToSvg } from "@/lib/render";
import { parseDocument, serializeDocument } from "@/lib/io";
import { renderedSvgMarkup } from "@/components/editor/ElementView";
import { libGraphicPayload } from "@/components/editor/panels/elements/payloads";
import { ElementsPanel } from "@/components/editor/panels/ElementsPanel";
import { ContextToolbar } from "@/components/editor/ContextToolbar";

/**
 * Batch 6B: Elements › Graphics at Canva-Pro depth (spec batch6B-graphics-deep).
 * A static manifest + lazy packs (public/graphics) of 320+ original,
 * multi-colour SVGs in 12 sections; carousels, See all, filters; up to 5
 * colour slots per graphic with non-destructive overrides, reset, flip, Copy
 * style and exports. Each canvas edit is one undo step; browsing is none.
 */

const ROOT = join(__dirname, "..");
const PUB = join(ROOT, "public", "graphics");
const manifestFile = (): GraphicsManifest => JSON.parse(readFileSync(join(PUB, "graphics-v1.json"), "utf8"));
const packFile = (s: string): Record<string, string> => JSON.parse(readFileSync(join(PUB, "packs", `${s}.json`), "utf8"));
const steps = () => useEditor.temporal.getState().pastStates.length;
const els = () => getActivePage().elements;
const fetched: string[] = [];

beforeAll(() => {
  // Serve the library from disk exactly as the app fetches it (same URLs).
  setGraphicsFetcher(async (url) => {
    fetched.push(url);
    return JSON.parse(readFileSync(join(ROOT, "public", decodeURIComponent(url)), "utf8"));
  });
});
afterAll(() => setGraphicsFetcher(null));

beforeEach(() => {
  useEditor.getState().newDocument();
  useEditor.temporal.getState().clear();
  useElements.setState({ nav: ROOT_NAV, filters: { ...DEFAULT_FILTERS } });
});

function addLib(id: string): SvgElement {
  const payload = libGraphicPayload(id)!;
  expect(payload, id).toBeTruthy();
  if (payload.kind !== "svg") throw new Error("not svg");
  const el = { ...createSvg(payload.markup, 400, 400, { recolor: payload.recolor, aspect: payload.aspect, name: payload.name }), id: `g-${id}` };
  useEditor.getState().addElement(el);
  useEditor.temporal.getState().clear();
  return el;
}
const byId = (id: string) => els().find((e) => e.id === id) as SvgElement;

describe("manifest + lazy packs: 320+ sanitised multi-colour SVGs in 12 sections", () => {
  it("the static index lists 12 sections with 25+ items each, and nothing is fetched until asked", async () => {
    const m = manifestFile();
    expect(m.version).toBe(1);
    expect(m.sections.map((s) => s.id)).toEqual(GRAPHIC_SECTIONS.map((s) => s.id));
    expect(m.sections.map((s) => s.label)).toEqual(GRAPHIC_SECTIONS.map((s) => s.label));
    expect(m.items.length).toBeGreaterThanOrEqual(320);
    for (const s of m.sections) expect(s.count, s.id).toBeGreaterThanOrEqual(25);
    expect(new Set(m.items.map((i) => i.id)).size).toBe(m.items.length);
    // Lazy: the index is metadata only (no SVG bodies); packs hold the bodies.
    expect(JSON.stringify(m)).not.toMatch(/<path|<circle|<svg/);
    expect(fetched).toEqual([]);
    await loadGraphicsManifest();
    expect(fetched).toEqual(["/graphics/graphics-v1.json"]);
    expect(graphicsManifest()!.items.length).toBe(m.items.length);
  });

  it("every artwork is sanitised, original, 1–5 colours and survives DOMPurify unchanged in substance", () => {
    const m = manifestFile();
    const packs = readdirSync(join(PUB, "packs")).map((f) => f.replace(/\.json$/, ""));
    expect(packs.sort()).toEqual(GRAPHIC_SECTIONS.filter((s) => s.id !== FEATURED_SECTION).map((s) => s.id).sort());
    let n = 0;
    for (const p of packs) {
      for (const [id, body] of Object.entries(packFile(p))) {
        n++;
        const item = m.items.find((i) => i.id === id)!;
        expect(item, id).toBeTruthy();
        expect(body, id).not.toMatch(/<script|\bon[a-z]+\s*=|href\s*=|<filter|<image|<foreignObject|javascript:|https?:/i);
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${item.w} ${item.h}">${body}</svg>`;
        const slots = svgPalette(svg);
        expect(slots.length, id).toBeGreaterThanOrEqual(1);
        expect(slots.length, id).toBeLessThanOrEqual(MAX_GRAPHIC_SLOTS);
        expect(slots, id).toEqual(item.c);
        const clean = sanitizeSvg(svg)!;
        expect(clean, id).toBeTruthy();
        expect(svgPalette(clean), id).toEqual(slots);
      }
    }
    expect(n).toBe(m.items.length);
    // Multi-colour depth: most of the library has 3+ recolourable slots.
    expect(m.items.filter((i) => i.c.length >= 3).length).toBeGreaterThan(m.items.length / 2);
  });

  it("required motifs and styles exist (wedding, mandala, corner ornaments, confetti, balloons, crown, sparkles, diya, hand-drawn, gradient)", () => {
    const m = manifestFile();
    const has = (re: RegExp) => m.items.some((i) => re.test(`${i.n} ${i.t}`));
    for (const re of [/wedding/, /mandala/, /corner ornament/i, /confetti/, /balloon/i, /crown/i, /sparkle/i, /diya/i, /laurel/i, /blob/i, /arrow/i, /badge/i]) expect(has(re), String(re)).toBe(true);
    const doodles = m.items.filter((i) => i.s === "doodles");
    expect(doodles.length).toBeGreaterThanOrEqual(25);
    expect(doodles.every((i) => i.st.includes("hand-drawn"))).toBe(true);
    expect(m.items.some((i) => i.st.includes("gradient"))).toBe(true);
    expect(m.items.some((i) => i.st.includes("outline"))).toBe(true);
    expect(m.items.some((i) => i.st.includes("duotone"))).toBe(true);
    expect(m.featured.length).toBeGreaterThanOrEqual(25);
    expect(m.featured.every((id) => m.items.some((i) => i.id === id))).toBe(true);
  });

  it("packs load once per section; markup is available synchronously afterwards", async () => {
    await loadGraphicsManifest();
    const id = sectionGraphics("celebration")[0].id;
    expect(libGraphicMarkup(id)).toBeNull();
    const before = fetched.length;
    await Promise.all([loadGraphicsPack("celebration"), loadGraphicsPack("celebration")]);
    expect(fetched.slice(before)).toEqual(["/graphics/packs/celebration.json"]);
    expect(libGraphicMarkup(id)).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d+ \d+">/);
  });
});

describe("catalogue: sections as chips, filters, Hand-drawn, search and info", () => {
  beforeAll(async () => {
    await loadGraphicsManifest();
  });

  it("Graphics chips are the 12 sections, then Stickers and Icons; nothing left planned", () => {
    const cat = categoryById("graphics")!;
    expect(cat.status).toBe("ready");
    expect(cat.planned).toEqual([]);
    expect(cat.chips.map((c) => c.id)).toEqual([...GRAPHIC_SECTIONS.map((s) => s.id), "stickers", "icons"]);
  });

  it("library items join the catalogue with title, section collection, tags, palette and styles", () => {
    const m = graphicsManifest()!;
    const lib = elementCatalog().filter((i) => i.kind === "libgraphic");
    expect(lib).toHaveLength(m.items.length);
    const mandala = lib.find((i) => /^Mandala/.test(i.title))!;
    expect(mandala.key).toMatch(/^gfx:celebration-mandala-/);
    expect(mandala.collection).toBe("Event & Celebration");
    expect(mandala.tags).toEqual(expect.arrayContaining(["mandala", "festive"]));
    expect(catalogItem(mandala.key)).toBe(mandala);
    // Every section (Featured included) has 25+ items, built-in artwork mapped into sections too.
    for (const s of GRAPHIC_SECTIONS) expect(searchCatalog({ category: "graphics", chip: s.id }).length, s.id).toBeGreaterThanOrEqual(25);
    expect(searchCatalog({ category: "graphics", chip: "featured" }).some((i) => i.key === "graphic:rocket")).toBe(true);
  });

  it("colour, style (Hand-drawn) and orientation filters narrow the library", () => {
    const hand = searchCatalog({ category: "graphics", filters: { ...DEFAULT_FILTERS, style: "hand-drawn" } });
    expect(hand.length).toBeGreaterThanOrEqual(30);
    expect(hand.every((i) => i.styles.includes("hand-drawn"))).toBe(true);
    expect(hand.some((i) => i.chip === "doodles")).toBe(true);
    const grad = searchCatalog({ category: "graphics", filters: { ...DEFAULT_FILTERS, style: "gradient" } });
    expect(grad.length).toBeGreaterThan(0);
    expect(grad.every((i) => i.styles.includes("gradient"))).toBe(true);
    const gold = searchCatalog({ category: "graphics", filters: { ...DEFAULT_FILTERS, color: "#d4af37" } });
    expect(gold.length).toBeGreaterThan(5);
    const wide = searchCatalog({ category: "graphics", chip: "lines", filters: { ...DEFAULT_FILTERS, orientation: "horizontal" } });
    expect(wide.length).toBeGreaterThanOrEqual(20);
    // Scoped search inside a section matches its own words only.
    expect(searchCatalog({ category: "graphics", chip: "celebration", query: "mandala" }).every((i) => /mandala/i.test(i.title))).toBe(true);
    // Cross-category search finds library graphics.
    expect(searchCatalog({ query: "wedding" }).some((i) => i.kind === "libgraphic")).toBe(true);
  });
});

describe("Graphics drawer: carousels, See all, filters (0 undo steps)", () => {
  async function mount() {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    host.setAttribute("data-rail-body", "");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(ElementsPanel)));
    return {
      host,
      q: <T extends Element = HTMLElement>(s: string) => host.querySelector<T>(s),
      qa: <T extends Element = HTMLElement>(s: string) => [...host.querySelectorAll<T>(s)],
      unmount: async () => {
        await act(async () => root.unmount());
        host.remove();
      },
    };
  }
  // jsdom's selector engine reads "&" inside attribute values as CSS nesting: match labels directly.
  const byLabel = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button[aria-label]")].find((b) => b.getAttribute("aria-label") === label)!;
  const settle = () => act(async () => new Promise((r) => setTimeout(r, 30)));

  it("12 section carousels page with Next / Previous; See all opens a 24-chunk view with section + style chips and back", async () => {
    const v = await mount();
    const s0 = steps();
    await act(async () => useElements.getState().openCategory("graphics"));
    await settle();
    expect(v.qa("[data-graphic-section]").map((n) => n.getAttribute("data-graphic-section"))).toEqual([...GRAPHIC_SECTIONS.map((s) => s.id), "stickers"]);
    // Batch 10 / 11 made 3D and Animations top-level sections (no nested card left in Graphics).
    expect(v.q('[data-nested="3d"]')).toBeNull();
    expect(v.q('[data-nested="animations"]')).toBeNull();
    const cel = v.q('[data-graphic-section="celebration"]')!;
    const first = [...cel.querySelectorAll("[data-graphic]")].map((n) => n.getAttribute("data-graphic"));
    expect(first).toHaveLength(4);
    // Pack loaded: tiles show artwork, not placeholders.
    expect(cel.querySelector("[data-graphic] svg")).not.toBeNull();
    expect(cel.querySelector('[aria-label^="Previous page"]')).toBeNull();
    await act(async () => byLabel("Next page of Event & Celebration").click());
    const second = [...cel.querySelectorAll("[data-graphic]")].map((n) => n.getAttribute("data-graphic"));
    expect(second).toHaveLength(4);
    expect(second.some((id) => first.includes(id))).toBe(false);
    expect(byLabel("Previous page of Event & Celebration")).toBeTruthy();

    for (const s of GRAPHIC_SECTIONS) {
      await act(async () => byLabel(`See all ${s.label}`).click());
      await settle();
      expect(v.q(`[data-see-all="${s.id}"]`), s.id).not.toBeNull();
      expect(v.q("h3")?.textContent).toBe(s.label);
      // 24 at a time (reserved-height grid), never the whole section at once.
      expect(v.qa("[data-tile]").length, s.id).toBe(24);
      const tabs = v.qa('[role="tab"]').map((t) => t.textContent);
      expect(tabs).toEqual(expect.arrayContaining(["All", "Flat", "Outline", "Duotone", "Hand-drawn", "Gradient", "Minimal"]));
      await act(async () => byLabel("Back to Graphics").click());
      expect(v.q("[data-see-all]")).toBeNull();
      expect(v.qa("[data-graphic-section]")).toHaveLength(13);
    }

    // Hand-drawn style chip inside a See all.
    await act(async () => useElements.getState().setChip("arrows"));
    await settle();
    const tab = (name: string) => v.qa<HTMLButtonElement>('[role="tab"]').find((t) => t.textContent === name)!;
    await act(async () => tab("Hand-drawn").click());
    await settle();
    const hand = v.qa("[data-graphic]");
    expect(hand.length).toBeGreaterThan(0);
    expect(hand.every((n) => /hand-drawn/.test(n.getAttribute("data-styles") ?? ""))).toBe(true);
    // Filters popover state (shared) applies to the See all too.
    await act(async () => useElements.getState().setFilters({ style: "gradient" }));
    await settle();
    expect(v.q("[data-empty-results]")).not.toBeNull();
    await act(async () => useElements.getState().clearFilters());

    expect(steps()).toBe(s0);
    await v.unmount();
  }, 30_000);

  it("the Hand-drawn filter on the Graphics drill-down lists doodles; the tile '…' menu shows title, section and tags", async () => {
    const v = await mount();
    await act(async () => useElements.getState().openCategory("graphics"));
    await act(async () => useElements.getState().setFilters({ style: "hand-drawn" }));
    await settle();
    const tiles = v.qa("[data-graphic]");
    expect(tiles.length).toBe(24);
    expect(tiles.every((n) => /hand-drawn/.test(n.getAttribute("data-styles") ?? "") || !n.hasAttribute("data-styles"))).toBe(true);
    const key = tiles[0].closest("[data-tile]")!.getAttribute("data-tile")!;
    const item = catalogItem(key)!;
    expect(item.styles).toContain("hand-drawn");
    await act(async () => useElements.getState().clearFilters());
    await v.unmount();
  });
});

describe("multi-colour recolouring: 5 slots, overrides, reset, 1 undo step each", () => {
  beforeAll(async () => {
    await loadGraphicsManifest();
    await Promise.all(GRAPHIC_SECTIONS.filter((s) => s.id !== FEATURED_SECTION).map((s) => loadGraphicsPack(s.id)));
  });
  const mandalaId = () => sectionGraphics("celebration").find((g) => /^Mandala/.test(g.n))!.id;

  it("slot extraction normalises #rgb, rgb() and names; keeps none, transparent, currentColor and gradients", () => {
    expect(colorValueToHex("#ABC")).toBe("#aabbcc");
    expect(colorValueToHex("rgb(255, 0, 128)")).toBe("#ff0080");
    expect(colorValueToHex("rgba(0,0,0,1)")).toBe("#000000");
    expect(colorValueToHex("rgba(0,0,0,.5)")).toBeNull();
    expect(colorValueToHex("Gold")).toBe("#ffd700");
    for (const v of ["none", "transparent", "currentColor", "url(#g)", "inherit"]) expect(colorValueToHex(v)).toBeNull();
    const svg =
      '<svg viewBox="0 0 10 10"><defs><linearGradient id="g1"><stop stop-color="rgb(255,0,0)"/><stop stop-color="#00F"/></linearGradient></defs><rect fill="url(#g1)"/><circle fill="gold" stroke="none"/><path fill="transparent" stroke="RGB(0, 128, 0)"/><rect fill="#abc"/><rect fill="#111"/><rect fill="#222"/></svg>';
    expect(svgPalette(svg)).toEqual(["#ff0000", "#0000ff", "#ffd700", "#008000", "#aabbcc", "#111111", "#222222"]);
    expect(graphicSlots(svg)).toHaveLength(5);
    const out = applySvgPalette(svg, ["#123456", "", "#654321", "#0f0f0f"]);
    expect(out).toContain('stop-color="#123456"');
    expect(out).toContain('fill="#654321"');
    expect(out).toContain('stroke="#0f0f0f"');
    expect(out).toContain('fill="url(#g1)"');
    expect(out).toContain('stroke="none"');
    expect(out).toContain('fill="transparent"');
    expect(out).toContain('stop-color="#00F"');
  });

  it("toolbar: up to 5 slot swatches with the shared picker; 2 slot edits + undo / redo + reset are one step each", async () => {
    const el = addLib(mandalaId());
    const slots = effectivePalette(el.markup, el.colors);
    expect(slots.length).toBeGreaterThanOrEqual(3);
    useEditor.getState().select([el.id]);
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(ContextToolbar)));
    const group = host.querySelector('[role="group"][aria-label="Graphic colours"]')!;
    expect(group).not.toBeNull();
    const n = Math.min(slots.length, 5);
    const label = (i: number) => `Graphic colour ${i} of ${n}`;
    const btn = (l: string) => [...host.querySelectorAll<HTMLButtonElement>("button[aria-label]")].find((b) => b.getAttribute("aria-label") === l)!;
    expect(btn("Reset colours").disabled).toBe(true);
    const pick = async (slot: number, hex: string) => {
      await act(async () => btn(label(slot)).click());
      const panel = [...document.querySelectorAll('[role="dialog"]')].find((d) => d.getAttribute("aria-label") === label(slot))!;
      expect(panel.textContent).toContain("Default colours");
      const hexInput = panel.querySelector<HTMLInputElement>(`input[aria-label="Graphic colour ${slot} hex"]`)!;
      await act(async () => {
        const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        set.call(hexInput, hex);
        hexInput.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => hexInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
      await act(async () => btn(label(slot)).click());
    };
    await pick(1, "#123456");
    expect(steps()).toBe(1);
    await pick(2, "#abcdef");
    expect(steps()).toBe(2);
    const cur = byId(el.id);
    expect(effectivePalette(cur.markup, cur.colors).slice(0, 2)).toEqual(["#123456", "#abcdef"]);
    expect(cur.markup).toBe(el.markup); // non-destructive: the source markup never changes
    const shown = renderedSvgMarkup(cur.markup, cur.colors);
    expect(shown).toContain("#123456");
    expect(shown).toContain("#abcdef");
    expect(shown).not.toContain(slots[0]);
    expect(btn("Reset colours").disabled).toBe(false);
    undo();
    expect(effectivePalette(byId(el.id).markup, byId(el.id).colors)[1]).toBe(slots[1]);
    redo();
    expect(effectivePalette(byId(el.id).markup, byId(el.id).colors)[1]).toBe("#abcdef");
    const s = steps();
    await act(async () => btn("Reset colours").click());
    expect(steps()).toBe(s + 1);
    expect(hasColorOverrides(byId(el.id).markup, byId(el.id).colors)).toBe(false);
    expect(byId(el.id).colors).toBeUndefined();
    undo();
    expect(hasColorOverrides(byId(el.id).markup, byId(el.id).colors)).toBe(true);
    await act(async () => root.unmount());
    host.remove();
  });

  it("memoised reconstruction: identical overrides reuse the same rendered string (no re-parse while dragging)", () => {
    const el = addLib(mandalaId());
    const a = renderedSvgMarkup(el.markup, ["#010203"]);
    const b = renderedSvgMarkup(el.markup, ["#010203"]);
    expect(a).toBe(b);
    useEditor.getState().updateElements([el.id], { x: 10, y: 20 });
    expect(renderedSvgMarkup(byId(el.id).markup, byId(el.id).colors)).toBe(renderedSvgMarkup(el.markup, undefined));
  });

  it("flip is baked into the artwork (mirrors about the viewBox centre); flip / rotate / opacity / lock are 1 step each", () => {
    const el = addLib(mandalaId());
    const flipped = flipSvgMarkup(el.markup, true, false);
    expect(flipped).toMatch(/<g transform="translate\(\d+ 0\) scale\(-1 1\)">/);
    expect(flipSvgMarkup(el.markup, false, true)).toMatch(/scale\(1 -1\)/);
    expect(flipSvgMarkup(el.markup)).toBe(el.markup);
    expect(sanitizeSvg(flipped)).toContain("scale(-1 1)");
    for (const patch of [{ flipX: true }, { rotation: 30 }, { opacity: 0.5 }, { locked: true }] as Partial<SvgElement>[]) {
      const s = steps();
      useEditor.getState().updateElements([el.id], patch);
      expect(steps()).toBe(s + 1);
    }
  });

  it("Copy style copies slot overrides, opacity, flip and animation (1 step)", () => {
    const a = addLib(mandalaId());
    const b = addLib(sectionGraphics("celebration").find((g) => /^Crown/.test(g.n))!.id);
    useEditor.getState().updateElements([a.id], { colors: ["#101010", "#202020"], opacity: 0.6, flipX: true, animation: { kind: "pop", trigger: "both", speed: 1 } } as Partial<SvgElement>);
    useEditor.temporal.getState().clear();
    const style = extractStyle(byId(a.id));
    useEditor.getState().updateElements([b.id], stylePatch(style, byId(b.id)));
    expect(steps()).toBe(1);
    const nb = byId(b.id);
    expect(nb.colors?.slice(0, 2)).toEqual(["#101010", "#202020"]);
    expect(nb.opacity).toBe(0.6);
    expect(nb.flipX).toBe(true);
    expect(nb.animation?.kind).toBe("pop");
    expect(nb.markup).toBe(b.markup);
  });

  it("right-click on a graphic offers Download selection; PPTX renders it as a picture (as drawn)", () => {
    const el = addLib(mandalaId());
    const groups = contextMenuModel([byId(el.id)], { canPaste: false });
    expect(groups.map((g) => g.id)).toEqual(["edit", "layer", "element", "graphic"]);
    expect(groups.find((g) => g.id === "graphic")!.items.map((i) => i.id)).toEqual(["download"]);
    expect(pptxPlan(byId(el.id)).kind).toBe("image");
  });
});

describe("exports and documents", () => {
  beforeAll(async () => {
    await loadGraphicsManifest();
    await loadGraphicsPack("celebration");
  });

  it("SVG/PNG serialization carries the overridden hexes and the flip, offline (no remote URLs)", async () => {
    const id = sectionGraphics("celebration").find((g) => /^Mandala/.test(g.n))!.id;
    const el = addLib(id);
    const orig = effectivePalette(el.markup, undefined);
    useEditor.getState().updateElements([el.id], { colors: ["#0a0b0c", "#d0e0f0"], flipX: true, rotation: 15, opacity: 0.8 } as Partial<SvgElement>);
    const p: Page = structuredClone(getActivePage());
    const svg = await pageToSvg(p, 1080, 1080, { scale: 2, transparent: true });
    expect(svg).toContain("#0a0b0c");
    expect(svg).toContain("#d0e0f0");
    expect(svg).not.toContain(orig[0]);
    expect(svg).toContain("scale(-1 1)");
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  });

  it("schema: flipX / flipY are optional and additive; documents round-trip (schemaVersion 1)", () => {
    expect(SCHEMA_VERSION).toBe(1);
    const legacy = createSvg('<svg viewBox="0 0 10 10"><rect fill="#ff0000"/></svg>', 0, 0, { recolor: false });
    const doc = structuredClone(useEditor.getState().doc);
    doc.pages[0].elements = [legacy];
    expect(DocumentSchema.safeParse(doc).success).toBe(true);
    doc.pages[0].elements = [{ ...legacy, colors: ["#00ff00"], flipX: true, flipY: false }];
    const parsed = parseDocument(serializeDocument(doc));
    if (!parsed.ok) throw new Error("round-trip failed");
    const round = parsed.doc;
    expect((round.pages[0].elements[0] as SvgElement).flipX).toBe(true);
    expect((round.pages[0].elements[0] as SvgElement).colors).toEqual(["#00ff00"]);
    expect(round.schemaVersion).toBe(1);
  });
});

describe("batch 6B invariants", () => {
  it("6B sources: no hosted-DB SDK, no client secrets, no mojibake; packs never inlined into client code", () => {
    // Built from parts so this guard file itself never contains the word (batch 6A scans every source for it).
    const SB = new RegExp(["supa", "base"].join(""), "i");
    const files = [
      "lib/graphicsLibrary.ts",
      "lib/svgPalette.ts",
      "lib/elements.ts",
      "lib/copyStyle.ts",
      "lib/contextMenu.ts",
      "components/editor/GraphicToolbar.tsx",
      "components/editor/ElementView.tsx",
      "components/editor/panels/elements/GraphicsBrowser.tsx",
      "components/editor/panels/elements/LibGraphicTile.tsx",
      "scripts/build-graphics-manifest.mjs",
    ];
    for (const f of files) {
      const src = readFileSync(join(ROOT, f), "utf8");
      expect(src, f).not.toMatch(SB);
      expect(src, f).not.toMatch(/GOCSPX-/);
      expect(src, f).not.toMatch(/\u00e2\u20ac|\u00c3[\u0080-\u00bf]|\ufffd/);
    }
    // No client module imports the generated JSON (it is fetched from /graphics at runtime).
    for (const f of files.filter((x) => !x.endsWith(".mjs"))) expect(readFileSync(join(ROOT, f), "utf8"), f).not.toMatch(/from\s+["'][^"']*graphics-v1\.json|packs\/[a-z]+\.json["']/);
    expect(existsSync(join(PUB, "graphics-v1.json"))).toBe(true);
  });
});
