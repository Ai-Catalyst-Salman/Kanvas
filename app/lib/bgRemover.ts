import { isPixabayUrl, proxied } from "./pixabay";
import { toCompactDataUrl } from "./stock";

/**
 * Batch 6P: free in-browser background removal (Batch 14: direct ONNX Runtime).
 *
 * The ISNet model runs on this device through `onnxruntime-web/wasm` (MIT),
 * loaded with a dynamic import() inside the real remover only: not a byte of it
 * is in the startup or editor chunks until someone clicks "BG Remover". The
 * runtime's glue module and .wasm are self-hosted in /ort/
 * (scripts/copy-ort-assets.mjs), so they load same-origin under the existing
 * strict CSP: no `blob:` script and no eval. Model weights (isnet_fp16, 88 MB) come from the same
 * public data CDN as before and every chunk is SHA-256 checked; then they are
 * cached by the browser. Nothing is uploaded: the image never leaves the device.
 *
 * Batch 14 root cause: `@imgly/background-removal` 1.7.0 imports its WASM glue
 * from a blob: URL and compiles ndarray views with the Function constructor, both
 * blocked by the production CSP. Calling ONNX Runtime directly avoids both.
 *
 * Tests inject a deterministic implementation (setBgRemoverImpl, or the
 * `__EASEL_BG_REMOVER__ = "mock"` window flag the smoke test sets) so they
 * run offline in milliseconds without downloading model weights.
 */

export type BgStage = "loading_model" | "processing";

export interface BgRemoveOptions {
  signal?: AbortSignal;
  onProgress?: (stage: BgStage) => void;
  /**
   * Batch 28 (opt-in, used by the BG Remover tool and toolbar button): studio matting of the
   * cut-out: guided-filter edge snap + halo decontamination, at up to 2560 px instead of 1600 px.
   * Callers that only need a subject mask (Magic Grab / Auto Focus) leave it off.
   */
  matte?: { decontaminate?: number };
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

/** Public model data (same host the CSP already allows); pinned so chunk hashes are stable. */
export const MODEL_BASE = "https://staticimgly.com/@imgly/background-removal-data/1.7.0/dist/";
export const MODEL_KEY = "/models/isnet_fp16";
/** Self-hosted ONNX Runtime glue + binary matching the bundled onnxruntime-web JS (same origin: no blob:). */
export const ORT_MJS_PATH = "/ort/ort-wasm-simd-threaded.mjs";
export const ORT_WASM_PATH = "/ort/ort-wasm-simd-threaded.wasm";
/** ISNet input / output resolution. */
export const MODEL_RES = 1024;

interface ModelChunk {
  hash: string;
  name: string;
  offsets: [number, number];
}

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/**
 * Download the model listed in `resources.json`: every chunk must be a 64-hex
 * name inside `base`, have exactly its declared size and match its SHA-256.
 */
export async function fetchModelBytes(signal?: AbortSignal, base = MODEL_BASE, key = MODEL_KEY, fetchImpl: typeof fetch = fetch): Promise<Uint8Array> {
  const res = await fetchImpl(new URL("resources.json", base), { signal, credentials: "omit" });
  if (!res.ok) throw new Error("Resource metadata not found.");
  const entry = ((await res.json()) as Record<string, { size?: number; chunks?: ModelChunk[] }>)[key];
  const size = entry?.size;
  const chunks = entry?.chunks;
  if (!Number.isSafeInteger(size) || !size || size <= 0 || !Array.isArray(chunks) || !chunks.length) throw new Error("Resource metadata not found.");
  const out = new Uint8Array(size);
  let covered = 0;
  await Promise.all(
    chunks.map(async (c) => {
      const [from, to] = c.offsets ?? [];
      if (!/^[a-f0-9]{64}$/.test(c.name) || c.hash !== c.name || !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || to <= from || to > size)
        throw new Error("The background-removal model listing is invalid.");
      const r = await fetchImpl(new URL(c.name, base), { signal, credentials: "omit" });
      if (!r.ok) throw new Error("Failed to fetch the background-removal model.");
      const buf = await r.arrayBuffer();
      if (buf.byteLength !== to - from || hex(await crypto.subtle.digest("SHA-256", buf)) !== c.hash)
        throw new Error("The background-removal model download was corrupted.");
      out.set(new Uint8Array(buf), from);
      covered += to - from;
    }),
  );
  if (covered !== size) throw new Error("The background-removal model download was incomplete.");
  return out;
}

type Ort = typeof import("onnxruntime-web/wasm");
type Session = import("onnxruntime-web/wasm").InferenceSession;

let runtime: Promise<{ ort: Ort; session: Session }> | null = null;

/** ONNX Runtime + session, created once and reused (Auto Focus / Magic Grab share it). */
function loadRuntime(signal?: AbortSignal) {
  runtime ??= (async () => {
    const ort = await import("onnxruntime-web/wasm");
    // Single-threaded, on this thread: no SharedArrayBuffer / workers, so it works with
    // COOP same-origin-allow-popups (not cross-origin isolated) and the strict CSP.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    // Same-origin URLs: ORT import()s the glue directly (it only makes a blob: copy of a cross-origin one).
    ort.env.wasm.wasmPaths = { mjs: new URL(ORT_MJS_PATH, location.origin).href, wasm: new URL(ORT_WASM_PATH, location.origin).href };
    const model = await fetchModelBytes(signal);
    const session = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
    return { ort, session };
  })();
  // A failed or cancelled load is not cached: the next click starts again.
  runtime.catch(() => (runtime = null));
  return runtime;
}

/** RGBA pixels -> NCHW float32, normalised as ISNet expects: (v - 128) / 256. */
export function rgbaToNchw(rgba: Uint8ClampedArray | Uint8Array, pixels: number): Float32Array {
  const out = new Float32Array(3 * pixels);
  for (let i = 0; i < pixels; i++) {
    out[i] = (rgba[i * 4] - 128) / 256;
    out[i + pixels] = (rgba[i * 4 + 1] - 128) / 256;
    out[i + 2 * pixels] = (rgba[i * 4 + 2] - 128) / 256;
  }
  return out;
}

/** Model output (0..1 per pixel) -> RGBA whose alpha is the mask (colour unused). */
export function maskToRgba(mask: ArrayLike<number>, pixels: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < pixels; i++) out[i * 4 + 3] = Math.round(Math.min(1, Math.max(0, mask[i])) * 255);
  return out;
}

