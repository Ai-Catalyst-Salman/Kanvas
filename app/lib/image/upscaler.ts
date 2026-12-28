import { MAX_UPSCALE_EDGE, planUpscale, type Rgba, type UpscalePlan } from "../imageTools/core";

/**
 * Batch 28: a real 2× / 4× pixel upscaler (pure Rgba in → Rgba out, run in the image worker).
 *
 * Stage 1, per ≤ 2× step (4× = two clean 2× passes, never one blurry jump):
 *   separable windowed Lanczos-3 (a = 3) on premultiplied alpha, with an anti-ringing clamp (each tap
 *   result stays within the two nearest source samples, so no halo / overshoot), then an edge-directed
 *   pass: where the luma gradient is strong, the pixel is smoothed ALONG the edge (isophote), never
 *   across it, which removes staircase jaggies on diagonals and text without lowering acutance.
 * Stage 2, flat-zone denoise (0..100 %, default 25 %): a 3 × 3 bilateral filter (luma range kernel)
 *   blended in only where the local gradient is low, so JPEG blocks and chroma noise smooth out while
 *   edges and texture stay crisp.
 * Stage 3, luminance-only detail restoration (0..100 %, default 45 %): an unsharp mask on Y only (the
 *   same delta is added to R, G and B, so Cb / Cr are unchanged: no colour fringes), with the boosted
 *   luma clamped to the 3 × 3 min / max (+2) of the original luma (no overshoot halos).
 *
 * Output size is exact (`planUpscale`): 600 × 400 → 1200 × 800 (2×) / 2400 × 1600 (4×), capped at
 * 4096 px on the long edge.
 */

export interface UpscaleOptions {
  scale: 2 | 4;
  /** Long-edge cap (default 4096). */
  maxDim?: number;
  /** 0..100 (default 25). */
  denoise?: number;
  /** 0..100 (default 45). */
  detail?: number;
}

export const DEFAULT_DENOISE = 25;
export const DEFAULT_DETAIL = 45;

const sinc = (x: number) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
/** Lanczos-3 kernel. */
export const lanczos3 = (x: number) => (Math.abs(x) >= 3 ? 0 : sinc(x) * sinc(x / 3));

interface Taps {
  idx: Int32Array;
  wgt: Float32Array;
  /** Nearest two source samples (anti-ringing bounds). */
  near0: Int32Array;
  near1: Int32Array;
}

/** 6-tap Lanczos-3 weights for resampling n → N (N ≥ n), normalised to sum 1. */
function lanczosTaps(n: number, N: number): Taps {
  const idx = new Int32Array(N * 6);
  const wgt = new Float32Array(N * 6);
  const near0 = new Int32Array(N);
  const near1 = new Int32Array(N);
  const s = n / N;
  for (let x = 0; x < N; x++) {
    const u = (x + 0.5) * s - 0.5;
    const j0 = Math.floor(u);
    let sum = 0;
    for (let k = 0; k < 6; k++) {
      const j = j0 - 2 + k;
      const wv = lanczos3(u - j);
      idx[x * 6 + k] = Math.min(n - 1, Math.max(0, j));
      wgt[x * 6 + k] = wv;
      sum += wv;
    }
    for (let k = 0; k < 6; k++) wgt[x * 6 + k] /= sum;
    near0[x] = Math.min(n - 1, Math.max(0, j0));
    near1[x] = Math.min(n - 1, Math.max(0, j0 + 1));
  }
  return { idx, wgt, near0, near1 };
}

