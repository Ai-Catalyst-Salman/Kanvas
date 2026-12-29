import { blurFloat, skinWeight, type Rgba } from "../imageTools/core";

/**
 * Batch 31: the Adjust panel's real pixel engine (pure, deterministic, dependency-free; runs in the image
 * worker for full-resolution commits and on a ≤ 720 px proxy for the live drag preview).
 *
 * Per pixel, in order: white balance (Temperature R↔B, Tint G↔R/B) → Brightness / Contrast (the same
 * formulas as CSS `brightness()` / `contrast()`, so the "All" area's CSS path and the masked pixel path
 * agree) → tone (Highlights / Shadows / Whites / Blacks: luminance-weighted, added equally to R, G, B so
 * greys stay neutral) → Vibrance (low-saturation pixels gain most, skin protected) → Saturation →
 * Colour edit (HSL, cosine hue window × chroma weight per swatch) → Invert. Then the spatial Texture
 * pass on luminance only: Sharpness (unsharp mask), Clarity (wide midtone local contrast), Vignette
 * (elliptical falloff). Foreground / Background scopes blend with the subject alpha; where the blend
 * weight is 0 the original bytes are kept exactly. All-neutral params return a byte-identical copy.
 */

export type AdjustArea = "all" | "background" | "foreground";

export interface ColorEdit {
  /** The picked swatch (#rrggbb) and its HSL hue in degrees. */
  targetHex: string;
  targetHue: number;
  /** -100..100 each. */
  hue: number;
  saturation: number;
  lightness: number;
}

export interface AdjustParams {
  scope?: AdjustArea;
  temperature?: number;
  tint?: number;
  brightness?: number;
  contrast?: number;
  highlights?: number;
  shadows?: number;
  whites?: number;
  blacks?: number;
  vibrance?: number;
  saturation?: number;
  invert?: boolean;
  colorEdits?: ColorEdit[];
  sharpness?: number;
  clarity?: number;
  vignette?: number;
}

export type AdjustKey = "temperature" | "tint" | "brightness" | "contrast" | "highlights" | "shadows" | "whites" | "blacks" | "vibrance" | "saturation" | "sharpness" | "clarity" | "vignette";

export interface AdjustSliderDef {
  key: AdjustKey;
  label: string;
  min: number;
  max: number;
  group: "White balance" | "Light" | "Colour" | "Texture";
}

/** The 13 sliders, in Canva's panel order. */
export const ADJUST_SLIDERS: AdjustSliderDef[] = [
  { key: "temperature", label: "Temperature", min: -100, max: 100, group: "White balance" },
  { key: "tint", label: "Tint", min: -100, max: 100, group: "White balance" },
  { key: "brightness", label: "Brightness", min: -100, max: 100, group: "Light" },
  { key: "contrast", label: "Contrast", min: -100, max: 100, group: "Light" },
  { key: "highlights", label: "Highlights", min: -100, max: 100, group: "Light" },
  { key: "shadows", label: "Shadows", min: -100, max: 100, group: "Light" },
  { key: "whites", label: "Whites", min: -100, max: 100, group: "Light" },
  { key: "blacks", label: "Blacks", min: -100, max: 100, group: "Light" },
  { key: "vibrance", label: "Vibrance", min: -100, max: 100, group: "Colour" },
  { key: "saturation", label: "Saturation", min: -100, max: 100, group: "Colour" },
  { key: "sharpness", label: "Sharpness", min: 0, max: 100, group: "Texture" },
  { key: "clarity", label: "Clarity", min: -100, max: 100, group: "Texture" },
  { key: "vignette", label: "Vignette", min: 0, max: 100, group: "Texture" },
];

export const ADJUST_KEYS = ADJUST_SLIDERS.map((s) => s.key);
export const MAX_COLOR_EDITS = 5;
const HEX = /^#[0-9a-f]{6}$/i;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

const activeEdit = (e: ColorEdit) => !!e && (e.hue !== 0 || e.saturation !== 0 || e.lightness !== 0);

/** True when the params change nothing (the engine then returns a byte-identical copy). */
export function isNeutralAdjust(p: AdjustParams | null | undefined): boolean {
  if (!p) return true;
  return ADJUST_KEYS.every((k) => !p[k]) && !p.invert && !(p.colorEdits ?? []).some(activeEdit);
}

