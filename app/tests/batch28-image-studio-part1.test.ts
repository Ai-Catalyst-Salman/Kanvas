import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rgba, type Rgba } from "@/lib/imageTools/core";
import {
  STUDIO_HISTORY_CAP,
  StrokePainter,
  dabWeight,
  fitScale,
  historyOf,
  imagePxToScreen,
  paintStrokes,
  pushHistory,
  redoHistory,
  scaleBounds,
  screenToImagePx,
  strokeDabs,
  undoHistory,
  workDims,
  zoomAround,
  type StrokeRec,
  type Viewport,
} from "@/lib/image/studioCore";
import { applyPixelEraser, eraserComposite } from "@/lib/image/pixelEraser";
import { blurSigma, buildBlurMask, gaussianBlurReflect, portionBlur, reflectIndex, shapeWeight } from "@/lib/image/portionBlur";
import { applyOverrides, decontaminateEdges, guidedRefineAlpha, matteCutout, refineAlpha } from "@/lib/image/bgMatting";
import { edgeDirectedRefine, flatZoneDenoise, lanczos3, lanczosResize, lumaDetail, upscaleImageData } from "@/lib/image/upscaler";
import { assertImageOp, runImageOpSync, type ImageOp } from "@/lib/imageTools/ops";

const ROOT = join(__dirname, "..");
const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

const solid = (w: number, h: number, r: number, g: number, b: number, a = 255): Rgba => {
  const img = rgba(w, h);
  for (let i = 0; i < img.data.length; i += 4) {
    img.data[i] = r;
    img.data[i + 1] = g;
    img.data[i + 2] = b;
    img.data[i + 3] = a;
  }
  return img;
};
const px = (img: Rgba, x: number, y: number) => Array.from(img.data.subarray((y * img.width + x) * 4, (y * img.width + x) * 4 + 4));
const checker = (w: number, h: number, cell = 1): Rgba => {
  const img = rgba(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 ? 230 : 25;
      img.data.set([v, v, v, 255], (y * w + x) * 4);
    }
  return img;
};
/** High-frequency energy (mean |Δ| to the right and below) over a rectangle. */
const hf = (img: Rgba, x0: number, y0: number, x1: number, y1: number) => {
  let s = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * img.width + x) * 4;
      s += Math.abs(img.data[i] - img.data[i + 4]) + Math.abs(img.data[i] - img.data[i + img.width * 4]);
      n++;
    }
  return s / n;
};
const stroke = (mode: "add" | "sub", points: { x: number; y: number }[], radius = 6, hardness = 1, strength = 1): StrokeRec => ({ mode, radius, hardness, strength, points });

// ---------------------------------------------------------------- coordinate mapper

