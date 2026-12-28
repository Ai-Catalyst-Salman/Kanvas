import type { Rgba } from "../imageTools/core";
import { blurFloatReflect, boxPassReflect } from "./portionBlur";

/**
 * Batch 28: studio-grade matting for BG Remover (pure: Rgba / Float32 in, Rgba / Float32 out).
 *
 * 1. guidedRefineAlpha: the model's 1024² mask, upsampled, is snapped to the photo's real edges with a
 *    guided filter (He et al.), ONLY inside the uncertain band around the edge: a confident background
 *    stays exactly 0 and a confident subject exactly 1.
 * 2. refineAlpha: Edge Shift (−3…+3 px: choke a halo or recover wisps; fractional values interpolate)
 *    and Feather / Smooth (0…4 px). Far from the edge the subject interior is never touched.
 * 3. applyOverrides: the Restore / Erase refinement brush (force keep / force remove).
 * 4. decontaminateEdges (halo killer): every semi-transparent pixel (5 < α < 250) is an observed mix
 *    C = α·F + (1 − α)·B of foreground F and background B. B and F are estimated from nearby pure
 *    background (α ≤ 5) and opaque subject (α ≥ 245) pixels by multi-scale normalised convolution
 *    (on a ≤ 1024 px proxy: smooth colour fields), F is solved from the matting equation where it is
 *    well conditioned and blended toward the neighbourhood colour where it is not, then mixed in by
 *    `strength`. Opaque and fully transparent pixels keep their exact bytes.
 */

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

/** Box mean (reflected borders) of a single-channel float image, radius r. */
export function boxMean(src: Float32Array, w: number, h: number, r: number): Float32Array {
  if (r < 1) return new Float32Array(src);
  const a = new Float32Array(src.length);
  const b = new Float32Array(src.length);
  boxPassReflect(src, a, w, h, 1, r, true);
  boxPassReflect(a, b, w, h, 1, r, false);
  return b;
}

/** Luma 0..1 of an RGBA image. */
export function lumaPlane(img: Rgba): Float32Array {
  const n = img.width * img.height;
  const out = new Float32Array(n);
  const d = img.data;
  for (let p = 0; p < n; p++) out[p] = (0.299 * d[p * 4] + 0.587 * d[p * 4 + 1] + 0.114 * d[p * 4 + 2]) / 255;
  return out;
}

/**
 * Guided-filter refinement of a soft alpha (0..1), guided by the photo's luma, restricted to the
 * uncertain band (local mean strictly between 0.004 and 0.996). Snaps ≤ 0.01 → 0 and ≥ 0.99 → 1.
 */
export function guidedRefineAlpha(guide: Rgba, alpha: Float32Array, r: number, eps = 1e-3): Float32Array {
  const { width: w, height: h } = guide;
  const I = lumaPlane(guide);
  const n = w * h;
  const II = new Float32Array(n);
  const Ip = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    II[p] = I[p] * I[p];
    Ip[p] = I[p] * alpha[p];
  }
  const mI = boxMean(I, w, h, r);
  const mp = boxMean(alpha, w, h, r);
  const mII = boxMean(II, w, h, r);
  const mIp = boxMean(Ip, w, h, r);
  const A = new Float32Array(n);
  const B = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const v = mII[p] - mI[p] * mI[p];
    const c = mIp[p] - mI[p] * mp[p];
    A[p] = c / (v + eps);
    B[p] = mp[p] - A[p] * mI[p];
  }
  const mA = boxMean(A, w, h, r);
  const mB = boxMean(B, w, h, r);
  const band = boxMean(alpha, w, h, Math.max(1, r * 2));
  const out = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    let q = alpha[p];
    if (band[p] > 0.004 && band[p] < 0.996) q = clamp01(mA[p] * I[p] + mB[p]);
    out[p] = q <= 0.01 ? 0 : q >= 0.99 ? 1 : q;
  }
  return out;
}

/** Grayscale dilation (max) / erosion (min) with a (2r+1)² square window, integer r ≥ 1. */
function morph(src: Float32Array, w: number, h: number, r: number, dilate: boolean): Float32Array {
  const tmp = new Float32Array(src.length);
  const out = new Float32Array(src.length);
  const pick = dilate ? Math.max : Math.min;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = src[y * w + x];
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) v = pick(v, src[y * w + k]);
      tmp[y * w + x] = v;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = tmp[y * w + x];
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) v = pick(v, tmp[k * w + x]);
      out[y * w + x] = v;
    }
  return out;
}

export interface RefineOptions {
  /** −3…+3 px (target resolution; fractional values interpolate). */
  shift?: number;
  /** 0…4 px (target resolution). */
  feather?: number;
}

