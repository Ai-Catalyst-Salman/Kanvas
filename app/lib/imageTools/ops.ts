import { autoFocus, faceRetouch, inpaintFull, sharpenDenoise, type AutoFocusOptions, type RetouchOptions, type Rgba } from "./core";

/**
 * Batch 9: the operations the image-tools worker runs. One pure dispatcher is
 * shared by the worker and by the synchronous fallback (tests, browsers
 * without module workers), so both produce identical pixels.
 */
export type ImageOp =
  | { op: "autoFocus"; img: Rgba; subject: Float32Array | null; options: AutoFocusOptions }
  | { op: "retouch"; img: Rgba; options: RetouchOptions }
  | { op: "sharpen"; img: Rgba; sharpness: number; denoise: number }
  | { op: "inpaint"; img: Rgba; mask: Uint8Array; maxWork?: number; dilate?: number };

/** Batch 16: largest image an op accepts (the tools work on <= 4096 px sources; 4096 x 4096 RGBA = 64 MB). */
export const MAX_OP_PIXELS = 4096 * 4096;

/**
 * Batch 16: reject malformed jobs (worker messages) before any allocation:
 * finite positive integer dimensions within MAX_OP_PIXELS, an RGBA buffer of
 * exactly width x height x 4 bytes and, for inpainting, a width x height mask.
 */
export function assertImageOp(job: ImageOp): void {
  const img = job?.img;
  const w = img?.width;
  const h = img?.height;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > MAX_OP_PIXELS) throw new Error("Unsupported image size.");
  if (!(img.data instanceof Uint8ClampedArray) || img.data.length !== w * h * 4) throw new Error("The image data does not match its size.");
  if (job.op === "inpaint" && (!(job.mask instanceof Uint8Array) || job.mask.length !== w * h)) throw new Error("The mask does not match the image size.");
  if (job.op === "autoFocus" && job.subject !== null && !(job.subject instanceof Float32Array)) throw new Error("Invalid subject mask.");
  if (!["autoFocus", "retouch", "sharpen", "inpaint"].includes(job.op)) throw new Error("Unknown image operation.");
}

export function runImageOpSync(job: ImageOp): Rgba {
  assertImageOp(job);
  switch (job.op) {
    case "autoFocus":
      return autoFocus(job.img, job.subject, job.options);
    case "retouch":
      return faceRetouch(job.img, job.options);
    case "sharpen":
      return sharpenDenoise(job.img, job.sharpness, job.denoise);
    case "inpaint":
      return inpaintFull(job.img, job.mask, { maxWork: job.maxWork, dilate: job.dilate });
  }
}