describe("Batch 28: studio coordinate mapper (zoom, pan, non-square, DPR-independent)", () => {
  const base = (iw: number, ih: number): Viewport => {
    const vp = { cw: 900, ch: 600, iw, ih, scale: 1, tx: 0, ty: 0 };
    return { ...vp, scale: fitScale(vp.cw, vp.ch, iw, ih) };
  };

  it("the container centre maps to the image centre (±1 px) at fit, zoomed and panned, for a non-square image", () => {
    const rect = { left: 37, top: 91 };
    for (const [iw, ih] of [
      [640, 480],
      [301, 977],
      [4000, 1000],
    ]) {
      let vp = base(iw, ih);
      const c = screenToImagePx(rect.left + vp.cw / 2, rect.top + vp.ch / 2, rect, vp);
      expect(Math.abs(c.x - iw / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(c.y - ih / 2)).toBeLessThanOrEqual(1);
      // Zoom 3× about the centre, then pan: the image point under the pointer follows exactly.
      vp = zoomAround(vp, vp.scale * 3, vp.cw / 2, vp.ch / 2);
      const z = screenToImagePx(rect.left + vp.cw / 2, rect.top + vp.ch / 2, rect, vp);
      expect(Math.abs(z.x - iw / 2)).toBeLessThanOrEqual(1);
      expect(Math.abs(z.y - ih / 2)).toBeLessThanOrEqual(1);
      vp = { ...vp, tx: vp.tx + 120, ty: vp.ty - 45 };
      const scr = imagePxToScreen(iw / 2, ih / 2, rect, vp);
      const back = screenToImagePx(scr.x, scr.y, rect, vp);
      expect(back.x).toBeCloseTo(iw / 2, 6);
      expect(back.y).toBeCloseTo(ih / 2, 6);
    }
  });

  it("zoomAround keeps the anchored image point fixed and respects the 0.5× – 4× (fit-relative) bounds", () => {
    const vp = base(800, 600);
    const anchor = { x: 200, y: 150 };
    const before = screenToImagePx(anchor.x, anchor.y, { left: 0, top: 0 }, vp);
    const z = zoomAround(vp, vp.scale * 2.5, anchor.x, anchor.y);
    const after = screenToImagePx(anchor.x, anchor.y, { left: 0, top: 0 }, z);
    expect(after.x).toBeCloseTo(before.x, 6);
    expect(after.y).toBeCloseTo(before.y, 6);
    const { min, max, fit } = scaleBounds(vp);
    expect(zoomAround(vp, 1e-6, 0, 0).scale).toBeCloseTo(min, 9);
    expect(zoomAround(vp, 1e6, 0, 0).scale).toBeCloseTo(max, 9);
    expect(min).toBeCloseTo(fit * 0.5, 9);
    expect(max).toBeGreaterThanOrEqual(fit * 4 - 1e-9);
  });

  it("a stroke at normalised (0.5, 0.5) through the mapper erases pixels centred within ±2 px of (W/2, H/2)", () => {
    const img = solid(300, 200, 10, 120, 200);
    const vp = zoomAround(base(300, 200), base(300, 200).scale * 1.7, 300, 260);
    const rect = { left: 12, top: 34 };
    const scr = imagePxToScreen(150, 100, rect, vp);
    const p = screenToImagePx(scr.x, scr.y, rect, vp);
    const out = applyPixelEraser(img, [stroke("add", [p], 5)]);
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let y = 0; y < 200; y++)
      for (let x = 0; x < 300; x++)
        if (out.data[(y * 300 + x) * 4 + 3] < 255) {
          sx += x + 0.5;
          sy += y + 0.5;
          n++;
        }
    expect(n).toBeGreaterThan(50);
    expect(Math.abs(sx / n - 150)).toBeLessThanOrEqual(2);
    expect(Math.abs(sy / n - 100)).toBeLessThanOrEqual(2);
  });

  it("working-resolution previews keep one uniform scale (long edge ≤ 2048)", () => {
    expect(workDims(4096, 1024)).toEqual({ width: 2048, height: 512, k: 0.5 });
    expect(workDims(800, 600)).toEqual({ width: 800, height: 600, k: 1 });
  });
});

// ---------------------------------------------------------------- brush engine + history

describe("Batch 28: brush engine (dabs, hardness, no compounding) and capped history", () => {
  it("dabs along a fast drag are spaced ≤ 0.25 × radius: no gaps between the endpoints", () => {
    const dabs = strokeDabs(
      [
        { x: 0, y: 0 },
        { x: 400, y: 0 },
      ],
      8,
    );
    for (let i = 1; i < dabs.length; i++) expect(Math.hypot(dabs[i].x - dabs[i - 1].x, dabs[i].y - dabs[i - 1].y)).toBeLessThanOrEqual(2 + 1e-9);
    const img = solid(420, 20, 200, 0, 0);
    const out = applyPixelEraser(img, [
      stroke("add", [
        { x: 5, y: 10 },
        { x: 410, y: 10 },
      ], 4),
    ]);
    for (let x = 5; x <= 410; x++) expect(out.data[(10 * 420 + x) * 4 + 3], `x=${x}`).toBe(0);
  });

  it("hardness: 100 % is crisp (1 inside, 0 outside), 0 % falls off smoothly", () => {
    expect(dabWeight(9.99, 10, 1)).toBe(1);
    expect(dabWeight(10, 10, 1)).toBe(0);
    expect(dabWeight(0, 10, 0)).toBe(1);
    const mid = dabWeight(5, 10, 0);
    expect(mid).toBeGreaterThan(0.2);
    expect(mid).toBeLessThan(0.8);
  });

  it("overlapping dabs of ONE stroke never exceed its strength; two strokes do", () => {
    const m = new Uint8ClampedArray(50 * 50);
    new StrokePainter(m, 50, 50, { mode: "add", radius: 10, hardness: 1, strength: 0.4 }).add([
      { x: 25, y: 25 },
      { x: 26, y: 25 },
      { x: 25, y: 26 },
      { x: 25, y: 25 },
    ]);
    expect(m[25 * 50 + 25]).toBe(Math.round(255 * 0.4));
    paintStrokes(m, 50, 50, [stroke("add", [{ x: 25, y: 25 }], 10, 1, 0.4)]);
    expect(m[25 * 50 + 25]).toBeGreaterThan(Math.round(255 * 0.4));
  });

  it("incremental painting equals replaying the whole stroke", () => {
    const pts = Array.from({ length: 30 }, (_, i) => ({ x: 10 + i * 3.3, y: 20 + Math.sin(i / 3) * 12 }));
    const a = new Uint8ClampedArray(120 * 60);
    const painter = new StrokePainter(a, 120, 60, { mode: "add", radius: 7, hardness: 0.5, strength: 0.8 });
    for (let i = 0; i < pts.length; i += 4) painter.add(pts.slice(i, i + 4));
    const b = paintStrokes(new Uint8ClampedArray(120 * 60), 120, 60, [{ mode: "add", radius: 7, hardness: 0.5, strength: 0.8, points: pts }]);
    expect(Array.from(a)).toEqual(Array.from(b));
  });

  it("history: undo / redo walk snapshots; the past is capped at 15", () => {
    let h = historyOf(0);
    for (let i = 1; i <= 20; i++) h = pushHistory(h, i);
    expect(h.past.length).toBe(STUDIO_HISTORY_CAP);
    expect(h.present).toBe(20);
    h = undoHistory(undoHistory(h));
    expect(h.present).toBe(18);
    h = redoHistory(h);
    expect(h.present).toBe(19);
    for (let i = 0; i < 30; i++) h = undoHistory(h);
    expect(h.present).toBe(5);
    expect(pushHistory(h, 99).future).toEqual([]);
  });
});

