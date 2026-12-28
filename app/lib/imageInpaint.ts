import type { Rgba } from "./imageTools/core";
import { runImageOp } from "./imageTools/runner";

/**
 * Batch 9: on-device inpainting (Magic Eraser, Magic Grab background, Grab Text clean-up), run in
 * the lazy `lib/workers/inpaint.worker.ts` worker.
 *
 * Batch 29: the engine is the multi-scale PatchMatch inpainter (lib/image/inpaintEngine.ts:
 * coarse-to-fine exemplar texture + diffusion start + seam blending), on the hole's region of
 * interest (≤ 2048 px); only the dilated hole is written back, every other pixel is unchanged.
 */
export function runInpaint(
  img: Rgba,
  mask: Uint8Array,
  opts: { signal?: AbortSignal; maxWork?: number; dilate?: number; quality?: "fast" | "high"; onProgress?: (f: number) => void } = {},
): Promise<Rgba> {
  if (mask.length !== img.width * img.height) return Promise.reject(new Error("The mask does not match the image size."));
  return runImageOp({ op: "inpaintPro", img, mask, quality: opts.quality ?? "high", maxWork: opts.maxWork ?? 2048, dilate: opts.dilate ?? 2 }, opts.signal, opts.onProgress);
}
