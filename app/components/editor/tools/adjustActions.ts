import { useEditor } from "@/store/editor";
import { DEFAULT_ADJUST } from "@/lib/imageFilters";
import { sourceKey } from "@/lib/imageMaskCache";
import type { EditorElement, ImageAdjust, ImageElement } from "@/lib/schema";
import type { AdjustArea, AdjustLayers } from "@/lib/image/adjustEngine";
import type { EncodedImage } from "@/lib/imageTools/raster";

/**
 * Batch 31: Adjust panel commits. Every function is ONE `updateElements` call (one undo step) and only
 * applies while the image still shows the source the job started from.
 */

export type StoredAdjustments = NonNullable<ImageElement["adjustments"]>;

/** The stored pixel settings, when they still describe the current `src` (another tool may have replaced it). */
export function freshAdjustments(el: ImageElement): StoredAdjustments | null {
  const a = el.adjustments;
  return a && a.sig === sourceKey(el.src) ? a : null;
}

/** The unadjusted source re-adjustments start from. */
export const adjustBaseOf = (el: ImageElement) => freshAdjustments(el)?.base ?? el.src;

const findImage = (id: string): ImageElement | null => {
  for (const p of useEditor.getState().doc.pages) {
    const e = p.elements.find((x) => x.id === id);
    if (e) return e.type === "image" ? e : null;
  }
  return null;
};

export interface AdjustCommit {
  /** The pixels to show (null = the base itself: every pixel setting is neutral). */
  out: EncodedImage | null;
  base: string;
  baseWidth: number;
  baseHeight: number;
  layers: AdjustLayers;
  area: AdjustArea;
  /** Optional "All" area Brightness / Contrast / Saturation (CSS `adjust`) in the same step (Auto-adjust). */
  legacy?: Partial<Pick<ImageAdjust, "brightness" | "contrast" | "saturation">>;
}

export function commitAdjustments(id: string, fromSrc: string, c: AdjustCommit): boolean {
  const el = findImage(id);
  if (!el || el.src !== fromSrc) return false;
  useEditor.getState().updateElements([id], (e): Partial<EditorElement> => {
    if (e.type !== "image" || e.src !== fromSrc) return {};
    const look = c.legacy ? { adjust: { ...DEFAULT_ADJUST, ...e.adjust, ...c.legacy }, filter: "none", filterIntensity: undefined } : {};
    if (!c.out) return { ...look, src: c.base, naturalWidth: c.baseWidth, naturalHeight: c.baseHeight, adjustments: undefined };
    return {
      ...look,
      src: c.out.src,
      naturalWidth: c.out.width,
      naturalHeight: c.out.height,
      adjustments: { base: c.base, baseWidth: c.baseWidth, baseHeight: c.baseHeight, sig: sourceKey(c.out.src), area: c.area, ...c.layers },
    };
  });
  return true;
}

/** Remember the selected area tab without touching pixels (no undo step when nothing is stored). */
export function rememberArea(id: string, area: AdjustArea) {
  const el = findImage(id);
  const fresh = el && freshAdjustments(el);
  if (!fresh || fresh.area === area) return;
  useEditor.getState().updateElements([id], (e) => (e.type === "image" && e.adjustments ? { adjustments: { ...e.adjustments, area } } : {}), { coalesce: `adj31-area-${id}` });
}

/**
 * Reset adjustments: CSS adjust + filter preset cleared, pixel settings dropped and the unadjusted base
 * restored, in one step. Frames reset their fill's look.
 */
export function resetAllAdjustments(id: string): boolean {
  const s = useEditor.getState();
  let found = false;
  s.updateElements([id], (e): Partial<EditorElement> => {
    const look = { adjust: { ...DEFAULT_ADJUST }, filter: "none", filterIntensity: undefined };
    if (e.type === "frame" && e.image) {
      found = true;
      return { image: { ...e.image, ...look } };
    }
    if (e.type !== "image") return {};
    found = true;
    const fresh = freshAdjustments(e);
    if (!fresh) return { ...look, adjustments: undefined };
    return { ...look, src: fresh.base, naturalWidth: fresh.baseWidth ?? e.naturalWidth, naturalHeight: fresh.baseHeight ?? e.naturalHeight, adjustments: undefined };
  });
  return found;
}
