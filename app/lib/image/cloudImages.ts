import type { Rgba } from "../imageTools/core";
import { loadRgba } from "../imageTools/raster";
import { MAX_UPLOAD_CHARS, cloudModal, getAiStatus, localInfo, reportEngine, withCloud, type EngineInfo } from "./cloudClient";

/**
 * Batch 30: image plumbing for the hybrid Modal GPU route (browser only; loaded with dynamic import()).
 * Cloud results never weaken the Batch 29 guarantees: an inpainted image is pasted back ONLY inside the dilated
 * mask, so every other pixel stays byte-identical, and every result is decoded and size-checked before use.
 */

/** RGBA pixels → PNG (or JPEG) data URL, scaled to ≤ maxEdge. */
export function rgbaToDataUrl(img: Rgba, opts: { maxEdge?: number; type?: "image/png" | "image/jpeg"; quality?: number } = {}): { dataUrl: string; scale: number } {
  const k = Math.min(1, (opts.maxEdge ?? 4096) / Math.max(img.width, img.height));
  const src = document.createElement("canvas");
  src.width = img.width;
  src.height = img.height;
  src.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  if (k >= 1) return { dataUrl: src.toDataURL(opts.type ?? "image/png", opts.quality), scale: 1 };
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  const x = c.getContext("2d")!;
  x.imageSmoothingQuality = "high";
  x.drawImage(src, 0, 0, c.width, c.height);
  return { dataUrl: c.toDataURL(opts.type ?? "image/png", opts.quality), scale: c.width / img.width };
}

/** A 0/255 mask as a white-on-black PNG data URL (the LaMa convention). */
export function maskToDataUrl(mask: Uint8Array, width: number, height: number): string {
  const d = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < mask.length; p++) {
    const v = mask[p] ? 255 : 0;
    d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = v;
    d[p * 4 + 3] = 255;
  }
  return rgbaToDataUrl({ width, height, data: d }).dataUrl;
}

/** Disc dilation of a 0/1 mask by `r` px (r = 0 copies). */
export function dilateMask(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  if (r <= 0) {
    for (let p = 0; p < mask.length; p++) out[p] = mask[p] ? 1 : 0;
    return out;
  }
  const offs: [number, number][] = [];
  for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) if (dx * dx + dy * dy <= r * r) offs.push([dx, dy]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      for (const [dx, dy] of offs) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 1;
      }
    }
  return out;
}

/** `orig` with only the masked pixels taken from `result` (same size): outside the mask stays byte-identical. */
export function pasteMasked(orig: Rgba, result: Rgba, mask: Uint8Array): Rgba {
  if (result.width !== orig.width || result.height !== orig.height || mask.length !== orig.width * orig.height) throw new Error("Cloud result size mismatch.");
  const data = new Uint8ClampedArray(orig.data);
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    const i = p * 4;
    data[i] = result.data[i];
    data[i + 1] = result.data[i + 1];
    data[i + 2] = result.data[i + 2];
    data[i + 3] = orig.data[i + 3];
  }
  return { width: orig.width, height: orig.height, data };
}

/** Decode a data URL to RGBA at an exact size. */
async function decodeAt(dataUrl: string, width: number, height: number, signal?: AbortSignal): Promise<Rgba> {
  const img = await loadRgba(dataUrl, { maxEdge: 8192, signal });
  if (img.width === width && img.height === height) return img;
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(img.data), img.width, img.height), 0, 0);
  const o = document.createElement("canvas");
  o.width = width;
  o.height = height;
  const x = o.getContext("2d", { willReadFrequently: true })!;
  x.imageSmoothingQuality = "high";
  x.drawImage(c, 0, 0, width, height);
  return { width, height, data: x.getImageData(0, 0, width, height).data };
}

