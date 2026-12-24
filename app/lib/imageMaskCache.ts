import { decodeSource } from "./imageTools/raster";
import type { BgStage } from "./bgRemover";

/**
 * Batch 9: subject (foreground) masks for Auto Focus and Magic Grab, computed
 * with the existing BG Remover (its exported `removeImageBackground` only) and
 * kept in a small LRU, so switching between BG Remover, Auto Focus and Magic
 * Grab on the same photo runs inference once. Masks are plain typed arrays
 * (no object URLs to revoke); eviction just drops the reference.
 */

export interface SubjectMask {
  /** 0..1 foreground probability, `width × height` (the cut-out's resolution, ≤ 1600 px). */
  alpha: Float32Array;
  width: number;
  height: number;
}

export const MASK_CACHE_SIZE = 6;
const cache = new Map<string, SubjectMask>();
const pending = new Map<string, Promise<SubjectMask>>();

/** Cheap, stable key for a (possibly multi-MB) data URL: length + FNV-1a over a strided sample. */
export function sourceKey(src: string): string {
  let h = 0x811c9dc5;
  const step = Math.max(1, Math.floor(src.length / 4096));
  for (let i = 0; i < src.length; i += step) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  // The tail (where data URLs differ most) is always included.
  for (let i = Math.max(0, src.length - 256); i < src.length; i++) {
    h ^= src.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${src.length}:${h.toString(36)}`;
}

function remember(key: string, m: SubjectMask) {
  cache.delete(key);
  cache.set(key, m);
  while (cache.size > MASK_CACHE_SIZE) cache.delete(cache.keys().next().value as string);
}

export const cachedMask = (src: string) => {
  const key = sourceKey(src);
  const m = cache.get(key);
  if (m) remember(key, m); // refresh LRU position
  return m ?? null;
};

export const maskCacheSize = () => cache.size;
export function clearMaskCache() {
  cache.clear();
  pending.clear();
}

/** Seed the cache (tests, or a cut-out already computed by BG Remover). */
export function putMask(src: string, m: SubjectMask) {
  remember(sourceKey(src), m);
}

/** Alpha of a decoded cut-out as a 0..1 mask. */
async function maskFromCutout(cutoutSrc: string, signal?: AbortSignal): Promise<SubjectMask> {
  const bmp = await decodeSource(cutoutSrc, signal);
  try {
    const c = document.createElement("canvas");
    c.width = bmp.width;
    c.height = bmp.height;
    const x = c.getContext("2d", { willReadFrequently: true })!;
    x.drawImage(bmp, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    const alpha = new Float32Array(c.width * c.height);
    for (let i = 0; i < alpha.length; i++) alpha[i] = d[i * 4 + 3] / 255;
    return { alpha, width: c.width, height: c.height };
  } finally {
    bmp.close();
  }
}

/** BG Remover already produced a cut-out of `src`: remember its mask (Auto Focus / Magic Grab reuse it). */
export async function seedFromCutout(src: string, cutoutSrc: string): Promise<void> {
  if (cachedMask(src)) return;
  remember(sourceKey(src), await maskFromCutout(cutoutSrc));
}

/** The subject mask of an image source; runs BG Remover (lazy) on a cache miss. */
export async function getSubjectMask(src: string, opts: { signal?: AbortSignal; onProgress?: (s: BgStage) => void } = {}): Promise<SubjectMask> {
  const hit = cachedMask(src);
  if (hit) return hit;
  const key = sourceKey(src);
  let job = pending.get(key);
  if (!job) {
    job = (async () => {
      const { removeImageBackground } = await import("./bgRemover");
      const cut = await removeImageBackground(src, { signal: opts.signal, onProgress: opts.onProgress });
      const m = await maskFromCutout(cut.src, opts.signal);
      remember(key, m);
      return m;
    })();
    pending.set(key, job);
    job.finally(() => pending.delete(key)).catch(() => {});
  }
  if (!opts.signal) return job;
  const signal = opts.signal;
  return new Promise((ok, fail) => {
    const onAbort = () => fail(new DOMException("Cancelled", "AbortError"));
    if (signal.aborted) return onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    job.then(ok, fail).finally(() => signal.removeEventListener("abort", onAbort));
  });
}
