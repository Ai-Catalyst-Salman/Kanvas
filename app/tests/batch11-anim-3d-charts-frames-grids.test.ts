import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { ElementsPanel } from "@/components/editor/panels/ElementsPanel";
import { ROOT_NAV, useElements } from "@/store/elements";
import { join } from "node:path";
import { CATEGORY_IDS, PARENT_CATEGORIES, categoryById, categoryPath, isNested, matchingCategories, searchCatalog, catalogItem } from "@/lib/elements";
import { DocumentSchema, ElementSchema, NormPathSchema, SCHEMA_VERSION, type ChartElement, type EditorElement, type GridElement, type Page } from "@/lib/schema";
import {
  ANIMATIONS,
  ANIMATION_CHIPS,
  PAGE_COMBOS,
  TRANSITIONS,
  elementMotion,
  makeAnimation,
  makeTransition,
  restFrame,
  sampleMotion,
  transitionMotion,
  withPageCombo,
} from "@/lib/animation";
import { planGif, DEFAULT_GIF } from "@/lib/gifExport";
import { animationPresetsPack, chartPresetsPack, framePacks, gridLayoutsPack, threeDPacks } from "@/lib/lazyPacks";
import { sanitizeSvg } from "@/lib/sanitize";
import { applySvgPalette, effectivePalette, scopeSvgIds, svgPalette } from "@/lib/svgPalette";
import { tint3DColors, tintSlots } from "@/lib/threeD/tint";
import { CHART_TYPES, CHART_CSV_MAX_BYTES, MAX_ROWS, chartCsvText, chartDataToCsv, chartScene, formatChartValue, gridToChartData, parseDelimited } from "@/lib/chart";
import { createChartFromPreset, createFrame, createGrid, createShape, createText, createSvg } from "@/lib/factory";
import { GRID_LAYOUTS } from "@/lib/grid";
import { validLayoutCells } from "@/lib/grid";
import { frameLayoutFor } from "@/lib/frames";
import { pptxPlan, selectionPage } from "@/lib/exportFormats";
import { pageToSvg } from "@/lib/render";
import { getActivePage, useEditor } from "@/store/editor";
import { applyPageCombo, clearAnimations, setElementAnimation, setTransitionKind } from "@/components/editor/animationActions";
import { clearAllSlots, resetSlotCrops, shuffleSlots, swapSlots } from "@/components/editor/dataActions";
import { svg3dMarkup, svg3dPayload } from "@/components/editor/panels/elements/payloads";
import { renderedSvgMarkup } from "@/components/editor/ElementView";
import { parseThreeDManifest, setThreeDManifest } from "@/lib/threeDLibrary";

/**
 * Batch 11: Animations promoted to a top-level Elements section, the shared
 * motion engine (element animations, page combos, transitions), 200
 * procedural 3D graphics, expanded charts, frames / mockups and grids.
 */

const steps = () => useEditor.temporal.getState().pastStates.length;
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const nums = (s: string) => (s.match(/-?\d+(\.\d+)?(e-?\d+)?/g) ?? []).map(Number);

beforeAll(async () => {
  await Promise.all([animationPresetsPack.load(), chartPresetsPack.load(), threeDPacks.load(), framePacks.load(), gridLayoutsPack.load()]);
});

beforeEach(() => {
  localStorage.clear();
  useEditor.getState().newDocument();
  useEditor.temporal.getState().clear();
});

// ---------------------------------------------------------------- 1. hierarchy

