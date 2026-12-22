import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { DocumentSchema, SCHEMA_VERSION, type Page, type ShapeElement } from "@/lib/schema";
import { getActivePage, redo, undo, useEditor } from "@/store/editor";
import { ROOT_NAV, useElements } from "@/store/elements";
import { createShape } from "@/lib/factory";
import {
  CAP_KINDS,
  SHAPE_PRESETS,
  SHAPE_SECTIONS,
  canRound,
  dashArray,
  geometryOf,
  isLinePreset,
  lineCaps,
  linePath,
  moveLineEndpoint,
  presetOfElement,
  roundingPatch,
  roundingPct,
  shapeGeometry,
} from "@/lib/shapes";
import { LIBRARY_IDS, libraryGeometry } from "@/lib/shapeLibrary";
import { extractStyle, stylePatch } from "@/lib/copyStyle";
import { pptxPlan } from "@/lib/exportFormats";
import { needsRaster } from "@/lib/svgExport";
import { pageToSvg } from "@/lib/render";
import { parseDocument, serializeDocument } from "@/lib/io";
import { elementCatalog, searchCatalog } from "@/lib/elements";
import { switchShape } from "@/components/editor/ShapeToolbar";
import { ElementView } from "@/components/editor/ElementView";
import { ElementsPanel } from "@/components/editor/panels/ElementsPanel";

/**
 * Batch 6S: Elements › Shapes at Canva-Pro depth (spec batch6S-shapes-deep).
 * 9 sub-categories of procedural SVG shapes and lines, Shape / Line toolbars
 * (switcher, fill, border, rounding, text, caps, line types), Copy style and
 * exports. Every canvas edit is exactly one undo step; browsing is none.
 */

const steps = () => useEditor.temporal.getState().pastStates.length;
const page = () => getActivePage();
const byId = (id: string) => page().elements.find((e) => e.id === id) as ShapeElement;
const preset = (id: string) => SHAPE_PRESETS.find((p) => p.id === id)!;

function addShape(id: string, patch: Partial<ShapeElement> = {}): ShapeElement {
  const p = preset(id);
  const el = { ...createShape(p.shape, 400, 300, p.props), ...patch } as ShapeElement;
  useEditor.getState().addElement(el);
  useEditor.temporal.getState().clear();
  return el;
}

beforeEach(() => {
  useEditor.getState().newDocument();
  useEditor.temporal.getState().clear();
  useElements.setState({ nav: ROOT_NAV });
});

