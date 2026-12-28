import { sourceBlob } from "../bgRemover";
import { MAX_UPSCALE_EDGE, hasAlpha, type Rgba, type UpscalePlan } from "./core";

/**
 * Batch 9: browser-side raster I/O for the image tools. Pixels always come
 * from the element's real source (`src`, fetched through the same paths as BG
 * Remover: data / blob / same-origin / the Pixabay proxy), never from the
 * zoomed stage or a preview thumbnail. Outputs are capped at 4096 px.
 */

export const MAX_TOOL_EDGE = MAX_UPSCALE_EDGE;
/** Data URLs above this are re-encoded smaller (browser autosave and Drive sync stay healthy). */
export const MAX_OUTPUT_CHARS = 14 * 1024 * 1024;

export class ImageToolError extends Error {}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const x = c.getContext("2d", { willReadFrequently: true });
  if (!x) throw new ImageToolError("This browser could not create a drawing surface (out of memory?). Close other tabs and try again.");
  return x;
}

/** Decode an element source into a bitmap; actionable errors for remote / tainted / broken images. */
export async function decodeSource(src: string, signal?: AbortSignal): Promise<ImageBitmap> {
  let blob: Blob;
  try {
    blob = await sourceBlob(src, signal);
  } catch (e) {
    if ((e as { name?: string })?.name === "AbortError") throw e;
    const msg = (e as Error)?.message;
    if (msg && !/fetch|network/i.test(msg)) throw new ImageToolError(msg);
    throw new ImageToolError("This image is hosted on another site that blocks editing. Use Replace to upload a copy, then try again.");
  }
  try {
    return await createImageBitmap(blob);
  } catch {
    // Chrome's createImageBitmap cannot decode SVG blobs: rasterize through <img> instead.
    try {
      return await decodeViaImg(blob, signal);
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") throw e;
      throw new ImageToolError("This image could not be decoded. Try re-uploading it.");
    }
  }
}

/** <img> decode of a blob (SVG); the object URL is always revoked. */
async function decodeViaImg(blob: Blob, signal?: AbortSignal): Promise<ImageBitmap> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = "async";
    img.src = url;
    await img.decode();
    if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    if (!w || !h) {
      w = 1000;
      h = 1000;
    }
    const k = Math.min(1, MAX_TOOL_EDGE / Math.max(w, h));
    const c = makeCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k)));
    ctx2d(c).drawImage(img, 0, 0, c.width, c.height);
    return await createImageBitmap(c);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Full-resolution pixels of the source (long edge capped at `maxEdge`). */
export async function loadRgba(src: string, opts: { maxEdge?: number; signal?: AbortSignal } = {}): Promise<Rgba> {
  const bmp = await decodeSource(src, opts.signal);
  try {
    const k = Math.min(1, (opts.maxEdge ?? MAX_TOOL_EDGE) / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * k));
    const h = Math.max(1, Math.round(bmp.height * k));
    const c = makeCanvas(w, h);
    const x = ctx2d(c);
    x.imageSmoothingQuality = "high";
    x.drawImage(bmp, 0, 0, w, h);
    try {
      const d = x.getImageData(0, 0, w, h);
      return { width: w, height: h, data: d.data };
    } catch {
      throw new ImageToolError("The browser blocked reading this image's pixels (it comes from another site). Use Replace to upload a copy.");
    }
  } finally {
    bmp.close();
  }
}

/** Natural size of the source, read without decoding twice when the element already knows it. */
export async function sourceSize(src: string, signal?: AbortSignal): Promise<{ width: number; height: number }> {
  const bmp = await decodeSource(src, signal);
  const s = { width: bmp.width, height: bmp.height };
  bmp.close();
  return s;
}

export function rgbaToCanvas(img: Rgba): HTMLCanvasElement {
  const c = makeCanvas(img.width, img.height);
  ctx2d(c).putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  return c;
}

export interface EncodedImage {
  src: string;
  width: number;
  height: number;
  mime: string;
}

