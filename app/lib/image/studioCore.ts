/**
 * Batch 28: pure core of the Image Studio (Pixel Eraser, Portion Blur, BG Remover › Refine edges).
 * No DOM: the same code runs in the workspace, in the image worker and in Vitest.
 *
 * Coordinates:
 * - "image px" are NATIVE source pixels (the element's decoded bitmap, long edge ≤ 4096);
 * - the viewport shows the image at `scale` CSS px per image px, centred in the container and
 *   shifted by the pan (tx, ty). Pointer events are CSS px, so devicePixelRatio cancels out of the
 *   mapping (it only sizes canvas backing stores); non-square images keep one uniform scale.
 */

// ---------------------------------------------------------------- viewport

export interface Viewport {
  /** Container size (CSS px). */
  cw: number;
  ch: number;
  /** Native image size (image px). */
  iw: number;
  ih: number;
  /** CSS px per image px. */
  scale: number;
  /** Pan offset (CSS px) from the centred position. */
  tx: number;
  ty: number;
}

/** Zoom limits, relative to the fit scale (0.5× – 4×), and never below 4 × fit or above 32 CSS px per image px. */
export const ZOOM_MIN_REL = 0.5;
export const ZOOM_MAX_REL = 4;

/** Scale that fits the whole image in the container, keeping `pad` CSS px free on every side. */
export function fitScale(cw: number, ch: number, iw: number, ih: number, pad = 16): number {
  const w = Math.max(1, cw - pad * 2);
  const h = Math.max(1, ch - pad * 2);
  return Math.max(1e-4, Math.min(w / Math.max(1, iw), h / Math.max(1, ih)));
}

/** Allowed scale range for a viewport: 0.5× fit … max(4× fit, 400 % native), capped at 32. */
export function scaleBounds(vp: Pick<Viewport, "cw" | "ch" | "iw" | "ih">): { min: number; max: number; fit: number } {
  const fit = fitScale(vp.cw, vp.ch, vp.iw, vp.ih);
  return { fit, min: fit * ZOOM_MIN_REL, max: Math.min(32, Math.max(fit * ZOOM_MAX_REL, 4)) };
}

/** Top-left of the image inside the container (CSS px). */
export function imageOrigin(vp: Viewport): { x: number; y: number } {
  return { x: (vp.cw - vp.iw * vp.scale) / 2 + vp.tx, y: (vp.ch - vp.ih * vp.scale) / 2 + vp.ty };
}

/** Pointer (client CSS px) -> native image px (fractional; pixel (i, j) covers [i, i+1) × [j, j+1)). */
export function screenToImagePx(clientX: number, clientY: number, rect: { left: number; top: number }, vp: Viewport): { x: number; y: number } {
  const o = imageOrigin(vp);
  return { x: (clientX - rect.left - o.x) / vp.scale, y: (clientY - rect.top - o.y) / vp.scale };
}

/** Native image px -> client CSS px (inverse of screenToImagePx). */
export function imagePxToScreen(x: number, y: number, rect: { left: number; top: number }, vp: Viewport): { x: number; y: number } {
  const o = imageOrigin(vp);
  return { x: rect.left + o.x + x * vp.scale, y: rect.top + o.y + y * vp.scale };
}

/** Change the scale while keeping the image point under container point (ax, ay) fixed. */
export function zoomAround(vp: Viewport, nextScale: number, ax: number, ay: number): Viewport {
  const { min, max } = scaleBounds(vp);
  const scale = Math.min(max, Math.max(min, nextScale));
  const o = imageOrigin(vp);
  const ix = (ax - o.x) / vp.scale;
  const iy = (ay - o.y) / vp.scale;
  // Solve for the pan that puts (ix, iy) back under (ax, ay) at the new scale.
  const tx = ax - ix * scale - (vp.cw - vp.iw * scale) / 2;
  const ty = ay - iy * scale - (vp.ch - vp.ih * scale) / 2;
  return { ...vp, scale, tx, ty };
}

/** Fit (centred, no pan). */
export function fitViewport(vp: Viewport): Viewport {
  return { ...vp, scale: fitScale(vp.cw, vp.ch, vp.iw, vp.ih), tx: 0, ty: 0 };
}

// ---------------------------------------------------------------- brush strokes

export interface StudioPoint {
  x: number;
  y: number;
}