/** Clamp / drop anything out of range (worker messages and stored documents are untrusted). */
export function sanitizeAdjust(p: unknown): AdjustParams {
  const src = (p && typeof p === "object" ? p : {}) as Record<string, unknown>;
  const out: AdjustParams = {};
  for (const s of ADJUST_SLIDERS) {
    const v = src[s.key];
    if (typeof v === "number" && Number.isFinite(v) && v !== 0) out[s.key] = Math.round(Math.min(s.max, Math.max(s.min, v)));
  }
  if (src.invert === true) out.invert = true;
  if (src.scope === "foreground" || src.scope === "background" || src.scope === "all") out.scope = src.scope;
  if (Array.isArray(src.colorEdits)) {
    const edits: ColorEdit[] = [];
    for (const e of src.colorEdits.slice(0, MAX_COLOR_EDITS) as Record<string, unknown>[]) {
      if (!e || typeof e.targetHex !== "string" || !HEX.test(e.targetHex)) continue;
      const n = (v: unknown, lo: number, hi: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : 0);
      const edit = { targetHex: e.targetHex.toLowerCase(), targetHue: n(e.targetHue, 0, 360), hue: Math.round(n(e.hue, -100, 100)), saturation: Math.round(n(e.saturation, -100, 100)), lightness: Math.round(n(e.lightness, -100, 100)) };
      if (activeEdit(edit)) edits.push(edit);
    }
    if (edits.length) out.colorEdits = edits;
  }
  return out;
}

// ---------------------------------------------------------------- colour helpers

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r: number, g: number, b: number) => "#" + [r, g, b].map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("");

/** RGB 0..1 → HSL (h degrees 0..360, s / l 0..1). */
export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (d < 1e-6) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let h: number;
  if (mx === r) h = ((g - b) / d) % 6;
  else if (mx === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return [h, Math.min(1, s), l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hh = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x];
  const m = l - c / 2;
  return [r + m, g + m, b + m];
}

/** Circular hue distance in degrees (0..180). */
export const hueDistance = (a: number, b: number) => {
  const d = Math.abs((((a - b) % 360) + 360) % 360);
  return d > 180 ? 360 - d : d;
};

/** Half-width of the selective colour hue window (degrees) and the chroma ramp that ignores greys / pastels. */
export const COLOR_EDIT_WINDOW = 40;
/** Weight of a pixel (hue h, RGB chroma c 0..1) for a swatch at `target` hue: cosine window × chroma ramp. */
export function colorEditWeight(h: number, chroma: number, target: number): number {
  const d = hueDistance(h, target);
  if (d >= COLOR_EDIT_WINDOW) return 0;
  return 0.5 * (1 + Math.cos((Math.PI * d) / COLOR_EDIT_WINDOW)) * smooth(0.2, 0.45, chroma);
}

// ---------------------------------------------------------------- the per-pixel pipeline