/** Separable Lanczos-3 resize (upscale) with premultiplied alpha and anti-ringing. */
export function lanczosResize(img: Rgba, W: number, H: number): Rgba {
  const { width: w, height: h, data } = img;
  // Premultiplied float source.
  const src = new Float32Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    src[i] = data[i] * a;
    src[i + 1] = data[i + 1] * a;
    src[i + 2] = data[i + 2] * a;
    src[i + 3] = data[i + 3];
  }
  const tx = lanczosTaps(w, W);
  const mid = new Float32Array(W * h * 4);
  for (let y = 0; y < h; y++) {
    const row = y * w * 4;
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      const a0 = row + tx.near0[x] * 4;
      const a1 = row + tx.near1[x] * 4;
      for (let c = 0; c < 4; c++) {
        let v = 0;
        for (let k = 0; k < 6; k++) v += src[row + tx.idx[x * 6 + k] * 4 + c] * tx.wgt[x * 6 + k];
        const lo = Math.min(src[a0 + c], src[a1 + c]);
        const hi = Math.max(src[a0 + c], src[a1 + c]);
        mid[o + c] = v < lo ? lo : v > hi ? hi : v;
      }
    }
  }
  const ty = lanczosTaps(h, H);
  const out = new Uint8ClampedArray(W * H * 4);
  const acc = new Float32Array(4);
  for (let y = 0; y < H; y++) {
    const r0 = ty.near0[y] * W * 4;
    const r1 = ty.near1[y] * W * 4;
    for (let x = 0; x < W; x++) {
      for (let c = 0; c < 4; c++) {
        let v = 0;
        for (let k = 0; k < 6; k++) v += mid[(ty.idx[y * 6 + k] * W + x) * 4 + c] * ty.wgt[y * 6 + k];
        const lo = Math.min(mid[r0 + x * 4 + c], mid[r1 + x * 4 + c]);
        const hi = Math.max(mid[r0 + x * 4 + c], mid[r1 + x * 4 + c]);
        acc[c] = v < lo ? lo : v > hi ? hi : v;
      }
      const o = (y * W + x) * 4;
      const A = acc[3];
      const k = A > 0.001 ? 255 / A : 0;
      out[o] = Math.round(acc[0] * k);
      out[o + 1] = Math.round(acc[1] * k);
      out[o + 2] = Math.round(acc[2] * k);
      out[o + 3] = Math.round(A);
    }
  }
  return { width: W, height: H, data: out };
}

const lumaAt = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];

function lumaOf(img: Rgba): Float32Array {
  const n = img.width * img.height;
  const y = new Float32Array(n);
  for (let p = 0; p < n; p++) y[p] = lumaAt(img.data, p * 4);
  return y;
}

/** Sobel gradient of a luma plane (edge-clamped). */
function sobel(Y: Float32Array, w: number, h: number, x: number, y: number): [number, number] {
  const at = (xx: number, yy: number) => Y[Math.min(h - 1, Math.max(0, yy)) * w + Math.min(w - 1, Math.max(0, xx))];
  const gx = at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x - 1, y) - at(x - 1, y + 1);
  const gy = at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1) - at(x - 1, y - 1) - 2 * at(x, y - 1) - at(x + 1, y - 1);
  return [gx / 4, gy / 4];
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Bilinear RGBA sample (edge-clamped) into out[0..3]. */
function bilinear(img: Rgba, fx: number, fy: number, out: Float32Array) {
  const { width: w, height: h, data } = img;
  const x = Math.min(w - 1, Math.max(0, fx));
  const y = Math.min(h - 1, Math.max(0, fy));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(w - 1, x0 + 1);
  const y1 = Math.min(h - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  for (let c = 0; c < 4; c++) {
    const a = data[(y0 * w + x0) * 4 + c] * (1 - tx) + data[(y0 * w + x1) * 4 + c] * tx;
    const b = data[(y1 * w + x0) * 4 + c] * (1 - tx) + data[(y1 * w + x1) * 4 + c] * tx;
    out[c] = a * (1 - ty) + b * ty;
  }
}

/** Edge-directed anti-staircase: smooth along strong edges (isophote direction), never across them. */
export function edgeDirectedRefine(img: Rgba, strength = 0.6): Rgba {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(data);
  if (strength <= 0) return { width: w, height: h, data: out };
  const Y = lumaOf(img);
  const p1 = new Float32Array(4);
  const p2 = new Float32Array(4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [gx, gy] = sobel(Y, w, h, x, y);
      const mag = Math.hypot(gx, gy);
      const t = smooth(12, 40, mag) * strength;
      if (t <= 0) continue;
      // Unit vector along the edge (perpendicular to the gradient).
      const ex = -gy / mag;
      const ey = gx / mag;
      bilinear(img, x + ex, y + ey, p1);
      bilinear(img, x - ex, y - ey, p2);
      const i = (y * w + x) * 4;
      for (let c = 0; c < 4; c++) {
        const along = 0.5 * data[i + c] + 0.25 * (p1[c] + p2[c]);
        out[i + c] = Math.round(data[i + c] + (along - data[i + c]) * t);
      }
    }
  return { width: w, height: h, data: out };
}

/** Flat-zone bilateral denoise (amount 0..1). Zero is an exact identity. */
export function flatZoneDenoise(img: Rgba, amount: number): Rgba {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(data);
  if (amount <= 0) return { width: w, height: h, data: out };
  const Y = lumaOf(img);
  const sr = 8 + 18 * amount;
  const inv = 1 / (2 * sr * sr);
  const acc = new Float32Array(4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const [gx, gy] = sobel(Y, w, h, x, y);
      const flat = 1 - smooth(6, 30, Math.hypot(gx, gy));
      const t = amount * flat;
      if (t <= 0.001) continue;
      acc.fill(0);
      let W = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = Math.min(w - 1, Math.max(0, x + dx));
          const yy = Math.min(h - 1, Math.max(0, y + dy));
          const q = yy * w + xx;
          const dl = Y[q] - Y[p];
          const wq = (dx === 0 && dy === 0 ? 1 : dx === 0 || dy === 0 ? 0.6 : 0.37) * Math.exp(-dl * dl * inv);
          for (let c = 0; c < 4; c++) acc[c] += data[q * 4 + c] * wq;
          W += wq;
        }
      const i = p * 4;
      for (let c = 0; c < 4; c++) out[i + c] = Math.round(data[i + c] + (acc[c] / W - data[i + c]) * t);
    }
  return { width: w, height: h, data: out };
}