describe("Shapes catalogue: 9 sub-categories, 80+ procedural shapes", () => {
  const REQUIRED: Record<string, string[]> = {
    lines: ["Line", "Dashed Line", "Dotted Line", "Arrow", "Double Arrow", "Line with Circle Ends", "Line with Hollow Circle Ends", "Line with Square Ends", "Line with Bar Ends", "Line with Diamond Ends", "Open Arrow Line", "Elbow Connector", "Curved Connector", "Thick Divider Line"],
    "basic-shapes": ["Square", "Rounded Square", "Circle", "Oval", "Triangle", "Inverted Triangle", "Right Triangle", "Diamond", "Parallelogram", "Trapezoid", "Semicircle", "Quarter Circle", "Arch", "Pill", "Ring", "Plus"],
    polygons: ["Pentagon", "Hexagon", "Heptagon", "Octagon", "Decagon", "Dodecagon", "Shield", "Chevron", "House"],
    stars: ["4-Point Star", "5-Point Star", "6-Point Star", "8-Point Star", "10-Point Star", "12-Point Star", "16-Point Star", "24-Point Sunburst", "Scalloped Seal", "Curved Sparkle"],
    arrows: ["Right Arrow", "Left Arrow", "Up Arrow", "Down Arrow", "Left-Right Arrow", "Up-Down Arrow", "Block Chevron", "Notched Arrow", "Bent Arrow", "U-Turn Arrow", "Pentagon Pointer", "Ribbon Arrow"],
    flowchart: ["Process", "Decision", "Terminator", "Data", "Document", "Multi-Document", "Predefined Process", "Database", "Delay", "Manual Input", "Preparation", "Merge", "Connector Circle", "Summing Junction"],
    "speech-bubbles": ["Rounded Speech Bubble", "Square Speech Bubble", "Round Speech Bubble", "Thought Cloud", "Explosion Burst", "Bottom Pointer Callout", "Left Pointer Callout", "Right Pointer Callout"],
    banners: ["Horizontal Ribbon", "Swallowtail Flag", "Curved Ribbon", "Bookmark", "Ticket Stub", "Price Tag", "Shield Crest", "Wavy Badge", "Corner-Fold Note"],
    organic: ["Heart", "Cloud", "Teardrop", "Organic Blob 1", "Organic Blob 2", "Organic Blob 3", "Organic Blob 4", "Arch Window", "Crescent Moon", "Lightning Bolt", "Sun", "Clover", "Leaf"],
  };

  it("has exactly the 9 Canva sub-categories in order", () => {
    expect(SHAPE_SECTIONS.map((s) => s.label)).toEqual([
      "Lines & Connectors",
      "Basic Geometric",
      "Polygons",
      "Stars & Bursts",
      "Arrows & Pointers",
      "Flowchart",
      "Speech Bubbles & Callouts",
      "Banners, Ribbons & Badges",
      "Organic, Clouds, Hearts & Symbols",
    ]);
  });

  it("every required shape exists, by name, in its sub-category", () => {
    for (const [section, names] of Object.entries(REQUIRED)) {
      const have = new Set(SHAPE_PRESETS.filter((p) => p.sectionId === section).map((p) => p.name));
      for (const n of names) expect(have.has(n), `${section}: ${n}`).toBe(true);
    }
  });

  it("80+ distinct drawable shapes and lines, each with real, finite geometry", () => {
    const solid = SHAPE_PRESETS.filter((p) => p.variant !== "outline");
    expect(solid.length).toBeGreaterThanOrEqual(80);
    expect(new Set(SHAPE_PRESETS.map((p) => p.id)).size).toBe(SHAPE_PRESETS.length);
    const minimums: Record<string, number> = { lines: 12, "basic-shapes": 16, polygons: 9, stars: 10, arrows: 12, flowchart: 14, "speech-bubbles": 8, banners: 9, organic: 12 };
    for (const [s, n] of Object.entries(minimums)) expect(solid.filter((p) => p.sectionId === s).length, s).toBeGreaterThanOrEqual(n);
    for (const p of solid) {
      const el = createShape(p.shape, 0, 0, p.props) as ShapeElement;
      if (isLinePreset(p)) {
        const L = linePath(el);
        expect(L.d, p.id).toMatch(/^M[\d.-]/);
        expect(L.d).not.toMatch(/NaN|Infinity/);
      } else {
        const g = shapeGeometry(el);
        expect(g, p.id).not.toBeNull();
        if (g!.kind === "path") expect(g!.d, p.id).not.toMatch(/NaN|Infinity|undefined/);
      }
    }
    for (const id of LIBRARY_IDS) {
      const g = libraryGeometry(id, 320, 240, 0, 0)!;
      expect(g.d.length, id).toBeGreaterThan(10);
      expect(g.d).toMatch(/Z\s*$/i);
    }
  });

  it("every filled shape has an outline twin; existing saved ids still resolve", () => {
    for (const p of SHAPE_PRESETS.filter((x) => x.variant === "filled" && !x.props?.gradient)) {
      const twin = preset(`${p.id}-outline`);
      expect(twin, p.id).toBeDefined();
      expect(twin.variant).toBe("outline");
      expect(twin.props?.fill).toBe("transparent");
    }
    for (const id of ["square", "rounded-square", "circle", "triangle", "diamond", "pentagon", "hexagon", "star-5", "bubble-rounded", "bubble-square", "line", "line-dashed", "arrow", "gradient-square", "gradient-circle", "gradient-star"]) {
      expect(preset(id), id).toBeDefined();
      expect(elementCatalog().some((i) => i.key === `shape:${id}`)).toBe(true);
    }
  });

  it("catalogue chips are the 9 sub-categories; variant filters split filled / outline / lines", () => {
    for (const s of SHAPE_SECTIONS) {
      const items = searchCatalog({ category: "shapes", chip: s.id });
      expect(items.length, s.id).toBeGreaterThan(0);
      expect(items.every((i) => i.collection === s.label)).toBe(true);
    }
    const lines = searchCatalog({ category: "shapes", chip: "lines" });
    expect(lines.every((i) => i.variant === "line")).toBe(true);
    const basic = searchCatalog({ category: "shapes", chip: "basic-shapes" });
    expect(basic.some((i) => i.variant === "filled")).toBe(true);
    expect(basic.some((i) => i.variant === "outline")).toBe(true);
    expect(basic.some((i) => i.variant === "line")).toBe(false);
  });
});

