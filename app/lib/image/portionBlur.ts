import { gaussBoxes, type Rgba } from "../imageTools/core";
import { paintStrokes, type StrokeRec } from "./studioCore";

/**
 * Batch 28: Accurate Portion Blur, at native resolution.
 *
 * - Blur: separable multi-pass Gaussian (3 box passes per axis, Kovesi radii: O(n) whatever the
 *   radius), premultiplied alpha, and REFLECTED borders, so image edges never darken or vignette.
 * - Mask (0..1, Float32): Rectangle / Ellipse regions and Brush strokes (all in native px), combined
 *   with max(). Feather is applied INWARD (soft edge inside the selection), so every pixel outside the
 *   selection has weight exactly 0 and stays byte-for-byte identical. Invert swaps sharp and blurred.
 * - Composite: out = original · (1 − m) + blurred · m; m = 0 copies the original bytes.
 */

export interface BlurShape {
  kind: "rect" | "ellipse";
  /** Bounding box in native px. */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PortionBlurOptions {
  /** Blur radius 1..40 native px (Gaussian sigma = (radius + 1) / 2). */
  radius: number;
  /** Inward feather 0..30 native px. */
  feather: number;
  /** Blur the outside instead ("blur background, keep selection sharp"). */
  invert: boolean;
  shapes: BlurShape[];
  /** Brush strokes ("add" = blur here, "sub" = unblur). */
  strokes: StrokeRec[];
}

export const BLUR_RADIUS_MIN = 1;
export const BLUR_RADIUS_MAX = 40;
export const BLUR_FEATHER_MAX = 30;

/** Gaussian sigma (native px) for a blur radius: (r + 1) / 2, so even radius 1 visibly blurs. */
export const blurSigma = (radius: number) => (Math.min(BLUR_RADIUS_MAX, Math.max(BLUR_RADIUS_MIN, radius)) + 1) / 2;

/** Half-sample symmetric reflection of index i into [0, n). */
export function reflectIndex(i: number, n: number): number {
  if (n <= 1) return 0;
  const period = 2 * n;
  let k = i % period;
  if (k < 0) k += period;
  return k < n ? k : period - 1 - k;
}

export function boxPassReflect(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, r: number, horizontal: boolean) {
  if (r < 1) {
    dst.set(src);
    return;
  }
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = (horizontal ? 1 : w) * ch;
  const acc = new Float64Array(ch);
  const inv = 1 / (2 * r + 1);
  for (let l = 0; l < lines; l++) {
    const base = (horizontal ? l * w : l) * ch;
    acc.fill(0);
    for (let k = -r; k <= r; k++) {
      const i = base + reflectIndex(k, len) * step;
      for (let c = 0; c < ch; c++) acc[c] += src[i + c];
    }
    for (let x = 0; x < len; x++) {
      const o = base + x * step;
      for (let c = 0; c < ch; c++) dst[o + c] = acc[c] * inv;
      const add = base + reflectIndex(x + r + 1, len) * step;
      const sub = base + reflectIndex(x - r, len) * step;
      for (let c = 0; c < ch; c++) acc[c] += src[add + c] - src[sub + c];
    }
  }
}

/** Float multi-channel Gaussian with reflected borders. */
export function blurFloatReflect(src: Float32Array, w: number, h: number, ch: number, sigma: number): Float32Array {
  const radii = gaussBoxes(sigma).map((r) => Math.round(r));
  let a = new Float32Array(src);
  if (!radii.some((r) => r >= 1)) return a;
  let b = new Float32Array(src.length);
  for (const r of radii) {
    boxPassReflect(a, b, w, h, ch, r, true);
    [a, b] = [b, a];
    boxPassReflect(a, b, w, h, ch, r, false);
    [a, b] = [b, a];
  }
  return a;
}

/** Gaussian blur of an RGBA image (premultiplied internally: no dark fringes at transparent edges). */
export function gaussianBlurReflect(img: Rgba, sigma: number): Rgba {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(data);
  if (sigma <= 0) return { width: w, height: h, data: out };
  const f = new Float32Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    f[i] = data[i] * a;
    f[i + 1] = data[i + 1] * a;
    f[i + 2] = data[i + 2] * a;
    f[i + 3] = data[i + 3];
  }
  const b = blurFloatReflect(f, w, h, 4, sigma);
  for (let i = 0; i < out.length; i += 4) {
    const A = b[i + 3];
    const k = A > 0.001 ? 255 / A : 0;
    out[i] = Math.round(b[i] * k);
    out[i + 1] = Math.round(b[i + 1] * k);
    out[i + 2] = Math.round(b[i + 2] * k);
    out[i + 3] = Math.round(A);
  }
  return { width: w, height: h, data: out };
}

const smooth01 = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Inward-feathered weight of one shape at pixel centre (px, py), all in target px. */
export function shapeWeight(s: BlurShape, px: number, py: number, feather: number): number {
  if (s.w <= 0 || s.h <= 0) return 0;
  let inside: number;
  if (s.kind === "rect") {
    inside = Math.min(px - s.x, s.x + s.w - px, py - s.y, s.y + s.h - py);
  } else {
    const a = s.w / 2;
    const b = s.h / 2;
    const nx = (px - (s.x + a)) / a;
    const ny = (py - (s.y + b)) / b;
    inside = (1 - Math.hypot(nx, ny)) * Math.min(a, b);
  }
  if (inside <= 0) return 0;
  if (feather <= 0) return 1;
  return smooth01(inside / feather);
}

