import { beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rgba, type Rgba } from "@/lib/imageTools/core";
import { InpaintCancelled, inpaintImage } from "@/lib/image/inpaintEngine";
import { computeMagicGrabLayout, cropRgba, grabDilateFor, grabHoleMask, subjectBounds, visibleSourceBox } from "@/lib/image/magicGrab";
import { buildTextRemovalMask, fontSizeFor, mergeOcrBlocks, otsu, planGrabTextLayers, prepareOcrImage, sampleTextStyle } from "@/lib/image/grabText";
import { decontaminateEdges } from "@/lib/image/bgMatting";
import { assertImageOp, runImageOpSync, type ImageOp } from "@/lib/imageTools/ops";
import { createImage } from "@/lib/factory";
import { getActivePage, useEditor } from "@/store/editor";
import { commitGrabText, commitMagicGrabLayers } from "@/components/editor/tools/toolActions";
import type { ImageElement, TextElement } from "@/lib/schema";

const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

const px = (img: Rgba, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
/** Blue vertical gradient with fine horizontal stripes (texture + structure). */
const scene = (w: number, h: number): Rgba => {
  const img = rgba(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const stripe = y % 6 < 3 ? 12 : 0;
      img.data.set([20 + stripe, 60 + Math.round((y / h) * 100) + stripe, 200 + stripe, 255], (y * w + x) * 4);
    }
  return img;
};
const disc = (img: Rgba, cx: number, cy: number, r: number, color: number[]) => {
  const m = new Uint8Array(img.width * img.height);
  for (let y = 0; y < img.height; y++)
    for (let x = 0; x < img.width; x++)
      if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) {
        img.data.set(color, (y * img.width + x) * 4);
        m[y * img.width + x] = 1;
      }
  return m;
};
const redness = (img: Rgba, m: Uint8Array) => {
  let s = 0;
  let n = 0;
  for (let p = 0; p < m.length; p++)
    if (m[p]) {
      s += Math.max(0, img.data[p * 4] - (img.data[p * 4 + 1] + img.data[p * 4 + 2]) / 2);
      n++;
    }
  return s / Math.max(1, n);
};

// ---------------------------------------------------------------- inpainting engine

describe("Batch 29: multi-scale PatchMatch inpainting engine", () => {
  for (const quality of ["fast", "high"] as const) {
    it(`${quality}: removes a red object (redness −85 %+), rebuilds the gradient, outside pixels bit-identical, no NaN`, () => {
      const clean = scene(96, 72);
      const img = scene(96, 72);
      const m = disc(img, 48, 36, 10, [240, 20, 20, 255]);
      const out = inpaintImage(img, m, { quality, dilate: 2 });
      expect(redness(out, m)).toBeLessThan(redness(img, m) * 0.15);
      // Reconstruction: inside the hole, colours stay close to the true background (mean abs error).
      let err = 0;
      let n = 0;
      for (let p = 0; p < m.length; p++)
        if (m[p]) {
          for (let c = 0; c < 3; c++) err += Math.abs(out.data[p * 4 + c] - clean.data[p * 4 + c]);
          n += 3;
        }
      expect(err / n).toBeLessThan(14);
      // Outside the dilated hole: byte for byte.
      const dil = new Uint8Array(m.length);
      for (let y = 0; y < 72; y++) for (let x = 0; x < 96; x++) if ((x - 48) ** 2 + (y - 36) ** 2 <= 13 * 13) dil[y * 96 + x] = 1;
      for (let p = 0; p < m.length; p++) if (!dil[p]) expect(px(out, p % 96, Math.floor(p / 96))).toEqual(px(img, p % 96, Math.floor(p / 96)));
      for (const v of out.data) expect(Number.isFinite(v) && v >= 0 && v <= 255).toBe(true);
    });
  }

  it("is deterministic, an empty mask is an identity, and a large photo runs on a bounded ROI", () => {
    const img = scene(80, 60);
    const m = disc(scene(80, 60), 20, 20, 6, [0, 0, 0, 255]);
    const a = inpaintImage(img, m, { quality: "fast" });
    const b = inpaintImage(img, m, { quality: "fast" });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    expect(Array.from(inpaintImage(img, new Uint8Array(80 * 60)).data)).toEqual(Array.from(img.data));
    const big = scene(900, 700);
    const bm = disc(big, 450, 350, 14, [250, 0, 0, 255]);
    const out = inpaintImage(big, bm, { quality: "fast", maxHolePixels: 4000 });
    expect(redness(out, bm)).toBeLessThan(redness(big, bm) * 0.15);
    expect(px(out, 0, 0)).toEqual(px(big, 0, 0));
  });

  it("cancellation stops with an AbortError (no partial output, nothing thrown elsewhere)", () => {
    const img = scene(64, 64);
    const m = disc(img, 32, 32, 9, [255, 0, 0, 255]);
    let calls = 0;
    expect(() => inpaintImage(img, m, { shouldStop: () => ++calls > 2 })).toThrow(InpaintCancelled);
    try {
      inpaintImage(img, m, { shouldStop: () => true });
    } catch (e) {
      expect((e as Error).name).toBe("AbortError");
    }
  });

  it("the worker op is validated and reports progress up to 100 %", () => {
    const img = scene(160, 120);
    const m = disc(scene(160, 120), 80, 60, 12, [0, 0, 0, 255]);
    const seen: number[] = [];
    runImageOpSync({ op: "inpaintPro", img, mask: m, quality: "fast" }, (f) => seen.push(f));
    expect(seen.at(-1)).toBe(1);
    expect(seen.length).toBeGreaterThan(3);
    for (let i = 1; i < seen.length; i++) expect(seen[i]).toBeGreaterThanOrEqual(seen[i - 1]);
    for (const bad of [{ op: "inpaintPro", img, mask: new Uint8Array(3) }, { op: "inpaintPro", img, mask: m, quality: "ultra" }, { op: "inpaintPro", img, mask: m, dilate: 99 }])
      expect(() => assertImageOp(bad as unknown as ImageOp)).toThrow();
  });
});