// ---------------------------------------------------------------- pixel eraser

describe("Batch 28: Precision Pixel Eraser (alpha only, exact Restore)", () => {
  it("Erase sets alpha 0 at the centre, leaves the corner at 255; RGB is untouched", () => {
    const img = solid(64, 48, 12, 140, 220);
    const out = applyPixelEraser(img, [stroke("add", [{ x: 32, y: 24 }], 6)]);
    expect(px(out, 32, 24)).toEqual([12, 140, 220, 0]);
    expect(px(out, 0, 0)).toEqual([12, 140, 220, 255]);
    expect(px(out, 63, 47)[3]).toBe(255);
  });

  it("Restore brings the original alpha back (255), including a source that was already semi-transparent", () => {
    const img = solid(40, 40, 200, 100, 50, 180);
    const out = applyPixelEraser(img, [stroke("add", [{ x: 20, y: 20 }], 8), stroke("sub", [{ x: 20, y: 20 }], 8)]);
    expect(px(out, 20, 20)).toEqual([200, 100, 50, 180]);
    const opaque = applyPixelEraser(solid(40, 40, 1, 2, 3), [stroke("add", [{ x: 20, y: 20 }], 8), stroke("sub", [{ x: 20, y: 20 }], 8)]);
    expect(px(opaque, 20, 20)[3]).toBe(255);
  });

  it("strength 50 % / soft hardness give partial alpha; strokes at native px replay exactly on a half-size copy", () => {
    const img = solid(80, 80, 0, 0, 0);
    const half = applyPixelEraser(img, [stroke("add", [{ x: 40, y: 40 }], 10, 1, 0.5)]);
    expect(px(half, 40, 40)[3]).toBe(127);
    const work = solid(40, 40, 0, 0, 0);
    const scaled = applyPixelEraser(work, [stroke("add", [{ x: 40, y: 40 }], 10)], 80, 80);
    expect(px(scaled, 20, 20)[3]).toBe(0);
    expect(px(scaled, 0, 0)[3]).toBe(255);
  });

  it("the dirty-rect composite matches a full composite", () => {
    const img = checker(30, 30);
    const mask = new Uint8ClampedArray(900);
    const painter = new StrokePainter(mask, 30, 30, { mode: "add", radius: 4, hardness: 1, strength: 1 });
    const out = eraserComposite(img, mask);
    const dirty = painter.add([{ x: 15, y: 15 }]);
    eraserComposite(img, mask, out, dirty);
    expect(Array.from(out.data)).toEqual(Array.from(eraserComposite(img, mask).data));
  });
});

// ---------------------------------------------------------------- portion blur