/**
 * The blur mask (0..1) at w × h. Shapes / strokes / feather are native px of the source; `scale`
 * maps them to this resolution (1 for the native Apply).
 */
export function buildBlurMask(w: number, h: number, o: Pick<PortionBlurOptions, "shapes" | "strokes" | "feather" | "invert">, scale = 1): Float32Array {
  const m = new Float32Array(w * h);
  const f = Math.max(0, o.feather) * scale;
  for (const s0 of o.shapes) {
    const s = { ...s0, x: s0.x * scale, y: s0.y * scale, w: s0.w * scale, h: s0.h * scale };
    const x0 = Math.max(0, Math.floor(s.x));
    const x1 = Math.min(w - 1, Math.ceil(s.x + s.w));
    const y0 = Math.max(0, Math.floor(s.y));
    const y1 = Math.min(h - 1, Math.ceil(s.y + s.h));
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const v = shapeWeight(s, x + 0.5, y + 0.5, f);
        if (v > m[y * w + x]) m[y * w + x] = v;
      }
  }
  if (o.strokes.length) {
    const u8 = paintStrokes(new Uint8ClampedArray(w * h), w, h, o.strokes, scale);
    let brush = Float32Array.from(u8, (v) => v / 255);
    if (f > 0) {
      // Inward feather: soften the brush edge without spreading outside it (m · blur(m)).
      const soft = blurFloatReflect(brush, w, h, 1, f / 2);
      for (let i = 0; i < brush.length; i++) brush[i] = brush[i] * Math.min(1, soft[i]);
      brush = brush.map((v) => (v < 1e-4 ? 0 : v));
    }
    for (let i = 0; i < m.length; i++) if (brush[i] > m[i]) m[i] = brush[i];
  }
  if (o.invert) for (let i = 0; i < m.length; i++) m[i] = 1 - m[i];
  return m;
}

/** Blend the blurred copy in through the mask. m = 0 pixels are the original bytes, m = 1 the blurred bytes. */
export function compositeMask(orig: Rgba, blurred: Rgba, mask: Float32Array): Rgba {
  const out = new Uint8ClampedArray(orig.data);
  const s = orig.data;
  const b = blurred.data;
  for (let p = 0; p < mask.length; p++) {
    const m = mask[p];
    if (m <= 0) continue;
    const i = p * 4;
    if (m >= 1) {
      out[i] = b[i];
      out[i + 1] = b[i + 1];
      out[i + 2] = b[i + 2];
      out[i + 3] = b[i + 3];
      continue;
    }
    out[i] = Math.round(s[i] + (b[i] - s[i]) * m);
    out[i + 1] = Math.round(s[i + 1] + (b[i + 1] - s[i + 1]) * m);
    out[i + 2] = Math.round(s[i + 2] + (b[i + 2] - s[i + 2]) * m);
    out[i + 3] = Math.round(s[i + 3] + (b[i + 3] - s[i + 3]) * m);
  }
  return { width: orig.width, height: orig.height, data: out };
}

/** Bounding box of mask > 0 (null when empty). */
export function maskBounds(mask: Float32Array, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x] > 0) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

/** Copy a sub-rectangle. */
function crop(img: Rgba, x0: number, y0: number, cw: number, ch: number): Rgba {
  const out = new Uint8ClampedArray(cw * ch * 4);
  for (let y = 0; y < ch; y++) out.set(img.data.subarray(((y0 + y) * img.width + x0) * 4, ((y0 + y) * img.width + x0 + cw) * 4), y * cw * 4);
  return { width: cw, height: ch, data: out };
}

/**
 * Blur only where the mask needs it: the mask's bounds plus a 3σ margin of REAL neighbouring pixels
 * (so the result inside the mask equals a full-image blur), reflected only at true image borders.
 */
export function blurForMask(img: Rgba, mask: Float32Array, sigma: number): Rgba {
  const { width: w, height: h } = img;
  const b = maskBounds(mask, w, h);
  if (!b || sigma <= 0) return { width: w, height: h, data: new Uint8ClampedArray(img.data) };
  const margin = Math.ceil(3 * sigma) + 2;
  const x0 = Math.max(0, b.x0 - margin);
  const y0 = Math.max(0, b.y0 - margin);
  const x1 = Math.min(w - 1, b.x1 + margin);
  const y1 = Math.min(h - 1, b.y1 + margin);
  if (x0 === 0 && y0 === 0 && x1 === w - 1 && y1 === h - 1) return gaussianBlurReflect(img, sigma);
  const part = gaussianBlurReflect(crop(img, x0, y0, x1 - x0 + 1, y1 - y0 + 1), sigma);
  const out = new Uint8ClampedArray(img.data);
  for (let y = 0; y < part.height; y++) out.set(part.data.subarray(y * part.width * 4, (y + 1) * part.width * 4), ((y0 + y) * w + x0) * 4);
  return { width: w, height: h, data: out };
}

/** Full pipeline at the image's own resolution; shapes / strokes / radius / feather are native px of srcW × srcH. */
export function portionBlur(img: Rgba, o: PortionBlurOptions, srcW = img.width, srcH = img.height): Rgba {
  const scale = Math.min(img.width / srcW, img.height / srcH);
  const mask = buildBlurMask(img.width, img.height, o, scale);
  const blurred = blurForMask(img, mask, blurSigma(o.radius) * scale);
  return compositeMask(img, blurred, mask);
}
