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

export function runImageOpSync(job: ImageOp): Rgba {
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