/** Apply one parameter set to the whole image (no scope). Alpha is never changed. */
function applyGlobal(img: Rgba, p: AdjustParams): Uint8ClampedArray {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const out = new Uint8ClampedArray(data);
  const t = (p.temperature ?? 0) / 100;
  const ti = (p.tint ?? 0) / 100;
  const br = 1 + (p.brightness ?? 0) / 100;
  const ct = 1 + (p.contrast ?? 0) / 100;
  const hl = (p.highlights ?? 0) / 100;
  const sh = (p.shadows ?? 0) / 100;
  const wh = (p.whites ?? 0) / 100;
  const bk = (p.blacks ?? 0) / 100;
  const vib = (p.vibrance ?? 0) / 100;
  const sat = 1 + (p.saturation ?? 0) / 100;
  const edits = (p.colorEdits ?? []).filter(activeEdit);
  const inv = !!p.invert;
  const perPixel = t || ti || br !== 1 || ct !== 1 || hl || sh || wh || bk || vib || sat !== 1 || edits.length || inv;
  if (perPixel) {
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      let r = data[o] / 255;
      let g = data[o + 1] / 255;
      let b = data[o + 2] / 255;
      // White balance: warm = R up / B down; tint + = magenta (G down, R/B slightly up).
      if (t) {
        r *= 1 + 0.2 * t;
        g *= 1 + 0.03 * t;
        b *= 1 - 0.2 * t;
      }
      if (ti) {
        g *= 1 - 0.16 * ti;
        r *= 1 + 0.05 * ti;
        b *= 1 + 0.05 * ti;
      }
      if (br !== 1) {
        r *= br;
        g *= br;
        b *= br;
      }
      if (ct !== 1) {
        r = (r - 0.5) * ct + 0.5;
        g = (g - 0.5) * ct + 0.5;
        b = (b - 0.5) * ct + 0.5;
      }
      if (hl || sh || wh || bk) {
        const L = clamp01(lum(r, g, b));
        const dl =
          0.3 * hl * smooth(0.45, 1, L) * (hl < 0 ? L : 1) +
          0.3 * sh * (1 - smooth(0, 0.55, L)) * (sh > 0 ? 1 - L : 1) +
          0.22 * wh * smooth(0.7, 1, L) +
          0.22 * bk * (1 - smooth(0, 0.3, L));
        r += dl;
        g += dl;
        b += dl;
      }
      if (vib) {
        const mx = Math.max(r, g, b);
        const mn = Math.min(r, g, b);
        const s = clamp01(mx - mn);
        const skin = vib > 0 ? skinWeight(r * 255, g * 255, b * 255) : 0;
        const f = 1 + vib * (vib > 0 ? (1 - s) * (1 - 0.6 * skin) : 1);
        const L = lum(r, g, b);
        r = L + (r - L) * f;
        g = L + (g - L) * f;
        b = L + (b - L) * f;
      }
      if (sat !== 1) {
        const L = lum(r, g, b);
        r = L + (r - L) * sat;
        g = L + (g - L) * sat;
        b = L + (b - L) * sat;
      }
      if (edits.length) {
        r = clamp01(r);
        g = clamp01(g);
        b = clamp01(b);
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (chroma > 0.05) {
          let [hh, ss, ll] = rgbToHsl(r, g, b);
          let touched = false;
          for (const e of edits) {
            const wgt = colorEditWeight(hh, chroma, e.targetHue);
            if (wgt <= 0) continue;
            touched = true;
            hh += (e.hue / 100) * 90 * wgt;
            ss = clamp01(ss * (1 + (e.saturation / 100) * wgt));
            ll = clamp01(ll + (e.lightness / 100) * 0.35 * wgt * (e.lightness > 0 ? 1 - ll : ll) * 2);
          }
          if (touched) [r, g, b] = hslToRgb(hh, ss, ll);
        }
      }
      if (inv) {
        r = 1 - clamp01(r);
        g = 1 - clamp01(g);
        b = 1 - clamp01(b);
      }
      out[o] = Math.round(clamp01(r) * 255);
      out[o + 1] = Math.round(clamp01(g) * 255);
      out[o + 2] = Math.round(clamp01(b) * 255);
    }
  }
  const sharp = (p.sharpness ?? 0) / 100;
  const clar = (p.clarity ?? 0) / 100;
  const vig = (p.vignette ?? 0) / 100;
  if (sharp || clar) texture(out, w, h, sharp, clar);
  if (vig) vignette(out, w, h, vig);
  return out;
}

/** Luminance-only unsharp mask (Sharpness) and wide midtone local contrast (Clarity), in place. */
function texture(px: Uint8ClampedArray, w: number, h: number, sharp: number, clar: number) {
  const n = w * h;
  const L = new Float32Array(n);
  for (let i = 0; i < n; i++) L[i] = lum(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  const scale = Math.max(w, h) / 1000;
  const fine = sharp ? blurFloat(L, w, h, 1, Math.max(0.8, 1.2 * scale)) : null;
  const wide = clar ? blurFloat(L, w, h, 1, Math.max(3, 0.02 * Math.min(w, h))) : null;
  for (let i = 0; i < n; i++) {
    const l = L[i];
    let d = 0;
    if (fine) d += sharp * 1.4 * (l - fine[i]);
    if (wide) {
      const m = l / 255;
      d += clar * 0.8 * 4 * m * (1 - m) * (l - wide[i]);
    }
    if (!d) continue;
    const o = i * 4;
    px[o] = px[o] + d;
    px[o + 1] = px[o + 1] + d;
    px[o + 2] = px[o + 2] + d;
  }
}

/** Elliptical radial darkening: centre untouched, corners darkest. */
function vignette(px: Uint8ClampedArray, w: number, h: number, amount: number) {
  const cx = (w - 1) / 2;
  const cy = (h - 1) / 2;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dx = cx ? (x - cx) / cx : 0;
      const dy = cy ? (y - cy) / cy : 0;
      const d = Math.sqrt(dx * dx + dy * dy) / Math.SQRT2;
      const f = 1 - amount * 0.75 * smooth(0.35, 1, d);
      if (f >= 1) continue;
      const o = (y * w + x) * 4;
      px[o] = px[o] * f;
      px[o + 1] = px[o + 1] * f;
      px[o + 2] = px[o + 2] * f;
    }
}

/**
 * Apply `p` to `src`. With scope "foreground" / "background", `subjectAlpha` (0..1, src-sized) weights the
 * change per pixel (alpha / 1 − alpha); a pixel whose weight is 0 keeps its exact original bytes. A scoped
 * call without a mask changes nothing.
 */
