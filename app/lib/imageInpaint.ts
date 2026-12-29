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
export async function runInpaint(
  img: Rgba,
  mask: Uint8Array,
  opts: { signal?: AbortSignal; maxWork?: number; dilate?: number; quality?: "fast" | "high"; onProgress?: (f: number) => void; cloud?: boolean } = {},
): Promise<Rgba> {
  if (mask.length !== img.width * img.height) throw new Error("The mask does not match the image size.");
  const local = () => runImageOp({ op: "inpaintPro", img, mask, quality: opts.quality ?? "high", maxWork: opts.maxWork ?? 2048, dilate: opts.dilate ?? 2 }, opts.signal, opts.onProgress);
  // Batch 30: optional Modal GPU (LaMa) first when the server has it configured; pasted back inside the dilated
  // mask only, so outside pixels stay byte-identical. Unconfigured / failed → the local engine, as before.
  if (typeof window === "undefined" || opts.cloud === false) return local();
  const { inpaintHybrid } = await import("./image/cloudImages");
  return inpaintHybrid(img, mask, opts.dilate ?? 2, local, opts.signal);
}