describe("Shapes drawer: carousels and See all (0 undo steps)", () => {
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

  it("9 carousels page with Next / Previous, See all opens a scoped view with chips, search and back", async () => {
    const v = await mount();
    const s0 = steps();
    await act(async () => useElements.getState().openCategory("shapes"));
    expect(v.qa("[data-shape-section]").map((n) => n.getAttribute("data-shape-section"))).toEqual(SHAPE_SECTIONS.map((s) => s.id));
    const basic = v.q('[data-shape-section="basic-shapes"]')!;
    const first = [...basic.querySelectorAll("[data-shape-preset]")].map((n) => n.getAttribute("data-shape-preset"));
    expect(first).toHaveLength(4);
    expect(basic.querySelector('[aria-label^="Previous page"]')).toBeNull();
    await act(async () => basic.querySelector<HTMLButtonElement>('[aria-label="Next page of Basic Geometric"]')!.click());
    const second = [...basic.querySelectorAll("[data-shape-preset]")].map((n) => n.getAttribute("data-shape-preset"));
    expect(second).toHaveLength(4);
    expect(second.some((id) => first.includes(id))).toBe(false);
    expect(basic.querySelector('[aria-label="Previous page of Basic Geometric"]')).not.toBeNull();

    for (const s of SHAPE_SECTIONS) {
      await act(async () => byLabel(`See all ${s.label}`).click());
      expect(v.q(`[data-see-all="${s.id}"]`), s.id).not.toBeNull();
      expect(v.q("h3")?.textContent).toBe(s.label);
      const total = SHAPE_PRESETS.filter((p) => p.sectionId === s.id).length;
      expect(v.qa("[data-shape-preset]").length).toBe(Math.min(24, total));
      expect(v.qa('[role="tab"]').map((t) => t.textContent)).toEqual(["All", "Filled", "Outline", "Lines"]);
      await act(async () => v.q<HTMLButtonElement>('button[aria-label="Back to Shapes"]')!.click());
      expect(v.q("[data-see-all]")).toBeNull();
      expect(v.qa("[data-shape-section]")).toHaveLength(9);
    }

    await act(async () => useElements.getState().setChip("basic-shapes"));
    const tab = (name: string) => v.qa<HTMLButtonElement>('[role="tab"]').find((t) => t.textContent === name)!;
    await act(async () => tab("Outline").click());
    const outline = v.qa("[data-shape-preset]").map((n) => n.getAttribute("data-shape-preset")!);
    expect(outline.length).toBeGreaterThan(0);
    expect(outline.every((id) => id.endsWith("-outline"))).toBe(true);
    await act(async () => tab("Lines").click());
    expect(v.q("[data-empty-results]")?.textContent).toContain("No lines in Basic Geometric");
    await act(async () => tab("Filled").click());
    await act(async () => useElements.getState().setScopedQuery("circle"));
    const hits = v.qa("[data-shape-preset]").map((n) => n.getAttribute("data-shape-preset")!);
    expect(hits).toContain("circle");
    expect(hits.every((id) => !id.endsWith("-outline"))).toBe(true);

    expect(steps()).toBe(s0);
    await v.unmount();
    // 9 See all grids (24 tiles each) + paging + filters in jsdom: ~1.5 s alone, more under the parallel suite.
  }, 20_000);
});