export function applyAdjustments(src: Rgba, p: AdjustParams, subjectAlpha?: Float32Array | null): Rgba {
  const n = src.width * src.height;
  if (isNeutralAdjust(p)) return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
  const scope = p.scope ?? "all";
  if (scope !== "all" && (!subjectAlpha || subjectAlpha.length !== n)) return { width: src.width, height: src.height, data: new Uint8ClampedArray(src.data) };
  const adj = applyGlobal(src, p);
  if (scope === "all") return { width: src.width, height: src.height, data: adj };
  const out = new Uint8ClampedArray(src.data);
  const a = subjectAlpha as Float32Array;
  for (let i = 0; i < n; i++) {
    const m = scope === "foreground" ? clamp01(a[i]) : 1 - clamp01(a[i]);
    if (m <= 0) continue;
    const o = i * 4;
    if (m >= 1) {
      out[o] = adj[o];
      out[o + 1] = adj[o + 1];
      out[o + 2] = adj[o + 2];
      continue;
    }
    out[o] = Math.round(src.data[o] + (adj[o] - src.data[o]) * m);
    out[o + 1] = Math.round(src.data[o + 1] + (adj[o + 1] - src.data[o + 1]) * m);
    out[o + 2] = Math.round(src.data[o + 2] + (adj[o + 2] - src.data[o + 2]) * m);
  }
  return { width: src.width, height: src.height, data: out };
}

/** The stored per-area sets ("All" first, then the masked Foreground / Background sets). */
export interface AdjustLayers {
  all?: AdjustParams;
  foreground?: AdjustParams;
  background?: AdjustParams;
}

export const layersNeutral = (l: AdjustLayers | null | undefined) => !l || (isNeutralAdjust(l.all) && isNeutralAdjust(l.foreground) && isNeutralAdjust(l.background));
export const layersNeedMask = (l: AdjustLayers | null | undefined) => !!l && (!isNeutralAdjust(l.foreground) || !isNeutralAdjust(l.background));

export function sanitizeLayers(l: unknown): AdjustLayers {
  const src = (l && typeof l === "object" ? l : {}) as Record<string, unknown>;
  const out: AdjustLayers = {};
  for (const k of ["all", "foreground", "background"] as const) {
    const p = sanitizeAdjust(src[k]);
    delete p.scope;
    if (!isNeutralAdjust(p)) out[k] = p;
  }
  return out;
}

/** All → Foreground (masked) → Background (masked). */
export function applyAdjustLayers(src: Rgba, layers: AdjustLayers, subjectAlpha?: Float32Array | null): Rgba {
  let img = applyAdjustments(src, { ...layers.all, scope: "all" });
  if (!isNeutralAdjust(layers.foreground)) img = applyAdjustments(img, { ...layers.foreground, scope: "foreground" }, subjectAlpha);
  if (!isNeutralAdjust(layers.background)) img = applyAdjustments(img, { ...layers.background, scope: "background" }, subjectAlpha);
  return img;
}

// ---------------------------------------------------------------- Auto-adjust

/** Luminance percentile (0..1) of opaque pixels; `hist` has 256 bins. */
function percentile(hist: Uint32Array, total: number, q: number): number {
  let acc = 0;
  const want = q * total;
  for (let i = 0; i < 256; i++) {
    acc += hist[i];
    if (acc >= want) return i / 255;
  }
  return 1;
}

/**
 * Natural starter values: brightness toward a 0.5 median (capped so p98 stays ≤ 0.96), contrast stretching
 * p2..p98 toward 0.04..0.96 (never past it, using the engine's own formulas), grey-world white balance,
 * gentle highlight recovery / shadow lift near clipping and a little vibrance for flat colour.
 */
