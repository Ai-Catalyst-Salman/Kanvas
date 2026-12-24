import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  autoFocus,
  faceRetouch,
  focusWeights,
  inpaint,
  inpaintFull,
  compositeMasked,
  maskCoverage,
  planUpscale,
  rgba,
  sharpenDenoise,
  MAX_UPSCALE_EDGE,
  type Rgba,
} from "@/lib/imageTools/core";
import {
  boxesToMask,
  localToSource,
  pageDeltaToLocal,
  planGrabText,
  replaceInList,
  sampleTextColor,
  sanitizeOcrText,
  sourceToLocal,
  splitLayers,
  strokesToMask,
  subjectMaskProblem,
} from "@/lib/imageTools/geometry";
import { runImageOp, setImageOpsSync, liveWorkers } from "@/lib/imageTools/runner";
import { runInpaint } from "@/lib/imageInpaint";
import { MASK_CACHE_SIZE, cachedMask, clearMaskCache, maskCacheSize, putMask, sourceKey } from "@/lib/imageMaskCache";
import { mockOcr, recognizeLines, setOcrImpl, OcrUnavailableError } from "@/lib/ocr";
import { createImage } from "@/lib/factory";
import { getActivePage, useEditor } from "@/store/editor";
import { useImageTools, isRasterView } from "@/store/imageTools";
import type { ImageElement, TextElement } from "@/lib/schema";
import { commitGrabText, commitImagePixels, commitMagicGrab } from "@/components/editor/tools/toolActions";

/** Batch 9 (B9-TOOLS-T1): on-device Tier-1 image tools. */

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

/** A deterministic test image: a horizontal gradient with a little texture. */
function gradient(w: number, h: number): Rgba {
  const img = rgba(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      img.data[i] = Math.round((x / (w - 1)) * 200) + ((x * 7 + y * 3) % 9);
      img.data[i + 1] = Math.round((y / (h - 1)) * 180) + ((x * 5 + y) % 7);
      img.data[i + 2] = 90 + ((x + y) % 5);
      img.data[i + 3] = 255;
    }
  return img;
}
const solid = (w: number, h: number, c: [number, number, number, number]) => {
  const img = rgba(w, h);
  for (let i = 0; i < w * h; i++) img.data.set(c, i * 4);
  return img;
};
const same = (a: Rgba, b: Rgba) => a.width === b.width && a.height === b.height && a.data.every((v, i) => v === b.data[i]);
const changedOutside = (a: Rgba, b: Rgba, mask: Uint8Array) => {
  let n = 0;
  for (let p = 0; p < mask.length; p++) if (!mask[p]) for (let c = 0; c < 4; c++) if (a.data[p * 4 + c] !== b.data[p * 4 + c]) n++;
  return n;
};