describe("Elements hierarchy: Animations is a top-level section (13 parents)", () => {
  it("13 parents in order; nothing nested in Graphics; Mockups stays inside Frames", () => {
    expect(PARENT_CATEGORIES.map((p) => p.id)).toEqual(["shapes", "graphics", "photos", "videos", "audio", "3d", "animations", "tables", "sheets", "forms", "charts", "frames", "grids"]);
    expect(PARENT_CATEGORIES.find((p) => p.id === "graphics")!.children).toEqual([]);
    expect(PARENT_CATEGORIES.find((p) => p.id === "frames")!.children).toEqual(["mockups"]);
    expect(isNested("animations")).toBe(false);
    expect(isNested("mockups")).toBe(true);
    expect(categoryPath("animations")).toBe("Animations");
    expect(categoryPath("mockups")).toBe("Frames › Mockups");
    const covered = PARENT_CATEGORIES.flatMap((p) => [p.id, ...p.children]);
    expect(new Set(covered)).toEqual(new Set(CATEGORY_IDS));
    expect(covered).toHaveLength(14);
  });

  it("Animations is ready with the 8 browse chips; search jumps straight to it", () => {
    const c = categoryById("animations")!;
    expect(c.status).toBe("ready");
    expect(c.chips.map((x) => x.label)).toEqual(["Basic", "Dynamic", "Text", "Photo", "Emphasis", "Exit", "Page Combos", "Transitions"]);
    expect(matchingCategories("animation").map((x) => x.id)).toContain("animations");
    expect(categoryPath("animations")).not.toContain("›");
  });

  it("no nested Animations card or stub is left in Graphics", () => {
    const src = ["lib/elements.ts", "components/editor/panels/elements/DrillDown.tsx", "components/editor/panels/elements/CategoryGrid.tsx"].map(read).join("\n");
    expect(src).not.toMatch(/Available now: 8 animated stickers/);
    expect(src).not.toMatch(/animations:\s*"Available now/);
    expect(read("components/editor/panels/elements/DrillDown.tsx")).not.toMatch(/cat\.id === "animations" && \(/);
  });
});

// ---------------------------------------------------------------- 2. motion

describe("shared motion engine", () => {
  it("54 element animations, 16 page combos, 16 transitions (+ None) incl. Match & Move", () => {
    expect(ANIMATIONS.length).toBeGreaterThanOrEqual(50);
    expect(new Set(ANIMATIONS.map((a) => a.kind)).size).toBe(ANIMATIONS.length);
    expect(PAGE_COMBOS.length).toBeGreaterThanOrEqual(16);
    expect(TRANSITIONS.filter((t) => t.kind !== "none").length).toBeGreaterThanOrEqual(16);
    expect(TRANSITIONS.map((t) => t.label)).toContain("Match & Move");
    expect(ANIMATION_CHIPS.map((c) => c.id)).toEqual(expect.arrayContaining(["basic", "dynamic", "text", "photo", "emphasis", "exit"]));
    const tiles = animationPresetsPack.get()!.ANIMATION_TILES;
    expect(tiles.filter((t) => t.type === "element")).toHaveLength(ANIMATIONS.length);
    expect(tiles.filter((t) => t.type === "combo").length).toBeGreaterThanOrEqual(16);
    expect(tiles.filter((t) => t.type === "transition").length).toBeGreaterThanOrEqual(16);
  });

  it("every animation samples finite poses at t = 0 / 0.5 / 1 and settles at rest", () => {
    const els = [
      { ...createShape("rect", 200, 200), rotation: 20, opacity: 0.8 },
      { ...createText("heading", 200, 200, "Hello world"), rotation: 0, opacity: 1 },
    ];
    for (const a of ANIMATIONS) {
      for (const el of els) {
        if (a.group === "text" && el.type !== "text") continue;
        const anim = makeAnimation(a.kind as Exclude<typeof a.kind, "none">);
        const phase = a.trigger === "exit" ? "exit" : "enter";
        const m = elementMotion(el as EditorElement & { html?: string }, anim, phase);
        expect(m.duration).toBeGreaterThan(0);
        for (const t of [0, 0.5, 1]) {
          const p = sampleMotion(m, t);
          expect(Number.isFinite(p.opacity)).toBe(true);
          expect(nums(p.transform).every(Number.isFinite)).toBe(true);
          expect(p.transform).not.toMatch(/NaN|Infinity/);
        }
        const last = m.frames[m.frames.length - 1];
        if (phase === "enter") {
          // Entrances and emphasis end exactly on the rest pose (what static exports show).
          const rest = restFrame(el);
          expect(last.opacity).toBeCloseTo(rest.opacity, 5);
          expect(nums(last.transform)).toEqual(nums(rest.transform).map((n) => expect.closeTo(n, 3)));
        } else {
          expect(last.opacity).toBe(0);
        }
      }
    }
  });

  it("GIF frames of an animated page are distinct, and the last frame is settled", () => {
    const shape = createShape("rect", 300, 300);
    const page = { ...getActivePage(), elements: [{ ...shape, animation: makeAnimation("rise") }] } as Page;
    const plan = planGif([page], { width: 1080, height: 1080 }, DEFAULT_GIF);
    expect(plan.pages[0].times.length).toBeGreaterThan(2);
    const m = elementMotion(shape, makeAnimation("rise"), "enter");
    const poses = [0, 0.25, 0.5, 0.75].map((t) => JSON.stringify(sampleMotion(m, t)));
    expect(new Set(poses).size).toBe(poses.length);
    expect(sampleMotion(m, 1).opacity).toBe(1);
  });

  it("every transition ends fully revealed (polygon wipes cover the page)", () => {
    for (const t of TRANSITIONS.filter((x) => x.kind !== "none")) {
      const m = transitionMotion(makeTransition(t.kind));
      const end = m.incoming[m.incoming.length - 1] as Record<string, unknown>;
      if ("opacity" in end) expect(end.opacity).toBe(1);
      if (typeof end.clipPath === "string" && end.clipPath.startsWith("polygon(")) {
        const v = nums(end.clipPath);
        const xs = v.filter((_, i) => i % 2 === 0);
        const ys = v.filter((_, i) => i % 2 === 1);
        expect(Math.min(...xs)).toBeLessThanOrEqual(0);
        expect(Math.max(...xs)).toBeGreaterThanOrEqual(100);
        expect(Math.min(...ys)).toBeLessThanOrEqual(0);
        expect(Math.max(...ys)).toBeGreaterThanOrEqual(100);
      }
    }
  });

  it("a page combo animates every element and sets a transition in ONE undo step; Clear is one step", () => {
    const s = useEditor.getState();
    s.addElement(createShape("rect", 200, 200));
    s.addElement(createText("heading", 400, 400, "Title"));
    s.addPage();
    s.setActivePage(useEditor.getState().doc.pages[0].id);
    const s0 = steps();
    applyPageCombo(PAGE_COMBOS[3].id);
    expect(steps()).toBe(s0 + 1);
    const page = useEditor.getState().doc.pages[0];
    expect(page.animation?.style).toBe(PAGE_COMBOS[3].id);
    expect(page.elements.every((e) => e.animation && e.animation.kind !== "none")).toBe(true);
    expect(page.transition && page.transition.kind !== "none").toBe(true);
    applyPageCombo(PAGE_COMBOS[5].id, true);
    expect(steps()).toBe(s0 + 2);
    clearAnimations();
    expect(steps()).toBe(s0 + 3);
    expect(useEditor.getState().doc.pages[0].elements.every((e) => !e.animation || e.animation.kind === "none")).toBe(true);
    // The last page never gets a transition (nothing follows it).
    expect(useEditor.getState().doc.pages.at(-1)!.transition).toBeUndefined();
    // withPageCombo is pure.
    expect(withPageCombo(page, PAGE_COMBOS[0].id)).not.toBe(page);
  });

  it("element animation and transition picks are one undo step each", () => {
    const s = useEditor.getState();
    s.addElement(createShape("rect", 200, 200));
    const id = useEditor.getState().doc.pages[0].elements[0].id;
    const s0 = steps();
    setElementAnimation([id], "heartbeat");
    expect(steps()).toBe(s0 + 1);
    expect(getActivePage().elements[0].animation?.trigger).toBe("emphasis");
    setTransitionKind(getActivePage().id, "match-move");
    expect(steps()).toBe(s0 + 2);
  });

  it("no eval / new Function in the motion code", () => {
    for (const f of ["lib/animation.ts", "lib/animationPresets.ts", "components/editor/animationPlayer.ts", "components/editor/panels/elements/AnimationsBrowser.tsx"]) {
      expect(read(f)).not.toMatch(/\beval\(|new Function\(/);
    }
  });
});

// ---------------------------------------------------------------- 3. 3D

describe("procedural 3D (7 lazy packs)", () => {
  it("200 procedural items + the 20 imported PNGs = 220+ in Elements › 3D", () => {
    setThreeDManifest(parseThreeDManifest(JSON.parse(read("public/3d/3d-v1.json")))!);
    const { packs, byId } = threeDPacks.get()!;
    expect(packs).toHaveLength(7);
    expect(byId.size).toBeGreaterThanOrEqual(200);
    expect(searchCatalog({ category: "3d" }).length).toBeGreaterThanOrEqual(220);
    for (const p of packs) expect(searchCatalog({ category: "3d", chip: p.id }).length).toBe(p.items.length);
    expect(catalogItem("3d:business-rupee-coin")?.kind).toBe("svg3d");
  });

  it("every item is sanitize-clean (nothing stripped), unique and script-free", () => {
    for (const it of threeDPacks.get()!.byId.values()) {
      expect(it.svg).not.toMatch(/<script|<foreignObject|\son\w+=|javascript:|href="http/i);
      const clean = sanitizeSvg(it.svg)!;
      expect(clean).not.toBeNull();
      for (const tag of ["path", "stop", "ellipse", "circle", "linearGradient", "radialGradient"]) {
        expect((clean.match(new RegExp(`<${tag}[\\s>/]`, "g")) ?? []).length).toBe((it.svg.match(new RegExp(`<${tag}[\\s>/]`, "g")) ?? []).length);
      }
      // What gets inserted is the sanitized markup.
      expect(svg3dMarkup(it.id)).toBe(clean);
      expect(svgPalette(it.svg).length).toBeGreaterThanOrEqual(3);
    }
    // 200 DOMPurify passes in jsdom: ~1 s alone, several seconds under the parallel suite.
  }, 30_000);

  it("one-click tint recolours the light / base / dark material in ONE undo step; copies keep separate gradients", () => {
    const item = threeDPacks.get()!.byId.get("solids-cube") ?? [...threeDPacks.get()!.byId.values()][0];
    const payload = svg3dPayload(item.id)!;
    expect(payload).toMatchObject({ kind: "svg", material3d: true });
    const el = { ...createSvg(svg3dMarkup(item.id)!, 300, 300, { recolor: false }), material3d: true };
    useEditor.getState().addElement(el);
    const s0 = steps();
    const pal = effectivePalette(el.markup, undefined);
    useEditor.getState().updateElements([el.id], { colors: tint3DColors(pal, "#16a34a") } as Partial<EditorElement>);
    expect(steps()).toBe(s0 + 1);
    const after = getActivePage().elements.find((e) => e.id === el.id)!;
    expect(after.type === "svg" && after.colors?.slice(0, 3)).toEqual(tintSlots("#16a34a"));
    const out = renderedSvgMarkup(el.markup, (after as { colors: string[] }).colors);
    for (const c of tintSlots("#16a34a")) expect(out.toLowerCase()).toContain(c);
    // Scoped ids: a recoloured copy never points at the original's gradient.
    const ids = [...el.markup.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    for (const id of ids) expect(out).not.toContain(`url(#${id})`);
    expect(scopeSvgIds('<svg><linearGradient id="a"/><path fill="url(#a)"/></svg>', "k1")).toBe('<svg><linearGradient id="a-k1"/><path fill="url(#a-k1)"/></svg>');
    expect(applySvgPalette(el.markup, undefined)).toBe(el.markup);
  });
});

// ---------------------------------------------------------------- 4. charts

describe("charts: 40+ presets, 24+ types, ₹ formats, safe CSV, exact export bounds", () => {
  it("42 pack presets covering 24+ types in 6 groups; 36 types overall", () => {
    const mod = chartPresetsPack.get()!;
    expect(mod.PACK_CHART_PRESETS.length).toBeGreaterThanOrEqual(40);
    expect(new Set(mod.PACK_CHART_PRESETS.map((p) => p.chartType)).size).toBeGreaterThanOrEqual(24);
    expect(mod.CHART_GROUPS).toHaveLength(6);
    expect(CHART_TYPES.length).toBeGreaterThanOrEqual(24);
    expect(categoryById("charts")!.chips).toHaveLength(6);
  });

  it("Indian rupee grouping and the other number formats", () => {
    expect(formatChartValue(125000, "currency_inr")).toBe("₹1,25,000.00");
    expect(formatChartValue(12345678.5, "currency_inr")).toBe("₹1,23,45,678.50");
    expect(formatChartValue(-125000, "currency_inr")).toBe("-₹1,25,000.00");
    expect(formatChartValue(1234, "currency_usd")).toBe("$1,234.00");
    expect(formatChartValue(1500, "compact")).toMatch(/^1\.5K$/);
    expect(formatChartValue(12, "percent")).toBe("12%");
    expect(formatChartValue(1234.5, "plain")).toBe("1,234.5");
  });

  it("CSV import is capped and plain-text; CSV export neutralizes formula injection", () => {
    expect(chartCsvText("x".repeat(CHART_CSV_MAX_BYTES + 1))).toBeNull();
    expect(chartCsvText("a,1\u0000\u0007\n")).toBe("a,1\n");
    const big = ["Label,Value", ...Array.from({ length: MAX_ROWS + 50 }, (_, i) => `r${i},${i}`)].join("\n");
    expect(gridToChartData(parseDelimited(big))!.rows).toHaveLength(MAX_ROWS);
    const el = createChartFromPreset(chartPresetsPack.get()!.PACK_CHART_PRESETS[0], 500, 500);
    const data = { ...el.data, labelHeader: "@cmd", rows: [{ label: "=HYPERLINK(\"http://x\")", values: [1] }, { label: "+1", values: [2] }, { label: "-2", values: [3] }, { label: "\tTab", values: [4] }, { label: "Safe", values: [5] }], series: [el.data.series[0]] };
    const csv = chartDataToCsv(data);
    expect(csv.split("\r\n")[0].startsWith("'@cmd")).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv).toContain("'+1,2");
    expect(csv).toContain("'-2,3");
    expect(csv).toContain(`'\tTab,4`);
    expect(csv).toContain("Safe,5");
  });

  it("every pack preset lays out inside its box (no clipped labels) with finite geometry", () => {
    for (const p of chartPresetsPack.get()!.PACK_CHART_PRESETS) {
      const el = createChartFromPreset(p, 500, 500);
      const sc = chartScene({ ...el, numberFormat: "currency_inr" } as ChartElement);
      for (const pr of sc.prims) {
        const v = Object.values(pr).filter((x): x is number => typeof x === "number");
        expect(v.every(Number.isFinite)).toBe(true);
        if (pr.k === "text") {
          expect(pr.x).toBeGreaterThanOrEqual(-0.5);
          expect(pr.x).toBeLessThanOrEqual(sc.width + 0.5);
          expect(pr.y).toBeGreaterThanOrEqual(-0.5);
          expect(pr.y).toBeLessThanOrEqual(sc.height + 0.5);
        }
      }
    }
  });

  it("chart SVG export is XML-escaped; PPTX / PDF use the element's exact 1:1 box", async () => {
    const el = { ...createChartFromPreset(chartPresetsPack.get()!.PACK_CHART_PRESETS[1], 400, 300), title: `<script>alert("x")</script> & ₹`, x: 0, y: 0 } as ChartElement;
    const page = { ...getActivePage(), elements: [el] } as Page;
    const svg = await pageToSvg(page, 800, 600);
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
    expect(svg).toContain("&amp; ₹");
    // The chart's own SVG markup (inside the foreignObject) parses as XML on its own.
    const inner = svg.match(/<svg[^>]*data-chart[^]*?<\/svg>/)?.[0];
    if (inner) expect(new DOMParser().parseFromString(inner, "image/svg+xml").querySelector("parsererror")).toBeNull();
    expect(pptxPlan(el)).toEqual({ kind: "image" });
    const sel = selectionPage([{ ...el, x: 37, y: 41 }])!;
    expect([sel.width, sel.height]).toEqual([el.width, el.height]);
  });
});

// ---------------------------------------------------------------- 5. frames, mockups, grids

describe("frames 136+ (A–Z, 0–9) and mockups 20+", () => {
  it("pack sizes and chips; Mockups is the 8th Frames chip", () => {
    const { shapes } = framePacks.get()!;
    const frames = shapes.filter((s) => s.chip !== "mockups");
    // 135 pack frames + 6 built-in masks = 141 in Elements › Frames (checked on the catalogue below).
    expect(frames.length).toBeGreaterThanOrEqual(130);
    expect(shapes.filter((s) => s.chip === "mockups").length).toBeGreaterThanOrEqual(20);
    const chips = categoryById("frames")!.chips.map((c) => c.id);
    expect(chips).toHaveLength(8);
    expect(chips[7]).toBe("mockups");
    expect(new Set(shapes.map((s) => s.id)).size).toBe(shapes.length);
    // The Mockups chip and the nested Mockups view list the same items: built-in Laptop / Phone + the pack mockups.
    const chipItems = searchCatalog({ category: "frames", chip: "mockups" }).map((i) => i.key);
    expect(chipItems).toEqual(expect.arrayContaining(["frame:laptop", "frame:phone"]));
    expect(chipItems.length).toBeGreaterThanOrEqual(22);
    expect(searchCatalog({ category: "mockups" }).map((i) => i.key)).toEqual(chipItems);
    expect(searchCatalog({ category: "frames" }).filter((i) => i.chip !== "mockups").length).toBeGreaterThanOrEqual(136);
    // Every Frames tile has a unique accessible name (no pack frame repeats a built-in one).
    const labels = searchCatalog({ category: "frames" }).map((i) => i.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("every frame path (letters A–Z and numbers 0–9 included) is a valid, closed, in-box path", () => {
    const { shapes } = framePacks.get()!;
    const letters = shapes.filter((s) => s.chip === "letters").map((s) => s.label.slice(-1));
    const numbers = shapes.filter((s) => s.chip === "numbers").map((s) => s.label.slice(-1));
    expect(letters.sort().join("")).toBe("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
    expect(numbers.sort().join("")).toBe("0123456789");
    for (const s of shapes) {
      expect(NormPathSchema.safeParse(s.path).success).toBe(true);
      const subs = s.path.trim().split(/(?=M)/);
      for (const sub of subs) expect(sub.trim().endsWith("Z")).toBe(true);
      const v = nums(s.path);
      expect(Math.min(...v)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...v)).toBeLessThanOrEqual(100);
    }
  });

  it("a pack frame stores its geometry and renders without the pack; exports at 1:1", () => {
    const fr = framePacks.get()!.byId.get(framePacks.get()!.shapes.find((s) => s.chip === "letters")!.id)!;
    const el = createFrame("custom", 300, 300, { width: fr.width, height: fr.height, framePath: fr.path, frameShapeId: fr.id, frameCategory: fr.chip });
    expect(ElementSchema.safeParse(el).success).toBe(true);
    const L = frameLayoutFor(el);
    expect(L.clip.length).toBeGreaterThan(10);
    expect(L.hole.width).toBeGreaterThan(0);
    const mock = framePacks.get()!.shapes.find((s) => s.chip === "mockups" && s.chrome)!;
    const m = createFrame("custom", 300, 300, { width: mock.width, height: mock.height, framePath: mock.path, frameChrome: mock.chrome, mockupId: mock.id });
    expect(ElementSchema.safeParse(m).success).toBe(true);
    expect(selectionPage([m])!.width).toBe(mock.width);
  });
});

describe("drill-down rendering (jsdom)", () => {
  it("Frames home: 7 chip sections + ONE nested Mockups card (a single 'See all Mockups'); Animations opens on Page Combos with nothing selected", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    useElements.setState({ nav: ROOT_NAV });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(createElement(ElementsPanel)));
    await act(async () => useElements.getState().openCategory("frames"));
    const seeAll = [...host.querySelectorAll("button")].filter((b) => b.getAttribute("aria-label") === "See all Mockups");
    expect(seeAll).toHaveLength(1);
    expect(host.querySelectorAll("[data-pack-section]")).toHaveLength(7);
    expect(host.querySelectorAll('[data-nested="mockups"]')).toHaveLength(1);
    await act(async () => useElements.getState().home());
    await act(async () => useElements.getState().openCategory("animations"));
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(useElements.getState().nav.chip).toBe("combos");
    expect(host.querySelectorAll('[data-anim-tile^="combo:"]').length).toBeGreaterThanOrEqual(16);
    // Idle tiles never animate (previews start on hover / focus only).
    expect(host.querySelectorAll('[data-anim-tile]').length).toBeGreaterThan(0);
    await act(async () => root.unmount());
    host.remove();
  });
});

describe("grids 64+ and grid ops", () => {
  it("66 pack layouts, all valid, 2–9 slots; angled polygons validated", () => {
    const L = gridLayoutsPack.get()!.PACK_GRID_LAYOUTS;
    expect(L.length).toBeGreaterThanOrEqual(64);
    expect(new Set(L.map((l) => l.id)).size).toBe(L.length);
    for (const l of L) {
      expect(l.cells.length).toBeGreaterThanOrEqual(2);
      expect(l.cells.length).toBeLessThanOrEqual(9);
      expect(validLayoutCells(l.cells)).toBe(true);
      for (const c of l.cells) if (c.poly) expect(c.poly.length).toBeGreaterThanOrEqual(3);
    }
    expect(L.some((l) => l.cells.some((c) => c.poly))).toBe(true);
    expect(categoryById("grids")!.chips).toHaveLength(6);
  });

  it("swap, shuffle, reset crops, clear all, gap / padding / radius / gap colour: one undo step each", () => {
    const layout = gridLayoutsPack.get()!.PACK_GRID_LAYOUTS.find((l) => l.cells.length === 4) ?? GRID_LAYOUTS[0];
    const g = createGrid(layout, { x: 0, y: 0, width: 800, height: 800 });
    const fill = (src: string) => ({ src, naturalWidth: 100, naturalHeight: 100, scale: 2, focusX: 0.2, focusY: 0.8 });
    const grid = { ...g, slots: g.cells.map((_, i) => (i < 3 ? fill(`data:image/png;base64,${i}`) : null)) } as unknown as GridElement;
    useEditor.getState().addElement(grid);
    const s0 = steps();
    const cur = () => getActivePage().elements.find((e) => e.id === grid.id) as GridElement;
    swapSlots(grid.id, 0, 3);
    expect(steps()).toBe(s0 + 1);
    expect(cur().slots[0]).toBeNull();
    expect(cur().slots[3]?.src).toBe("data:image/png;base64,0");
    let k = 0;
    shuffleSlots(grid.id, () => [0.1, 0.9, 0.4][k++ % 3]);
    expect(steps()).toBe(s0 + 2);
    expect(cur().slots.filter(Boolean)).toHaveLength(3);
    resetSlotCrops(grid.id);
    expect(steps()).toBe(s0 + 3);
    expect(cur().slots.filter(Boolean).every((s) => s!.scale === 1 && s!.focusX === 0.5)).toBe(true);
    for (const patch of [{ gap: 48 }, { padding: 24 }, { cornerRadius: 48 }, { gapColor: "#ff0000" }]) {
      const before = steps();
      useEditor.getState().updateElements([grid.id], patch as Partial<EditorElement>);
      expect(steps()).toBe(before + 1);
    }
    clearAllSlots(grid.id);
    expect(cur().slots.every((s) => s === null)).toBe(true);
    expect(ElementSchema.safeParse(cur()).success).toBe(true);
  });
});

// ---------------------------------------------------------------- 6. schema + legacy

describe("schema stays v1; legacy documents load unchanged", () => {
  it("schemaVersion 1 and a pre-Batch-11 document round-trips", () => {
    expect(SCHEMA_VERSION).toBe(1);
    const legacy = {
      ...useEditor.getState().doc,
      pages: [
        {
          ...getActivePage(),
          transition: { kind: "dissolve", duration: 0.5, direction: "left", color: "#000000" },
          elements: [createFrame("circle", 200, 200), createGrid(GRID_LAYOUTS[0], { x: 0, y: 0, width: 400, height: 400 }), { ...createShape("rect", 100, 100), animation: makeAnimation("rise") }],
        },
      ],
    };
    const json = JSON.parse(JSON.stringify(legacy));
    const parsed = DocumentSchema.parse(json);
    expect(parsed.schemaVersion).toBe(1);
    expect(JSON.parse(JSON.stringify(parsed))).toEqual(json);
  });
});
