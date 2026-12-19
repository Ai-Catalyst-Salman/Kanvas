import { beforeEach, describe, expect, it } from "vitest";
import { DocumentSchema, ImageElementSchema, SCHEMA_VERSION, type FrameElement, type ImageElement } from "@/lib/schema";
import { parseDocument, serializeDocument } from "@/lib/io";
import { createFrame, createImage, createImageFill } from "@/lib/factory";
import { undo, useEditor } from "@/store/editor";
import { DUOTONE_PRESETS, duotoneFilterId, duotonePixel, duotoneTables, hexToRgb01, presetDuotone } from "@/lib/duotone";
import { autoEnhanceAdjust, findPreset, hasImageLook, imageCssFilter, scaledPresetAdjust, statsFromPixels } from "@/lib/imageFilters";
import { EXPORT_SCALES, jpgQuality, normalizeScale, reduceColors, safeScale } from "@/lib/imageQuality";
import { extractStyle, stylePatch } from "@/lib/copyStyle";
import { needsRaster } from "@/lib/svgExport";
import {
  applyDuotonePreset,
  applyFilterPreset,
  setAdjust,
  setDuotoneColor,
  setDuotoneIntensity,
  setFilterIntensity,
  startCustomDuotone,
} from "@/components/editor/imageActions";

const steps = () => useEditor.temporal.getState().pastStates.length;
const els = () => useEditor.getState().doc.pages[0].elements;
const SRC = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function addImage(): ImageElement {
  const el = createImage(SRC, 400, 200, 500, 400, 1920, 1080);
  useEditor.getState().addElement(el);
  useEditor.getState().select([el.id]);
  useEditor.temporal.getState().clear();
  return el;
}
const img = () => els()[0] as ImageElement;

beforeEach(() => {
  useEditor.getState().newDocument();
  useEditor.temporal.getState().clear();
});

describe("schema (batch 4F, backwards compatible)", () => {
  it("documents without the new fields parse unchanged; schemaVersion stays 1", () => {
    addImage();
    const doc = useEditor.getState().doc;
    expect(SCHEMA_VERSION).toBe(1);
    expect(img().duotone).toBeUndefined();
    expect(img().filterIntensity).toBeUndefined();
    const r = parseDocument(serializeDocument(doc));
    expect(r.ok && (r.doc.pages[0].elements[0] as ImageElement).duotone).toBeUndefined();
  });

  it("duotone and filter intensity round-trip on images, frames and grid slots; bad values are rejected", () => {
    addImage();
    const duo = presetDuotone("lagoon", 70)!;
    const base = useEditor.getState().doc;
    const frame = { ...createFrame("circle", 300, 300), image: { ...createImageFill(SRC, 10, 10), duotone: duo, filterIntensity: 40 } };
    const doc = { ...base, pages: [{ ...base.pages[0], elements: [{ ...img(), duotone: duo, filterIntensity: 50 }, frame] }] };
    const r = parseDocument(serializeDocument(doc));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect((r.doc.pages[0].elements[0] as ImageElement).duotone).toEqual(duo);
    expect((r.doc.pages[0].elements[1] as FrameElement).image?.filterIntensity).toBe(40);
    const bad = (patch: object) => ImageElementSchema.safeParse({ ...img(), ...patch }).success;
    expect(bad({ duotone: { ...duo, highlight: "red" } })).toBe(false);
    expect(bad({ duotone: { ...duo, shadow: "#12345" } })).toBe(false);
    expect(bad({ duotone: { ...duo, intensity: 101 } })).toBe(false);
    expect(bad({ filterIntensity: -1 })).toBe(false);
    expect(DocumentSchema.safeParse(doc).success).toBe(true);
  });
});