describe("Inpainting (Magic Eraser / patching)", () => {
  it("an empty mask is an exact identity", () => {
    const img = gradient(40, 30);
    expect(same(inpaint(img, new Uint8Array(40 * 30)), img)).toBe(true);
    expect(same(inpaintFull(img, new Uint8Array(40 * 30)), img)).toBe(true);
  });

  it("fills a hole from its surroundings and never touches unmasked pixels", () => {
    const img = gradient(60, 40);
    const mask = new Uint8Array(60 * 40);
    for (let y = 15; y < 25; y++) for (let x = 25; x < 35; x++) mask[y * 60 + x] = 1;
    // Paint a red blob into the hole: it must be gone afterwards.
    for (let p = 0; p < mask.length; p++) if (mask[p]) img.data.set([255, 0, 0, 255], p * 4);
    const out = inpaint(img, mask, { radius: 5 });
    expect(changedOutside(img, out, mask)).toBe(0);
    let maxRed = 0;
    for (let p = 0; p < mask.length; p++) if (mask[p]) maxRed = Math.max(maxRed, out.data[p * 4] - out.data[p * 4 + 1]);
    // Surroundings have R - G within about +-120 around the hole; the red blob was 255.
    expect(maxRed).toBeLessThan(160);
    // A smooth gradient is continued smoothly: the hole centre lands near the true gradient value.
    const c = (20 * 60 + 30) * 4;
    expect(Math.abs(out.data[c] - Math.round((30 / 59) * 200))).toBeLessThan(25);
  });

  it("inpaintFull works at a bounded working size and composites only masked pixels back", () => {
    const img = gradient(300, 200);
    const mask = new Uint8Array(300 * 200);
    for (let y = 80; y < 120; y++) for (let x = 140; x < 170; x++) mask[y * 300 + x] = 1;
    const out = inpaintFull(img, mask, { maxWork: 128, dilate: 0 });
    expect(out.width).toBe(300);
    expect(out.height).toBe(200);
    expect(changedOutside(img, out, mask)).toBe(0);
  });

  it("compositeMasked writes nothing for an empty mask", () => {
    const a = gradient(20, 20);
    const patch = solid(10, 10, [0, 0, 0, 255]);
    expect(same(compositeMasked(a, patch, new Uint8Array(400)), a)).toBe(true);
  });

  it("runInpaint (sync fallback) rejects a mask of the wrong size and honours an aborted signal", async () => {
    setImageOpsSync(true);
    const img = gradient(10, 10);
    await expect(runInpaint(img, new Uint8Array(5))).rejects.toThrow();
    const c = new AbortController();
    c.abort();
    await expect(runInpaint(img, new Uint8Array(100), { signal: c.signal })).rejects.toMatchObject({ name: "AbortError" });
    const ok = await runInpaint(img, new Uint8Array(100));
    expect(same(ok, img)).toBe(true);
  });
});

