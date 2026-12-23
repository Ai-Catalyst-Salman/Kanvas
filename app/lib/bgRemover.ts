import { isPixabayUrl, proxied } from "./pixabay";
import { toCompactDataUrl } from "./stock";

/**
 * Batch 6P: free in-browser background removal.
 *
 * `@imgly/background-removal` (ONNX model + WASM runtime) is loaded with a
 * dynamic import() inside removeImageBackground only: not a byte of it is in
 * the startup or editor chunks until someone clicks "BG Remover". The model
 * and runtime files are fetched by the library on first use (then cached by
 * the browser); nothing is uploaded: the image never leaves the device.
 *
 * Tests inject a deterministic implementation (setBgRemoverImpl, or the
 * `__EASEL_BG_REMOVER__ = "mock"` window flag the smoke test sets) so they
 * run offline in milliseconds without downloading model weights.
 */

export type BgStage = "loading_model" | "processing";

export interface BgRemoveOptions {
  signal?: AbortSignal;
  onProgress?: (stage: BgStage) => void;
}

/** Remove the background of `input`; resolves to a PNG with alpha. */
export type BgRemoverImpl = (input: Blob, opts: BgRemoveOptions) => Promise<Blob>;

declare global {
  interface Window {
    __EASEL_BG_REMOVER__?: "mock";
  }
}

let injected: BgRemoverImpl | null = null;

/** Test hook: replace (or with null, restore) the remover. */
export function setBgRemoverImpl(fn: BgRemoverImpl | null) {
  injected = fn;
}

/** Two animation frames: lets React paint a status before a blocking step. */
const paint = () => new Promise<void>((r) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(() => requestAnimationFrame(() => r())) : setTimeout(r, 0)));

/**
 * The real remover: the library is imported on demand. The model is loaded
 * first (async: download + session), then "processing" is painted before the
 * inference itself (WASM on the main thread unless WebGPU is available), so the
 * user sees "Removing background…" during the one short blocking step.
 */
const libraryImpl: BgRemoverImpl = async (input, { onProgress, signal }) => {
  onProgress?.("loading_model");
  const { preload, removeBackground } = await import("@imgly/background-removal");
  const config = { model: "isnet_fp16" as const, output: { format: "image/png" as const } };
  await preload(config);
  if (signal?.aborted) throw signal.reason;
  onProgress?.("processing");
  await paint();
  if (signal?.aborted) throw signal.reason;
  return removeBackground(input, config);
};

/**
 * Deterministic stand-in (tests / smoke): pixels close to the corner colour
 * become transparent. Same contract as the library (PNG with alpha).
 */
export const mockImpl: BgRemoverImpl = async (input, { onProgress }) => {
  onProgress?.("loading_model");
  onProgress?.("processing");
  const bmp = await createImageBitmap(input);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  const ctx = c.getContext("2d")!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const [r0, g0, b0] = [d[0], d[1], d[2]];
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) < 60) d[i + 3] = 0;
  ctx.putImageData(img, 0, 0);
  return new Promise<Blob>((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error("Could not encode the cutout."))), "image/png"));
};

function pickImpl(): BgRemoverImpl {
  if (injected) return injected;
  if (typeof window !== "undefined" && window.__EASEL_BG_REMOVER__ === "mock") return mockImpl;
  return libraryImpl;
}

/** Bytes of an element's source: data / blob / same-origin as is, Pixabay through our proxy (no CORS taint). */
export async function sourceBlob(src: string, signal?: AbortSignal): Promise<Blob> {
  const url = isPixabayUrl(src) ? proxied(src) : src;
  if (!/^(data:image\/|blob:|\/(?!\/)|https:\/\/)/i.test(url)) throw new Error("This image can't be processed.");
  const res = await fetch(url, { signal, credentials: url.startsWith("/") ? "same-origin" : "omit" });
  if (!res.ok) throw new Error("The image could not be read.");
  const blob = await res.blob();
  if (!blob.type.startsWith("image/") && !url.startsWith("data:")) throw new Error("This file is not an image.");
  return blob;
}

const aborted = (signal?: AbortSignal) => signal?.reason ?? new DOMException("Background removal cancelled", "AbortError");

/**
 * Remove the background of an image source. Cancellation rejects with an
 * AbortError at once (the work may finish in the background; its result is dropped).
 */
export async function removeImageBackground(src: string, opts: BgRemoveOptions = {}): Promise<{ src: string; width: number; height: number }> {
  const { signal } = opts;
  if (signal?.aborted) throw aborted(signal);
  const run = (async () => {
    const input = await sourceBlob(src, signal);
    const out = await pickImpl()(input, opts);
    if (signal?.aborted) throw aborted(signal);
    if (!out || !out.size) throw new Error("Background removal returned no image.");
    return toCompactDataUrl(out, { alpha: true });
  })();
  if (!signal) return run;
  return new Promise((ok, fail) => {
    const onAbort = () => fail(aborted(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    run.then(ok, fail).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
