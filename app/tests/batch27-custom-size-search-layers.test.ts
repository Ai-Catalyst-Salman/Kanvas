import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";

// No network in tests: stock photo search is a local spy (records each request and its AbortSignal).
const stock = vi.hoisted(() => ({ calls: [] as { q: string; page: number; signal?: AbortSignal }[], hold: 60 }));
vi.mock("@/lib/stock", async (importOriginal) => {
  const mod = await importOriginal<typeof import("@/lib/stock")>();
  return {
    ...mod,
    searchPhotos: (q: string, page = 1, signal?: AbortSignal) => {
      stock.calls.push({ q, page, signal });
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => resolve({ items: [], status: "ok", hasMore: false }), stock.hold);
        signal?.addEventListener("abort", () => {
          clearTimeout(t);
          reject(signal.reason ?? new DOMException("aborted", "AbortError"));
        });
      });
    },
  };
});
vi.mock("@/lib/pixabay", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/pixabay")>()), probePixabay: async () => {} }));

import { DimensionInput } from "@/components/ui/DimensionInput";
import { boundsHint, commitDraft, draftOutOfBounds, formatUnit, lockedPartner, sanitizeDraft, toPx } from "@/lib/units";
import { DocumentSchema, SCHEMA_VERSION, getPageSize, isElementVisible, type EditorDocument } from "@/lib/schema";
import { fitPageToDocument, resizeDocument, resizePageInDocument, withoutHiddenLayers, NEW_PAGE_PRESETS } from "@/lib/resize";
import { createDocument, createShape } from "@/lib/factory";
import { getActivePage, getActivePageSize, redo, undo, useEditor } from "@/store/editor";
import { SECTION_PREVIEW, STOCK_DEBOUNCE_MS, UNIFIED_SECTIONS, previewGroups, unifiedSearch } from "@/lib/elementsSearch";
import { arrangeBounds, layerLabel, layersTopFirst, overlappingLayers } from "@/lib/layers";
import { PageView } from "@/components/editor/PageView";
import { ResizePopover } from "@/components/editor/ResizePopover";
import { LayersPanel } from "@/components/editor/panels/LayersPanel";
import { ElementsPanel } from "@/components/editor/panels/ElementsPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let roots: { root: Root; host: HTMLElement }[] = [];
async function mount(node: React.ReactElement, attrs: Record<string, string> = {}) {
  const host = document.createElement("div");
  for (const [k, v] of Object.entries(attrs)) host.setAttribute(k, v);
  document.body.append(host);
  const root = createRoot(host);
  roots.push({ root, host });
  await act(async () => root.render(node));
  return host;
}
afterEach(async () => {
  for (const { root, host } of roots) {
    await act(async () => root.unmount());
    host.remove();
  }
  roots = [];
});

async function setValue(input: HTMLInputElement, v: string) {
  await act(async () => {
    valueSetter.call(input, v);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function focus(input: HTMLInputElement) {
  await act(async () => input.focus());
}
async function blur(input: HTMLInputElement) {
  await act(async () => input.blur());
}
async function key(input: HTMLElement, k: string) {
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  });
}
/** Type character by character (each keystroke appends one char, like page.keyboard.type). Returns the value after each key. */
async function typeChars(input: HTMLInputElement, text: string): Promise<string[]> {
  const seen: string[] = [];
  for (const ch of text) {
    await setValue(input, input.value + ch);
    seen.push(input.value);
  }
  return seen;
}
async function click(el: Element | null | undefined) {
  if (!el) throw new Error("click target missing");
  await act(async () => {
    (el as HTMLElement).dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
}
const byLabel = <T extends Element = HTMLInputElement>(host: ParentNode, label: string) => host.querySelector<T>(`[aria-label="${label}"]`);
const buttonByText = (host: ParentNode, text: string | RegExp) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => (typeof text === "string" ? b.textContent?.trim() === text : text.test(b.textContent ?? "")));

function Harness({ initial = 1080, min = 40, max = 8000, unit = "px" as const, onCommit }: { initial?: number; min?: number; max?: number; unit?: "px" | "in" | "mm" | "cm"; onCommit: (px: number) => void }) {
  const [v, setV] = useState(initial);
  return createElement(DimensionInput, {
    label: "Width",
    valuePx: v,
    unit,
    min,
    max,
    onCommit: (px: number) => {
      onCommit(px);
      setV(px);
    },
  });
}

beforeEach(() => {
  useEditor.getState().newDocument(1920, 1080);
  stock.calls = [];
  stock.hold = 60;
});

// ---------------------------------------------------------------- 1. px=16 bug + DimensionInput

describe("Batch 27 · DimensionInput (no clamping while typing)", () => {
  it("typing 1, 9, 2, 0 shows 1 → 19 → 192 → 1920 (never snaps to 16) and commits 1920 on blur", async () => {
    const onCommit = vi.fn();
    const host = await mount(createElement(Harness, { onCommit }));
    const input = byLabel(host, "Width")!;
    await focus(input);
    await setValue(input, "");
    expect(input.value).toBe("");
    expect(await typeChars(input, "1920")).toEqual(["1", "19", "192", "1920"]);
    expect(onCommit).not.toHaveBeenCalled();
    await blur(input);
    expect(onCommit).toHaveBeenCalledWith(1920);
    expect(input.value).toBe("1920");
  });

  it("clamps only on blur / Enter, shows the range while out of bounds, and Escape restores", async () => {
    const onCommit = vi.fn();
    const host = await mount(createElement(Harness, { onCommit }));
    const input = byLabel(host, "Width")!;
    await focus(input);
    await setValue(input, "");
    await typeChars(input, "5");
    expect(input.value).toBe("5");
    expect(host.textContent).toContain(`Use ${boundsHint(40, 8000, "px")}`);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    await key(input, "Enter");
    expect(onCommit).toHaveBeenLastCalledWith(40);
    expect(input.value).toBe("40");
    // Escape: abandon a draft, back to the last committed value, no commit.
    await focus(input);
    await setValue(input, "");
    await typeChars(input, "77");
    await key(input, "Escape");
    expect(input.value).toBe("40");
    expect(onCommit).toHaveBeenCalledTimes(1);
    // Paste a whole value, and a value above the max.
    await focus(input);
    await setValue(input, "1080");
    await blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(1080);
    await focus(input);
    await setValue(input, "99999");
    await blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(8000);
  });

  it("an emptied field falls back to the last value; letters are ignored", async () => {
    const onCommit = vi.fn();
    const host = await mount(createElement(Harness, { onCommit, initial: 1350 }));
    const input = byLabel(host, "Width")!;
    await focus(input);
    await setValue(input, "");
    await blur(input);
    expect(input.value).toBe("1350");
    expect(onCommit).not.toHaveBeenCalled();
    expect(sanitizeDraft("1a0,8.0.5px")).toBe("10.805");
    expect(sanitizeDraft("1,5")).toBe("1.5");
  });

  it("unit conversion is deterministic at 96 DPI (px ↔ in / mm / cm)", async () => {
    expect(formatUnit(1920, "in")).toBe(20);
    expect(formatUnit(794, "mm")).toBe(210.1);
    expect(formatUnit(1123, "cm")).toBe(29.71);
    expect(toPx(1, "in")).toBe(96);
    expect(commitDraft("2.5", "in", 16, 10000, 100)).toEqual({ px: 240, corrected: false });
    expect(commitDraft("210", "mm", 16, 10000, 100).px).toBe(794);
    expect(commitDraft("", "px", 16, 10000, 777)).toEqual({ px: 777, corrected: true });
    expect(draftOutOfBounds("1", "px", 16, 10000)).toBe(true);
    expect(draftOutOfBounds("", "px", 16, 10000)).toBe(false);
    // Aspect lock from a fixed ratio: no drift over repeated edits.
    const r = 1080 / 1920;
    expect(lockedPartner(1920, r, 16, 10000)).toBe(1080);
    expect(lockedPartner(lockedPartner(1280, r, 16, 10000) / r, r, 16, 10000)).toBe(720);
    // Typing inches in the field commits px.
    const onCommit = vi.fn();
    const host = await mount(createElement(Harness, { onCommit, unit: "in", initial: 96, min: 16, max: 10000 }));
    const input = byLabel(host, "Width")!;
    expect(input.value).toBe("1");
    await focus(input);
    await setValue(input, "");
    expect(await typeChars(input, "2.5")).toEqual(["2", "2.", "2.5"]);
    await blur(input);
    expect(onCommit).toHaveBeenCalledWith(240);
  });

  it("Resize popover: typing 1920 × 1080 sticks digit by digit (the former px=16 snap) and resizes in one step", async () => {
    useEditor.getState().newDocument(1080, 1080);
    const host = await mount(createElement(ResizePopover));
    await click(buttonByText(host, /^Resize/));
    await click(buttonByText(host, /^Custom size/));
    const w = byLabel(host, "Width")!;
    const h = byLabel(host, "Height")!;
    expect(w.getAttribute("role")).toBe("spinbutton");
    await focus(w);
    await setValue(w, "");
    expect(await typeChars(w, "1920")).toEqual(["1", "19", "192", "1920"]);
    await blur(w);
    await focus(h);
    await setValue(h, "");
    expect(await typeChars(h, "1080")).toEqual(["1", "10", "108", "1080"]);
    await blur(h);
    const past = useEditor.temporal.getState().pastStates.length;
    await click(buttonByText(host.querySelector('[aria-label="Resize options"]')!, "Resize"));
    expect(useEditor.getState().doc.size).toEqual({ width: 1920, height: 1080 });
    expect(useEditor.temporal.getState().pastStates.length).toBe(past + 1);
  });
});

// ---------------------------------------------------------------- 2. per-page sizes

describe("Batch 27 · per-page sizes (+ same size, ▾ custom size)", () => {
  it("▾ adds a 1080 × 1920 page after a 1920 × 1080 page; + clones the active page's size; undo / redo", () => {
    const s = useEditor.getState();
    const p1 = getActivePage().id;
    s.addPageWithSize(1080, 1920);
    const doc = () => useEditor.getState().doc;
    expect(doc().pages).toHaveLength(2);
    const p2 = doc().pages[1];
    expect(useEditor.getState().activePageId).toBe(p2.id);
    expect(getPageSize(doc(), doc().pages[0])).toEqual({ width: 1920, height: 1080 });
    expect(getPageSize(doc(), p2)).toEqual({ width: 1080, height: 1920 });
    expect(getActivePageSize()).toEqual({ width: 1080, height: 1920 });
    // "+" after the custom page: same custom size; "+" after page 1: document size (no own size stored).
    s.addPage(p2.id);
    expect(getPageSize(doc(), doc().pages[2])).toEqual({ width: 1080, height: 1920 });
    s.addPage(p1);
    expect(doc().pages[1].width).toBeUndefined();
    expect(getPageSize(doc(), doc().pages[1])).toEqual({ width: 1920, height: 1080 });
    // A preset equal to the document size stores no own size.
    s.addPageWithSize(1920, 1080);
    expect(doc().pages.find((p) => p.id === useEditor.getState().activePageId)!.width).toBeUndefined();
    undo();
    undo();
    undo();
    expect(doc().pages).toHaveLength(2);
    undo();
    expect(doc().pages).toHaveLength(1);
    redo();
    expect(getPageSize(doc(), doc().pages[1])).toEqual({ width: 1080, height: 1920 });
    expect(NEW_PAGE_PRESETS.map((p) => `${p.width}x${p.height}`)).toEqual(["1920x1080", "1080x1080", "1080x1920", "794x1123", "1414x2000", "1080x1350"]);
  });

  it("legacy schemaVersion 1 documents (no per-page size) parse unchanged and resolve to doc.size", () => {
    const legacy = JSON.parse(JSON.stringify(createDocument(1080, 1350))) as EditorDocument;
    const parsed = DocumentSchema.parse(legacy);
    expect(parsed.schemaVersion).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(1);
    expect("width" in parsed.pages[0]).toBe(false);
    expect(getPageSize(parsed, parsed.pages[0])).toEqual({ width: 1080, height: 1350 });
    // A page with its own size round-trips; out-of-range sizes are refused.
    const mixed = { ...legacy, pages: [...legacy.pages, { ...legacy.pages[0], id: "pg_custom", width: 1080, height: 1920 }] };
    const back = DocumentSchema.parse(JSON.parse(JSON.stringify(mixed)));
    expect(getPageSize(back, back.pages[1])).toEqual({ width: 1080, height: 1920 });
    expect(DocumentSchema.safeParse({ ...mixed, pages: [{ ...legacy.pages[0], width: 5 }] }).success).toBe(false);
  });

  it("resize current page only vs all pages (content scaled from each page's own size)", () => {
    const doc = createDocument(1920, 1080);
    const shape = createShape("rect", 960, 540, { width: 200, height: 100 });
    doc.pages[0].elements = [shape];
    doc.pages.push({ ...doc.pages[0], id: "pg_b", width: 1080, height: 1920, elements: [{ ...shape, id: "el_b" }] });
    const one = resizePageInDocument(doc, doc.pages[0].id, 1080, 1080, true);
    expect(getPageSize(one, one.pages[0])).toEqual({ width: 1080, height: 1080 });
    expect(one.size).toEqual({ width: 1920, height: 1080 });
    expect(one.pages[0].elements[0].width).toBeCloseTo(112.5, 1);
    expect(one.pages[1]).toBe(doc.pages[1]);
    const all = resizeDocument(doc, 1080, 1080, true);
    expect(all.size).toEqual({ width: 1080, height: 1080 });
    expect(all.pages.every((p) => p.width === undefined && p.height === undefined)).toBe(true);
    // Page B scaled from 1080 × 1920 → 1080 × 1080 (s = 0.5625).
    expect(all.pages[1].elements[0].width).toBeCloseTo(112.5, 1);
    // Fitting into one frame size (PPTX / GIF): portrait page scaled into the landscape document.
    const fit = fitPageToDocument(doc, doc.pages[1]);
    expect(fit.width).toBeUndefined();
    expect(fit.elements[0].width).toBeCloseTo(200 * (1080 / 1920), 1);
  });

  it("the stage, thumbnails and viewer render each page at its own size (PageView box)", async () => {
    const host = await mount(createElement(PageView, { page: { ...getActivePage(), width: 1080, height: 1920 }, ...getPageSize({ size: { width: 1920, height: 1080 } }, { width: 1080, height: 1920 }) }));
    const box = host.querySelector<HTMLElement>("[data-page-id]")!;
    expect(box.style.width).toBe("1080px");
    expect(box.style.height).toBe("1920px");
  });
});

// ---------------------------------------------------------------- 3. unified Elements search

describe("Batch 27 · unified Elements search", () => {
  it("one query returns categorized matches across several sections", () => {
    const arrow = unifiedSearch("arrow");
    expect(arrow.groups.map((g) => g.id)).toEqual(expect.arrayContaining(["graphics", "shapes"]));
    const circle = unifiedSearch("circle");
    expect(circle.groups.length).toBeGreaterThanOrEqual(3);
    expect(circle.groups.map((g) => g.id)).toEqual(expect.arrayContaining(["shapes", "frames"]));
    // Order follows UNIFIED_SECTIONS; totals add up; the All preview is capped at 6 per section.
    const order = UNIFIED_SECTIONS.map((s) => s.id);
    expect(circle.groups.map((g) => order.indexOf(g.id))).toEqual([...circle.groups.map((g) => order.indexOf(g.id))].sort((a, b) => a - b));
    expect(circle.groups.reduce((n, g) => n + g.items.length, 0)).toBe(circle.total);
    expect(SECTION_PREVIEW).toBe(6);
    expect(previewGroups(arrow).every((g) => g.items.length <= 6)).toBe(true);
    expect(previewGroups(arrow).find((g) => g.id === "shapes")!.more).toBe(true);
    // Synonyms only when the exact words find nothing.
    const wedding = unifiedSearch("wedding");
    expect(wedding.usedSynonyms).toBe(true);
    expect(wedding.groups.length).toBeGreaterThanOrEqual(2);
    expect(unifiedSearch("arrow").usedSynonyms).toBe(false);
    expect(unifiedSearch("").groups).toEqual([]);
    expect(unifiedSearch("zzqxv").total).toBe(0);
  });

  it("the panel shows cross-category sections, category pills, See all and inserts on click", async () => {
    const host = await mount(createElement(ElementsPanel), { "data-rail-body": "" });
    const search = byLabel(host, "Search elements")!;
    await setValue(search, "circle");
    const tabs = () => [...host.querySelectorAll('[role="tablist"][aria-label="Result type"] [role="tab"]')].map((t) => t.textContent);
    expect(tabs().slice(0, 9)).toEqual(["All", "Graphics", "Photos", "Shapes", "Lines", "Frames", "Grids", "Charts", "Stickers"]);
    const sections = [...host.querySelectorAll("#elements-results section[aria-label]")].map((s) => s.getAttribute("aria-label"));
    expect(sections).toEqual(expect.arrayContaining(["Shapes", "Frames", "Charts"]));
    // Capped All preview, then See all switches to the full Shapes results.
    const shapes = host.querySelector('section[aria-label="Shapes"]')!;
    expect(shapes.querySelectorAll("button[data-shape-preset], [data-shape-preset]").length).toBeLessThanOrEqual(6);
    await click(buttonByText(shapes, "See all") ?? shapes.querySelector('button[aria-label="See all shapes"]'));
    expect(host.querySelector("[data-elements-pill]")!.getAttribute("data-elements-pill")).toBe("shapes");
    // Insert from the results (the category's own insert handler).
    const before = getActivePage().elements.length;
    const tile = host.querySelector<HTMLButtonElement>("#elements-results button[aria-label^='Add']");
    await click(tile);
    await act(async () => wait(30));
    expect(getActivePage().elements.length).toBe(before + 1);
    // Extra category pills appear only when they have matches; empty results offer suggestions.
    await setValue(search, "table");
    expect(tabs()).toContain("Tables");
    await click([...host.querySelectorAll('[role="tab"]')].find((t) => t.textContent === "All"));
    await setValue(search, "zzqxv");
    await act(async () => wait(600));
    expect(host.querySelector("[data-empty-suggestions]")).not.toBeNull();
    await click(buttonByText(host.querySelector("[data-empty-suggestions]")!, "arrow"));
    expect(search.value).toBe("arrow");
  });

  it("stock photo search is debounced (≥ 250 ms) and stale requests are aborted on rapid typing", async () => {
    expect(STOCK_DEBOUNCE_MS).toBeGreaterThanOrEqual(250);
    stock.hold = 60_000; // keep each request in flight
    const host = await mount(createElement(ElementsPanel), { "data-rail-body": "" });
    const search = byLabel(host, "Search elements")!;
    // Fake clock: rendering thousands of tiles for "c" must not count as typing pauses.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      for (const q of ["c", "ci", "cir"]) {
        await setValue(search, q);
        await act(async () => void vi.advanceTimersByTime(100));
      }
      expect(stock.calls).toHaveLength(0);
      await act(async () => void vi.advanceTimersByTime(STOCK_DEBOUNCE_MS));
      expect(stock.calls.map((c) => c.q)).toEqual(["cir"]);
      const first = stock.calls[0].signal!;
      expect(first.aborted).toBe(false);
      await setValue(search, "circle");
      await act(async () => void vi.advanceTimersByTime(STOCK_DEBOUNCE_MS - 30));
      expect(stock.calls).toHaveLength(1);
      await act(async () => void vi.advanceTimersByTime(60));
      expect(stock.calls.map((c) => c.q)).toEqual(["cir", "circle"]);
      expect(first.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------- 4. Layers

function threeOverlapping() {
  const s = useEditor.getState();
  const a = createShape("rect", 300, 300, { width: 200, height: 200, name: "Back box" });
  const b = createShape("ellipse", 380, 380, { width: 200, height: 200 });
  const c = createShape("rect", 1500, 800, { width: 100, height: 100, name: "Far" });
  s.addElement(a);
  s.addElement(b);
  s.addElement(c);
  return { a, b, c };
}
const order = () => getActivePage().elements.map((e) => e.id);

describe("Batch 27 · Layers manager", () => {
  it("stack helpers: top-first list, overlapping by bounds, arrange bounds, names", () => {
    const { a, b, c } = threeOverlapping();
    const els = getActivePage().elements;
    expect(layersTopFirst(els).map((e) => e.id)).toEqual([c.id, b.id, a.id]);
    expect(overlappingLayers(els, a.id).map((e) => e.id)).toEqual([a.id, b.id]);
    expect(overlappingLayers(els, c.id).map((e) => e.id)).toEqual([c.id]);
    expect(arrangeBounds(els, c.id)).toEqual({ canForward: false, canBackward: true });
    expect(arrangeBounds(els, a.id)).toEqual({ canForward: true, canBackward: false });
    expect(layerLabel(els[0])).toBe("Back box");
    expect(layerLabel(els[1])).toBe("Ellipse");
  });

  it("reorder / forward / backward / to front / to back are single undo steps", () => {
    const { a, b, c } = threeOverlapping();
    const s = useEditor.getState();
    s.arrangeLayer(a.id, "front");
    expect(order()).toEqual([b.id, c.id, a.id]);
    s.arrangeLayer(a.id, "backward");
    expect(order()).toEqual([b.id, a.id, c.id]);
    s.arrangeLayer(c.id, "back");
    expect(order()).toEqual([c.id, b.id, a.id]);
    s.arrangeLayer(c.id, "forward");
    expect(order()).toEqual([b.id, c.id, a.id]);
    s.reorderLayer(2, 0);
    expect(order()).toEqual([a.id, b.id, c.id]);
    undo();
    expect(order()).toEqual([b.id, c.id, a.id]);
    redo();
    expect(order()).toEqual([a.id, b.id, c.id]);
    // At the bounds nothing changes (no history entry).
    const past = useEditor.temporal.getState().pastStates.length;
    s.arrangeLayer(c.id, "front");
    s.arrangeLayer(a.id, "back");
    expect(useEditor.temporal.getState().pastStates.length).toBe(past);
  });

  it("hidden layers vanish from the canvas and exports; locked layers cannot be deleted or moved", async () => {
    const { a, b } = threeOverlapping();
    const s = useEditor.getState();
    s.select([b.id]);
    s.toggleLayerVisibility(b.id);
    expect(useEditor.getState().selectedIds).not.toContain(b.id);
    const page = getActivePage();
    expect(page.elements.find((e) => e.id === b.id)!.visible).toBe(false);
    expect(page.elements.filter(isElementVisible)).toHaveLength(2);
    const host = await mount(createElement(PageView, { page, width: 1920, height: 1080, interactive: true }));
    expect(host.querySelectorAll("[data-element-id]")).toHaveLength(2);
    expect(withoutHiddenLayers(useEditor.getState().doc).pages[0].elements.map((e) => e.id)).not.toContain(b.id);
    undo();
    expect(getActivePage().elements.find((e) => e.id === b.id)!.visible).toBeUndefined();

    s.toggleLayerLock(a.id);
    s.deleteElement(a.id);
    s.select([a.id]);
    s.deleteSelected();
    s.nudgeSelected(10, 10);
    const locked = getActivePage().elements.find((e) => e.id === a.id)!;
    expect(locked).toBeDefined();
    expect([locked.x, locked.y]).toEqual([a.x, a.y]);
    s.toggleLayerLock(a.id);
    s.deleteElement(a.id);
    expect(getActivePage().elements.find((e) => e.id === a.id)).toBeUndefined();
    undo();
    expect(getActivePage().elements.find((e) => e.id === a.id)).toBeDefined();
  });

  it("rename and duplicate (copy sits directly above its source)", () => {
    const { a, b } = threeOverlapping();
    const s = useEditor.getState();
    s.renameLayer(b.id, "  Logo circle  ");
    expect(getActivePage().elements.find((e) => e.id === b.id)!.name).toBe("Logo circle");
    s.duplicateElement(a.id);
    const ids = order();
    expect(ids).toHaveLength(4);
    expect(ids[0]).toBe(a.id);
    expect(useEditor.getState().selectedIds).toEqual([ids[1]]);
  });

  it("panel: All (3) / Overlapping tabs, arrange buttons, hide, lock and a Background row", async () => {
    const { a, b } = threeOverlapping();
    useEditor.getState().select([a.id]);
    const host = await mount(createElement(LayersPanel));
    const tabs = [...host.querySelectorAll('[role="tab"]')].map((t) => t.textContent);
    expect(tabs).toEqual(["All (3)", "Overlapping (2)"]);
    expect(host.querySelectorAll("[data-layer-id]")).toHaveLength(3);
    expect(host.querySelector("[data-layer-id]")!.getAttribute("data-layer-id")).not.toBe(a.id);
    expect(buttonByText(host, "Backward")!.disabled).toBe(true);
    await click(buttonByText(host, "To front"));
    expect(order().at(-1)).toBe(a.id);
    expect(host.querySelector("[data-layer-id]")!.getAttribute("data-layer-id")).toBe(a.id);
    await click(host.querySelector('[data-layers-tab="overlap"]'));
    expect(host.querySelectorAll("[data-layer-id]")).toHaveLength(2);
    await click(byLabel(host, "Hide Ellipse"));
    expect(getActivePage().elements.find((e) => e.id === b.id)!.visible).toBe(false);
    await click(byLabel(host, "Lock Back box"));
    expect(byLabel<HTMLButtonElement>(host, "Delete Back box")!.disabled).toBe(true);
    expect(host.querySelector("[data-layers-background]")!.textContent).toContain("Background");
  });
});
