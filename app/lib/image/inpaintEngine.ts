import { dilateMask, downscaleRgba, inpaint as diffusionFill, type Rgba } from "../imageTools/core";

/**
 * Batch 29: structure-preserving, multi-scale exemplar inpainting (Magic Eraser, Magic Grab background,
 * Grab Text clean-up). Pure and deterministic (seeded PRNG): Rgba + hole mask in → Rgba out; runs in
 * the image worker.
 *
 * 1. Region of interest: the hole's bounding box plus context (≥ 48 px or the hole size), so cost
 *    scales with the hole, not the photo. The ROI is processed at most 2048 px (and with a bounded
 *    number of hole pixels); the fill is sampled back into the full-resolution hole only.
 * 2. Pyramid: halve (hole-aware averaging: hole pixels never leak colour) until the hole spans ≤ 16 px
 *    (at most 5 levels). The coarsest level starts from a boundary-weighted onion-peel diffusion, so
 *    there is never a grey void.
 * 3. Coarse → fine PatchMatch (Barnes et al.): every hole pixel's patch (5×5 fast / 7×7 high) gets a
 *    nearest neighbour among fully-known source patches by propagation (alternating scan order) and
 *    random search (halving radius); EM-style voting rebuilds the hole, weighting patches by
 *    similarity and boundary priority (patches holding more known pixels count more). The final level
 *    copies best-patch centres (sharp texture, no averaging blur).
 * 4. Seam blending: a membrane (Laplace) correction of the colour offset measured along the hole edge,
 *    applied only in a 3 px collar inside the hole, so lighting and gradients join without a seam.
 * 5. Every pixel outside the (dilated) hole is copied byte for byte from the input.
 *
 * Batch 31 (border-safe fill): before PatchMatch the hole's perimeter ring (6 working px of known pixels)
 * is measured: per-channel median, colour spread (90th percentile distance to the median) and luminance
 * spread. When the perimeter is smooth (a flat / softly textured interior, e.g. beige inside an ornate
 * frame), source patches must be perimeter-consistent: mean colour near the median, low variance, and
 * inside a locality band around the hole; the start guess is a harmonic (Laplace) fill, and any filled
 * pixel far from that harmonic fill is replaced by it. Distant high-contrast frames / borders can no
 * longer be copied into the middle. Textured perimeters keep the Batch 29 search, with a soft penalty
 * for source patches whose colour lies outside the perimeter's range.
 */

export interface InpaintEngineOptions {
  /** "fast" = 5×5 patches, fewer iterations; "high" = 7×7, more iterations. */
  quality?: "fast" | "high";
  /** Dilate the mask by this many px first (covers anti-aliased fringes). Default 2. */
  dilate?: number;
  /** Long edge of the processed region (default 2048). */
  maxWork?: number;
  /** Most hole pixels processed at full detail (bounds time / memory; larger holes run scaled). */
  maxHolePixels?: number;
  seed?: number;
  /** Polled between iterations; true → stop with an AbortError. */
  shouldStop?: () => boolean;
  onProgress?: (f: number) => void;
}

export class InpaintCancelled extends Error {
  name = "AbortError";
  constructor() {
    super("Cancelled");
  }
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Level {
  w: number;
  h: number;
  /** Float RGBA 0..255. */
  px: Float32Array;
  hole: Uint8Array;
}

/** Hole bounding box (inclusive) or null. */
export function holeBounds(mask: Uint8Array, w: number, h: number): { x0: number; y0: number; x1: number; y1: number; count: number } | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  let count = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (mask[y * w + x]) {
        count++;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  return x1 < 0 ? null : { x0, y0, x1, y1, count };
}

/** 2× hole-aware downsample: known pixels average known children only; a parent is a hole if ≥ 1 child is. */
function halve(l: Level): Level {
  const w = Math.max(1, Math.ceil(l.w / 2));
  const h = Math.max(1, Math.ceil(l.h / 2));
  const px = new Float32Array(w * h * 4);
  const hole = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let n = 0;
      let any = 0;
      const acc = [0, 0, 0, 0];
      for (let dy = 0; dy < 2; dy++)
        for (let dx = 0; dx < 2; dx++) {
          const sx = Math.min(l.w - 1, x * 2 + dx);
          const sy = Math.min(l.h - 1, y * 2 + dy);
          const p = sy * l.w + sx;
          if (l.hole[p]) {
            any = 1;
            continue;
          }
          for (let c = 0; c < 4; c++) acc[c] += l.px[p * 4 + c];
          n++;
        }
      const o = (y * w + x) * 4;
      if (n) for (let c = 0; c < 4; c++) px[o + c] = acc[c] / n;
      hole[y * w + x] = any || !n ? 1 : 0;
    }
  return { w, h, px, hole };
}