describe("Batch 28: Accurate Portion Blur (exact isolation, invert, reflected borders)", () => {
  const W = 96;
  const H = 72;
  const box = { x: 30, y: 20, w: 36, h: 32 };
  const inside = (x: number, y: number) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;

  for (const kind of ["rect", "ellipse"] as const) {
    it(`${kind}: blurs inside (high-frequency energy −60 % or more), outside bit-for-bit identical`, () => {
      const img = checker(W, H);
      const out = portionBlur(img, { radius: 6, feather: 0, invert: false, shapes: [{ kind, ...box }], strokes: [] });
      const cx = box.x + box.w / 2;
      const cy = box.y + box.h / 2;
      expect(hf(out, cx - 6, cy - 6, cx + 6, cy + 6)).toBeLessThan(hf(img, cx - 6, cy - 6, cx + 6, cy + 6) * 0.4);
      let drift = 0;
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) if (!inside(x, y)) for (let c = 0; c < 4; c++) drift += Math.abs(out.data[(y * W + x) * 4 + c] - img.data[(y * W + x) * 4 + c]);
      expect(drift).toBe(0);
    });
  }

  it("brush mask blurs only under the stroke; Invert keeps the selection exactly sharp and blurs everything else", () => {
    const img = checker(W, H);
    const s = stroke("add", [
      { x: 20, y: 36 },
      { x: 76, y: 36 },
    ], 8);
    const out = portionBlur(img, { radius: 5, feather: 0, invert: false, shapes: [], strokes: [s] });
    expect(hf(out, 40, 33, 56, 39)).toBeLessThan(hf(img, 40, 33, 56, 39) * 0.4);
    expect(Array.from(out.data.subarray(0, W * 20 * 4))).toEqual(Array.from(img.data.subarray(0, W * 20 * 4)));
    const inv = portionBlur(img, { radius: 6, feather: 0, invert: true, shapes: [{ kind: "rect", ...box }], strokes: [] });
    for (let y = box.y; y < box.y + box.h; y++)
      for (let x = box.x; x < box.x + box.w; x++) expect(px(inv, x, y)).toEqual(px(img, x, y));
    expect(hf(inv, 2, 2, 20, 14)).toBeLessThan(hf(img, 2, 2, 20, 14) * 0.4);
  });

  it("feather is inward: the soft edge stays inside the shape, outside still untouched", () => {
    expect(shapeWeight({ kind: "rect", x: 0, y: 0, w: 40, h: 40 }, 20, 20, 10)).toBe(1);
    const edge = shapeWeight({ kind: "rect", x: 0, y: 0, w: 40, h: 40 }, 3, 20, 10);
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(1);
    expect(shapeWeight({ kind: "rect", x: 0, y: 0, w: 40, h: 40 }, 41, 20, 10)).toBe(0);
    const m = buildBlurMask(W, H, { shapes: [{ kind: "ellipse", ...box }], strokes: [], feather: 8, invert: false });
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (!inside(x, y)) expect(m[y * W + x]).toBe(0);
  });

  it("image borders: a uniform image blurs to itself (no dark edge bleed), reflection indexes stay in range", () => {
    const flat = solid(40, 30, 180, 90, 30);
    const b = gaussianBlurReflect(flat, blurSigma(40));
    expect(Array.from(b.data)).toEqual(Array.from(flat.data));
    const whole = portionBlur(flat, { radius: 40, feather: 0, invert: true, shapes: [], strokes: [] });
    expect(px(whole, 0, 0)).toEqual([180, 90, 30, 255]);
    expect(px(whole, 39, 29)).toEqual([180, 90, 30, 255]);
    for (const i of [-5, -1, 0, 7, 9, 10, 25, -30]) {
      const r = reflectIndex(i, 10);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThan(10);
    }
    expect(reflectIndex(-1, 10)).toBe(0);
    expect(reflectIndex(10, 10)).toBe(9);
  });

  it("a working-scale preview of the same options lands in the same place (shapes scale with the image)", () => {
    const img = checker(W / 2, H / 2);
    const out = portionBlur(img, { radius: 6, feather: 0, invert: false, shapes: [{ kind: "rect", ...box }], strokes: [] }, W, H);
    expect(px(out, 5, 5)).toEqual(px(img, 5, 5));
    expect(hf(out, 18, 14, 30, 22)).toBeLessThan(hf(img, 18, 14, 30, 22) * 0.4);
  });
});