/**
 * Encode tool output: PNG when any pixel is transparent, otherwise JPEG at
 * high quality (lean documents; JPEG embeds in PDF / PPTX directly). Very
 * large outputs step down in quality (WebP for alpha) before giving up with a
 * clear message, so autosave never fails silently.
 */
export function encodeRgba(img: Rgba): EncodedImage {
  const c = rgbaToCanvas(img);
  const alpha = hasAlpha(img);
  const tries: [string, number | undefined][] = alpha
    ? [
        ["image/png", undefined],
        ["image/webp", 0.92],
        ["image/webp", 0.8],
      ]
    : [
        ["image/jpeg", 0.92],
        ["image/jpeg", 0.85],
        ["image/jpeg", 0.75],
      ];
  for (const [mime, q] of tries) {
    const src = c.toDataURL(mime, q);
    if (!src.startsWith(`data:${mime}`)) continue; // format not supported by this browser
    if (src.length <= MAX_OUTPUT_CHARS) return { src, width: img.width, height: img.height, mime };
  }
  throw new ImageToolError("The result is too large to keep in this design. Try a smaller upscale or crop the image first.");
}

/**
 * Batch 29: lossless encode for the pixel-preserving tools (Magic Eraser, Magic Grab background,
 * Grab Text clean-up): PNG keeps every pixel outside the edited area byte for byte. Only a PNG over
 * the document size cap falls back to `encodeRgba` (high-quality JPEG / WebP).
 */
export function encodeRgbaLossless(img: Rgba): EncodedImage {
  const src = rgbaToCanvas(img).toDataURL("image/png");
  if (src.startsWith("data:image/png") && src.length <= MAX_OUTPUT_CHARS) return { src, width: img.width, height: img.height, mime: "image/png" };
  return encodeRgba(img);
}

/**
 * Progressive high-quality upscale: each step at most doubles the size, with
 * `imageSmoothingQuality = "high"`; the final step lands on the exact plan size.
 *
 * Plugin seam (future, not in this batch): a WebGPU ONNX super-resolution model
 * (e.g. Real-ESRGAN) can replace this function behind the same signature
 * `(source, plan) => Rgba`, loaded with a dynamic import only when chosen.
 */
export async function upscaleRgba(src: string, plan: UpscalePlan, signal?: AbortSignal): Promise<Rgba> {
  const bmp = await decodeSource(src, signal);
  try {
    let cur: CanvasImageSource = bmp;
    for (const s of plan.steps.length ? plan.steps : [{ width: plan.width, height: plan.height }]) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      const c = makeCanvas(s.width, s.height);
      const x = ctx2d(c);
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = "high";
      x.drawImage(cur, 0, 0, s.width, s.height);
      cur = c;
    }
    const c = cur as HTMLCanvasElement;
    const d = ctx2d(c).getImageData(0, 0, c.width, c.height);
    return { width: c.width, height: c.height, data: d.data };
  } finally {
    bmp.close();
  }
}

/** Downscaled copy for live previews (long edge ≤ max). */
export function previewOf(img: Rgba, max = 640): Rgba {
  const k = Math.min(1, max / Math.max(img.width, img.height));
  if (k >= 1) return img;
  const w = Math.max(1, Math.round(img.width * k));
  const h = Math.max(1, Math.round(img.height * k));
  const c = makeCanvas(w, h);
  const x = ctx2d(c);
  x.imageSmoothingQuality = "high";
  x.drawImage(rgbaToCanvas(img), 0, 0, w, h);
  return { width: w, height: h, data: x.getImageData(0, 0, w, h).data };
}

/** Human message for any tool failure (never a raw stack). */
export function toolErrorMessage(e: unknown, fallback = "The image tool failed."): string {
  if ((e as { name?: string })?.name === "QuotaExceededError") return "The browser's storage is full. Free some space (or sign in to save to Drive), then try again.";
  if (e instanceof ImageToolError) return e.message;
  const m = (e as Error)?.message;
  return m && m.length < 200 ? m : fallback;
}