describe("Worker runner", () => {
  afterEach(() => setImageOpsSync(false));

  it("falls back to synchronous execution when Worker is unavailable (jsdom) and leaves no live workers", async () => {
    setImageOpsSync(false);
    const hadWorker = "Worker" in globalThis;
    const img = gradient(16, 16);
    const out = await runImageOp({ op: "sharpen", img, sharpness: 0, denoise: 0 });
    expect(same(out, img)).toBe(true);
    expect(liveWorkers.size).toBe(0);
    expect(hadWorker).toBe(false);
  });

  it("spawns ONE module worker per job, transfers results, and terminates it on abort", async () => {
    const terminated: number[] = [];
    let created = 0;
    class FakeWorker {
      id = ++created;
      onmessage: ((e: MessageEvent) => void) | null = null;
      onerror: ((e: unknown) => void) | null = null;
      constructor(public url: URL, public opts: WorkerOptions) {}
      postMessage() {
        /* never answers: the job is aborted below */
      }
      terminate() {
        terminated.push(this.id);
      }
    }
    vi.stubGlobal("Worker", FakeWorker);
    try {
      const c = new AbortController();
      const p = runImageOp({ op: "sharpen", img: gradient(8, 8), sharpness: 10, denoise: 0 }, c.signal);
      expect(liveWorkers.size).toBe(1);
      c.abort();
      await expect(p).rejects.toMatchObject({ name: "AbortError" });
      expect(terminated).toEqual([1]);
      expect(liveWorkers.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
    // The worker is a bundled module worker URL, never a blob / eval'd string.
    const runner = read("lib/imageTools/runner.ts");
    expect(runner).toMatch(/new Worker\(new URL\("\.\.\/workers\/inpaint\.worker\.ts", import\.meta\.url\), \{ type: "module" \}\)/);
  });
});

describe("Upscale", () => {
  it("plans 2x / 4x with progressive <= 2x steps", () => {
    const p2 = planUpscale(800, 600, 2);
    expect([p2.width, p2.height, p2.capped]).toEqual([1600, 1200, false]);
    const p4 = planUpscale(800, 600, 4);
    expect([p4.width, p4.height]).toEqual([3200, 2400]);
    expect(p4.steps.length).toBe(2);
    for (const s of p4.steps) expect(s.width).toBeGreaterThan(0);
  });

  it("caps the long edge at 4096 px (warning flag) and keeps the aspect ratio", () => {
    const p = planUpscale(1500, 1000, 4);
    expect(MAX_UPSCALE_EDGE).toBe(4096);
    expect(p.capped).toBe(true);
    expect(p.width).toBe(4096);
    expect(Math.abs(p.height / p.width - 1000 / 1500)).toBeLessThan(0.002);
    const atCap = planUpscale(4096, 2000, 2);
    expect(atCap.factor).toBeLessThanOrEqual(1.001);
  });

  it("sharpness 0 / denoise 0 is an identity, and sharpening raises local contrast", () => {
    const img = gradient(32, 32);
    expect(same(sharpenDenoise(img, 0, 0), img)).toBe(true);
    const edge = solid(20, 20, [60, 60, 60, 255]);
    for (let y = 0; y < 20; y++) for (let x = 10; x < 20; x++) edge.data.set([180, 180, 180, 255], (y * 20 + x) * 4);
    const s = sharpenDenoise(edge, 100, 0);
    expect(s.data[(10 * 20 + 10) * 4]).toBeGreaterThanOrEqual(180);
    expect(s.data[(10 * 20 + 9) * 4]).toBeLessThanOrEqual(60);
  });

  it("commits pixels without changing the element's frame (x, y, width, height)", () => {
    useEditor.getState().newDocument();
    const el = createImage("data:image/png;base64,AAAA", 400, 300, 500, 400, 800, 600);
    useEditor.getState().addElement(el);
    useEditor.temporal.getState().clear();
    const before = { x: el.x, y: el.y, width: el.width, height: el.height, rotation: el.rotation, crop: el.crop, fit: el.fit };
    expect(commitImagePixels(el.id, el.src, { src: "data:image/png;base64,BBBB", width: 1600, height: 1200, mime: "image/png" })).toBe(true);
    const after = getActivePage().elements.find((e) => e.id === el.id) as ImageElement;
    expect({ x: after.x, y: after.y, width: after.width, height: after.height, rotation: after.rotation, crop: after.crop, fit: after.fit }).toEqual(before);
    expect([after.naturalWidth, after.naturalHeight, after.src]).toEqual([1600, 1200, "data:image/png;base64,BBBB"]);
    expect(useEditor.temporal.getState().pastStates.length).toBe(1);
    // A stale result (source changed meanwhile) is never applied.
    expect(commitImagePixels(el.id, "data:image/png;base64,AAAA", { src: "data:x", width: 1, height: 1, mime: "image/png" })).toBe(false);
    expect(useEditor.temporal.getState().pastStates.length).toBe(1);
  });
});

describe("Auto Focus", () => {
  const off = { mode: "subject" as const, blur: 0, feather: 0, dim: 0, desaturate: 0 };

  it("all-zero options are an exact identity", () => {
    const img = gradient(30, 20);
    expect(same(autoFocus(img, null, off), img)).toBe(true);
  });

  it("subject mode keeps masked pixels sharp and blurs the rest; Swap Focus inverts it", () => {
    const img = solid(40, 40, [0, 0, 0, 255]);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 40; x += 2) img.data.set([255, 255, 255, 255], (y * 40 + x) * 4); // stripes
    const subject = new Float32Array(40 * 40);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 20; x++) subject[y * 40 + x] = 1;
    const out = autoFocus(img, subject, { ...off, blur: 30 });
    // Left (subject) stays identical; right gets averaged towards grey.
    expect(out.data[(20 * 40 + 4) * 4]).toBe(255);
    const rx = (20 * 40 + 34) * 4;
    expect(out.data[rx]).toBeGreaterThan(40);
    expect(out.data[rx]).toBeLessThan(215);
    const swapped = autoFocus(img, subject, { ...off, blur: 30, swap: true });
    expect(swapped.data[(20 * 40 + 34) * 4]).toBe(img.data[(20 * 40 + 34) * 4]);
  });

  it("manual radial / tilt-shift (fallback when no mask) keep the focus point sharp", () => {
    const w = focusWeights(100, 100, { mode: "radial", blur: 10, feather: 0, focusX: 0.2, focusY: 0.2, size: 0.1 }, null);
    expect(w[20 * 100 + 20]).toBe(1);
    expect(w[90 * 100 + 90]).toBe(0);
    const t = focusWeights(100, 100, { mode: "tilt", blur: 10, feather: 0, focusY: 0.5, size: 0.1 }, null);
    expect(t[50 * 100 + 5]).toBe(1);
    expect(t[2 * 100 + 50]).toBe(0);
  });

  it("dim / desaturate only touch the background", () => {
    const img = solid(10, 10, [200, 50, 50, 255]);
    const subject = new Float32Array(100);
    subject.fill(1, 0, 50);
    const out = autoFocus(img, subject, { ...off, dim: 100, desaturate: 100 });
    expect(Array.from(out.data.slice(0, 4))).toEqual([200, 50, 50, 255]);
    const bg = out.data.slice(90 * 4, 90 * 4 + 3);
    expect(Math.max(...bg) - Math.min(...bg)).toBeLessThan(3);
    expect(bg[0]).toBeLessThan(100);
  });
});

