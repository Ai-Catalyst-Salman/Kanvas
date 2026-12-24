/**
 * Batch 9 (B9-TOOLS-T1): pure, dependency-free pixel operations for the
 * on-device image tools. No DOM, no `eval` / `Function`: the same code runs in
 * the image-tools Web Worker and in Vitest. Every operation returns a new
 * buffer and never mutates its input.
 *
 * Pixels are straight (non-premultiplied) RGBA, 8 bits per channel, the
 * layout of `ImageData`.
 */

export interface Rgba {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export const rgba = (width: number, height: number, data?: Uint8ClampedArray): Rgba => ({ width, height, data: data ?? new Uint8ClampedArray(width * height * 4) });
export const cloneRgba = (img: Rgba): Rgba => ({ width: img.width, height: img.height, data: new Uint8ClampedArray(img.data) });

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smoothstep = (a: number, b: number, x: number) => {
  if (b <= a) return x < a ? 0 : 1;
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

// ---------------------------------------------------------------- blur

/** Box radii whose three passes approximate a Gaussian of `sigma` (Kovesi). */
export function gaussBoxes(sigma: number, n = 3): number[] {
  if (sigma <= 0) return [];
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  return Array.from({ length: n }, (_, i) => ((i < m ? wl : wu) - 1) / 2);
}

/** One separable box pass over premultiplied float channels (`ch` channels per pixel). */
function boxPass(src: Float32Array, dst: Float32Array, w: number, h: number, ch: number, r: number, horizontal: boolean) {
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
    // Edge-clamped window initialisation.
    for (let k = -r; k <= r; k++) {
      const i = base + Math.min(len - 1, Math.max(0, k)) * step;
      for (let c = 0; c < ch; c++) acc[c] += src[i + c];
    }
    for (let x = 0; x < len; x++) {
      const o = base + x * step;
      for (let c = 0; c < ch; c++) dst[o + c] = acc[c] * inv;
      const add = base + Math.min(len - 1, x + r + 1) * step;
      const sub = base + Math.max(0, x - r) * step;
      for (let c = 0; c < ch; c++) acc[c] += src[add + c] - src[sub + c];
    }
  }
}

/** Float multi-channel Gaussian (approximated by 3 box passes per axis). */
export function blurFloat(src: Float32Array, w: number, h: number, ch: number, sigma: number): Float32Array {
  const radii = gaussBoxes(sigma);
  if (!radii.length) return new Float32Array(src);
  let a = new Float32Array(src);
  let b = new Float32Array(src.length);
  for (const r of radii) {
    boxPass(a, b, w, h, ch, r, true);
    [a, b] = [b, a];
    boxPass(a, b, w, h, ch, r, false);
    [a, b] = [b, a];
  }
  return a;
}

/** Gaussian blur of an RGBA image, alpha-correct (premultiplied internally, so no dark halos). */
export function gaussianBlur(img: Rgba, sigma: number): Rgba {
  const { width: w, height: h, data } = img;
  if (sigma <= 0) return cloneRgba(img);
  const f = new Float32Array(w * h * 4);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    f[i] = data[i] * a;
    f[i + 1] = data[i + 1] * a;
    f[i + 2] = data[i + 2] * a;
    f[i + 3] = data[i + 3];
  }
  const b = blurFloat(f, w, h, 4, sigma);
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < out.length; i += 4) {
    const A = b[i + 3];
    const k = A > 0.001 ? 255 / A : 0;
    out[i] = b[i] * k;
    out[i + 1] = b[i + 1] * k;
    out[i + 2] = b[i + 2] * k;
    out[i + 3] = A;
  }
  return { width: w, height: h, data: out };
}

// ---------------------------------------------------------------- masks