function canvas2d(w: number, h: number) {
  const c = new OffscreenCanvas(w, h);
  const x = c.getContext("2d", { willReadFrequently: true });
  if (!x) throw new Error("Could not create a canvas.");
  x.imageSmoothingEnabled = true;
  x.imageSmoothingQuality = "high";
  return { c, x };
}

/**
 * The real remover. The runtime and model load first (async: download +
 * session), then "processing" is painted before the inference itself (WASM on
 * the main thread), so the user sees "Removing background…" during the one
 * short blocking step. The cut-out keeps the source's exact pixel size.
 */
const libraryImpl: BgRemoverImpl = async (input, { onProgress, signal }) => {
  onProgress?.("loading_model");
  let bmp: ImageBitmap | null = null;
  try {
    const { ort, session } = await loadRuntime(signal);
    if (signal?.aborted) throw signal.reason;
    onProgress?.("processing");
    await paint();
    if (signal?.aborted) throw signal.reason;
    bmp = await createImageBitmap(input);
    const { width: w, height: h } = bmp;
    const n = MODEL_RES * MODEL_RES;
    // Model input: the whole image stretched to 1024 x 1024.
    const small = canvas2d(MODEL_RES, MODEL_RES);
    small.x.drawImage(bmp, 0, 0, MODEL_RES, MODEL_RES);
    const feed = new ort.Tensor("float32", rgbaToNchw(small.x.getImageData(0, 0, MODEL_RES, MODEL_RES).data, n), [1, 3, MODEL_RES, MODEL_RES]);
    const result = await session.run({ [session.inputNames[0]]: feed });
    const out = result[session.outputNames[0]];
    const mask = out.data as Float32Array;
    if (!mask || mask.length < n) throw new Error("Background removal returned no mask.");
    // Mask back to the source size (bilinear through the canvas), then into the alpha channel.
    small.x.putImageData(new ImageData(maskToRgba(mask, n), MODEL_RES, MODEL_RES), 0, 0);
    out.dispose();
    const full = canvas2d(w, h);
    full.x.drawImage(small.c, 0, 0, w, h);
    const alpha = full.x.getImageData(0, 0, w, h).data;
    full.x.clearRect(0, 0, w, h);
    full.x.drawImage(bmp, 0, 0);
    const img = full.x.getImageData(0, 0, w, h);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = Math.min(img.data[i], alpha[i]);
    full.x.putImageData(img, 0, 0);
    return await full.c.convertToBlob({ type: "image/png" });
  } catch (e) {
    if (signal?.aborted || (e as { name?: string })?.name === "AbortError") throw e;
    throw new Error(bgRemoverErrorMessage(e));
  } finally {
    bmp?.close();
  }
};

export const BG_OFFLINE_MESSAGE = "Couldn't download the background-removal model. Check your connection and try again.";
export const BG_RUNTIME_MESSAGE = "The on-device AI runtime couldn't start in this browser. Reload the page and try again.";

/**
 * Batch 14: a readable message for a runtime failure (the raw ones are
 * `TypeError: Failed to fetch` or a long ONNX session string). Unknown errors keep their text.
 */
export function bgRemoverErrorMessage(e: unknown, online = typeof navigator === "undefined" ? true : navigator.onLine !== false): string {
  const msg = (e as Error)?.message ?? String(e ?? "");
  if (!online || /failed to fetch(?! dynamically)|networkerror|load failed|resource metadata not found|model download was|err_internet_disconnected/i.test(msg)) return BG_OFFLINE_MESSAGE;
  if (/no available backend|failed to create session|dynamically imported module|can't create a session|wasm|webassembly/i.test(msg)) return BG_RUNTIME_MESSAGE;
  return msg || "Background removal failed.";
}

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
    const impl = pickImpl();
    // Batch 30: the optional Modal GPU cut-out (BiRefNet / withoutBG) when the server has it configured; the
    // on-device model otherwise or on any failure. Injected / mock removers (tests, smoke) never go to the cloud.
    const cloud = impl === libraryImpl && typeof window !== "undefined" ? await (await import("./image/cloudImages")).removeBgViaCloud(src, signal) : null;
    const out = cloud ?? (await impl(await sourceBlob(src, signal), opts));
    if (signal?.aborted) throw aborted(signal);
    if (!out || !out.size) throw new Error("Background removal returned no image.");
    if (opts.matte) {
      const { finishCutout } = await import("./image/bgCutout");
      return finishCutout(src, out, opts.matte, signal);
    }
    return toCompactDataUrl(out, { alpha: true });
  })();
  if (!signal) return run;
  return new Promise((ok, fail) => {
    const onAbort = () => fail(aborted(signal));
    signal.addEventListener("abort", onAbort, { once: true });
    run.then(ok, fail).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
