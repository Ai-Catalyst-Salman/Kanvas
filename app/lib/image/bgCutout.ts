import type { Rgba } from "../imageTools/core";
import { encodeRgba, loadRgba, type EncodedImage } from "../imageTools/raster";
import { runImageOp } from "../imageTools/runner";
import { DEFAULT_DECONTAMINATE } from "./bgMatting";

/**
 * Batch 28: browser side of the studio cut-out (loaded with a dynamic import only when a BG Remover
 * run asks for `matte`). The model's cut-out supplies the matte; the colours always come from the
 * ORIGINAL photo, decoded at up to 2560 px (the previous path flattened everything to 1600 px), and
 * the guided refinement + halo decontamination run in the image worker (main thread stays free).
 */

/** Long edge of the matting buffer (memory-safe: ~14 float planes at 6.5 MP ≈ 370 MB worst case). */
export const BG_CUTOUT_EDGE = 2560;

/** Decode a blob into exactly w × h RGBA. */
export async function blobToRgba(blob: Blob, w: number, h: number): Promise<Rgba> {
  const bmp = await createImageBitmap(blob);
  try {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true });
    if (!x) throw new Error("Canvas is unavailable.");
    x.imageSmoothingQuality = "high";
    x.drawImage(bmp, 0, 0, w, h);
    return { width: w, height: h, data: x.getImageData(0, 0, w, h).data };
  } finally {
    bmp.close();
  }
}

/** Matte (0..1) of a cut-out relative to its original: cut.alpha / orig.alpha (an already transparent source stays exact). */
export function cutoutMatte(orig: Rgba, cut: Rgba): Float32Array {
  const n = orig.width * orig.height;
  const a = new Float32Array(n);
  for (let p = 0; p < n; p++) {
    const o = orig.data[p * 4 + 3];
    a[p] = o ? Math.min(1, cut.data[p * 4 + 3] / o) : 0;
  }
  return a;
}

/** Guided-filter radius for a buffer: ~1 px per 512 px of long edge, plus 2. */
export const guidedRadiusFor = (w: number, h: number) => Math.round(Math.max(w, h) / 512) + 2;

/** Model cut-out → studio cut-out (PNG with alpha, up to 2560 px). */
export async function finishCutout(src: string, cutout: Blob, o: { decontaminate?: number }, signal?: AbortSignal): Promise<EncodedImage> {
  const orig = await loadRgba(src, { maxEdge: BG_CUTOUT_EDGE, signal });
  const cut = await blobToRgba(cutout, orig.width, orig.height);
  const alpha = cutoutMatte(orig, cut);
  const out = await runImageOp(
    { op: "matte", img: orig, alpha, options: { decontaminate: o.decontaminate ?? DEFAULT_DECONTAMINATE, guidedRadius: guidedRadiusFor(orig.width, orig.height) } },
    signal,
  );
  if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
  return encodeRgba(out);
}