/** Bilinear resample of a float mask (0..1). */
export function resizeMask(mask: Float32Array, w: number, h: number, W: number, H: number): Float32Array {
  if (w === W && h === H) return new Float32Array(mask);
  const out = new Float32Array(W * H);
  const sx = w / W;
  const sy = h / H;
  for (let y = 0; y < H; y++) {
    const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(h - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(w - 1, x0 + 1);
      const tx = fx - x0;
      const a = mask[y0 * w + x0] * (1 - tx) + mask[y0 * w + x1] * tx;
      const b = mask[y1 * w + x0] * (1 - tx) + mask[y1 * w + x1] * tx;
      out[y * W + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

/** Alpha channel of an RGBA image as a 0..1 float mask. */
export function alphaMask(img: Rgba): Float32Array {
  const m = new Float32Array(img.width * img.height);
  for (let i = 0; i < m.length; i++) m[i] = img.data[i * 4 + 3] / 255;
  return m;
}

/** Share of the image covered by the mask (pixels > 0.5). */
export function maskCoverage(mask: Float32Array | Uint8Array, threshold = 0.5): number {
  if (!mask.length) return 0;
  let n = 0;
  const t = mask instanceof Uint8Array ? 0 : threshold;
  for (let i = 0; i < mask.length; i++) if (mask[i] > t) n++;
  return n / mask.length;
}

/** Feather a float mask by `px` (Gaussian). */
export function featherMask(mask: Float32Array, w: number, h: number, px: number): Float32Array {
  if (px <= 0) return new Float32Array(mask);
  return blurFloat(mask, w, h, 1, px / 2);
}

/** Binary dilation by a disc of radius `r` (separable square approximation, then a second pass for roundness). */
export function dilateMask(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  if (r < 1) return new Uint8Array(mask);
  const R = Math.round(r);
  const tmp = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  // horizontal run-length max
  for (let y = 0; y < h; y++) {
    let last = -1e9;
    for (let x = 0; x < w; x++) {
      if (mask[y * w + x]) last = x;
      if (x - last <= R) tmp[y * w + x] = 1;
    }
    last = 1e9;
    for (let x = w - 1; x >= 0; x--) {
      if (mask[y * w + x]) last = x;
      if (last - x <= R) tmp[y * w + x] = 1;
    }
  }
  for (let x = 0; x < w; x++) {
    let last = -1e9;
    for (let y = 0; y < h; y++) {
      if (tmp[y * w + x]) last = y;
      if (y - last <= R) out[y * w + x] = 1;
    }
    last = 1e9;
    for (let y = h - 1; y >= 0; y--) {
      if (tmp[y * w + x]) last = y;
      if (last - y <= R) out[y * w + x] = 1;
    }
  }
  return out;
}

// ---------------------------------------------------------------- Auto Focus

export type FocusMode = "subject" | "radial" | "tilt";

export interface AutoFocusOptions {
  mode: FocusMode;
  /** Background blur, 0..30 px at the processed resolution's 1000 px reference. */
  blur: number;
  /** Edge feather, 0..12 px (same reference). */
  feather: number;
  /** Background dim, 0..100. */
  dim?: number;
  /** Background desaturate, 0..100. */
  desaturate?: number;
  /** Swap focus: keep the background sharp and blur the subject. */
  swap?: boolean;
  /** Radial / tilt-shift focus point, 0..1 of the image. */
  focusX?: number;
  focusY?: number;
  /** Radial radius / tilt band half-height, 0..1 of the short side / height. */
  size?: number;
}

/** Scale "px at 1000 px" to this image (tools look the same at preview and full resolution). */
export const refScale = (w: number, h: number) => Math.max(w, h) / 1000;

/** Sharpness weight per pixel (1 = keep sharp, 0 = fully treated). */
export function focusWeights(w: number, h: number, o: AutoFocusOptions, subject: Float32Array | null): Float32Array {
  const k = refScale(w, h);
  const feather = Math.max(0, o.feather) * k;
  let f: Float32Array;
  if (o.mode === "subject" && subject) {
    f = featherMask(subject, w, h, feather);
  } else {
    f = new Float32Array(w * h);
    const fx = (o.focusX ?? 0.5) * w;
    const fy = (o.focusY ?? 0.5) * h;
    const size = Math.max(0.02, o.size ?? 0.25);
    const soft = Math.max(1, feather * 4 + Math.min(w, h) * 0.04);
    if (o.mode === "tilt") {
      const band = size * h;
      for (let y = 0; y < h; y++) {
        const v = 1 - smoothstep(band, band + soft, Math.abs(y - fy));
        f.fill(v, y * w, y * w + w);
      }
    } else {
      const r0 = size * Math.min(w, h);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) f[y * w + x] = 1 - smoothstep(r0, r0 + soft, Math.hypot(x - fx, y - fy));
    }
  }
  if (o.swap) for (let i = 0; i < f.length; i++) f[i] = 1 - f[i];
  return f;
}

/** Blur / dim / desaturate everything outside the focus. All-zero options are an exact identity. */
export function autoFocus(img: Rgba, subject: Float32Array | null, o: AutoFocusOptions): Rgba {
  const dim = (o.dim ?? 0) / 100;
  const desat = (o.desaturate ?? 0) / 100;
  if (o.blur <= 0 && dim <= 0 && desat <= 0) return cloneRgba(img);
  const { width: w, height: h } = img;
  const weights = focusWeights(w, h, o, subject);
  const blurred = o.blur > 0 ? gaussianBlur(img, (o.blur * refScale(w, h)) / 2) : img;
  const out = new Uint8ClampedArray(img.data.length);
  const s = img.data;
  const b = blurred.data;
  for (let p = 0, i = 0; p < weights.length; p++, i += 4) {
    const keep = weights[p];
    let r = b[i];
    let g = b[i + 1];
    let bl = b[i + 2];
    if (desat > 0) {
      const y = luma(r, g, bl);
      r += (y - r) * desat;
      g += (y - g) * desat;
      bl += (y - bl) * desat;
    }
    if (dim > 0) {
      const m = 1 - dim * 0.6;
      r *= m;
      g *= m;
      bl *= m;
    }
    out[i] = s[i] * keep + r * (1 - keep);
    out[i + 1] = s[i + 1] * keep + g * (1 - keep);
    out[i + 2] = s[i + 2] * keep + bl * (1 - keep);
    out[i + 3] = s[i + 3] * keep + b[i + 3] * (1 - keep);
  }
  return { width: w, height: h, data: out };
}

// ---------------------------------------------------------------- Face Retouch

export interface RetouchOptions {
  /** 0..100 each. */
  smoothness: number;
  warmth: number;
  brightness: number;
  clarity: number;
}

/** Soft skin-likelihood (YCbCr box with feathered edges), 0..1. */
export function skinWeight(r: number, g: number, b: number): number {
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  const y = luma(r, g, b);
  const inCb = smoothstep(70, 82, cb) * (1 - smoothstep(122, 134, cb));
  const inCr = smoothstep(128, 140, cr) * (1 - smoothstep(168, 180, cr));
  const inY = smoothstep(30, 60, y);
  return inCb * inCr * inY;
}

/**
 * Edge-preserving skin smoothing (guided by a range kernel on the local mean),
 * plus warmth / brightness / clarity. At all-zero settings the output equals
 * the input byte for byte.
 */
export function faceRetouch(img: Rgba, o: RetouchOptions): Rgba {
  const sm = clamp01(o.smoothness / 100);
  const warm = clamp01(o.warmth / 100);
  const bright = clamp01(o.brightness / 100);
  const clar = clamp01(o.clarity / 100);
  if (sm === 0 && warm === 0 && bright === 0 && clar === 0) return cloneRgba(img);
  const { width: w, height: h, data: s } = img;
  const k = refScale(w, h);
  const smooth = sm > 0 ? gaussianBlur(img, Math.max(0.8, 3.2 * k * (0.5 + sm))) : img;
  const wide = clar > 0 ? gaussianBlur(img, Math.max(2, 14 * k)) : img;
  const out = new Uint8ClampedArray(s.length);
  // Range sigma: differences larger than this are edges (eyes, hair, outlines) and stay crisp.
  const sigmaR = 10 + 16 * sm;
  const inv2s2 = 1 / (2 * sigmaR * sigmaR);
  for (let i = 0; i < s.length; i += 4) {
    let r = s[i];
    let g = s[i + 1];
    let b = s[i + 2];
    if (sm > 0) {
      const sr = smooth.data[i];
      const sg = smooth.data[i + 1];
      const sb = smooth.data[i + 2];
      const d = luma(r, g, b) - luma(sr, sg, sb);
      const edge = Math.exp(-d * d * inv2s2);
      const t = sm * edge * (0.25 + 0.75 * skinWeight(r, g, b));
      r += (sr - r) * t;
      g += (sg - g) * t;
      b += (sb - b) * t;
    }
    if (clar > 0) {
      const amt = clar * 0.6;
      r += (r - wide.data[i]) * amt;
      g += (g - wide.data[i + 1]) * amt;
      b += (b - wide.data[i + 2]) * amt;
    }
    if (warm > 0) {
      r += 18 * warm;
      g += 5 * warm;
      b -= 16 * warm;
    }
    if (bright > 0) {
      const lift = 40 * bright;
      r += lift * (1 - r / 255);
      g += lift * (1 - g / 255);
      b += lift * (1 - b / 255);
    }
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = s[i + 3];
  }
  return { width: w, height: h, data: out };
}

// ---------------------------------------------------------------- Upscale: plan + sharpen / denoise

export const MAX_UPSCALE_EDGE = 4096;

export interface UpscalePlan {
  requested: number;
  /** Effective factor after the 4096 px cap (≥ 1). */
  factor: number;
  width: number;
  height: number;
  capped: boolean;
  /** Progressive ≤ 2× steps (each a high-quality canvas resample). */
  steps: { width: number; height: number }[];
}

/** Exact output size for a 2× / 4× upscale, capped at 4096 px on the long edge. */
export function planUpscale(w: number, h: number, requested: number, cap = MAX_UPSCALE_EDGE): UpscalePlan {
  const long = Math.max(w, h);
  const factor = Math.max(1, Math.min(requested, cap / long));
  const width = Math.max(1, Math.round(w * factor));
  const height = Math.max(1, Math.round(h * factor));
  const steps: { width: number; height: number }[] = [];
  let cw = w;
  let chh = h;
  while (cw < width || chh < height) {
    const nw = Math.min(width, cw * 2);
    const nh = Math.min(height, chh * 2);
    steps.push({ width: Math.round(nw), height: Math.round(nh) });
    cw = nw;
    chh = nh;
  }
  return { requested, factor, width, height, capped: factor < requested, steps };
}

/** Unsharp mask (amount 0..100) plus edge-preserving light denoise (0..50). Zero / zero is an identity. */
export function sharpenDenoise(img: Rgba, sharpness: number, denoise: number): Rgba {
  const amt = clamp01(sharpness / 100) * 1.6;
  const dn = clamp01(denoise / 50);
  if (amt === 0 && dn === 0) return cloneRgba(img);
  const { width: w, height: h, data: s } = img;
  const blur = gaussianBlur(img, 1.2);
  const out = new Uint8ClampedArray(s.length);
  const inv2s2 = 1 / (2 * 14 * 14);
  for (let i = 0; i < s.length; i += 4) {
    let r = s[i];
    let g = s[i + 1];
    let b = s[i + 2];
    const br = blur.data[i];
    const bg = blur.data[i + 1];
    const bb = blur.data[i + 2];
    if (dn > 0) {
      const d = luma(r, g, b) - luma(br, bg, bb);
      const t = dn * Math.exp(-d * d * inv2s2);
      r += (br - r) * t;
      g += (bg - g) * t;
      b += (bb - b) * t;
    }
    if (amt > 0) {
      r += (s[i] - br) * amt;
      g += (s[i + 1] - bg) * amt;
      b += (s[i + 2] - bb) * amt;
    }
    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = s[i + 3];
  }
  return { width: w, height: h, data: out };
}

// ---------------------------------------------------------------- resampling helpers

/** Area-average downscale (exact box filter), used for the bounded inpaint working size. */
export function downscaleRgba(img: Rgba, W: number, H: number): Rgba {
  const { width: w, height: h, data } = img;
  if (W >= w && H >= h) return cloneRgba(img);
  const out = new Float32Array(W * H * 4);
  const cnt = new Float32Array(W * H);
  for (let y = 0; y < h; y++) {
    const Y = Math.min(H - 1, Math.floor((y * H) / h));
    for (let x = 0; x < w; x++) {
      const X = Math.min(W - 1, Math.floor((x * W) / w));
      const o = Y * W + X;
      const i = (y * w + x) * 4;
      const a = data[i + 3] / 255;
      out[o * 4] += data[i] * a;
      out[o * 4 + 1] += data[i + 1] * a;
      out[o * 4 + 2] += data[i + 2] * a;
      out[o * 4 + 3] += data[i + 3];
      cnt[o]++;
    }
  }
  const res = new Uint8ClampedArray(W * H * 4);
  for (let o = 0; o < W * H; o++) {
    const n = cnt[o] || 1;
    const A = out[o * 4 + 3] / n;
    const k = A > 0.001 ? 255 / A / n : 0;
    res[o * 4] = out[o * 4] * k;
    res[o * 4 + 1] = out[o * 4 + 1] * k;
    res[o * 4 + 2] = out[o * 4 + 2] * k;
    res[o * 4 + 3] = A;
  }
  return { width: W, height: H, data: res };
}

/** Max-pool a binary mask down to W × H (a hole pixel anywhere in a cell marks the cell). */
export function downscaleMask(mask: Uint8Array, w: number, h: number, W: number, H: number): Uint8Array {
  if (W >= w && H >= h) return new Uint8Array(mask);
  const out = new Uint8Array(W * H);
  for (let y = 0; y < h; y++) {
    const Y = Math.min(H - 1, Math.floor((y * H) / h));
    for (let x = 0; x < w; x++) if (mask[y * w + x]) out[Y * W + Math.min(W - 1, Math.floor((x * W) / w))] = 1;
  }
  return out;
}

/** Working size: the image scaled so its long edge is at most `max` (never enlarged). */
export function workingSize(w: number, h: number, max: number): { width: number; height: number; scale: number } {
  const scale = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale };
}

// ---------------------------------------------------------------- inpainting

export interface InpaintOptions {
  /** Neighbourhood radius used to estimate each hole pixel (working pixels). */
  radius?: number;
}

/**
 * Telea-style fast-marching inpainting (onion peel): hole pixels are filled in
 * order of their distance to the known region; each takes a distance- and
 * level-weighted average of the known (or already filled) pixels within
 * `radius`. Pixels outside the mask are copied unchanged. A zero mask is an
 * exact identity.
 */
export function inpaint(img: Rgba, mask: Uint8Array, o: InpaintOptions = {}): Rgba {
  const { width: w, height: h } = img;
  const out = cloneRgba(img);
  const d = out.data;
  const n = w * h;
  let holes = 0;
  for (let i = 0; i < n; i++) if (mask[i]) holes++;
  if (!holes) return out;
  if (holes === n) return out; // nothing known to pull from: leave as is
  const R = Math.max(2, Math.round(o.radius ?? 5));
  // level[p]: 0 = known, k = filled in pass k (Infinity = still unknown)
  const level = new Float32Array(n);
  for (let i = 0; i < n; i++) level[i] = mask[i] ? Infinity : 0;
  // BFS frontier: hole pixels touching a known pixel.
  let frontier: number[] = [];
  const queued = new Uint8Array(n);
  const neigh = (p: number, fn: (q: number) => void) => {
    const x = p % w;
    const y = (p - x) / w;
    if (x > 0) fn(p - 1);
    if (x < w - 1) fn(p + 1);
    if (y > 0) fn(p - w);
    if (y < h - 1) fn(p + w);
  };
  for (let p = 0; p < n; p++) {
    if (!mask[p]) continue;
    let touches = false;
    neigh(p, (q) => {
      if (!mask[q]) touches = true;
    });
    if (touches) {
      frontier.push(p);
      queued[p] = 1;
    }
  }
  let pass = 1;
  while (frontier.length) {
    const next: number[] = [];
    const vals = new Float32Array(frontier.length * 4);
    for (let f = 0; f < frontier.length; f++) {
      const p = frontier[f];
      const px = p % w;
      const py = (p - px) / w;
      let sr = 0;
      let sg = 0;
      let sb = 0;
      let sa = 0;
      let sw = 0;
      const x0 = Math.max(0, px - R);
      const x1 = Math.min(w - 1, px + R);
      const y0 = Math.max(0, py - R);
      const y1 = Math.min(h - 1, py + R);
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const q = y * w + x;
          const lv = level[q];
          if (lv >= pass) continue; // unknown, or filled in this same pass
          const dx = x - px;
          const dy = y - py;
          const dd = dx * dx + dy * dy;
          if (dd > R * R || dd === 0) continue;
          // Telea weights: closer, and earlier (more reliable) pixels count more.
          const wt = (1 / dd) * (1 / (1 + (lv > 0 ? lv * 0.15 : 0)));
          const i = q * 4;
          sr += d[i] * wt;
          sg += d[i + 1] * wt;
          sb += d[i + 2] * wt;
          sa += d[i + 3] * wt;
          sw += wt;
        }
      }
      if (sw > 0) {
        vals[f * 4] = sr / sw;
        vals[f * 4 + 1] = sg / sw;
        vals[f * 4 + 2] = sb / sw;
        vals[f * 4 + 3] = sa / sw;
      } else {
        vals[f * 4 + 3] = -1; // no support yet: retry next pass
      }
    }
    for (let f = 0; f < frontier.length; f++) {
      const p = frontier[f];
      if (vals[f * 4 + 3] < 0) {
        next.push(p);
        continue;
      }
      const i = p * 4;
      d[i] = vals[f * 4];
      d[i + 1] = vals[f * 4 + 1];
      d[i + 2] = vals[f * 4 + 2];
      d[i + 3] = vals[f * 4 + 3];
      level[p] = pass;
      neigh(p, (q) => {
        if (level[q] === Infinity && !queued[q]) {
          queued[q] = 1;
          next.push(q);
        }
      });
    }
    // Guard: if nothing was filled this pass, stop (prevents an endless loop on pathological masks).
    if (next.length === frontier.length && next.every((p, i) => p === frontier[i])) break;
    frontier = next;
    pass++;
  }
  return out;
}

