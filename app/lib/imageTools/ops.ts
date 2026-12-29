import { autoFocus, faceRetouch, inpaintFull, sharpenDenoise, type AutoFocusOptions, type RetouchOptions, type Rgba } from "./core";
import { upscaleImageData } from "../image/upscaler";
import { gaussianBlurReflect, portionBlur, type PortionBlurOptions } from "../image/portionBlur";
import { matteCutout, type MatteOptions } from "../image/bgMatting";
import { applyPixelEraser } from "../image/pixelEraser";
import type { StrokeRec } from "../image/studioCore";
import { inpaintImage } from "../image/inpaintEngine";
import { applyAdjustLayers, sanitizeLayers, type AdjustLayers } from "../image/adjustEngine";

/**
 * Batch 9: the operations the image-tools worker runs. One pure dispatcher is
 * shared by the worker and by the synchronous fallback (tests, browsers
 * without module workers), so both produce identical pixels.
 *
 * Batch 28: Image Studio ops (real upscaler, portion blur, matting, pixel eraser, preview blur).
 */
export type ImageOp =
  | { op: "autoFocus"; img: Rgba; subject: Float32Array | null; options: AutoFocusOptions }
  | { op: "retouch"; img: Rgba; options: RetouchOptions }
  | { op: "sharpen"; img: Rgba; sharpness: number; denoise: number }
  | { op: "inpaint"; img: Rgba; mask: Uint8Array; maxWork?: number; dilate?: number }
  | { op: "upscale"; img: Rgba; scale: 2 | 4; maxDim?: number; denoise?: number; detail?: number }
  | { op: "portionBlur"; img: Rgba; options: PortionBlurOptions; srcW: number; srcH: number }
  | { op: "blur"; img: Rgba; sigma: number }
  | { op: "matte"; img: Rgba; alpha: Float32Array; options: Omit<MatteOptions, "keep" | "drop">; keep?: Uint8ClampedArray | null; drop?: Uint8ClampedArray | null }
  | { op: "pixelErase"; img: Rgba; strokes: StrokeRec[]; srcW: number; srcH: number }
  | { op: "inpaintPro"; img: Rgba; mask: Uint8Array; quality?: "fast" | "high"; dilate?: number; maxWork?: number }
  // Batch 31: the Adjust panel's full-resolution commit (All / Foreground / Background sets; alpha = subject matte).
  | { op: "adjust"; img: Rgba; layers: AdjustLayers; alpha: Float32Array | null };

/** Batch 16: largest image an op accepts (the tools work on <= 4096 px sources; 4096 x 4096 RGBA = 64 MB). */
export const MAX_OP_PIXELS = 4096 * 4096;

const OPS = ["autoFocus", "retouch", "sharpen", "inpaint", "upscale", "portionBlur", "blur", "matte", "pixelErase", "inpaintPro", "adjust"];
/** Batch 28: bounds on vector inputs (strokes / shapes) so a malformed message cannot allocate without limit. */
export const MAX_STROKES = 2000;
export const MAX_STROKE_POINTS = 20000;
export const MAX_SHAPES = 64;

const finite = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi;

function assertStrokes(strokes: unknown): void {
  if (!Array.isArray(strokes) || strokes.length > MAX_STROKES) throw new Error("Invalid brush strokes.");
  for (const s of strokes as StrokeRec[]) {
    if (!s || (s.mode !== "add" && s.mode !== "sub") || !finite(s.radius, 0.1, 4096) || !finite(s.hardness, 0, 1) || !finite(s.strength, 0, 1)) throw new Error("Invalid brush strokes.");
    if (!Array.isArray(s.points) || s.points.length < 1 || s.points.length > MAX_STROKE_POINTS) throw new Error("Invalid brush strokes.");
    for (const p of s.points) if (!p || !finite(p.x, -1e5, 1e5) || !finite(p.y, -1e5, 1e5)) throw new Error("Invalid brush strokes.");
  }
}

const sameMask = (m: unknown, n: number) => m === undefined || m === null || (m instanceof Uint8ClampedArray && m.length === n);