describe("Shape switcher keeps text and style in 1 undo step", () => {
  it("swaps only the geometry", () => {
    const el = addShape("rounded-square", {
      fill: "#ff5500",
      stroke: "#112233",
      strokeWidth: 6,
      strokeDash: "long-dash",
      rotation: 30,
      opacity: 0.6,
      flipX: true,
      text: { html: "Hello", fontFamily: "Inter, system-ui, sans-serif", fontSize: 40, fontWeight: 700, italic: true, underline: false, color: "#ffffff", align: "left", valign: "top" },
    });
    const pct = roundingPct(el);
    expect(pct).toBeGreaterThan(0);
    const before = byId(el.id);
    switchShape([el.id], preset("hexagon"));
    expect(steps()).toBe(1);
    const after = byId(el.id);
    expect(after.shape).toBe("polygon");
    expect(after.sides).toBe(6);
    expect(presetOfElement(after)?.id).toBe("hexagon");
    for (const k of ["fill", "stroke", "strokeWidth", "strokeDash", "rotation", "opacity", "flipX", "x", "y", "width", "height", "text"] as const) expect(after[k], k).toEqual(before[k]);
    expect(roundingPct(after)).toBeCloseTo(pct, 0);

    switchShape([el.id], preset("heart"));
    expect(steps()).toBe(2);
    expect(byId(el.id)).toMatchObject({ shape: "custom", preset: "heart", text: before.text, fill: "#ff5500" });
    undo();
    expect(byId(el.id).shape).toBe("polygon");
    undo();
    expect(byId(el.id).shape).toBe("rect");
    expect(byId(el.id).text?.html).toBe("Hello");
    redo();
    expect(byId(el.id).sides).toBe(6);
  });
});

describe("border style, weight and rounding", () => {
  it("dash patterns per style; rounding 0–100 % maps to corners on every roundable shape", () => {
    expect(dashArray("solid", 4)).toBeUndefined();
    expect(dashArray("long-dash", 4)).toBe("16 8");
    expect(dashArray("short-dash", 4)).toBe("6 6");
    expect(dashArray("dotted", 4)).toMatch(/^0 /);
    const rect = createShape("rect", 0, 0, { width: 200, height: 100 }) as ShapeElement;
    expect(roundingPatch(rect, 100)).toEqual({ cornerRadius: 50 });
    expect(roundingPct({ ...rect, cornerRadius: 25 })).toBe(50);
    const tri = createShape("triangle", 0, 0) as ShapeElement;
    expect(canRound(tri)).toBe(true);
    const sharp = (shapeGeometry(tri) as { d: string }).d;
    const round = (shapeGeometry({ ...tri, ...roundingPatch(tri, 60) }) as { d: string }).d;
    expect(round).not.toBe(sharp);
    expect(round).toMatch(/Q/);
    expect(canRound(createShape("ellipse", 0, 0) as ShapeElement)).toBe(false);
  });

  it("weight + style + rounding commit as one step each", () => {
    const el = addShape("square");
    useEditor.getState().updateElements([el.id], { strokeWidth: 8, stroke: "#000000", strokeDash: "short-dash" });
    useEditor.getState().updateElements([el.id], roundingPatch(byId(el.id), 40));
    expect(steps()).toBe(2);
    expect(byId(el.id)).toMatchObject({ strokeWidth: 8, strokeDash: "short-dash", cornerRadius: 64 });
    undo();
    expect(byId(el.id).cornerRadius).toBe(0);
  });
});