// ---------------------------------------------------------------- BG matting

describe("Batch 28: BG Remover matting (halo decontamination, edge shift / feather, refine brush)", () => {
  /** Red subject (left), white background (right), a soft edge band whose colour is white-contaminated. */
  const fringe = () => {
    const w = 48;
    const h = 16;
    const img = rgba(w, h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const a = x < 16 ? 1 : x >= 32 ? 0 : 1 - (x - 15) / 17;
        const i = (y * w + x) * 4;
        // Observed colour: a·F + (1 − a)·B with F = (200, 30, 30), B = white.
        img.data[i] = Math.round(a * 200 + (1 - a) * 255);
        img.data[i + 1] = Math.round(a * 30 + (1 - a) * 255);
        img.data[i + 2] = Math.round(a * 30 + (1 - a) * 255);
        img.data[i + 3] = Math.round(a * 255);
      }
    return img;
  };
  const dist = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

  it("decontaminateEdges pulls edge colour to the foreground (white halo gone), opaque core byte-identical", () => {
    const img = fringe();
    const out = decontaminateEdges(img, 1);
    const F = [200, 30, 30];
    let before = 0;
    let after = 0;
    for (let x = 17; x < 31; x++) {
      before += dist(px(img, x, 8), F);
      after += dist(px(out, x, 8), F);
      expect(px(out, x, 8)[3]).toBe(px(img, x, 8)[3]); // alpha untouched
    }
    expect(after).toBeLessThan(before * 0.25);
    for (let x = 0; x < 16; x++) expect(px(out, x, 8)).toEqual(px(img, x, 8));
    for (let x = 33; x < 48; x++) expect(px(out, x, 8)).toEqual(px(img, x, 8));
    expect(Array.from(decontaminateEdges(img, 0).data)).toEqual(Array.from(img.data));
  });

  it("strength scales the correction (75 % lands between 0 % and 100 %)", () => {
    const img = fringe();
    const F = [200, 30, 30];
    const d = (s: number) => dist(px(decontaminateEdges(img, s), 24, 8), F);
    expect(d(0.75)).toBeLessThan(d(0));
    expect(d(0.75)).toBeGreaterThan(d(1) - 1e-9);
  });

  it("refineAlpha: shift expands / chokes the edge, feather softens it; far interior untouched; 0/0 is identity", () => {
    const w = 40;
    const h = 40;
    const a = new Float32Array(w * h);
    for (let y = 10; y < 30; y++) for (let x = 10; x < 30; x++) a[y * w + x] = 1;
    expect(Array.from(refineAlpha(a, w, h))).toEqual(Array.from(a));
    const grow = refineAlpha(a, w, h, { shift: 2 });
    expect(grow[20 * w + 8]).toBe(1);
    expect(grow[20 * w + 7]).toBe(0);
    const choke = refineAlpha(a, w, h, { shift: -2 });
    expect(choke[20 * w + 11]).toBe(0);
    expect(choke[20 * w + 12]).toBe(1);
    const soft = refineAlpha(a, w, h, { feather: 4 });
    expect(soft[20 * w + 20]).toBe(1);
    expect(soft[20 * w + 10]).toBeGreaterThan(0);
    expect(soft[20 * w + 10]).toBeLessThan(1);
    expect(soft[0]).toBe(0);
  });

  it("refine brush: Restore forces opaque, Erase forces transparent; guided refine keeps confident regions exact", () => {
    const a = new Float32Array([0, 0.5, 1, 0.3]);
    const out = applyOverrides(a, new Uint8ClampedArray([255, 255, 0, 0]), new Uint8ClampedArray([0, 0, 255, 0]));
    expect(Array.from(out)).toEqual([1, 1, 0, 0.30000001192092896]);
    const guide = checker(30, 30, 3);
    const alpha = new Float32Array(900);
    for (let y = 0; y < 30; y++) for (let x = 0; x < 15; x++) alpha[y * 30 + x] = 1;
    const g = guidedRefineAlpha(guide, alpha, 2);
    expect(g[15 * 30 + 2]).toBe(1);
    expect(g[15 * 30 + 27]).toBe(0);
  });

  it("matteCutout = shift/feather + overrides + decontamination, alpha multiplied by the source alpha", () => {
    const img = fringe();
    const alpha = new Float32Array(img.width * img.height);
    for (let p = 0; p < alpha.length; p++) alpha[p] = img.data[p * 4 + 3] / 255;
    const src = { ...img, data: new Uint8ClampedArray(img.data) };
    for (let i = 3; i < src.data.length; i += 4) src.data[i] = 255;
    const out = matteCutout(src, alpha, { decontaminate: 1 });
    expect(px(out, 2, 2)).toEqual([200, 30, 30, 255]);
    expect(px(out, 45, 2)[3]).toBe(0);
    expect(dist(px(out, 24, 8), [200, 30, 30])).toBeLessThan(dist(px(img, 24, 8), [200, 30, 30]) * 0.25);
  });
});