describe("Face Retouch", () => {
  const zero = { smoothness: 0, warmth: 0, brightness: 0, clarity: 0 };
  const skin = () => {
    const img = solid(32, 32, [224, 172, 140, 255]);
    for (let i = 0; i < 32 * 32; i++) if ((i * 2654435761) % 5 === 0) img.data.set([200, 150, 120, 255], i * 4); // blotches
    return img;
  };
  const variance = (img: Rgba) => {
    let s = 0;
    let s2 = 0;
    const n = img.width * img.height;
    for (let p = 0; p < n; p++) {
      s += img.data[p * 4];
      s2 += img.data[p * 4] ** 2;
    }
    return s2 / n - (s / n) ** 2;
  };

  it("all sliders at 0 give an identical image", () => {
    const img = skin();
    expect(same(faceRetouch(img, zero), img)).toBe(true);
  });

  it("smoothness reduces skin blotchiness while a strong edge survives", () => {
    const img = skin();
    const out = faceRetouch(img, { ...zero, smoothness: 100 });
    expect(variance(out)).toBeLessThan(variance(img) * 0.6);
    const edge = solid(30, 30, [224, 172, 140, 255]);
    for (let y = 0; y < 30; y++) for (let x = 15; x < 30; x++) edge.data.set([20, 20, 20, 255], (y * 30 + x) * 4);
    const e = faceRetouch(edge, { ...zero, smoothness: 100 });
    expect(e.data[(15 * 30 + 25) * 4]).toBeLessThan(60);
    expect(e.data[(15 * 30 + 4) * 4]).toBeGreaterThan(190);
  });

  it("warmth and brightness move colours in the right direction", () => {
    const img = solid(8, 8, [150, 150, 150, 255]);
    const warm = faceRetouch(img, { ...zero, warmth: 100 });
    expect(warm.data[0]).toBeGreaterThan(warm.data[2]);
    const bright = faceRetouch(img, { ...zero, brightness: 100 });
    expect(bright.data[1]).toBeGreaterThan(150);
  });
});