/** Source patch centres whose whole (2r+1)² window is known and inside the image. */
function validSources(hole: Uint8Array, w: number, h: number, r: number): Uint8Array {
  // Integral image of the hole.
  const S = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += hole[y * w + x];
      S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + row;
    }
  }
  const ok = new Uint8Array(w * h);
  for (let y = r; y < h - r; y++)
    for (let x = r; x < w - r; x++) {
      const a = S[(y - r) * (w + 1) + (x - r)];
      const b = S[(y - r) * (w + 1) + (x + r + 1)];
      const c = S[(y + r + 1) * (w + 1) + (x - r)];
      const d = S[(y + r + 1) * (w + 1) + (x + r + 1)];
      if (d - b - c + a === 0) ok[y * w + x] = 1;
    }
  return ok;
}

/** Perimeter statistics of a hole (working scale). */
export interface PerimeterStats {
  median: [number, number, number];
  /** 90th percentile of the ring's RGB distance to the median. */
  spread: number;
  /** Standard deviation of the ring's luminance. */
  lumaStd: number;
  smooth: boolean;
}

/** A perimeter is "smooth" (flat / softly textured) at or below this colour spread. */
export const SMOOTH_PERIMETER = 30;

/** Chessboard distance (in px) of every pixel from the hole, capped at `cap` (hole = 0). Two-pass chamfer. */
export function distanceFromHole(hole: Uint8Array, w: number, h: number, cap: number): Uint8Array {
  const d = new Uint8Array(w * h);
  const C = Math.min(254, cap);
  for (let p = 0; p < w * h; p++) d[p] = hole[p] ? 0 : C + 1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      let v = d[p];
      if (x > 0) v = Math.min(v, d[p - 1] + 1);
      if (y > 0) {
        v = Math.min(v, d[p - w] + 1);
        if (x > 0) v = Math.min(v, d[p - w - 1] + 1);
        if (x < w - 1) v = Math.min(v, d[p - w + 1] + 1);
      }
      d[p] = v;
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const p = y * w + x;
      let v = d[p];
      if (x < w - 1) v = Math.min(v, d[p + 1] + 1);
      if (y < h - 1) {
        v = Math.min(v, d[p + w] + 1);
        if (x < w - 1) v = Math.min(v, d[p + w + 1] + 1);
        if (x > 0) v = Math.min(v, d[p + w - 1] + 1);
      }
      d[p] = v;
    }
  return d;
}

/** Median colour, spread and smoothness of the known ring 1..`ring` px around the hole. */
export function perimeterStats(L: { w: number; h: number; px: Float32Array; hole: Uint8Array }, ring = 6): PerimeterStats | null {
  const { w, h, px, hole } = L;
  const d = distanceFromHole(hole, w, h, ring);
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const idx: number[] = [];
  for (let p = 0; p < w * h; p++)
    if (d[p] >= 1 && d[p] <= ring) {
      idx.push(p);
      for (let c = 0; c < 3; c++) hist[c][Math.max(0, Math.min(255, Math.round(px[p * 4 + c])))]++;
    }
  if (idx.length < 8) return null;
  const median = hist.map((hc) => {
    let acc = 0;
    for (let i = 0; i < 256; i++) {
      acc += hc[i];
      if (acc * 2 >= idx.length) return i;
    }
    return 255;
  }) as [number, number, number];
  const dists = new Float32Array(idx.length);
  let ls = 0;
  let ls2 = 0;
  idx.forEach((p, k) => {
    const r = px[p * 4];
    const g = px[p * 4 + 1];
    const b = px[p * 4 + 2];
    dists[k] = Math.sqrt((r - median[0]) ** 2 + (g - median[1]) ** 2 + (b - median[2]) ** 2);
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    ls += l;
    ls2 += l * l;
  });
  dists.sort();
  const spread = dists[Math.min(dists.length - 1, Math.floor(dists.length * 0.9))];
  const mean = ls / idx.length;
  const lumaStd = Math.sqrt(Math.max(0, ls2 / idx.length - mean * mean));
  return { median, spread, lumaStd, smooth: spread <= SMOOTH_PERIMETER };
}