describe("duotone maths and rendering ids", () => {
  const d = { highlight: "#ff0000", shadow: "#0000ff", intensity: 100, preset: "custom" };

  it("maps black to the shadow colour and white to the highlight colour", () => {
    expect(duotonePixel([0, 0, 0], d)).toEqual([0, 0, 1]);
    expect(duotonePixel([1, 1, 1], d).map((v) => Math.round(v * 1000) / 1000)).toEqual([1, 0, 0]);
    expect(duotonePixel([0.3, 0.6, 0.9], { ...d, intensity: 0 })).toEqual([0.3, 0.6, 0.9]);
    const half = duotonePixel([0, 0, 0], { ...d, intensity: 50 });
    expect(half).toEqual([0, 0, 0.5]);
  });

  it("feComponentTransfer tables run from shadow to highlight", () => {
    expect(duotoneTables(d)).toEqual({ r: "0 1", g: "0 0", b: "1 0" });
    expect(hexToRgb01("#336699").map((v) => Math.round(v * 255))).toEqual([0x33, 0x66, 0x99]);
  });

  it("filter ids are deterministic and CSS-safe", () => {
    const id = duotoneFilterId(d);
    expect(id).toBe("easel-duo-0000ff-ff0000-100");
    expect(duotoneFilterId({ ...d })).toBe(id);
    expect(duotoneFilterId({ ...d, intensity: 40 })).not.toBe(id);
    expect(/^[A-Za-z][\w-]*$/.test(id)).toBe(true);
    expect(DUOTONE_PRESETS.length).toBe(8);
  });

  it("the CSS filter is adjust first, then the duotone url; looks are detected for SVG export", () => {
    const adjust = { brightness: 20, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 };
    expect(imageCssFilter({ adjust, duotone: d })).toBe(`brightness(1.2) url(#${duotoneFilterId(d)})`);
    expect(imageCssFilter({ duotone: { ...d, intensity: 0 } })).toBeUndefined();
    expect(hasImageLook({ duotone: d })).toBe(true);
    const plain = createImage(SRC, 10, 10, 0, 0, 100, 100);
    expect(needsRaster(plain)).toBe(false);
    expect(needsRaster({ ...plain, duotone: d })).toBe(true);
  });
});

describe("filter intensity and auto enhance", () => {
  it("scales a preset linearly", () => {
    const retro = findPreset("retro")!;
    expect(scaledPresetAdjust(retro, 100)).toEqual(retro.adjust);
    expect(scaledPresetAdjust(retro, 50).sepia).toBe(22.5);
    expect(scaledPresetAdjust(retro, 0)).toEqual({ brightness: 0, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 });
  });

  it("auto enhance brightens dark, flat, dull images within ±25", () => {
    const dark = new Uint8ClampedArray(4 * 100);
    for (let i = 0; i < 100; i++) dark.set([40, 42, 45, 255], i * 4);
    const st = statsFromPixels(dark);
    expect(st.mean).toBeLessThan(0.2);
    const a = autoEnhanceAdjust(st);
    expect(a.brightness).toBeGreaterThan(0);
    expect(a.contrast).toBeGreaterThan(0);
    expect(Math.max(...Object.values(a).map(Math.abs))).toBeLessThanOrEqual(25);
    expect(autoEnhanceAdjust(statsFromPixels(new Uint8ClampedArray(0))).brightness).toBe(0); // unreadable → neutral
  });
});