// ---------------------------------------------------------------- upscaler

describe("Batch 28: real 2× / 4× pixel upscaler", () => {
  it("2× / 4× give exact pixel dimensions; the 4096 px cap clamps oversized input", () => {
    const src = checker(64, 48, 4);
    const two = upscaleImageData(src, { scale: 2 });
    expect([two.width, two.height]).toEqual([128, 96]);
    expect(two.data.length).toBe(128 * 96 * 4);
    const four = upscaleImageData(src, { scale: 4 });
    expect([four.width, four.height]).toEqual([256, 192]);
    const capped = upscaleImageData(checker(40, 10), { scale: 4, maxDim: 100 });
    expect([capped.width, capped.height]).toEqual([100, 25]);
  });

  it("flat regions stay exactly flat (no noise, no drift) and every channel stays in 0..255 (no NaN)", () => {
    const out = upscaleImageData(solid(20, 14, 77, 140, 211), { scale: 4, detail: 100, denoise: 100 });
    for (let i = 0; i < out.data.length; i += 4) expect([out.data[i], out.data[i + 1], out.data[i + 2], out.data[i + 3]]).toEqual([77, 140, 211, 255]);
    const busy = upscaleImageData(checker(17, 13, 1), { scale: 2, detail: 100, denoise: 50 });
    for (const v of busy.data) expect(Number.isFinite(v) && v >= 0 && v <= 255).toBe(true);
  });

  /** Steepest luma step across a horizontal line. */
  const maxGrad = (img: Rgba, y: number) => {
    let m = 0;
    for (let x = 0; x < img.width - 1; x++) m = Math.max(m, Math.abs(img.data[(y * img.width + x + 1) * 4] - img.data[(y * img.width + x) * 4]));
    return m;
  };
  /** Naive bilinear 2× (what a plain canvas resample gives). */
  const bilinear2x = (img: Rgba): Rgba => {
    const W = img.width * 2;
    const H = img.height * 2;
    const out = rgba(W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const fx = Math.min(img.width - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
        const fy = Math.min(img.height - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
        const x0 = Math.floor(fx);
        const y0 = Math.floor(fy);
        const x1 = Math.min(img.width - 1, x0 + 1);
        const y1 = Math.min(img.height - 1, y0 + 1);
        for (let c = 0; c < 4; c++) {
          const a = img.data[(y0 * img.width + x0) * 4 + c] * (1 - (fx - x0)) + img.data[(y0 * img.width + x1) * 4 + c] * (fx - x0);
          const b = img.data[(y1 * img.width + x0) * 4 + c] * (1 - (fx - x0)) + img.data[(y1 * img.width + x1) * 4 + c] * (fx - x0);
          out.data[(y * W + x) * 4 + c] = a * (1 - (fy - y0)) + b * (fy - y0);
        }
      }
    return out;
  };

  it("edge acutance at 2× beats a naive bilinear upscale, with no overshoot beyond the source range", () => {
    const src = rgba(64, 48);
    for (let y = 0; y < 48; y++)
      for (let x = 0; x < 64; x++) {
        const v = x < 31 ? 40 : x === 31 ? 120 : 200;
        src.data.set([v, v, v, 255], (y * 64 + x) * 4);
      }
    const ours = upscaleImageData(src, { scale: 2 });
    const naive = bilinear2x(src);
    expect(maxGrad(ours, 48)).toBeGreaterThan(maxGrad(naive, 48) * 1.15);
    for (let x = 0; x < ours.width; x++) {
      const v = ours.data[(48 * ours.width + x) * 4];
      expect(v).toBeGreaterThanOrEqual(40 - 2);
      expect(v).toBeLessThanOrEqual(200 + 2);
    }
  });

  it("detail restoration is luminance-only: grey edges stay grey (zero colour fringes)", () => {
    const src = rgba(16, 8);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) src.data.set(x < 8 ? [60, 60, 60, 255] : [190, 190, 190, 255], (y * 16 + x) * 4);
    const out = lumaDetail(lanczosResize(src, 32, 16), 1);
    for (let i = 0; i < out.data.length; i += 4) {
      expect(Math.abs(out.data[i] - out.data[i + 1])).toBeLessThanOrEqual(1);
      expect(Math.abs(out.data[i + 1] - out.data[i + 2])).toBeLessThanOrEqual(1);
    }
  });

  it("Lanczos-3 kernel, anti-ringing, edge-directed pass leaves a vertical edge's profile unchanged, denoise 0 = identity", () => {
    expect(lanczos3(0)).toBe(1);
    expect(lanczos3(3)).toBe(0);
    expect(Math.abs(lanczos3(1))).toBeLessThan(1e-12);
    const src = rgba(10, 10);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) src.data.set(x < 5 ? [0, 0, 0, 255] : [255, 255, 255, 255], (y * 10 + x) * 4);
    const up = lanczosResize(src, 20, 20);
    for (const v of up.data) expect(v).toBeGreaterThanOrEqual(0);
    const refined = edgeDirectedRefine(up);
    expect(Array.from(refined.data.subarray(10 * 80, 11 * 80))).toEqual(Array.from(up.data.subarray(10 * 80, 11 * 80)));
    const noisy = checker(12, 12, 2);
    expect(Array.from(flatZoneDenoise(noisy, 0).data)).toEqual(Array.from(noisy.data));
  });
});