/** Source gating for one level: which patch centres may be copied, plus a soft colour penalty. */
interface Gate {
  valid: Uint8Array;
  pen: Float32Array | null;
}

/**
 * Perimeter-consistent sources. Smooth perimeter: a patch is allowed only if its mean colour is within
 * `tol` of the perimeter median, its luminance std is low, and it lies within the locality band; if
 * too few qualify, every valid patch stays allowed with a strong colour penalty. Textured perimeter:
 * all valid patches, softly penalised by how far their mean colour falls outside the perimeter range.
 */
export function perimeterGate(L: Level, r: number, st: PerimeterStats, band: number): Gate {
  const { w, h, px, hole } = L;
  const valid = validSources(hole, w, h, r);
  const W1 = w + 1;
  const S = [new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1)), new Float64Array(W1 * (h + 1))];
  for (let y = 0; y < h; y++) {
    const row = [0, 0, 0, 0];
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      row[0] += px[i];
      row[1] += px[i + 1];
      row[2] += px[i + 2];
      row[3] += l * l;
      for (let c = 0; c < 4; c++) S[c][(y + 1) * W1 + x + 1] = S[c][y * W1 + x + 1] + row[c];
    }
  }
  const box = (c: number, x: number, y: number) => S[c][(y + r + 1) * W1 + x + r + 1] - S[c][(y - r) * W1 + x + r + 1] - S[c][(y + r + 1) * W1 + x - r] + S[c][(y - r) * W1 + x - r];
  const area = (2 * r + 1) * (2 * r + 1);
  const near = st.smooth ? distanceFromHole(hole, w, h, band) : null;
  const tol = st.smooth ? Math.max(14, 1.6 * st.spread) : Math.max(40, 1.5 * st.spread);
  const stdTol = Math.max(10, 2.5 * st.lumaStd);
  const pen = new Float32Array(w * h);
  const allowed = new Uint8Array(w * h);
  let nAllowed = 0;
  let nValid = 0;
  for (let y = r; y < h - r; y++)
    for (let x = r; x < w - r; x++) {
      const p = y * w + x;
      if (!valid[p]) continue;
      nValid++;
      const mr = box(0, x, y) / area;
      const mg = box(1, x, y) / area;
      const mb = box(2, x, y) / area;
      const md = Math.sqrt((mr - st.median[0]) ** 2 + (mg - st.median[1]) ** 2 + (mb - st.median[2]) ** 2);
      const over = Math.max(0, md - tol);
      if (!st.smooth) {
        pen[p] = 0.5 * over * over;
        continue;
      }
      const ml = 0.299 * mr + 0.587 * mg + 0.114 * mb;
      const std = Math.sqrt(Math.max(0, box(3, x, y) / area - ml * ml));
      pen[p] = 2 * over * over;
      if (over === 0 && std <= stdTol && (near as Uint8Array)[p] <= band) {
        allowed[p] = 1;
        nAllowed++;
      }
    }
  if (!st.smooth) return { valid, pen };
  return nAllowed >= Math.min(8, nValid) && nAllowed > 0 ? { valid: allowed, pen } : { valid, pen };
}

/** Gauss-Seidel harmonic (Laplace) fill of the hole's RGB, starting from `px` (known pixels fixed). */
export function harmonicFill(L: Level, iters: number): Float32Array {
  const { w, h, px, hole } = L;
  const f = new Float32Array(w * h * 3);
  for (let p = 0; p < w * h; p++) for (let c = 0; c < 3; c++) f[p * 3 + c] = px[p * 4 + c];
  const list: number[] = [];
  for (let p = 0; p < w * h; p++) if (hole[p]) list.push(p);
  for (let it = 0; it < iters; it++)
    for (const p of list) {
      const x = p % w;
      const y = (p - x) / w;
      let k = 0;
      let a0 = 0;
      let a1 = 0;
      let a2 = 0;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q < 0) continue;
        a0 += f[q * 3];
        a1 += f[q * 3 + 1];
        a2 += f[q * 3 + 2];
        k++;
      }
      if (!k) continue;
      f[p * 3] = a0 / k;
      f[p * 3 + 1] = a1 / k;
      f[p * 3 + 2] = a2 / k;
    }
  return f;
}