/** Edge Shift then Feather / Smooth. Zero / zero is an exact identity. */
export function refineAlpha(alpha: Float32Array, w: number, h: number, o: RefineOptions = {}): Float32Array {
  let a: Float32Array = new Float32Array(alpha);
  const shift = Math.max(-3, Math.min(3, o.shift ?? 0));
  if (Math.abs(shift) > 1e-3) {
    const s = Math.abs(shift);
    const lo = Math.floor(s);
    const hi = Math.ceil(s);
    const t = s - lo;
    const at = (r: number) => (r === 0 ? a : morph(a, w, h, r, shift > 0));
    const A = at(lo);
    const B = hi === lo ? A : at(hi);
    a = t === 0 ? A : A.map((v, i) => v + (B[i] - v) * t);
  }
  const feather = Math.max(0, Math.min(4, o.feather ?? 0));
  if (feather > 1e-3) {
    const g = blurFloatReflect(a, w, h, 1, feather / 2);
    for (let i = 0; i < a.length; i++) {
      const v = g[i];
      a[i] = v <= 0.001 ? 0 : v >= 0.999 ? 1 : v;
    }
  }
  return a;
}

/** Refinement brush: `keep` forces toward opaque, `drop` toward transparent (0..255 masks). */
export function applyOverrides(alpha: Float32Array, keep?: Uint8ClampedArray | null, drop?: Uint8ClampedArray | null): Float32Array {
  const out = new Float32Array(alpha);
  for (let i = 0; i < out.length; i++) {
    let a = out[i];
    if (keep && keep[i]) a = a + (1 - a) * (keep[i] / 255);
    if (drop && drop[i]) a = a * (1 - drop[i] / 255);
    out[i] = a;
  }
  return out;
}

/** Bilinear sample of a planar RGB + validity field at fractional (fx, fy) (low-res pixel units). */
function sampleField(f: Float32Array, valid: Float32Array, lw: number, lh: number, fx: number, fy: number, out: number[]): boolean {
  const x = Math.min(lw - 1, Math.max(0, fx));
  const y = Math.min(lh - 1, Math.max(0, fy));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(lw - 1, x0 + 1);
  const y1 = Math.min(lh - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const ws = [(1 - tx) * (1 - ty), tx * (1 - ty), (1 - tx) * ty, tx * ty];
  const ps = [y0 * lw + x0, y0 * lw + x1, y1 * lw + x0, y1 * lw + x1];
  let W = 0;
  out[0] = out[1] = out[2] = 0;
  for (let k = 0; k < 4; k++) {
    if (!valid[ps[k]]) continue;
    const wk = ws[k];
    W += wk;
    out[0] += f[ps[k] * 3] * wk;
    out[1] += f[ps[k] * 3 + 1] * wk;
    out[2] += f[ps[k] * 3 + 2] * wk;
  }
  if (W < 1e-6) return false;
  out[0] /= W;
  out[1] /= W;
  out[2] /= W;
  return true;
}

/**
 * Colour field estimated from pixels selected by `pick(alpha)`, on a proxy of at most `maxEdge` px:
 * area-average (weighted), then normalised convolution at growing scales until every pixel has
 * support. Returns per-proxy-pixel RGB and a validity flag.
 */
function colourField(img: Rgba, pick: (a: number) => boolean, maxEdge: number): { f: Float32Array; valid: Float32Array; lw: number; lh: number; k: number } {
  const { width: w, height: h, data } = img;
  const k = Math.min(1, maxEdge / Math.max(w, h));
  const lw = Math.max(1, Math.round(w * k));
  const lh = Math.max(1, Math.round(h * k));
  const num = new Float32Array(lw * lh * 3);
  const den = new Float32Array(lw * lh);
  for (let y = 0; y < h; y++) {
    const Y = Math.min(lh - 1, Math.floor(y * k));
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (!pick(data[i + 3])) continue;
      const o = Y * lw + Math.min(lw - 1, Math.floor(x * k));
      num[o * 3] += data[i];
      num[o * 3 + 1] += data[i + 1];
      num[o * 3 + 2] += data[i + 2];
      den[o] += 1;
    }
  }
  const f = new Float32Array(lw * lh * 3);
  const valid = new Float32Array(lw * lh);
  // Exact cells first, then wider and wider normalised convolutions fill the rest.
  for (let o = 0; o < den.length; o++)
    if (den[o] > 0) {
      f[o * 3] = num[o * 3] / den[o];
      f[o * 3 + 1] = num[o * 3 + 1] / den[o];
      f[o * 3 + 2] = num[o * 3 + 2] / den[o];
      valid[o] = 1;
    }
  const wsum = new Float32Array(den.length);
  for (let o = 0; o < den.length; o++) wsum[o] = den[o] > 0 ? 1 : 0;
  const col = new Float32Array(f);
  for (const sigma of [1.5, 4, 12, 36]) {
    let missing = 0;
    for (let o = 0; o < valid.length; o++) if (!valid[o]) missing++;
    if (!missing) break;
    const bn = blurFloatReflect(col, lw, lh, 3, sigma);
    const bw = blurFloatReflect(wsum, lw, lh, 1, sigma);
    for (let o = 0; o < valid.length; o++) {
      if (valid[o] || bw[o] < 1e-3) continue;
      f[o * 3] = bn[o * 3] / bw[o];
      f[o * 3 + 1] = bn[o * 3 + 1] / bw[o];
      f[o * 3 + 2] = bn[o * 3 + 2] / bw[o];
      valid[o] = 1;
    }
  }
  return { f, valid, lw, lh, k };
}