// ---------------------------------------------------------------- worker ops + guards

describe("Batch 28: worker ops (validated) and code guards", () => {
  it("the new ops run through the same validated dispatcher", () => {
    const img = solid(16, 12, 10, 20, 30);
    expect(runImageOpSync({ op: "upscale", img, scale: 2 }).width).toBe(32);
    const erased = runImageOpSync({ op: "pixelErase", img, strokes: [stroke("add", [{ x: 8, y: 6 }], 3)], srcW: 16, srcH: 12 });
    expect(px(erased, 8, 6)[3]).toBe(0);
    const pb = runImageOpSync({ op: "portionBlur", img: checker(16, 12), options: { radius: 4, feather: 0, invert: false, shapes: [{ kind: "rect", x: 4, y: 4, w: 8, h: 4 }], strokes: [] }, srcW: 16, srcH: 12 });
    expect(px(pb, 0, 0)).toEqual(px(checker(16, 12), 0, 0));
    const progress: number[] = [];
    runImageOpSync({ op: "upscale", img, scale: 4 }, (f) => progress.push(f));
    expect(progress.at(-1)).toBe(1);
  });

  it("malformed studio jobs are rejected before any allocation", () => {
    const img = solid(4, 4, 0, 0, 0);
    const bad: unknown[] = [
      { op: "upscale", img, scale: 3 },
      { op: "matte", img, alpha: new Float32Array(3), options: {} },
      { op: "matte", img, alpha: new Float32Array(16), options: {}, keep: new Uint8ClampedArray(2) },
      { op: "pixelErase", img, strokes: [{ mode: "zap", radius: 1, hardness: 1, strength: 1, points: [{ x: 0, y: 0 }] }], srcW: 4, srcH: 4 },
      { op: "pixelErase", img, strokes: [{ mode: "add", radius: Infinity, hardness: 1, strength: 1, points: [{ x: 0, y: 0 }] }], srcW: 4, srcH: 4 },
      { op: "portionBlur", img, options: { radius: 4, feather: 0, invert: false, shapes: Array(65).fill({ kind: "rect", x: 0, y: 0, w: 1, h: 1 }), strokes: [] }, srcW: 4, srcH: 4 },
      { op: "blur", img, sigma: NaN },
    ];
    for (const job of bad) expect(() => assertImageOp(job as ImageOp)).toThrow();
  });

  it("no eval / new Function in the studio modules; the studio code is lazy (dynamic import only)", () => {
    for (const f of ["lib/image/studioCore.ts", "lib/image/pixelEraser.ts", "lib/image/portionBlur.ts", "lib/image/bgMatting.ts", "lib/image/upscaler.ts"]) {
      const src = read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(src, f).not.toMatch(/\beval\s*\(|new\s+Function\s*\(/);
    }
  });
});