describe("lines: caps and straight / elbow / curved", () => {
  it("all 9 ends draw; type changes the path; endpoints drag", () => {
    expect(CAP_KINDS).toEqual(["none", "open-arrow", "arrow", "bar", "circle-hollow", "circle", "square-hollow", "square", "diamond"]);
    const base = createShape("line", 0, 0, { width: 400, height: 32, strokeWidth: 4 }) as ShapeElement;
    for (const c of CAP_KINDS) {
      const html = renderToStaticMarkup(createElement(ElementView, { interactive: false, el: { ...base, startCap: c, endCap: c } }));
      if (c === "none") expect(html).not.toContain("data-cap");
      else expect(html.match(new RegExp(`data-cap="${c}"`, "g"))?.length, c).toBe(2);
    }
    const ends = { x1: 0.05, y1: 0.1, x2: 0.95, y2: 0.9 };
    const s = linePath({ ...base, endpoints: ends, lineType: "straight" }).d;
    const e = linePath({ ...base, endpoints: ends, lineType: "elbow" }).d;
    const c = linePath({ ...base, endpoints: ends, lineType: "curved" }).d;
    expect(s).toMatch(/^M[^LCQ]*L[^LCQ]*$/);
    expect(e.match(/L/g)?.length).toBe(3);
    expect(c).toMatch(/C/);
    expect(lineCaps({ ...base, shape: "arrow", startCap: "none", endCap: "none" })).toEqual({ start: "none", end: "arrow" });
    const moved = moveLineEndpoint(base, "end", base.x + 300, base.y + 200);
    expect(moved.endpoints).toBeDefined();
    expect(moved.height).toBeGreaterThan(150);
  });

  it("caps + type + style changes are one step each and survive save / load", () => {
    const el = addShape("line");
    useEditor.getState().updateElements([el.id], { startCap: "circle-hollow", endCap: "open-arrow" });
    useEditor.getState().updateElements([el.id], { lineType: "elbow", endpoints: { x1: 0, y1: 0.2, x2: 1, y2: 0.8 } });
    expect(steps()).toBe(2);
    const res = parseDocument(serializeDocument(useEditor.getState().doc));
    if (!res.ok) throw new Error(res.error);
    const back = res.doc.pages[0].elements.find((e) => e.id === el.id) as ShapeElement;
    expect(back).toMatchObject({ startCap: "circle-hollow", endCap: "open-arrow", lineType: "elbow" });
    undo();
    expect(byId(el.id).lineType).toBeUndefined();
  });
});

describe("text inside shapes", () => {
  it("horizontal and vertical alignment reach the canvas; text is sanitized", () => {
    const base = { ...createShape("ellipse", 0, 0), id: "s1" } as ShapeElement;
    const t = { html: "Hi <b>there</b>", fontFamily: "Inter, system-ui, sans-serif", fontSize: 30, fontWeight: 400, italic: false, underline: true, color: "#ffffff", align: "right" as const, valign: "bottom" as const };
    const html = renderToStaticMarkup(createElement(ElementView, { interactive: false, el: { ...base, text: t } }));
    expect(html).toContain('data-shape-text="bottom"');
    expect(html).toMatch(/text-align:\s*right/);
    expect(html).toMatch(/justify-content:\s*flex-end/);
    expect(html).toContain("<b>there</b>");
    const top = renderToStaticMarkup(createElement(ElementView, { interactive: false, el: { ...base, text: { ...t, valign: "top", align: "left" } } }));
    expect(top).toMatch(/justify-content:\s*flex-start/);
    expect(top).toMatch(/text-align:\s*left/);
    const doc = structuredClone(useEditor.getState().doc);
    doc.pages[0].elements.push({ ...base, text: { ...t, html: '<img src=x onerror="alert(1)">ok' } });
    const parsed = parseDocument(serializeDocument(doc));
    if (!parsed.ok) throw new Error(parsed.error);
    const st = parsed.doc.pages[0].elements.find((e) => e.id === "s1") as ShapeElement;
    expect(st.text?.html).not.toMatch(/onerror/);
  });

  it("line label: a centred badge at the path's midpoint, on straight and elbow lines", () => {
    const line = { ...createShape("line", 0, 0, { width: 400, height: 200, strokeWidth: 4 }), id: "ln1" } as ShapeElement;
    const label = { html: "Yes", fontFamily: "Inter, system-ui, sans-serif", fontSize: 24, fontWeight: 400, italic: false, underline: false, color: "#111827", align: "center" as const, valign: "middle" as const };
    const bare = renderToStaticMarkup(createElement(ElementView, { interactive: false, el: line }));
    expect(bare).not.toContain("data-shape-text");
    for (const lineType of ["straight", "elbow"] as const) {
      const el = { ...line, lineType, endpoints: { x1: 0.1, y1: 0.2, x2: 0.9, y2: 0.8 }, text: label };
      const html = renderToStaticMarkup(createElement(ElementView, { interactive: false, el }));
      expect(html, lineType).toContain('data-shape-text="label"');
      expect(html).toContain(">Yes<");
      const mid = linePath(el).mid;
      // Placed in % of the line box so it stays centred on the path while the line is resized.
      expect(html).toContain(`left:${(mid.x / el.width) * 100}%;top:${(mid.y / el.height) * 100}%`);
    }
  });

  it("schema: all 6S fields are optional and additive (schemaVersion 1)", () => {
    expect(SCHEMA_VERSION).toBe(1);
    const old = structuredClone(useEditor.getState().doc);
    old.pages[0].elements.push(createShape("rect", 10, 10));
    expect(DocumentSchema.safeParse(JSON.parse(serializeDocument(old))).success).toBe(true);
    const schema = JSON.parse(readFileSync(join(__dirname, "..", "..", "specs", "document.schema.json"), "utf8"));
    const txt = JSON.stringify(schema);
    for (const f of ['"rounding"', '"lineType"', '"endpoints"', '"valign"', '"open-arrow"', '"long-dash"']) expect(txt).toContain(f);
  });
});