// ---------------------------------------------------------------- Magic Grab

describe("Batch 29: two-layer Magic Grab (tight crop, exact canvas mapping, clean hole, ONE undo)", () => {
  const alphaOf = (w: number, h: number, x0: number, y0: number, x1: number, y1: number) => {
    const a = new Float32Array(w * h);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a[y * w + x] = 1;
    return a;
  };

  it("subjectBounds is the tight alpha box + 2 px padding, clipped to the image", () => {
    const a = alphaOf(200, 100, 50, 20, 90, 70);
    expect(subjectBounds(a, 200, 100)).toEqual({ x: 48, y: 18, w: 44, h: 54 });
    expect(subjectBounds(alphaOf(20, 20, 0, 0, 5, 5), 20, 20)).toEqual({ x: 0, y: 0, w: 7, h: 7 });
    expect(subjectBounds(new Float32Array(100), 10, 10)).toBeNull();
  });

  it("layout = (el.x + bx/W·el.w, el.y + by/H·el.h, bw/W·el.w, bh/H·el.h) for a plain element (±1 px)", () => {
    const el = { ...createImage("data:x", 400, 200, 0, 0, 800, 400), x: 100, y: 50, width: 800, height: 400, rotation: 0, fit: "fill" } as ImageElement;
    const L = computeMagicGrabLayout(el, 400, 200, { x: 100, y: 40, w: 80, h: 60 });
    expect(L.x).toBeCloseTo(100 + (100 / 400) * 800, 6);
    expect(L.y).toBeCloseTo(50 + (40 / 200) * 400, 6);
    expect(L.width).toBeCloseTo((80 / 400) * 800, 6);
    expect(L.height).toBeCloseTo((60 / 200) * 400, 6);
  });

  it("rotated element: the subject's centre is the box centre rotated about the element centre (±1 px), same angle", () => {
    const el = { ...createImage("data:x", 400, 200, 0, 0, 800, 400), x: 0, y: 0, width: 800, height: 400, rotation: 90, fit: "fill" } as ImageElement;
    const L = computeMagicGrabLayout(el, 400, 200, { x: 0, y: 0, w: 100, h: 50 });
    // Box centre local (100, 50); element centre (400, 200); +90°: (dx, dy) = (−300, −150) → (150, −300).
    expect(L.x + L.width / 2).toBeCloseTo(400 + 150, 6);
    expect(L.y + L.height / 2).toBeCloseTo(200 - 300, 6);
    expect(L.rotation).toBe(90);
    expect([L.width, L.height]).toEqual([200, 100]);
  });

  it("cover-fit / flipped elements map through the visible source region", () => {
    const el = { ...createImage("data:x", 400, 200, 0, 0, 200, 200), x: 0, y: 0, width: 200, height: 200, rotation: 0, fit: "cover", flipX: true } as ImageElement;
    // Cover: 400×200 scaled ×1 into 200×200 → x from 100..300 visible.
    expect(visibleSourceBox(el, 400, 200)).toEqual({ x: 100, y: 0, w: 200, h: 200 });
    const L = computeMagicGrabLayout(el, 400, 200, { x: 100, y: 0, w: 50, h: 50 });
    // Flipped: source x 100..150 shows at local 150..200.
    expect([L.x, L.y, L.width, L.height]).toEqual([150, 0, 50, 50]);
  });

  it("the background hole covers the subject + a 4–6 px collar (no ghost fringe), and the crop is exact", () => {
    const a = alphaOf(60, 40, 20, 10, 40, 30);
    a[10 * 60 + 19] = 0.03; // faint fringe below 4 %: not the subject, but inside the collar
    const hole = grabHoleMask(a, 60, 40, 4);
    expect(hole[20 * 60 + 30]).toBe(1);
    expect(hole[20 * 60 + 17]).toBe(1);
    expect(hole[20 * 60 + 16]).toBe(1);
    expect(hole[20 * 60 + 15]).toBe(0);
    expect(hole[0]).toBe(0);
    expect([grabDilateFor(600, 400), grabDilateFor(2500, 1500), grabDilateFor(4000, 3000)]).toEqual([4, 5, 6]);
    const img = scene(60, 40);
    const c = cropRgba(img, { x: 20, y: 10, w: 20, h: 20 });
    expect(px(c, 0, 0)).toEqual(px(img, 20, 10));
    expect(px(c, 19, 19)).toEqual(px(img, 39, 29));
  });

  it("subject edges are decontaminated (Batch 28 matting): a white halo on a red subject is pulled to red", () => {
    const w = 40;
    const h = 8;
    const img = rgba(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const al = x < 14 ? 1 : x >= 26 ? 0 : 1 - (x - 13) / 13;
        img.data.set([Math.round(al * 210 + (1 - al) * 255), Math.round(al * 20 + (1 - al) * 255), Math.round(al * 20 + (1 - al) * 255), Math.round(al * 255)], (y * w + x) * 4);
      }
    const out = decontaminateEdges(img, 0.75);
    expect(px(out, 20, 4)[1]).toBeLessThan(px(img, 20, 4)[1] - 40);
  });

  it("commit: background keeps the id, subject 'Grabbed subject' sits right above at the layout, selected; ONE undo restores the single image", () => {
    useEditor.getState().newDocument();
    const el = createImage("data:image/png;base64,ORIG", 400, 300, 100, 80, 400, 300);
    useEditor.getState().addElement({ ...el, rotation: 15 });
    useEditor.temporal.getState().clear();
    const layout = { x: 210, y: 160, width: 120, height: 90, rotation: 15 };
    const id = commitMagicGrabLayers(el.id, el.src, { src: "data:image/jpeg;base64,BG", width: 400, height: 300, mime: "image/jpeg" }, { src: "data:image/png;base64,SUBJ", width: 120, height: 90, mime: "image/png" }, layout);
    expect(id).toBeTruthy();
    const els = getActivePage().elements as ImageElement[];
    const bg = els.find((e) => e.id === el.id)!;
    const subj = els.find((e) => e.id === id)!;
    expect(els.indexOf(subj)).toBe(els.indexOf(bg) + 1);
    expect(subj.name).toBe("Grabbed subject");
    expect([subj.x, subj.y, subj.width, subj.height, subj.rotation]).toEqual([210, 160, 120, 90, 15]);
    expect(subj.fit).toBe("fill");
    expect([bg.x, bg.y, bg.width, bg.height, bg.rotation]).toEqual([el.x, el.y, el.width, el.height, 15]);
    expect(useEditor.getState().selectedIds).toEqual([id]);
    expect(useEditor.temporal.getState().pastStates.length).toBe(1);
    useEditor.temporal.getState().undo();
    expect(getActivePage().elements.map((e) => e.id)).toEqual([el.id]);
    expect((getActivePage().elements[0] as ImageElement).src).toBe("data:image/png;base64,ORIG");
    // Stale source: nothing is committed.
    expect(commitMagicGrabLayers(el.id, "data:other", { src: "a", width: 1, height: 1, mime: "image/png" }, { src: "b", width: 1, height: 1, mime: "image/png" }, layout)).toBeNull();
  });
});