/**
 * Batch 16: reject malformed jobs (worker messages) before any allocation:
 * finite positive integer dimensions within MAX_OP_PIXELS, an RGBA buffer of
 * exactly width x height x 4 bytes and, for inpainting, a width x height mask.
 * Batch 28: the studio ops' masks, strokes, shapes and parameters are bounded too.
 */
export function assertImageOp(job: ImageOp): void {
  const img = job?.img;
  const w = img?.width;
  const h = img?.height;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1 || w * h > MAX_OP_PIXELS) throw new Error("Unsupported image size.");
  if (!(img.data instanceof Uint8ClampedArray) || img.data.length !== w * h * 4) throw new Error("The image data does not match its size.");
  if ((job.op === "inpaint" || job.op === "inpaintPro") && (!(job.mask instanceof Uint8Array) || job.mask.length !== w * h)) throw new Error("The mask does not match the image size.");
  if (job.op === "inpaintPro" && ((job.quality !== undefined && job.quality !== "fast" && job.quality !== "high") || (job.dilate !== undefined && !finite(job.dilate, 0, 16)) || (job.maxWork !== undefined && !finite(job.maxWork, 64, 4096)))) throw new Error("Invalid inpainting settings.");
  if (job.op === "autoFocus" && job.subject !== null && !(job.subject instanceof Float32Array)) throw new Error("Invalid subject mask.");
  if (!OPS.includes(job.op)) throw new Error("Unknown image operation.");
  if (job.op === "upscale" && ((job.scale !== 2 && job.scale !== 4) || (job.maxDim !== undefined && !finite(job.maxDim, 16, 4096)))) throw new Error("Invalid upscale settings.");
  if (job.op === "blur" && !finite(job.sigma, 0, 200)) throw new Error("Invalid blur settings.");
  if (job.op === "matte") {
    if (!(job.alpha instanceof Float32Array) || job.alpha.length !== w * h || !sameMask(job.keep, w * h) || !sameMask(job.drop, w * h)) throw new Error("The mask does not match the image size.");
  }
  if (job.op === "portionBlur") {
    const o = job.options;
    if (!o || !finite(o.radius, 0, 1000) || !finite(o.feather, 0, 1000) || !Array.isArray(o.shapes) || o.shapes.length > MAX_SHAPES) throw new Error("Invalid blur settings.");
    for (const s of o.shapes) if (!s || (s.kind !== "rect" && s.kind !== "ellipse") || ![s.x, s.y, s.w, s.h].every((v) => finite(v, -1e5, 1e5))) throw new Error("Invalid blur settings.");
    assertStrokes(o.strokes);
  }
  if (job.op === "pixelErase") assertStrokes(job.strokes);
  if (job.op === "adjust" && ((job.alpha !== null && (!(job.alpha instanceof Float32Array) || job.alpha.length !== w * h)) || !job.layers || typeof job.layers !== "object")) throw new Error("Invalid adjustment settings.");
  if ((job.op === "portionBlur" || job.op === "pixelErase") && (!finite(job.srcW, 1, 1e5) || !finite(job.srcH, 1, 1e5))) throw new Error("Invalid source size.");
}

export function runImageOpSync(job: ImageOp, onProgress?: (f: number) => void): Rgba {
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
    case "upscale":
      return upscaleImageData(job.img, { scale: job.scale, maxDim: job.maxDim, denoise: job.denoise, detail: job.detail }, onProgress);
    case "portionBlur":
      return portionBlur(job.img, job.options, job.srcW, job.srcH);
    case "blur":
      return gaussianBlurReflect(job.img, job.sigma);
    case "matte":
      return matteCutout(job.img, job.alpha, { ...job.options, keep: job.keep, drop: job.drop });
    case "pixelErase":
      return applyPixelEraser(job.img, job.strokes, job.srcW, job.srcH);
    case "inpaintPro":
      return inpaintImage(job.img, job.mask, { quality: job.quality, dilate: job.dilate, maxWork: job.maxWork, onProgress });
    case "adjust":
      return applyAdjustLayers(job.img, sanitizeLayers(job.layers), job.alpha);
  }
}
