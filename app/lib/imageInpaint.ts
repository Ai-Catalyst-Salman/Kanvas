import type { Rgba } from "./imageTools/core";
import { runImageOp } from "./imageTools/runner";

/**
 * Batch 9: on-device inpainting (Magic Eraser, Magic Grab background, Grab
 * Text clean-up). Telea-style fast-marching fill (lib/imageTools/core.ts
 * `inpaint`) at a bounded working size (long edge ≤ 1024 px by default), run
 * in the lazy `lib/workers/inpaint.worker.ts` worker; only the dilated hole is
 * written back at full resolution, every other pixel is unchanged.
 */
export function runInpaint(img: Rgba, mask: Uint8Array, opts: { signal?: AbortSignal; maxWork?: number; dilate?: number } = {}): Promise<Rgba> {
  if (mask.length !== img.width * img.height) return Promise.reject(new Error("The mask does not match the image size."));
  return runImageOp({ op: "inpaint", img, mask, maxWork: opts.maxWork ?? 1024, dilate: opts.dilate ?? 2 }, opts.signal);
}