/**
 * Cascadic harmonic guide at the base level: solve Laplace at the coarsest level, then upsample into each
 * finer level's hole and relax. Known pixels of every level are the original ones (PatchMatch only
 * writes hole pixels), so the result is the smooth interpolation of the hole's boundary.
 */
export function harmonicGuide(levels: Level[]): Float32Array {
  let prev: Float32Array | null = null;
  let pw = 0;
  let ph = 0;
  for (let li = levels.length - 1; li >= 0; li--) {
    const L = levels[li];
    const px = Float32Array.from(L.px);
    if (prev)
      for (let y = 0; y < L.h; y++)
        for (let x = 0; x < L.w; x++) {
          const p = y * L.w + x;
          if (!L.hole[p]) continue;
          const q = Math.min(ph - 1, y >> 1) * pw + Math.min(pw - 1, x >> 1);
          for (let c = 0; c < 3; c++) px[p * 4 + c] = prev[q * 3 + c];
        }
    prev = harmonicFill({ ...L, px }, li === levels.length - 1 ? 300 : 40);
    pw = L.w;
    ph = L.h;
  }
  return prev as Float32Array;
}

/**
 * One pyramid level of PatchMatch + voting. `px` holds the current estimate (known pixels exact,
 * hole pixels an initial guess); it is updated in place. `nnf` (2 ints per pixel) may carry an
 * upsampled field from the coarser level.
 */