describe("image edit actions: one zundo step each", () => {
  it("filter preset, then an intensity drag, are one step each", () => {
    addImage();
    applyFilterPreset("retro");
    expect(steps()).toBe(1);
    expect(img()).toMatchObject({ filter: "retro", filterIntensity: 100 });
    for (const v of [90, 70, 50]) setFilterIntensity(v);
    expect(steps()).toBe(2);
    expect(img().filterIntensity).toBe(50);
    expect(img().adjust.sepia).toBe(22.5);
    undo();
    expect(img()).toMatchObject({ filter: "retro", filterIntensity: 100 });
    expect(img().adjust.sepia).toBe(45);
  });

  it("hand adjustments clear the preset and its intensity; reset filter is one step", () => {
    addImage();
    applyFilterPreset("pop");
    setAdjust("brightness", 10);
    expect(img()).toMatchObject({ filter: "none", filterIntensity: undefined });
    applyFilterPreset("none");
    expect(img().adjust.brightness).toBe(0);
    expect(steps()).toBe(3);
  });

  it("duotone preset, custom colours and intensity: one step per control, picker drags coalesce", () => {
    addImage();
    applyDuotonePreset("lagoon");
    expect(img().duotone).toMatchObject({ preset: "lagoon", intensity: 100 });
    expect(steps()).toBe(1);
    startCustomDuotone();
    expect(img().duotone?.preset).toBe("custom");
    for (const c of ["#110000", "#880000", "#ff0000"]) setDuotoneColor("highlight", c);
    expect(steps()).toBe(3);
    setDuotoneColor("shadow", "#0000FF");
    setDuotoneColor("shadow", "not-a-colour"); // ignored
    expect(img().duotone).toMatchObject({ highlight: "#ff0000", shadow: "#0000ff", preset: "custom" });
    for (const v of [80, 60]) setDuotoneIntensity(v);
    expect(steps()).toBe(5);
    undo();
    expect(img().duotone?.intensity).toBe(100);
    applyDuotonePreset("none");
    expect(img().duotone).toBeUndefined();
    undo();
    expect(img().duotone?.preset).toBe("custom");
  });

  it("works on the image inside a frame", () => {
    const f = { ...createFrame("circle", 300, 300), image: createImageFill(SRC, 10, 10) };
    useEditor.getState().addElement(f);
    useEditor.getState().select([f.id]);
    useEditor.temporal.getState().clear();
    applyDuotonePreset("ember");
    applyFilterPreset("bw");
    const fr = els()[0] as FrameElement;
    expect(fr.image?.duotone?.preset).toBe("ember");
    expect(fr.image?.filter).toBe("bw");
    expect(steps()).toBe(2);
  });

  it("Copy style carries the filter intensity and duotone", () => {
    const a = { ...createImage(SRC, 10, 10, 0, 0, 100, 100), duotone: presetDuotone("mint", 60), filter: "retro", filterIntensity: 30 };
    const b = createImage(SRC, 10, 10, 0, 0, 100, 100);
    const patch = stylePatch(extractStyle(a), b) as Partial<ImageElement>;
    expect(patch.duotone).toEqual(presetDuotone("mint", 60));
    expect(patch.filterIntensity).toBe(30);
  });
});

describe("image export quality", () => {
  it("offers 1×/2×/3× and snaps other values", () => {
    expect([...EXPORT_SCALES]).toEqual([1, 2, 3]);
    expect(normalizeScale(1.5)).toBe(1);
    expect(normalizeScale(2.6)).toBe(3);
    expect(normalizeScale("2")).toBe(2);
    expect(normalizeScale("x")).toBe(1);
    expect(jpgQuality(60)).toBe(0.6);
    expect(jpgQuality(0)).toBe(0.1);
    expect(jpgQuality(150)).toBe(1);
  });

  it("clamps the scale to the browser canvas limits", () => {
    expect(safeScale(1920, 1080, 3)).toBe(3);
    expect(safeScale(8000, 8000, 3)).toBeLessThan(1);
  });

  it("smaller PNG reduces pixels to at most 256 colours and keeps transparency", async () => {
    const n = 64 * 64;
    const data = new Uint8ClampedArray(n * 4);
    for (let i = 0; i < n; i++) data.set([i % 256, (i * 7) % 256, (i * 13) % 256, i < 64 ? 0 : 255], i * 4);
    const before = new Set(Array.from({ length: n }, (_, i) => data.slice(i * 4, i * 4 + 4).join())).size;
    expect(before).toBeGreaterThan(256);
    const size = await reduceColors(data, 256);
    const after = new Set(Array.from({ length: n }, (_, i) => data.slice(i * 4, i * 4 + 4).join())).size;
    expect(size).toBeLessThanOrEqual(256);
    expect(after).toBeLessThanOrEqual(256);
    expect(data[3]).toBeLessThan(32); // transparent pixel stays (near) transparent
    expect(data[(n - 1) * 4 + 3]).toBeGreaterThan(223);
  });
});