export function computeAutoAdjust(img: Rgba): AdjustParams {
  const { data } = img;
  const n = img.width * img.height;
  const hist = new Uint32Array(256);
  let sr = 0;
  let sg = 0;
  let sb = 0;
  let ssat = 0;
  let cnt = 0;
  const step = Math.max(1, Math.floor(n / 200_000));
  for (let i = 0; i < n; i += step) {
    const o = i * 4;
    if (data[o + 3] < 16) continue;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    hist[Math.round(lum(r, g, b))]++;
    sr += r;
    sg += g;
    sb += b;
    ssat += (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
    cnt++;
  }
  if (!cnt) return {};
  const p2 = percentile(hist, cnt, 0.02);
  const p50 = percentile(hist, cnt, 0.5);
  const p98 = percentile(hist, cnt, 0.98);
  const clampI = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)));
  // Brightness (multiplicative, like CSS): toward a 0.5 median, with highlight headroom.
  let bf = p50 > 0.02 ? 0.5 / p50 : 1.5;
  bf = 1 + (bf - 1) * 0.6;
  if (p98 > 0) bf = Math.min(bf, 0.96 / p98);
  bf = Math.max(0.6, Math.min(1.6, bf));
  const brightness = clampI((bf - 1) * 100, -40, 60);
  const b2 = p2 * (1 + brightness / 100);
  const b98 = p98 * (1 + brightness / 100);
  // Contrast around 0.5, as far as both ends stay inside 0.04..0.96.
  const range = Math.max(0.02, b98 - b2);
  let cf = Math.min(1.8, 0.85 / range);
  if (b98 > 0.5) cf = Math.min(cf, 0.46 / (b98 - 0.5));
  if (b2 < 0.5) cf = Math.min(cf, 0.46 / (0.5 - b2));
  const contrast = clampI((cf - 1) * 100 * 0.9, -30, 60);
  const mr = sr / cnt;
  const mg = sg / cnt;
  const mb = sb / cnt;
  const avg = Math.max(1, (mr + mg + mb) / 3);
  const temperature = clampI(((mb - mr) / avg) * 160, -40, 40);
  const tint = clampI(((mg - (mr + mb) / 2) / avg) * 200, -30, 30);
  const highlights = p98 > 0.94 ? clampI(-(p98 - 0.94) * 600, -35, 0) : 0;
  const shadows = p2 < 0.04 ? clampI((0.04 - p2) * 500, 0, 25) : 0;
  const vibrance = ssat / cnt < 0.18 ? 15 : 0;
  const out: AdjustParams = { brightness, contrast, temperature, tint, highlights, shadows, whites: 0, blacks: 0, vibrance };
  for (const k of Object.keys(out) as AdjustKey[]) if (out[k] === 0) delete out[k];
  return out;
}

// ---------------------------------------------------------------- dominant colours

export interface Swatch {
  hex: string;
  hue: number;
  /** Share of the sampled opaque pixels (0..1). */
  share: number;
}

/**
 * Up to `maxColors` distinct dominant colours: 4-bit-per-channel histogram of up to ~60k opaque samples,
 * greedy picks by population with an RGB distance floor (no near-duplicates), refined by two k-means
 * passes over the samples. Ignores near-transparent pixels and bins under 0.5 % of the samples.
 */
export function extractDominantColors(img: Rgba, maxColors = 5): Swatch[] {
  const { data } = img;
  const n = img.width * img.height;
  const step = Math.max(1, Math.floor(n / 60_000));
  const samples: number[] = [];
  const bins = new Map<number, { c: number; r: number; g: number; b: number }>();
  for (let i = 0; i < n; i += step) {
    const o = i * 4;
    if (data[o + 3] < 128) continue;
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    samples.push(r, g, b);
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const e = bins.get(key) ?? { c: 0, r: 0, g: 0, b: 0 };
    e.c++;
    e.r += r;
    e.g += g;
    e.b += b;
    bins.set(key, e);
  }
  const total = samples.length / 3;
  if (!total) return [];
  const MIN_DIST = 56;
  const d2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  const centres: number[][] = [];
  for (const e of [...bins.values()].sort((a, b) => b.c - a.c)) {
    if (e.c < total * 0.005 || centres.length >= maxColors) break;
    const c = [e.r / e.c, e.g / e.c, e.b / e.c];
    if (centres.every((k) => d2(k, c) >= MIN_DIST * MIN_DIST)) centres.push(c);
  }
  const counts = new Array(centres.length).fill(0);
  for (let pass = 0; pass < 2; pass++) {
    const acc = centres.map(() => [0, 0, 0]);
    counts.fill(0);
    for (let s = 0; s < samples.length; s += 3) {
      const px = [samples[s], samples[s + 1], samples[s + 2]];
      let best = 0;
      let bd = Infinity;
      centres.forEach((k, i) => {
        const d = d2(k, px);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      // Samples far from every centre don't drag it (keeps swatches crisp).
      if (bd > MIN_DIST * MIN_DIST * 1.5) continue;
      acc[best][0] += px[0];
      acc[best][1] += px[1];
      acc[best][2] += px[2];
      counts[best]++;
    }
    centres.forEach((k, i) => {
      if (counts[i]) for (let c = 0; c < 3; c++) k[c] = acc[i][c] / counts[i];
    });
  }
  return centres
    .map((k, i) => ({ hex: rgbToHex(k[0], k[1], k[2]), hue: Math.round(rgbToHsl(k[0] / 255, k[1] / 255, k[2] / 255)[0] * 10) / 10, share: counts[i] / total }))
    .sort((a, b) => b.share - a.share);
}
