import type { Rgba } from "../imageTools/core";
import { paintStrokes, type DirtyRect, type StrokeRec } from "./studioCore";

/**
 * Batch 28: Precision Pixel Eraser. The tool edits ONLY alpha, through an "erase amount" mask
 * (0..255): out.alpha = original.alpha × (1 − mask / 255). RGB always comes from the untouched
 * original buffer, so Restore (painting the mask back toward 0) brings back the exact original pixels,
 * and Erase at strength 100 % / hardness 100 % gives alpha 0 with a crisp edge.
 */

export interface PixelEraserSettings {
  /** Brush radius in native px (diameter 4–160 → radius 2–80). */
  radius: number;
  /** 0..1 */
  hardness: number;
  /** 0.1..1 */
  strength: number;
}

export const ERASER_SIZE_MIN = 4;
export const ERASER_SIZE_MAX = 160;

/** Composite the original with an erase mask (same size). Untouched pixels are copied byte for byte. */
export function eraserComposite(orig: Rgba, mask: Uint8ClampedArray, out?: Rgba, rect?: DirtyRect | null): Rgba {
  const { width: w, height: h } = orig;
  const res = out ?? { width: w, height: h, data: new Uint8ClampedArray(orig.data) };
  const s = orig.data;
  const d = res.data;
  const x0 = rect ? Math.max(0, rect.x0) : 0;
  const y0 = rect ? Math.max(0, rect.y0) : 0;
  const x1 = rect ? Math.min(w - 1, rect.x1) : w - 1;
  const y1 = rect ? Math.min(h - 1, rect.y1) : h - 1;
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const p = y * w + x;
      const i = p * 4;
      d[i] = s[i];
      d[i + 1] = s[i + 1];
      d[i + 2] = s[i + 2];
      const m = mask[p];
      d[i + 3] = m === 0 ? s[i + 3] : Math.round((s[i + 3] * (255 - m)) / 255);
    }
  }
  return res;
}

/** Apply recorded strokes (native px of a `srcW` × `srcH` source) to `orig` at its own resolution. */
export function applyPixelEraser(orig: Rgba, strokes: StrokeRec[], srcW = orig.width, srcH = orig.height): Rgba {
  const mask = new Uint8ClampedArray(orig.width * orig.height);
  // One uniform scale (the image keeps its aspect ratio between source and working copy).
  const scale = Math.min(orig.width / srcW, orig.height / srcH);
  paintStrokes(mask, orig.width, orig.height, strokes, scale);
  return eraserComposite(orig, mask);
}