function patchMatchLevel(L: Level, r: number, emIters: number, pmIters: number, nnf: Int32Array | null, rand: () => number, stop: () => void, finalCopy: boolean, tick: (f: number) => void = () => {}, gate: ((L: Level, r: number) => Gate) | null = null): Int32Array {
  const { w, h, px, hole } = L;
  const n = w * h;
  const g = gate ? gate(L, r) : null;
  const valid = g ? g.valid : validSources(hole, w, h, r);
  const pen = g?.pen ?? null;
  const srcList: number[] = [];
  for (let p = 0; p < n; p++) if (valid[p]) srcList.push(p);
  const holeList: number[] = [];
  for (let p = 0; p < n; p++) if (hole[p]) holeList.push(p);
  const field = nnf ?? new Int32Array(n * 2).fill(-1);
  if (!srcList.length || !holeList.length) return field;

  const randomSource = () => srcList[Math.floor(rand() * srcList.length)];
  const maxCnt = 2 * (2 * r + 1) * (2 * r + 1);
  // Patch distance (sum of squared RGB differences over in-bounds pixels; alpha weighted lightly).
  const dist = (tx: number, ty: number, sx: number, sy: number, best: number): number => {
    let d = 0;
    let cnt = 0;
    for (let dy = -r; dy <= r; dy++) {
      const ty2 = ty + dy;
      if (ty2 < 0 || ty2 >= h) continue;
      const sy2 = sy + dy;
      for (let dx = -r; dx <= r; dx++) {
        const tx2 = tx + dx;
        if (tx2 < 0 || tx2 >= w) continue;
        const i = (ty2 * w + tx2) * 4;
        const j = (sy2 * w + sx + dx) * 4;
        const e0 = px[i] - px[j];
        const e1 = px[i + 1] - px[j + 1];
        const e2 = px[i + 2] - px[j + 2];
        const e3 = px[i + 3] - px[j + 3];
        // Known target pixels anchor the match (boundary priority): weight 2, filled guesses 1.
        const wk = hole[ty2 * w + tx2] ? 1 : 2;
        d += wk * (e0 * e0 + e1 * e1 + e2 * e2 + 0.25 * e3 * e3);
        cnt += wk;
      }
      // Safe early exit: even if every remaining term were 0, the mean would stay above `best`.
      if (d > best * maxCnt) return Infinity;
    }
    return cnt ? d / cnt : Infinity;
  };
  const cost = new Float32Array(n).fill(Infinity);
  const tryMatch = (p: number, s: number) => {
    if (s < 0 || !valid[s]) return;
    const ps = pen ? pen[s] : 0;
    if (ps >= cost[p]) return;
    const tx = p % w;
    const ty = (p - tx) / w;
    const d = dist(tx, ty, s % w, (s - (s % w)) / w, cost[p] - ps) + ps;
    if (d < cost[p]) {
      cost[p] = d;
      field[p * 2] = s % w;
      field[p * 2 + 1] = (s - (s % w)) / w;
    }
  };
  const vote = (copyCentre: boolean) => {
    const acc = new Float32Array(holeList.length * 4);
    const wsum = new Float32Array(holeList.length);
    const index = new Int32Array(n).fill(-1);
    holeList.forEach((p, k) => (index[p] = k));
    if (copyCentre) {
      for (const p of holeList) {
        const sx = field[p * 2];
        const sy = field[p * 2 + 1];
        if (sx < 0) continue;
        const j = (sy * w + sx) * 4;
        for (let c = 0; c < 4; c++) px[p * 4 + c] = px[j + c];
      }
      return;
    }
    // Similarity weights: exp(−d / (2σ²)), σ² from the 75th percentile of current costs.
    const cs = holeList.map((p) => cost[p]).filter(Number.isFinite).sort((a, b) => a - b);
    const sigma2 = Math.max(1, cs.length ? cs[Math.floor(cs.length * 0.75)] : 1);
    // Every patch centred in (or overlapping) the hole votes for the hole pixels it covers.
    for (const p of holeList) {
      const sx = field[p * 2];
      const sy = field[p * 2 + 1];
      if (sx < 0) continue;
      const tx = p % w;
      const ty = (p - tx) / w;
      const wt = Math.exp(-cost[p] / (2 * sigma2));
      for (let dy = -r; dy <= r; dy++) {
        const y = ty + dy;
        if (y < 0 || y >= h) continue;
        for (let dx = -r; dx <= r; dx++) {
          const x = tx + dx;
          if (x < 0 || x >= w) continue;
          const k = index[y * w + x];
          if (k < 0) continue;
          const j = ((sy + dy) * w + sx + dx) * 4;
          acc[k * 4] += px[j] * wt;
          acc[k * 4 + 1] += px[j + 1] * wt;
          acc[k * 4 + 2] += px[j + 2] * wt;
          acc[k * 4 + 3] += px[j + 3] * wt;
          wsum[k] += wt;
        }
      }
    }
    holeList.forEach((p, k) => {
      if (wsum[k] <= 0) return;
      for (let c = 0; c < 4; c++) px[p * 4 + c] = acc[k * 4 + c] / wsum[k];
    });
  };

  for (let em = 0; em < emIters; em++) {
    stop();
    cost.fill(Infinity);
    // (Re)evaluate the inherited / previous field, or seed randomly.
    for (const p of holeList) {
      const s = field[p * 2] >= 0 ? field[p * 2 + 1] * w + field[p * 2] : -1;
      if (s >= 0 && valid[s]) tryMatch(p, s);
      else tryMatch(p, randomSource());
    }
    for (let it = 0; it < pmIters; it++) {
      stop();
      const forward = it % 2 === 0;
      const order = forward ? holeList : [...holeList].reverse();
      const step = forward ? -1 : 1;
      for (const p of order) {
        const x = p % w;
        const y = (p - x) / w;
        // Propagation from the already-visited neighbours (their offset, shifted by one).
        if (x + step >= 0 && x + step < w) {
          const q = p + step;
          if (field[q * 2] >= 0) tryMatch(p, field[q * 2 + 1] * w + (field[q * 2] - step));
        }
        if (y + step >= 0 && y + step < h) {
          const q = p + step * w;
          if (field[q * 2] >= 0) tryMatch(p, (field[q * 2 + 1] - step) * w + field[q * 2]);
        }
        // Random search around the current best with a halving radius, plus one global sample.
        let rad = Math.max(w, h) >> 1;
        const bx = field[p * 2];
        const by = field[p * 2 + 1];
        while (rad >= 2) {
          const cx = Math.round(bx + (rand() * 2 - 1) * rad);
          const cy = Math.round(by + (rand() * 2 - 1) * rad);
          if (cx >= 0 && cx < w && cy >= 0 && cy < h) tryMatch(p, cy * w + cx);
          rad = Math.floor(rad / 2);
        }
        tryMatch(p, randomSource());
      }
      tick((em * pmIters + it + 1) / (emIters * pmIters));
    }
    vote(finalCopy && em === emIters - 1);
  }
  return field;
}