/** One brush stroke, recorded in native image px (replayable at any working scale). */
export interface StrokeRec {
  /** "add" paints the mask toward 1 (Erase / Blur / Remove), "sub" toward 0 (Restore / Unblur / Keep). */
  mode: "add" | "sub";
  /** Which mask a multi-mask tool paints (BG Refine: 0 = force keep, 1 = force remove). */
  layer?: number;
  /** Radius in native image px. */
  radius: number;
  /** 0 = soft radial falloff … 1 = crisp hard edge. */
  hardness: number;
  /** Opacity of one stroke, 0..1 (overlapping dabs of ONE stroke never compound past it). */
  strength: number;
  points: StudioPoint[];
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** Brush weight at distance `d` from the dab centre: 1 inside radius × hardness, smooth falloff to 0 at the radius. */
export function dabWeight(d: number, radius: number, hardness: number): number {
  if (d >= radius) return 0;
  const inner = radius * clamp01(hardness);
  if (d <= inner) return 1;
  const t = 1 - (d - inner) / Math.max(1e-6, radius - inner);
  return t * t * (3 - 2 * t);
}

/** Dab centres along a polyline, spaced at most `spacing × radius` (≥ 0.5 px) apart: fast strokes leave no gaps. */
export function strokeDabs(points: StudioPoint[], radius: number, spacing = 0.25): StudioPoint[] {
  if (!points.length) return [];
  const step = Math.max(0.5, radius * spacing);
  const out: StudioPoint[] = [{ x: points[0].x, y: points[0].y }];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

export interface DirtyRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const unionRect = (a: DirtyRect | null, b: DirtyRect | null): DirtyRect | null =>
  !a ? b : !b ? a : { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };

/**
 * Paints ONE stroke into a 0..255 mask, incrementally. Per pixel it keeps the stroke's coverage
 * (max dab weight so far) and recomputes the pixel from its pre-stroke value, so overlapping dabs
 * never compound beyond the stroke's strength:
 *   add: m = pre + (255 − pre) · cov · strength      sub: m = pre · (1 − cov · strength)
 * `scale` maps native image px to the mask's pixels (working-resolution previews).
 */
export class StrokePainter {
  private readonly pre: Uint8ClampedArray;
  private readonly cov: Uint8ClampedArray;
  private last: StudioPoint | null = null;
  private readonly r: number;

  constructor(
    private readonly mask: Uint8ClampedArray,
    private readonly w: number,
    private readonly h: number,
    private readonly stroke: Pick<StrokeRec, "mode" | "radius" | "hardness" | "strength">,
    private readonly scale = 1,
  ) {
    this.pre = new Uint8ClampedArray(mask);
    this.cov = new Uint8ClampedArray(mask.length);
    this.r = Math.max(0.5, stroke.radius * scale);
  }

  /** Add native-px points; returns the mask pixels that changed (inclusive rect) or null. */
  add(points: StudioPoint[]): DirtyRect | null {
    const pts = points.map((p) => ({ x: p.x * this.scale, y: p.y * this.scale }));
    const path = this.last ? [this.last, ...pts] : pts;
    if (!path.length) return null;
    const dabs = strokeDabs(path, this.r);
    if (this.last) dabs.shift(); // already stamped
    this.last = path[path.length - 1];
    let dirty: DirtyRect | null = null;
    for (const d of dabs) dirty = unionRect(dirty, this.stamp(d.x, d.y));
    return dirty;
  }

  private stamp(cx: number, cy: number): DirtyRect | null {
    const { w, h, r, mask, pre, cov } = this;
    const x0 = Math.max(0, Math.floor(cx - r));
    const x1 = Math.min(w - 1, Math.ceil(cx + r));
    const y0 = Math.max(0, Math.floor(cy - r));
    const y1 = Math.min(h - 1, Math.ceil(cy + r));
    if (x0 > x1 || y0 > y1) return null;
    const s = clamp01(this.stroke.strength);
    const add = this.stroke.mode === "add";
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const wgt = dabWeight(Math.hypot(x + 0.5 - cx, y + 0.5 - cy), r, this.stroke.hardness);
        if (wgt <= 0) continue;
        const p = y * w + x;
        const c = Math.round(wgt * 255);
        if (c <= cov[p]) continue;
        cov[p] = c;
        const k = (c / 255) * s;
        mask[p] = add ? pre[p] + (255 - pre[p]) * k : pre[p] * (1 - k);
      }
    }
    return { x0, y0, x1, y1 };
  }
}

/** Replay strokes into a mask (optionally only one `layer` of a multi-mask tool). */
export function paintStrokes(mask: Uint8ClampedArray, w: number, h: number, strokes: StrokeRec[], scale = 1, layer?: number): Uint8ClampedArray {
  for (const s of strokes) {
    if (layer !== undefined && (s.layer ?? 0) !== layer) continue;
    new StrokePainter(mask, w, h, s, scale).add(s.points);
  }
  return mask;
}

// ---------------------------------------------------------------- history (stroke-level undo / redo)

/** Undo depth: 15 snapshots keeps memory flat (snapshots are small vector states, never pixel buffers). */
export const STUDIO_HISTORY_CAP = 15;

export interface History<T> {
  past: T[];
  present: T;
  future: T[];
}

export const historyOf = <T>(present: T): History<T> => ({ past: [], present, future: [] });

export function pushHistory<T>(h: History<T>, next: T, cap = STUDIO_HISTORY_CAP): History<T> {
  const past = [...h.past, h.present];
  return { past: past.length > cap ? past.slice(past.length - cap) : past, present: next, future: [] };
}

export function undoHistory<T>(h: History<T>): History<T> {
  if (!h.past.length) return h;
  return { past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] };
}

export function redoHistory<T>(h: History<T>): History<T> {
  if (!h.future.length) return h;
  return { past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) };
}

// ---------------------------------------------------------------- working resolution

/** Long edge of the live preview buffers (the Apply always runs at native resolution). */
export const STUDIO_WORK_EDGE = 2048;

export function workDims(w: number, h: number, max = STUDIO_WORK_EDGE): { width: number; height: number; k: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * k)), height: Math.max(1, Math.round(h * k)), k };
}