describe("Copy style for shapes and lines (1 step)", () => {
  it("shape → shape copies fill, border, rounding and text style but keeps the target's words", () => {
    const src = addShape("rounded-square", {
      fill: "#123456",
      stroke: "#ff0000",
      strokeWidth: 5,
      strokeDash: "dotted",
      text: { html: "src", fontFamily: "Georgia, serif", fontSize: 50, fontWeight: 700, italic: true, underline: true, color: "#00ff00", align: "left", valign: "top" },
    });
    const dst = addShape("triangle", { text: { html: "keep me", fontFamily: "Inter, system-ui, sans-serif", fontSize: 20, fontWeight: 400, italic: false, underline: false, color: "#000000", align: "center", valign: "middle" } });
    const style = extractStyle(byId(src.id));
    useEditor.getState().updateElements([dst.id], stylePatch(style, byId(dst.id)));
    expect(steps()).toBe(1);
    const out = byId(dst.id);
    expect(out).toMatchObject({ fill: "#123456", stroke: "#ff0000", strokeWidth: 5, strokeDash: "dotted" });
    expect(out.rounding).toBeCloseTo(roundingPct(byId(src.id)), 0);
    expect(out.text).toMatchObject({ html: "keep me", fontFamily: "Georgia, serif", fontSize: 50, fontWeight: 700, italic: true, color: "#00ff00", align: "left", valign: "top" });
  });

  it("line → line copies weight, style, caps and type", () => {
    const src = addShape("connector-elbow", { strokeWidth: 9, strokeDash: "dashed", startCap: "diamond", endCap: "bar", stroke: "#abcdef" });
    const dst = addShape("line");
    useEditor.getState().updateElements([dst.id], stylePatch(extractStyle(byId(src.id)), byId(dst.id)));
    expect(steps()).toBe(1);
    expect(byId(dst.id)).toMatchObject({ strokeWidth: 9, strokeDash: "dashed", startCap: "diamond", endCap: "bar", stroke: "#abcdef", lineType: "elbow" });
  });
});