describe("Magic Eraser geometry", () => {
  const el = { x: 100, y: 50, width: 400, height: 300, rotation: 0, crop: undefined, fit: "fill", flipX: false, flipY: false } as unknown as ImageElement;

  it("maps element-local points to source pixels and back (with flips)", () => {
    expect(localToSource(el, 800, 600, 200, 150)).toEqual({ x: 400, y: 300 });
    const f = { ...el, flipX: true } as ImageElement;
    const s = localToSource(f, 800, 600, 100, 30);
    expect(s).toEqual({ x: 600, y: 60 });
    expect(sourceToLocal(f, 800, 600, s.x, s.y)).toEqual({ x: 100, y: 30 });
  });

  it("un-rotates screen deltas so the brush stays aligned on rotated images", () => {
    const r = { ...el, rotation: 90 } as ImageElement;
    // 90 deg: a screen move to the right of the centre is "up" in element space... i.e. local -y.
    const p = pageDeltaToLocal(r, 50, 0);
    expect(p.x).toBeCloseTo(200);
    expect(p.y).toBeCloseTo(100);
  });

  it("rasterizes erase / restore strokes in order at source resolution", () => {
    const m = strokesToMask(el, 800, 600, [{ mode: "erase", size: 40, points: [{ x: 100, y: 100 }, { x: 300, y: 100 }] }]);
    expect(m[200 * 800 + 400]).toBe(1);
    expect(m[500 * 800 + 400]).toBe(0);
    const r = strokesToMask(el, 800, 600, [
      { mode: "erase", size: 40, points: [{ x: 100, y: 100 }, { x: 300, y: 100 }] },
      { mode: "restore", size: 40, points: [{ x: 200, y: 100 }] },
    ]);
    expect(r[200 * 800 + 400]).toBe(0);
    expect(r[200 * 800 + 220]).toBe(1);
  });

  it("the toolbar Eraser opens the brush view; store keeps strokes outside undo history", () => {
    const t = useImageTools.getState();
    t.setView("eraser", "img1");
    t.setBrush(500);
    expect(useImageTools.getState().brushPx).toBe(120);
    t.setBrush(1);
    expect(useImageTools.getState().brushPx).toBe(5);
    t.addStroke({ mode: "erase", size: 10, points: [{ x: 1, y: 1 }] });
    t.extendStroke({ x: 2, y: 2 });
    expect(useImageTools.getState().strokes[0].points.length).toBe(2);
    t.undoStroke();
    expect(useImageTools.getState().strokes).toEqual([]);
    expect(isRasterView("eraser")).toBe(true);
    expect(isRasterView("adjust")).toBe(false);
    t.reset();
    expect(useImageTools.getState().view).toBe("root");
    const toolbar = read("components/editor/ImageToolbar.tsx");
    expect(toolbar).toMatch(/setView\("eraser", el\.id\)/);
  });
});