/** Inpainting: Modal LaMa when configured, else (or on any failure) the local engine. */
export async function inpaintHybrid(img: Rgba, mask: Uint8Array, dilate: number, local: () => Promise<Rgba>, signal?: AbortSignal): Promise<Rgba & { engine: EngineInfo }> {
  const r = await withCloud<Rgba>(
    "inpaint",
    async () => {
      if (!(await getAiStatus()).modal) return null;
      const hole = dilateMask(mask, img.width, img.height, dilate);
      const image = rgbaToDataUrl(img).dataUrl;
      if (image.length > MAX_UPLOAD_CHARS) return { ok: false, reason: "IMAGE_TOO_LARGE" };
      const res = await cloudModal("inpaint", { image, mask: maskToDataUrl(hole, img.width, img.height) }, signal);
      if (!res?.ok) return res;
      const out = await decodeAt(res.data.image!, img.width, img.height, signal);
      return { ok: true, provider: res.provider, data: pasteMasked(img, out, hole) };
    },
    local,
    signal,
  );
  return Object.assign(r.value, { engine: { engine: r.engine, providerLabel: r.providerLabel, fallbackReason: r.fallbackReason } });
}

/** Background removal: a Modal cut-out (PNG with alpha) as a Blob, or null (then the local model runs). */
export async function removeBgViaCloud(src: string, signal?: AbortSignal): Promise<Blob | null> {
  if (!(await getAiStatus()).modal) return null;
  try {
    const img = await loadRgba(src, { maxEdge: 2048, signal });
    const image = rgbaToDataUrl(img).dataUrl;
    if (image.length > MAX_UPLOAD_CHARS) return null;
    const res = await cloudModal("remove-bg", { image }, signal);
    if (!res?.ok || !res.data.image) {
      reportEngine("remove-bg", localInfo(res && !res.ok ? res.reason : undefined));
      return null;
    }
    reportEngine("remove-bg", { engine: "cloud", providerLabel: "Cloud AI · Modal GPU" });
    return await (await fetch(res.data.image)).blob();
  } catch (e) {
    if (signal?.aborted) throw e;
    reportEngine("remove-bg", localInfo("CLIENT_ERROR"));
    return null;
  }
}

/** Upscaling: Modal Real-ESRGAN when configured (resized to the planned size), else the local upscaler. */
export async function upscaleHybrid(img: Rgba, scale: 2 | 4, target: { width: number; height: number }, local: () => Promise<Rgba>, signal?: AbortSignal) {
  return withCloud<Rgba>(
    "upscale",
    async () => {
      if (!(await getAiStatus()).modal) return null;
      const image = rgbaToDataUrl(img).dataUrl;
      if (image.length > MAX_UPLOAD_CHARS || Math.max(img.width, img.height) * scale > 8192) return { ok: false, reason: "IMAGE_TOO_LARGE" };
      const res = await cloudModal("upscale", { image, scale }, signal);
      if (!res?.ok) return res;
      return { ok: true, provider: res.provider, data: await decodeAt(res.data.image!, target.width, target.height, signal) };
    },
    local,
    signal,
  );
}

/** Magic Grab subject: the Modal grab-cutout alpha (0..1 at the image size), or null. */
export async function grabCutoutAlpha(src: string, signal?: AbortSignal): Promise<{ alpha: Float32Array; width: number; height: number } | null> {
  if (!(await getAiStatus()).modal) return null;
  try {
    const img = await loadRgba(src, { maxEdge: 2048, signal });
    const image = rgbaToDataUrl(img).dataUrl;
    if (image.length > MAX_UPLOAD_CHARS) return null;
    const res = await cloudModal("grab-cutout", { image }, signal);
    if (!res?.ok || !res.data.cutout) {
      reportEngine("grab-cutout", localInfo(res && !res.ok ? res.reason : undefined));
      return null;
    }
    const cut = await decodeAt(res.data.cutout, img.width, img.height, signal);
    const alpha = new Float32Array(img.width * img.height);
    for (let p = 0; p < alpha.length; p++) alpha[p] = cut.data[p * 4 + 3] / 255;
    reportEngine("grab-cutout", { engine: "cloud", providerLabel: "Cloud AI · Modal GPU" });
    return { alpha, width: img.width, height: img.height };
  } catch (e) {
    if (signal?.aborted) throw e;
    return null;
  }
}