/**
 * Write the inpainted working-size patch back into the full-resolution image,
 * ONLY where `maskFull` is set (bilinear sampling of the patch). Unmasked
 * pixels stay byte-for-byte identical.
 */
export function compositeMasked(full: Rgba, patch: Rgba, maskFull: Uint8Array): Rgba {
  const out = cloneRgba(full);
  const { width: W, height: H } = full;
  const { width: w, height: h, data: pd } = patch;
  const sx = w / W;
  const sy = h / H;
  const d = out.data;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      if (!maskFull[p]) continue;
      const fx = Math.min(w - 1, Math.max(0, (x + 0.5) * sx - 0.5));
      const fy = Math.min(h - 1, Math.max(0, (y + 0.5) * sy - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(w - 1, x0 + 1);
      const y1 = Math.min(h - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      const i = p * 4;
      for (let c = 0; c < 4; c++) {
        const a = pd[(y0 * w + x0) * 4 + c] * (1 - tx) + pd[(y0 * w + x1) * 4 + c] * tx;
        const b = pd[(y1 * w + x0) * 4 + c] * (1 - tx) + pd[(y1 * w + x1) * 4 + c] * tx;
        d[i + c] = a * (1 - ty) + b * ty;
      }
    }
  }
  return out;
}

/**
 * Full pipeline used by Magic Eraser / Magic Grab / Grab Text: dilate the
 * hole, inpaint at a bounded working size, composite only the hole back at
 * full resolution.
 */
export function inpaintFull(full: Rgba, mask: Uint8Array, opts: { maxWork?: number; dilate?: number; radius?: number } = {}): Rgba {
  const { width: W, height: H } = full;
  const hole = dilateMask(mask, W, H, opts.dilate ?? 2);
  if (!hole.some((v) => v)) return cloneRgba(full);
  const ws = workingSize(W, H, opts.maxWork ?? 1024);
  const small = ws.scale < 1 ? downscaleRgba(full, ws.width, ws.height) : cloneRgba(full);
  const smallMask = ws.scale < 1 ? downscaleMask(hole, W, H, ws.width, ws.height) : hole;
  const patched = inpaint(small, smallMask, { radius: opts.radius ?? 5 });
  return compositeMasked(full, patched, hole);
}

/** Subject layer for Magic Grab: the source with its alpha multiplied by the (resized) subject mask. */
export function applyMaskAlpha(img: Rgba, mask: Float32Array): Rgba {
  const out = cloneRgba(img);
  for (let p = 0; p < mask.length; p++) out.data[p * 4 + 3] = Math.round(out.data[p * 4 + 3] * clamp01(mask[p]));
  return out;
}

/** True when any pixel is not fully opaque (output must keep alpha: PNG). */
export function hasAlpha(img: Rgba): boolean {
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 255) return true;
  return false;
}