/** 3-tap [1 2 1]/4 separable blur of a float plane, twice (≈ Gaussian σ ≈ 1). */
function blurPlane(src: Float32Array, w: number, h: number): Float32Array {
  let a = src;
  for (let pass = 0; pass < 2; pass++) {
    const t = new Float32Array(a.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const l = a[y * w + Math.max(0, x - 1)];
        const r = a[y * w + Math.min(w - 1, x + 1)];
        t[y * w + x] = (l + 2 * a[y * w + x] + r) / 4;
      }
    const o = new Float32Array(a.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const u = t[Math.max(0, y - 1) * w + x];
        const d = t[Math.min(h - 1, y + 1) * w + x];
        o[y * w + x] = (u + 2 * t[y * w + x] + d) / 4;
      }
    a = o;
  }
  return a;
}

/** Luminance-only unsharp detail (amount 0..1) with a local min / max overshoot clamp. Zero is an identity. */
export function lumaDetail(img: Rgba, amount: number): Rgba {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(data);
  if (amount <= 0) return { width: w, height: h, data: out };
  const Y = lumaOf(img);
  const B = blurPlane(Y, w, h);
  const gain = amount * 1.8;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      let lo = Infinity;
      let hi = -Infinity;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const v = Y[Math.min(h - 1, Math.max(0, y + dy)) * w + Math.min(w - 1, Math.max(0, x + dx))];
          if (v < lo) lo = v;
          if (v > hi) hi = v;
        }
      const target = Math.min(hi + 2, Math.max(lo - 2, Y[p] + (Y[p] - B[p]) * gain));
      const delta = target - Y[p];
      if (Math.abs(delta) < 0.01) continue;
      const i = p * 4;
      out[i] = Math.round(data[i] + delta);
      out[i + 1] = Math.round(data[i + 1] + delta);
      out[i + 2] = Math.round(data[i + 2] + delta);
    }
  return { width: w, height: h, data: out };
}

/** Exact output plan for these options. */
export const upscalePlanFor = (w: number, h: number, o: Pick<UpscaleOptions, "scale" | "maxDim">): UpscalePlan => planUpscale(w, h, o.scale, o.maxDim ?? MAX_UPSCALE_EDGE);

/** The full pipeline. `onProgress` gets 0..1 after each stage (the worker forwards it to the UI). */
export function upscaleImageData(src: Rgba, o: UpscaleOptions, onProgress?: (f: number) => void): Rgba {
  const plan = upscalePlanFor(src.width, src.height, o);
  const steps = plan.steps.length ? plan.steps : [{ width: plan.width, height: plan.height }];
  const total = steps.length * 2 + 2;
  let done = 0;
  const tick = () => onProgress?.(++done / total);
  let cur = src;
  for (const s of steps) {
    if (s.width !== cur.width || s.height !== cur.height) cur = lanczosResize(cur, s.width, s.height);
    tick();
    cur = edgeDirectedRefine(cur);
    tick();
  }
  cur = flatZoneDenoise(cur, Math.min(100, Math.max(0, o.denoise ?? DEFAULT_DENOISE)) / 100);
  tick();
  cur = lumaDetail(cur, Math.min(100, Math.max(0, o.detail ?? DEFAULT_DETAIL)) / 100);
  tick();
  return cur;
}