describe("exports keep shapes and lines exact", () => {
  function pageWith(...els: ShapeElement[]): Page {
    const p = structuredClone(useEditor.getState().doc.pages[0]);
    p.elements = els;
    return p;
  }

  it("SVG/PNG serialization: the page SVG carries the shape path, dashed border, caps, elbow path and text", async () => {
    const shape = { ...createShape("custom", 200, 200, { preset: "heart", fill: "#e11d48", stroke: "#111827", strokeWidth: 6, strokeDash: "long-dash" }), id: "h1", text: { html: "Love", fontFamily: "Inter, system-ui, sans-serif", fontSize: 32, fontWeight: 700, italic: false, underline: false, color: "#ffffff", align: "center" as const, valign: "middle" as const } } as ShapeElement;
    const line = { ...createShape("line", 600, 400, { width: 300, height: 160, strokeWidth: 5, startCap: "circle", endCap: "arrow", lineType: "elbow", endpoints: { x1: 0.05, y1: 0.1, x2: 0.95, y2: 0.9 } }), id: "l1" } as ShapeElement;
    const svg = await pageToSvg(pageWith(shape, line), 1080, 1080, { scale: 2, transparent: true });
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="2160" height="2160"/);
    expect(svg).toContain('data-preset="heart"');
    expect(svg).toContain('stroke-dasharray="24 12"');
    expect(svg).toContain(">Love<");
    expect(svg).toContain('data-line-type="elbow"');
    expect(svg).toContain('data-cap="circle"');
    expect(svg).toContain('data-cap="arrow"');
    expect(svg).not.toMatch(/https?:\/\/(?!www\.w3\.org)/); // nothing remote: no tainted canvas, works offline
    expect(needsRaster(shape)).toBe(false);
    expect(needsRaster(line)).toBe(false);
  });

  it("PPTX: native where PowerPoint matches exactly, picture otherwise", () => {
    const plain = createShape("rect", 0, 0, { strokeDash: "long-dash", strokeWidth: 3, flipX: true }) as ShapeElement;
    expect(pptxPlan(plain)).toEqual({ kind: "shape", shape: "rect" });
    const tri = createShape("triangle", 0, 0) as ShapeElement;
    expect(pptxPlan({ ...tri, ...roundingPatch(tri, 30) } as ShapeElement)).toEqual({ kind: "image" });
    const flat = createShape("line", 0, 0, { endCap: "open-arrow" }) as ShapeElement;
    expect(pptxPlan(flat)).toEqual({ kind: "shape", shape: "line" });
    expect(pptxPlan({ ...flat, lineType: "curved" } as ShapeElement)).toEqual({ kind: "image" });
    expect(pptxPlan({ ...flat, endCap: "circle-hollow" } as ShapeElement)).toEqual({ kind: "image" });
    expect(pptxPlan(createShape("custom", 0, 0, { preset: "cloud" }) as ShapeElement).kind).toBe("image");
    for (const p of SHAPE_PRESETS.filter((x) => x.variant !== "outline")) expect(["shape", "image"], p.id).toContain(pptxPlan(createShape(p.shape, 0, 0, p.props) as ShapeElement).kind);
  });

  it("geometryOf round-trips every non-line preset through presetOfElement", () => {
    for (const p of SHAPE_PRESETS.filter((x) => x.variant === "filled" && !x.props?.gradient && !isLinePreset(x))) {
      const el = { ...createShape("rect", 0, 0), ...geometryOf(p) } as ShapeElement;
      const found = presetOfElement(el);
      expect(found, p.id).toBeDefined();
      expect(geometryOf(found!), p.id).toEqual(geometryOf(p));
    }
  });
});

describe("batch 6S invariants", () => {
  it("6S sources: no hosted-DB SDK, no client secrets, no mojibake", () => {
    // Built from parts so this guard file itself never contains the word (batch 6A scans every source for it).
    const SB = new RegExp(["supa", "base"].join(""), "i");
    const SB_PKG = new RegExp(`@${["supa", "base"].join("")}/`);
    const root = join(__dirname, "..");
    const files = [
      "lib/shapes.ts",
      "lib/shapeLibrary.ts",
      "lib/shapeStyle.ts",
      "lib/copyStyle.ts",
      "lib/exportFormats.ts",
      "components/editor/ShapeGraphic.tsx",
      "components/editor/ShapeToolbar.tsx",
      "components/editor/ElementView.tsx",
      "components/editor/SelectionOverlay.tsx",
      "components/editor/panels/elements/ShapesBrowser.tsx",
    ];
    for (const f of files) {
      const src = readFileSync(join(root, f), "utf8");
      expect(src, f).not.toMatch(SB);
      expect(src, f).not.toMatch(/GOCSPX-/);
      expect(src, f).not.toMatch(/\u00e2\u20ac|\u00c3[\u0080-\u00bf]/);
    }
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? (n === "node_modules" || n.startsWith(".") ? [] : walk(join(d, n))) : [join(d, n)]));
    const pkg = readFileSync(join(root, "package.json"), "utf8");
    expect(pkg).not.toMatch(SB);
    for (const f of walk(join(root, "lib")).filter((x) => /\.tsx?$/.test(x))) expect(readFileSync(f, "utf8"), f).not.toMatch(SB_PKG);
  });

  it("drawer tiles stay light: no filters or blurs in shape thumbnails", () => {
    const html = SHAPE_PRESETS.slice(0, 60)
      .map((p) => renderToStaticMarkup(createElement(ElementView, { interactive: false, el: { ...createShape(p.shape, 0, 0, p.props), id: p.id } as ShapeElement })))
      .join("");
    expect(html).not.toMatch(/<filter|feGaussianBlur/);
  });
});