/** Upsample an NNF ×2 onto the finer level (coordinates doubled, clamped). */
function upsampleField(coarse: Int32Array, cw: number, fw: number, fh: number): Int32Array {
  const ch = coarse.length / 2 / cw;
  const f = new Int32Array(fw * fh * 2).fill(-1);
  for (let y = 0; y < fh; y++)
    for (let x = 0; x < fw; x++) {
      const cx = Math.min(cw - 1, x >> 1);
      const cy = Math.min(ch - 1, y >> 1);
      const sx = coarse[(cy * cw + cx) * 2];
      if (sx < 0) continue;
      const sy = coarse[(cy * cw + cx) * 2 + 1];
      f[(y * fw + x) * 2] = Math.min(fw - 1, sx * 2 + (x & 1));
      f[(y * fw + x) * 2 + 1] = Math.min(fh - 1, sy * 2 + (y & 1));
    }
  return f;
}

/** Fill the finer level's hole from the coarser solution (bilinear), keeping known pixels exact. */
function upsampleFill(coarse: Level, fine: Level) {
  const { w, h, px, hole } = fine;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      if (!hole[p]) continue;
      const fx = Math.min(coarse.w - 1, Math.max(0, (x + 0.5) / 2 - 0.5));
      const fy = Math.min(coarse.h - 1, Math.max(0, (y + 0.5) / 2 - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(coarse.w - 1, x0 + 1);
      const y1 = Math.min(coarse.h - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      for (let c = 0; c < 4; c++) {
        const a = coarse.px[(y0 * coarse.w + x0) * 4 + c] * (1 - tx) + coarse.px[(y0 * coarse.w + x1) * 4 + c] * tx;
        const b = coarse.px[(y1 * coarse.w + x0) * 4 + c] * (1 - tx) + coarse.px[(y1 * coarse.w + x1) * 4 + c] * tx;
        px[p * 4 + c] = a * (1 - ty) + b * ty;
      }
    }
}

/**
 * Seam blending: measure (known − filled) colour offsets on hole pixels touching the known region,
 * diffuse them a few Jacobi steps inside a `collar`-px band, and add them with a linear falloff.
 */
export function blendSeams(L: Level, collar = 3) {
  const { w, h, px, hole } = L;
  const n = w * h;
  // Distance (4-connected steps) from the known region, up to collar + 1.
  const dist = new Uint8Array(n).fill(255);
  let frontier: number[] = [];
  for (let p = 0; p < n; p++) if (!hole[p]) dist[p] = 0;
  for (let p = 0; p < n; p++) {
    if (!hole[p]) continue;
    const x = p % w;
    const y = (p - x) / w;
    if ((x > 0 && !hole[p - 1]) || (x < w - 1 && !hole[p + 1]) || (y > 0 && !hole[p - w]) || (y < h - 1 && !hole[p + w])) {
      dist[p] = 1;
      frontier.push(p);
    }
  }
  for (let d = 2; d <= collar && frontier.length; d++) {
    const next: number[] = [];
    for (const p of frontier) {
      const x = p % w;
      const y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1])
        if (q >= 0 && hole[q] && dist[q] === 255) {
          dist[q] = d;
          next.push(q);
        }
    }
    frontier = next;
  }
  const band: number[] = [];
  for (let p = 0; p < n; p++) if (hole[p] && dist[p] <= collar) band.push(p);
  if (!band.length) return;
  const off = new Float32Array(n * 3);
  const fixed = new Uint8Array(n);
  // Boundary offsets: mean known neighbour colour minus the filled colour.
  for (const p of band) {
    if (dist[p] !== 1) continue;
    const x = p % w;
    const y = (p - x) / w;
    let k = 0;
    const m = [0, 0, 0];
    for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1])
      if (q >= 0 && !hole[q]) {
        for (let c = 0; c < 3; c++) m[c] += px[q * 4 + c];
        k++;
      }
    if (!k) continue;
    for (let c = 0; c < 3; c++) off[p * 3 + c] = (m[c] / k - px[p * 4 + c]) * 0.5;
    fixed[p] = 1;
  }
  // Jacobi membrane diffusion of the offset inside the band (Dirichlet: boundary fixed, outer edge 0).
  for (let it = 0; it < collar * 4; it++) {
    const nextOff = new Float32Array(off);
    for (const p of band) {
      if (fixed[p]) continue;
      const x = p % w;
      const y = (p - x) / w;
      let k = 0;
      const m = [0, 0, 0];
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q < 0 || !hole[q]) continue;
        for (let c = 0; c < 3; c++) m[c] += off[q * 3 + c];
        k++;
      }
      if (k) for (let c = 0; c < 3; c++) nextOff[p * 3 + c] = m[c] / (k + 1);
    }
    off.set(nextOff);
  }
  for (const p of band) {
    const fall = 1 - (dist[p] - 1) / collar;
    for (let c = 0; c < 3; c++) px[p * 4 + c] += off[p * 3 + c] * fall;
  }
}