describe("Mask cache (BG Remover wrapper)", () => {
  beforeEach(() => clearMaskCache());

  it("is an LRU of 6 masks keyed by a content hash", () => {
    const m = { alpha: new Float32Array(4), width: 2, height: 2 };
    for (let i = 0; i < 8; i++) putMask(`data:image/png;base64,${"A".repeat(100)}${i}`, m);
    expect(MASK_CACHE_SIZE).toBe(6);
    expect(maskCacheSize()).toBe(6);
    expect(cachedMask(`data:image/png;base64,${"A".repeat(100)}0`)).toBeNull();
    expect(cachedMask(`data:image/png;base64,${"A".repeat(100)}7`)).toBe(m);
    // Same length, different tail: different keys.
    expect(sourceKey("data:xxxxA")).not.toBe(sourceKey("data:xxxxB"));
  });

  it("only invokes BG Remover's exported API (no copied internals)", () => {
    const src = read("lib/imageMaskCache.ts");
    expect(src).toMatch(/await import\("\.\/bgRemover"\)/);
    expect(src).toMatch(/removeImageBackground\(/);
    expect(src).not.toMatch(/@imgly/);
  });
});

describe("Magic Grab", () => {
  beforeEach(() => {
    useEditor.getState().newDocument();
    useEditor.temporal.getState().clear();
  });

  it("rejects masks covering under 1 % or over 99 %", () => {
    expect(subjectMaskProblem(new Float32Array(1000))).toMatch(/No clear subject/);
    expect(subjectMaskProblem(new Float32Array(1000).fill(1))).toMatch(/whole image/);
    const ok = new Float32Array(1000);
    ok.fill(1, 0, 300);
    expect(subjectMaskProblem(ok)).toBeNull();
    expect(maskCoverage(ok)).toBeCloseTo(0.3);
  });

  it("splits into an aligned background + subject pair as ONE undo step and selects the subject", () => {
    const el = createImage("data:image/png;base64,ORIG", 400, 300, 500, 400, 800, 600);
    useEditor.getState().addElement({ ...el, rotation: 12, flipX: true });
    useEditor.temporal.getState().clear();
    const id = commitMagicGrab(el.id, el.src, { src: "data:image/jpeg;base64,BG", width: 400, height: 300, mime: "image/jpeg" }, { src: "data:image/png;base64,SUBJ", width: 400, height: 300, mime: "image/png" });
    expect(id).toBeTruthy();
    const els = getActivePage().elements as ImageElement[];
    const bg = els.find((e) => e.id === el.id)!;
    const subj = els.find((e) => e.id === id)!;
    expect(els.indexOf(subj)).toBe(els.indexOf(bg) + 1);
    for (const k of ["x", "y", "width", "height", "rotation", "flipX", "fit"] as const) expect(subj[k]).toEqual(bg[k]);
    expect(subj.bgRemoved).toBe(true);
    expect(bg.src).toContain("BG");
    expect(useEditor.temporal.getState().pastStates.length).toBe(1);
    expect(useEditor.getState().selectedIds).toEqual([id]);
    useEditor.temporal.getState().undo();
    expect(getActivePage().elements.map((e) => e.id)).toEqual([el.id]);
    expect((getActivePage().elements[0] as ImageElement).src).toBe("data:image/png;base64,ORIG");
  });

  it("splitLayers / replaceInList keep z-order and geometry", () => {
    const el = createImage("data:a", 10, 10, 50, 50, 100, 100);
    const [a, b] = splitLayers(el, { src: "data:b", width: 10, height: 10 }, { src: "data:s", width: 10, height: 10 });
    expect(a.id).toBe(el.id);
    expect(b.id).not.toBe(el.id);
    expect(replaceInList([{ id: "p" }, el, { id: "q" }] as never, el.id, [a, b]).map((e) => e.id)).toEqual(["p", el.id, b.id, "q"]);
  });
});

describe("Grab Text", () => {
  beforeEach(() => {
    useEditor.getState().newDocument();
    useEditor.temporal.getState().clear();
    setOcrImpl(null);
  });

  it("sanitizes OCR output to plain text (no control / bidi chars, bounded)", () => {
    expect(sanitizeOcrText("  Hello\u0000\u202e  world \n\t ")).toBe("Hello world");
    expect(sanitizeOcrText("x".repeat(900)).length).toBe(500);
    expect(sanitizeOcrText("<img src=x onerror=alert(1)>")).toBe("<img src=x onerror=alert(1)>"); // stays text; escaped on render
  });

  it("samples the dominant text colour and the background", () => {
    const img = solid(60, 30, [250, 250, 250, 255]);
    for (let y = 10; y < 20; y++) for (let x = 10; x < 50; x += 2) img.data.set([200, 20, 20, 255], (y * 60 + x) * 4);
    const s = sampleTextColor(img, { x0: 10, y0: 10, x1: 50, y1: 20 });
    expect(s.background).toBe("#fafafa");
    expect(s.color).toBe("#c81414");
  });

  it("maps line boxes into page space (scale, rotation) and escapes text as HTML", () => {
    const el = { ...createImage("data:a", 800, 400, 400, 200, 400, 200), x: 100, y: 100, width: 400, height: 200, rotation: 0 } as ImageElement;
    const img = solid(800, 400, [255, 255, 255, 255]);
    const plan = planGrabText(el, 800, 400, img, [{ text: "A <b>&", confidence: 90, bbox: { x0: 100, y0: 100, x1: 500, y1: 146 } }]);
    expect(plan.texts.length).toBe(1);
    const t = plan.texts[0] as TextElement;
    // 46 source px = 23 page units tall -> font ~20.
    expect(t.fontSize).toBeCloseTo(20, 0);
    expect(t.html).toBe("A &lt;b&gt;&amp;");
    // Centre of box (300, 123 src) -> local (150, 61.5) -> page (250, 161.5).
    expect(t.x + t.width / 2).toBeCloseTo(250, 0);
    expect(t.y + t.height / 2).toBeCloseTo(161.5, 0);
    expect(plan.holes[0].x0).toBeLessThan(100);
    const m = boxesToMask(800, 400, plan.holes);
    expect(m[120 * 800 + 300]).toBe(1);
    expect(m[300 * 800 + 300]).toBe(0);
    const rot = planGrabText({ ...el, rotation: 30 }, 800, 400, img, [{ text: "x", confidence: 90, bbox: { x0: 0, y0: 0, x1: 100, y1: 40 } }]);
    expect(rot.texts[0].rotation).toBe(30);
  });

  it("Convert to editable text is ONE undo step (cleaned image + text layers)", () => {
    const el = createImage("data:image/png;base64,ORIG", 400, 300, 500, 400, 800, 600);
    useEditor.getState().addElement(el);
    useEditor.temporal.getState().clear();
    const img = solid(400, 300, [255, 255, 255, 255]);
    const plan = planGrabText(el, 400, 300, img, [
      { text: "One", confidence: 90, bbox: { x0: 10, y0: 10, x1: 100, y1: 40 } },
      { text: "Two", confidence: 90, bbox: { x0: 10, y0: 60, x1: 100, y1: 90 } },
    ]);
    expect(commitGrabText(el.id, el.src, { src: "data:image/png;base64,CLEAN", width: 400, height: 300, mime: "image/png" }, plan.texts)).toBe(true);
    const els = getActivePage().elements;
    expect(els.length).toBe(3);
    expect(els.filter((e) => e.type === "text").length).toBe(2);
    expect(useEditor.temporal.getState().pastStates.length).toBe(1);
    useEditor.temporal.getState().undo();
    expect(getActivePage().elements.length).toBe(1);
  });

  it("the mock OCR finds ink bands; offline mode fails with an actionable error", async () => {
    const canvas = { width: 40, height: 30, getContext: () => ({ getImageData: () => ({ data: (() => {
      const img = solid(40, 30, [255, 255, 255, 255]);
      for (let y = 8; y < 16; y++) for (let x = 5; x < 35; x++) img.data.set([0, 0, 0, 255], (y * 40 + x) * 4);
      return img.data;
    })() }) }) } as unknown as HTMLCanvasElement;
    const lines = await mockOcr(canvas, {});
    expect(lines).toEqual([{ text: "Grab Text", confidence: 90, bbox: { x0: 5, y0: 8, x1: 35, y1: 16 } }]);
    (window as { __EASEL_OCR__?: string }).__EASEL_OCR__ = "offline";
    try {
      await expect(recognizeLines(canvas)).rejects.toBeInstanceOf(OcrUnavailableError);
      await expect(recognizeLines(canvas)).rejects.toThrow(/try again/);
    } finally {
      delete (window as { __EASEL_OCR__?: string }).__EASEL_OCR__;
    }
  });

  it("tesseract.js is self-hosted and only reached through a dynamic import()", () => {
    const ocr = read("lib/ocr.ts");
    expect(ocr).toMatch(/await import\("tesseract\.js"\)/);
    expect(ocr).not.toMatch(/^import[^;]*tesseract/m);
    expect(ocr).toMatch(/workerBlobURL: false/);
    expect(ocr).not.toMatch(/https?:\/\/(cdn|unpkg|jsdelivr)/);
  });
});

describe("Source decoding (raster)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("falls back to <img> decoding when createImageBitmap rejects a blob (SVG), and always revokes the object URL", async () => {
    const { loadRgba } = await import("@/lib/imageTools/raster");
    const created: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal("createImageBitmap", vi.fn(async () => {
      throw new Error("The source image could not be decoded.");
    }));
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = (() => {
      const u = `blob:test/${created.length}`;
      created.push(u);
      return u;
    }) as typeof URL.createObjectURL;
    URL.revokeObjectURL = ((u: string) => void revoked.push(u)) as typeof URL.revokeObjectURL;
    let decoded = 0;
    class FakeImage {
      decoding = "";
      src = "";
      naturalWidth = 40;
      naturalHeight = 20;
      async decode() {
        decoded++;
      }
    }
    vi.stubGlobal("Image", FakeImage);
    try {
      const svg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"/>')}`;
      // jsdom has no 2D canvas, so the rasterize step fails after decoding: the error is actionable and nothing leaks.
      await expect(loadRgba(svg)).rejects.toThrow(/decoded|drawing surface/);
      expect(decoded).toBe(1);
      expect(created.length).toBe(1);
      expect(revoked).toEqual(created);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe("Tier-2 honesty and code-safety guards", () => {
  const NEW = [
    "lib/imageTools/core.ts",
    "lib/imageTools/geometry.ts",
    "lib/imageTools/ops.ts",
    "lib/imageTools/runner.ts",
    "lib/imageTools/raster.ts",
    "lib/workers/inpaint.worker.ts",
    "lib/imageInpaint.ts",
    "lib/imageMaskCache.ts",
    "lib/ocr.ts",
    "store/imageTools.ts",
    "components/editor/panels/tools/ToolViews.tsx",
    "components/editor/tools/ImageToolOverlay.tsx",
    "components/editor/tools/toolActions.ts",
  ];

  it("no eval( / new Function( in any Batch 9 module", () => {
    for (const f of NEW) {
      const src = read(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
      expect(src, f).not.toMatch(/\beval\s*\(|new\s+Function\s*\(|\bFunction\s*\(\s*["'`]/);
    }
  });

  it("Tier-2 tiles open an info sheet with a 'Requires AI API / GPU' badge and make no network calls", () => {
    const views = read("components/editor/panels/tools/ToolViews.tsx");
    const tier2 = views.slice(views.indexOf("function Tier2View"), views.indexOf("// ---------------------------------------------------------------- dispatcher"));
    expect(tier2).toMatch(/Requires AI API \/ GPU/);
    expect(tier2).not.toMatch(/fetch\(|XMLHttpRequest|setTimeout|navigator\.sendBeacon|import\(/);
    for (const t of ["Magic Edit", "Image to Video", "BG Generator", "Magic Expand", "Magic Layers"]) expect(views).toContain(`title: "${t}"`);
    const panel = read("components/editor/panels/ImagePanels.tsx");
    expect(panel).toMatch(/pill="AI API"/);
    expect(panel).toMatch(/Select an image to use editing tools/);
  });

  it("heavy tool code is lazy: the panel and stage load it with dynamic import() only", () => {
    const panel = read("components/editor/panels/ImagePanels.tsx");
    expect(panel).toMatch(/dynamic\(\(\) => import\("\.\/tools\/ToolViews"\)/);
    expect(panel).not.toMatch(/from "\.\/tools\/ToolViews"/);
    const stage = read("components/editor/Stage.tsx");
    expect(stage).toMatch(/dynamic\(\(\) => import\("\.\/tools\/ImageToolOverlay"\)/);
    // Nothing outside the lazy modules imports the pixel / OCR code statically.
    const offenders: string[] = [];
    const lazy = /from "@\/lib\/(ocr|imageInpaint|imageMaskCache|imageTools\/(core|raster|runner|ops))"/;
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(n) && !/tools[\\/]|imageTools|imageInpaint|imageMaskCache|ocr\.ts$|workers[\\/]/.test(p) && lazy.test(readFileSync(p, "utf8"))) offenders.push(p);
      }
    };
    for (const d of ["app", "components", "store", "hooks"]) walk(join(ROOT, d));
    expect(offenders).toEqual([]);
  });

  it("schemaVersion stays 1 and no hosted-backend SDK import appears", () => {
    expect(read("lib/schema.ts")).toMatch(/SCHEMA_VERSION = 1\b/);
    // Built at runtime so this guard itself does not trip the repo-wide word scan (batch6a).
    const banned = new RegExp(["@supa", "base"].join(""), "i");
    for (const f of NEW) expect(read(f)).not.toMatch(banned);
  });
});