// ---------------------------------------------------------------- Grab Text

describe("Batch 29: Grab Text (merge, style sampling, glyph mask, layers, ONE undo)", () => {
  beforeEach(() => {
    useEditor.getState().newDocument();
    useEditor.temporal.getState().clear();
  });

  /** A banner with block "glyphs" (vertical bars) of a colour on a background. */
  const banner = (bg: number[], ink: number[], stroke = 3) => {
    const img = rgba(200, 80);
    for (let i = 0; i < img.data.length; i += 4) img.data.set(bg, i);
    for (let x = 40; x < 160; x += stroke * 3) for (let y = 30; y < 50; y++) for (let k = 0; k < stroke; k++) img.data.set(ink, (y * 200 + x + k) * 4);
    return img;
  };

  it("mergeOcrBlocks joins fragments on one baseline, drops noise < 35 % / empty, keeps reading order and alignment", () => {
    const lines = mergeOcrBlocks([
      { text: "EVENTS", confidence: 90, bbox: { x0: 120, y0: 10, x1: 200, y1: 30 } },
      { text: "KAHANI", confidence: 88, bbox: { x0: 20, y0: 11, x1: 105, y1: 31 } },
      { text: "~~", confidence: 20, bbox: { x0: 5, y0: 60, x1: 9, y1: 64 } },
      { text: "® |", confidence: 70, bbox: { x0: 5, y0: 70, x1: 9, y1: 74 } },
      { text: "Second line", confidence: 80, bbox: { x0: 20, y0: 40, x1: 150, y1: 60 } },
    ]);
    // Confidence < 35 is dropped; a 70 % symbol line stays (Batch 10 lists it as low confidence, unticked).
    expect(lines.map((l) => l.text)).toEqual(["KAHANI EVENTS", "Second line", "® |"]);
    expect(lines[0].bbox).toEqual({ x0: 20, y0: 10, x1: 200, y1: 31 });
    expect(lines[0].align).toBe("left");
    // A low-confidence fragment on the same baseline is never absorbed into a readable line (Batch 10 safety).
    const kept = mergeOcrBlocks([
      { text: "Grab Text", confidence: 90, bbox: { x0: 400, y0: 330, x1: 560, y1: 360 } },
      { text: "® |", confidence: 41, bbox: { x0: 480, y0: 344, x1: 540, y1: 376 } },
    ]);
    expect(kept.map((l) => l.text)).toEqual(["Grab Text", "® |"]);
    const centred = mergeOcrBlocks([
      { text: "Wide line here", confidence: 90, bbox: { x0: 10, y0: 0, x1: 190, y1: 20 } },
      { text: "Mid", confidence: 90, bbox: { x0: 80, y0: 24, x1: 120, y1: 44 } },
    ]);
    expect(centred.map((l) => l.align)).toEqual(["center", "center"]);
  });

  it("sampleTextStyle: dark #111111 on light, white on dark; bold from stroke thickness; Otsu splits a bimodal histogram", () => {
    const dark = sampleTextStyle(banner([245, 245, 240, 255], [17, 17, 17, 255]), { x0: 40, y0: 30, x1: 160, y1: 50 });
    expect(dark.color).toBe("#111111");
    expect(dark.darkOnLight).toBe(true);
    const light = sampleTextStyle(banner([30, 27, 75, 255], [255, 255, 255, 255]), { x0: 40, y0: 30, x1: 160, y1: 50 });
    expect(light.color).toBe("#ffffff");
    expect(light.darkOnLight).toBe(false);
    expect(light.background).toBe("#1e1b4b");
    expect(sampleTextStyle(banner([255, 255, 255, 255], [0, 0, 0, 255], 4), { x0: 40, y0: 30, x1: 160, y1: 50 }).bold).toBe(true);
    expect(sampleTextStyle(banner([255, 255, 255, 255], [0, 0, 0, 255], 1), { x0: 40, y0: 30, x1: 160, y1: 50 }).bold).toBe(false);
    const t = otsu([...Array(50).fill(20), ...Array(50).fill(230)]);
    expect(t).toBeGreaterThan(20);
    expect(t).toBeLessThan(230);
  });

  it("font size is calibrated to the rendered element: clamp(boxH · page/source · 0.82, 8, 240)", () => {
    expect(fontSizeFor(40, 0.5)).toBeCloseTo(16.4, 6);
    expect(fontSizeFor(2, 1)).toBe(8);
    expect(fontSizeFor(1000, 1)).toBe(240);
  });

  it("buildTextRemovalMask is glyph-aware; inpainting removes the text, outside pixels untouched", () => {
    const img = banner([245, 245, 240, 255], [17, 17, 17, 255]);
    const m = buildTextRemovalMask(img, [{ x0: 40, y0: 30, x1: 160, y1: 50 }], 3);
    expect(m[40 * 200 + 41]).toBe(1); // a glyph pixel
    expect(m[5 * 200 + 5]).toBe(0); // far background
    expect(m[40 * 200 + 175]).toBe(0); // beyond the padded box
    // Dilated 3 px around the strokes (anti-aliased fringe), not a filled rectangle:
    expect(m[40 * 200 + 45]).toBe(1); // background 3 px right of a stroke
    expect(m[27 * 200 + 41]).toBe(1); // 3 px above a stroke
    expect(m[25 * 200 + 41]).toBe(0); // 5 px above: untouched
    const out = inpaintImage(img, m, { quality: "fast", dilate: 0 });
    let dark = 0;
    for (let y = 30; y < 50; y++) for (let x = 40; x < 160; x++) if (out.data[(y * 200 + x) * 4] < 120) dark++;
    expect(dark).toBe(0);
    for (let p = 0; p < m.length; p++) if (!m[p]) expect(out.data[p * 4]).toBe(img.data[p * 4]);
  });

  it("OCR pre-processing stretches contrast and upsamples small images 2× (boxes map back by 1/scale)", () => {
    const img = rgba(100, 50);
    for (let i = 0; i < img.data.length; i += 4) img.data.set([i % 8 ? 120 : 140, i % 8 ? 120 : 140, i % 8 ? 120 : 140, 255], i);
    const r = prepareOcrImage(img);
    expect(r.scale).toBe(2);
    expect([r.img.width, r.img.height]).toEqual([200, 100]);
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < r.img.data.length; i += 4) {
      lo = Math.min(lo, r.img.data[i]);
      hi = Math.max(hi, r.img.data[i]);
    }
    expect(hi - lo).toBeGreaterThan(200);
  });

  it("text layers land on the mapped box (±1 px), carry the sampled colour / weight / alignment and the 'Grabbed text' name; ONE undo", () => {
    const el = { ...createImage("data:image/png;base64,BANNER", 200, 80, 0, 0, 400, 160), x: 50, y: 40, width: 400, height: 160, rotation: 0, fit: "fill" } as ImageElement;
    useEditor.getState().addElement(el);
    useEditor.temporal.getState().clear();
    const img = banner([30, 27, 75, 255], [255, 255, 255, 255], 4);
    const plan = planGrabTextLayers(el, img, [{ text: "KAHANI EVENTS", confidence: 92, bbox: { x0: 40, y0: 30, x1: 160, y1: 50 }, align: "left" }]);
    const t = plan.texts[0] as TextElement;
    expect(t.name).toBe("Grabbed text");
    expect(t.color).toBe("#ffffff");
    expect(t.fontWeight).toBe(700);
    expect(t.align).toBe("left");
    expect(t.fontSize).toBeCloseTo(20 * 2 * 0.82, 1);
    // Box (40..160, 30..50) src → page (50 + 80 .. 50 + 320, 40 + 60 .. 40 + 100); left edge kept for left alignment.
    expect(Math.abs(t.x - 130)).toBeLessThanOrEqual(1);
    expect(Math.abs(t.y + t.height / 2 - 120)).toBeLessThanOrEqual(1);
    expect(commitGrabText(el.id, el.src, { src: "data:image/png;base64,CLEAN", width: 200, height: 80, mime: "image/png" }, plan.texts)).toBe(true);
    const els = getActivePage().elements;
    expect(els.length).toBe(2);
    expect(els[1].type).toBe("text");
    expect(useEditor.temporal.getState().pastStates.length).toBe(1);
    useEditor.temporal.getState().undo();
    expect(getActivePage().elements.length).toBe(1);
    expect((getActivePage().elements[0] as ImageElement).src).toBe("data:image/png;base64,BANNER");
  });
});

describe("Batch 29: code guards", () => {
  it("no eval / new Function in the new engines; the heavy code is lazy", () => {
    for (const f of ["lib/image/inpaintEngine.ts", "lib/image/magicGrab.ts", "lib/image/grabText.ts"]) {
      const src = read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(src, f).not.toMatch(/\beval\s*\(|new\s+Function\s*\(/);
    }
    expect(read("lib/imageInpaint.ts")).toMatch(/op: "inpaintPro"/);
  });
});
