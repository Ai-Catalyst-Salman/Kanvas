import type { ImageElement } from "../schema";
import type { Rgba } from "../imageTools/core";
import { localToPage, localToSource, sourceRect, sourceToLocal } from "../imageTools/geometry";

/**
 * Batch 29: pure geometry + masks for the two-layer Magic Grab.
 * - subjectBounds: tight box of the subject's alpha (+ 2 px anti-alias padding), limited to the part
 *   of the source that is actually visible in the element (crop / fit).
 * - computeMagicGrabLayout: where that box sits on the page: element-local box via sourceToLocal
 *   (crop, fit, flips), centre rotated about the element centre (localToPage); the subject keeps the
 *   element's rotation and flips, so its pixels land exactly on top of the background's.
 * - grabHoleMask: the background hole = subject alpha > 4 %, dilated 4–6 px so no subject fringe
 *   (halo / ghost outline) survives in the background.
 */

export interface PxBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

type Geom = Pick<ImageElement, "x" | "y" | "width" | "height" | "rotation" | "crop" | "fit" | "flipX" | "flipY">;

/** Visible source region of the element (source px, clamped to the image). */
export function visibleSourceBox(el: Geom, natW: number, natH: number): PxBox {
  const a = localToSource(el, natW, natH, 0, 0);
  const b = localToSource(el, natW, natH, el.width, el.height);
  const x0 = Math.max(0, Math.floor(Math.min(a.x, b.x) + 1e-6));
  const y0 = Math.max(0, Math.floor(Math.min(a.y, b.y) + 1e-6));
  const x1 = Math.min(natW, Math.ceil(Math.max(a.x, b.x) - 1e-6));
  const y1 = Math.min(natH, Math.ceil(Math.max(a.y, b.y) - 1e-6));
  return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
}

/** Tight subject box: alpha ≥ `threshold`, padded `pad` px, clipped to `clip`. Null when empty. */
export function subjectBounds(alpha: Float32Array | Uint8ClampedArray, w: number, h: number, opts: { threshold?: number; pad?: number; clip?: PxBox; scale255?: boolean } = {}): PxBox | null {
  const t = opts.threshold ?? 0.04;
  const k = opts.scale255 ? 1 / 255 : 1;
  const c = opts.clip ?? { x: 0, y: 0, w, h };
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -1;
  let y1 = -1;
  for (let y = c.y; y < c.y + c.h; y++)
    for (let x = c.x; x < c.x + c.w; x++)
      if (alpha[y * w + x] * k >= t) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
  if (x1 < 0) return null;
  const pad = opts.pad ?? 2;
  const bx0 = Math.max(c.x, x0 - pad);
  const by0 = Math.max(c.y, y0 - pad);
  const bx1 = Math.min(c.x + c.w - 1, x1 + pad);
  const by1 = Math.min(c.y + c.h - 1, y1 + pad);
  return { x: bx0, y: by0, w: bx1 - bx0 + 1, h: by1 - by0 + 1 };
}

export interface GrabLayout {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

/**
 * Page placement of a source-pixel box drawn by this element. Unrotated, full-crop "fill" elements
 * reduce to (el.x + bx / natW · el.width, el.y + by / natH · el.height, bw / natW · el.width, …).
 */
export function computeMagicGrabLayout(el: Geom, natW: number, natH: number, box: PxBox): GrabLayout {
  const a = sourceToLocal(el, natW, natH, box.x, box.y);
  const b = sourceToLocal(el, natW, natH, box.x + box.w, box.y + box.h);
  const lx = Math.min(a.x, b.x);
  const ly = Math.min(a.y, b.y);
  const width = Math.abs(b.x - a.x);
  const height = Math.abs(b.y - a.y);
  const c = localToPage(el, lx + width / 2, ly + height / 2);
  return { x: c.x - width / 2, y: c.y - height / 2, width, height, rotation: el.rotation || 0 };
}

/** Source px per page unit (uniform for non-"fill" fits). */
export const sourceScale = (el: Geom, natW: number, natH: number) => natW / sourceRect(el, natW, natH).width;

/** Background hole: alpha > 4 %, dilated `dilate` px (square-free: Chebyshev → Euclidean disc). */
export function grabHoleMask(alpha: Float32Array, w: number, h: number, dilate: number): Uint8Array {
  const base = new Uint8Array(w * h);
  for (let i = 0; i < base.length; i++) base[i] = alpha[i] > 0.04 ? 1 : 0;
  const r = Math.max(0, Math.round(dilate));
  if (!r) return base;
  // Disc dilation via a distance-limited scan (r ≤ 8, cost O(n·r²) only near the boundary).
  const out = new Uint8Array(base);
  const offs: [number, number][] = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r && (dx || dy)) offs.push([dx, dy]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!base[y * w + x]) continue;
      // Interior pixels (all 4 neighbours set) cannot add anything new.
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1 && base[y * w + x - 1] && base[y * w + x + 1] && base[(y - 1) * w + x] && base[(y + 1) * w + x]) continue;
      for (const [dx, dy] of offs) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && xx < w && yy >= 0 && yy < h) out[yy * w + xx] = 1;
      }
    }
  return out;
}

/** Hole dilation for an image size: 4 px up to 1000 px long edge, growing to 6 px. */
export const grabDilateFor = (w: number, h: number) => Math.min(6, Math.max(4, Math.round(Math.max(w, h) / 500)));

/** Copy a pixel box out of an image. */
export function cropRgba(img: Rgba, b: PxBox): Rgba {
  const out = new Uint8ClampedArray(b.w * b.h * 4);
  for (let y = 0; y < b.h; y++) out.set(img.data.subarray(((b.y + y) * img.width + b.x) * 4, ((b.y + y) * img.width + b.x + b.w) * 4), y * b.w * 4);
  return { width: b.w, height: b.h, data: out };
}

/** Same box out of a float mask. */
export function cropMask(m: Float32Array, w: number, b: PxBox): Float32Array {
  const out = new Float32Array(b.w * b.h);
  for (let y = 0; y < b.h; y++) out.set(m.subarray((b.y + y) * w + b.x, (b.y + y) * w + b.x + b.w), y * b.w);
  return out;
}