/** Crop an Rgba region to a float level. */
function cropLevel(img: Rgba, hole: Uint8Array, x0: number, y0: number, w: number, h: number): Level {
  const px = new Float32Array(w * h * 4);
  const hm = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const p = (y0 + y) * img.width + x0 + x;
      const o = y * w + x;
      for (let c = 0; c < 4; c++) px[o * 4 + c] = img.data[p * 4 + c];
      hm[o] = hole[p];
    }
  return { w, h, px, hole: hm };
}

/** The full engine. Pixels outside the dilated hole are returned unchanged (byte for byte). */
export function inpaintImage(img: Rgba, mask: Uint8Array, o: InpaintEngineOptions = {}): Rgba {
  const { width: W, height: H } = img;
  const out: Rgba = { width: W, height: H, data: new Uint8ClampedArray(img.data) };
  const hole = (o.dilate ?? 2) > 0 ? dilateMask(mask, W, H, Math.round(o.dilate ?? 2)) : mask;
  const hb = holeBounds(hole, W, H);
  if (!hb || hb.count === W * H) return out;
  const stopFlag = o.shouldStop;
  const stop = () => {
    if (stopFlag?.()) throw new InpaintCancelled();
  };
  const high = o.quality !== "fast";
  const r = high ? 3 : 2;
  const progress = o.onProgress ?? (() => {});
  stop();

  // Region of interest: hole box + context.
  const ctx = Math.max(48, Math.round(Math.max(hb.x1 - hb.x0, hb.y1 - hb.y0) * 0.75));
  const rx0 = Math.max(0, hb.x0 - ctx);
  const ry0 = Math.max(0, hb.y0 - ctx);
  const rx1 = Math.min(W - 1, hb.x1 + ctx);
  const ry1 = Math.min(H - 1, hb.y1 + ctx);
  const rw = rx1 - rx0 + 1;
  const rh = ry1 - ry0 + 1;
  // Working scale: long edge ≤ maxWork and hole pixels ≤ maxHolePixels.
  const maxHole = o.maxHolePixels ?? (high ? 70_000 : 40_000);
  const k = Math.min(1, (o.maxWork ?? 2048) / Math.max(rw, rh), Math.sqrt(maxHole / hb.count));
  let base: Level;
  if (k < 1) {
    const ww = Math.max(8, Math.round(rw * k));
    const wh = Math.max(8, Math.round(rh * k));
    const roi = cropLevel(img, hole, rx0, ry0, rw, rh);
    const small = downscaleRgba({ width: rw, height: rh, data: Uint8ClampedArray.from(roi.px) }, ww, wh);
    const sh = new Uint8Array(ww * wh);
    // A working pixel is a hole if any source pixel under it is.
    for (let y = 0; y < rh; y++)
      for (let x = 0; x < rw; x++)
        if (roi.hole[y * rw + x]) sh[Math.min(wh - 1, Math.floor((y * wh) / rh)) * ww + Math.min(ww - 1, Math.floor((x * ww) / rw))] = 1;
    base = { w: ww, h: wh, px: Float32Array.from(small.data), hole: sh };
  } else base = cropLevel(img, hole, rx0, ry0, rw, rh);

  // Pyramid down to a hole span ≤ 16 px.
  const levels: Level[] = [base];
  let span = Math.max(hb.x1 - hb.x0 + 1, hb.y1 - hb.y0 + 1) * Math.min(1, k);
  while (levels.length < 5 && span > 16 && levels[levels.length - 1].w > 32 && levels[levels.length - 1].h > 32) {
    levels.push(halve(levels[levels.length - 1]));
    span /= 2;
  }
  // Coarsest: boundary-weighted onion-peel diffusion as the starting guess.
  const top = levels[levels.length - 1];
  {
    const tmp: Rgba = { width: top.w, height: top.h, data: Uint8ClampedArray.from(top.px) };
    const filled = diffusionFill(tmp, top.hole, { radius: 4 });
    for (let p = 0; p < top.w * top.h; p++) if (top.hole[p]) for (let c = 0; c < 4; c++) top.px[p * 4 + c] = filled.data[p * 4 + c];
  }
  // Batch 31: perimeter analysis (working scale) → border-safe source gating per level.
  const stats = perimeterStats(base, 6);
  const scaleOf = (li: number) => 2 ** li;
  const holeSpan = Math.max(hb.x1 - hb.x0 + 1, hb.y1 - hb.y0 + 1) * Math.min(1, k);
  let harm: Float32Array | null = null;
  if (stats?.smooth) {
    // Harmonic start at the coarsest level (smooth interiors: no border colour can seed the search).
    harm = harmonicFill(top, 300);
    for (let p = 0; p < top.w * top.h; p++) if (top.hole[p]) for (let c = 0; c < 3; c++) top.px[p * 4 + c] = harm[p * 3 + c];
  }
  const rand = rng(o.seed ?? 0x5eed);
  const emIters = high ? 2 : 1;
  const pmIters = high ? 3 : 2;
  let field: Int32Array | null = null;
  // Progress: each level weighs its pixel count (the finest dominates); 0..0.95, then seams + write-back.
  const weights = levels.map((l) => l.w * l.h);
  const wsum = weights.reduce((a, b) => a + b, 0);
  let done = 0;
  progress(0);
  for (let li = levels.length - 1; li >= 0; li--) {
    const L = levels[li];
    if (li < levels.length - 1) {
      upsampleFill(levels[li + 1], L);
      field = field ? upsampleField(field, levels[li + 1].w, L.w, L.h) : null;
    }
    const share = weights[li] / wsum;
    const rl = Math.min(r, Math.max(1, Math.floor(Math.min(L.w, L.h) / 4)));
    const band = Math.max(3 * rl + 2, Math.round((0.4 * holeSpan) / scaleOf(li)), 6);
    const gate = stats ? (G: Level, rr: number) => perimeterGate(G, rr, stats, Math.min(250, band)) : null;
    field = patchMatchLevel(L, rl, li === 0 ? emIters : 2, li === 0 ? pmIters - 1 : pmIters, field, rand, stop, li === 0, (f) => progress(0.95 * (done + share * f)), gate);
    done += share;
  }
  blendSeams(base, 3);
  if (stats?.smooth) {
    // Outlier guard: a filled pixel far from the harmonic (Laplace) interpolation of the smooth perimeter
    // is a copied foreign structure (border / frame chunk), so it takes the harmonic value instead.
    const guide = harmonicGuide(levels);
    const limit = Math.max(30, 2.5 * stats.spread);
    for (let p = 0; p < base.w * base.h; p++) {
      if (!base.hole[p]) continue;
      const e = Math.sqrt((base.px[p * 4] - guide[p * 3]) ** 2 + (base.px[p * 4 + 1] - guide[p * 3 + 1]) ** 2 + (base.px[p * 4 + 2] - guide[p * 3 + 2]) ** 2);
      if (e > limit) for (let c = 0; c < 3; c++) base.px[p * 4 + c] = guide[p * 3 + c];
    }
  }
  stop();

  // Write back: hole pixels only (bilinear from the working ROI when scaled).
  const d = out.data;
  const bw = base.w;
  const bh = base.h;
  for (let y = ry0; y <= ry1; y++)
    for (let x = rx0; x <= rx1; x++) {
      const p = y * W + x;
      if (!hole[p]) continue;
      const lx = x - rx0;
      const ly = y - ry0;
      if (k >= 1) {
        const q = (ly * bw + lx) * 4;
        for (let c = 0; c < 4; c++) d[p * 4 + c] = base.px[q + c];
        continue;
      }
      const fx = Math.min(bw - 1, Math.max(0, ((lx + 0.5) * bw) / rw - 0.5));
      const fy = Math.min(bh - 1, Math.max(0, ((ly + 0.5) * bh) / rh - 0.5));
      const x0 = Math.floor(fx);
      const y0 = Math.floor(fy);
      const x1 = Math.min(bw - 1, x0 + 1);
      const y1 = Math.min(bh - 1, y0 + 1);
      const tx = fx - x0;
      const ty = fy - y0;
      for (let c = 0; c < 4; c++) {
        const a = base.px[(y0 * bw + x0) * 4 + c] * (1 - tx) + base.px[(y0 * bw + x1) * 4 + c] * tx;
        const b = base.px[(y1 * bw + x0) * 4 + c] * (1 - tx) + base.px[(y1 * bw + x1) * 4 + c] * tx;
        d[p * 4 + c] = a * (1 - ty) + b * ty;
      }
    }
  progress(1);
  return out;
}