export const EDGE_ALPHA_MIN = 5;
export const EDGE_ALPHA_MAX = 250;
export const OPAQUE_ALPHA = 245;

/**
 * Remove background colour spill (halo) from semi-transparent edge pixels. `img` carries the ORIGINAL
 * photo colours with the matte in its alpha (pixels at α = 0 still hold the real background colour).
 * strength 0 is an exact identity; opaque / transparent pixels are never changed.
 */
export function decontaminateEdges(img: Rgba, strength: number, maxEdge = 1024): Rgba {
  const out: Rgba = { width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) };
  const s = clamp01(strength);
  if (s === 0) return out;
  const { width: w, height: h, data } = img;
  let edges = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > EDGE_ALPHA_MIN && data[i] < EDGE_ALPHA_MAX) edges++;
  if (!edges) return out;
  const fg = colourField(img, (a) => a >= OPAQUE_ALPHA, maxEdge);
  const bg = colourField(img, (a) => a <= EDGE_ALPHA_MIN, maxEdge);
  const F = [0, 0, 0];
  const B = [0, 0, 0];
  const d = out.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a8 = data[i + 3];
      if (a8 <= EDGE_ALPHA_MIN || a8 >= EDGE_ALPHA_MAX) continue;
      const a = a8 / 255;
      const hasF = sampleField(fg.f, fg.valid, fg.lw, fg.lh, (x + 0.5) * fg.k - 0.5, (y + 0.5) * fg.k - 0.5, F);
      const hasB = sampleField(bg.f, bg.valid, bg.lw, bg.lh, (x + 0.5) * bg.k - 0.5, (y + 0.5) * bg.k - 0.5, B);
      if (!hasF && !hasB) continue;
      // Solved foreground (exact where the matting equation is well conditioned).
      const t = hasF ? (hasB ? smooth(0.08, 0.45, a) : 0) : 1;
      for (let c = 0; c < 3; c++) {
        const C = data[i + c];
        const solved = hasB ? Math.min(255, Math.max(0, (C - (1 - a) * B[c]) / a)) : C;
        const target = hasF ? F[c] + (solved - F[c]) * t : solved;
        d[i + c] = Math.round(C + (target - C) * s);
      }
    }
  return out;
}

export interface MatteOptions extends RefineOptions {
  /** 0..1 halo removal (default 0.75). */
  decontaminate?: number;
  /** Snap the mask to the photo's edges (guided filter radius in px; 0 = off). */
  guidedRadius?: number;
  keep?: Uint8ClampedArray | null;
  drop?: Uint8ClampedArray | null;
}

export const DEFAULT_DECONTAMINATE = 0.75;

/** Full cut-out: original colours + base alpha (0..1) → refined, overridden, decontaminated RGBA. */
export function matteCutout(original: Rgba, alpha: Float32Array, o: MatteOptions = {}): Rgba {
  const { width: w, height: h } = original;
  let a = o.guidedRadius && o.guidedRadius >= 1 ? guidedRefineAlpha(original, alpha, Math.round(o.guidedRadius)) : alpha;
  a = refineAlpha(a, w, h, o);
  if (o.keep || o.drop) a = applyOverrides(a, o.keep, o.drop);
  const img: Rgba = { width: w, height: h, data: new Uint8ClampedArray(original.data) };
  // The matte multiplies the source's own alpha (an already transparent PNG stays transparent).
  for (let p = 0; p < a.length; p++) img.data[p * 4 + 3] = Math.round(clamp01(a[p]) * original.data[p * 4 + 3]);
  return decontaminateEdges(img, o.decontaminate ?? DEFAULT_DECONTAMINATE);
}
