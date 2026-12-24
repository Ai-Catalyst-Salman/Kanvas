import type { OcrLine } from "./imageTools/geometry";

/**
 * Batch 9: Grab Text OCR. `tesseract.js` is imported only when the user runs
 * Grab Text. Its worker, WASM core and English model are self-hosted under
 * `/ocr/` (copied from node_modules by scripts/copy-ocr-assets.mjs), so OCR
 * makes no third-party request and fits the CSP: the worker is a same-origin
 * script (`worker-src 'self'`), the core compiles with `'wasm-unsafe-eval'`
 * and the model is fetched from this origin (`connect-src 'self'`).
 *
 * Tests and the smoke inject a deterministic implementation
 * (`setOcrImpl`, or `window.__EASEL_OCR__ = "mock" | "offline"`).
 */

export type OcrStage = "loading" | "recognizing";

/** Batch 10: below this Tesseract line confidence (0–100) a line is flagged low-confidence. */
export const LOW_CONFIDENCE = 60;
/** Low confidence, or nothing readable (no letter or digit in any script): e.g. "® |", "— ~". */
export function isLowConfidence(l: Pick<OcrLine, "text" | "confidence">): boolean {
  return !(l.confidence >= LOW_CONFIDENCE) || !/[\p{L}\p{N}]/u.test(l.text);
}
/** Flag every line; low-confidence lines stay in the list (visible) but start unchecked. */
export function markConfidence<T extends OcrLine>(lines: T[]): (T & { lowConfidence: boolean; on: boolean })[] {
  return lines.map((l) => {
    const low = isLowConfidence(l);
    return { ...l, lowConfidence: low, on: !low };
  });
}
export type OcrImpl = (image: HTMLCanvasElement, opts: { signal?: AbortSignal; onProgress?: (stage: OcrStage, progress: number) => void }) => Promise<OcrLine[]>;

declare global {
  interface Window {
    __EASEL_OCR__?: "mock" | "mock-noisy" | "offline";
  }
}

let injected: OcrImpl | null = null;
export function setOcrImpl(fn: OcrImpl | null) {
  injected = fn;
}

export class OcrUnavailableError extends Error {}

const aborted = () => new DOMException("Cancelled", "AbortError");

const libraryImpl: OcrImpl = async (image, { signal, onProgress }) => {
  onProgress?.("loading", 0);
  let mod: typeof import("tesseract.js");
  try {
    mod = await import("tesseract.js");
  } catch {
    throw new OcrUnavailableError("Text recognition could not load. Check your connection and try again.");
  }
  if (signal?.aborted) throw aborted();
  const base = `${window.location.origin}/ocr`;
  let worker: Awaited<ReturnType<typeof mod.createWorker>> | null = null;
  const onAbort = () => void worker?.terminate();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    worker = await mod.createWorker("eng", 1, {
      workerPath: `${base}/worker.min.js`,
      corePath: base,
      langPath: `${base}/lang`,
      workerBlobURL: false,
      gzip: true,
      logger: (m) => {
        if (m.status === "recognizing text") onProgress?.("recognizing", m.progress);
        else onProgress?.("loading", m.progress);
      },
    });
    if (signal?.aborted) throw aborted();
    const { data } = await worker.recognize(image, {}, { blocks: true });
    if (signal?.aborted) throw aborted();
    const lines: OcrLine[] = [];
    for (const b of data.blocks ?? []) for (const p of b.paragraphs) for (const l of p.lines) lines.push({ text: l.text, confidence: l.confidence, bbox: { ...l.bbox } });
    return lines;
  } catch (e) {
    if (signal?.aborted || (e as { name?: string })?.name === "AbortError") throw aborted();
    if (e instanceof OcrUnavailableError) throw e;
    throw new OcrUnavailableError("Text recognition is unavailable right now (the OCR model could not load). Check your connection and try again.");
  } finally {
    signal?.removeEventListener("abort", onAbort);
    await worker?.terminate().catch(() => {});
  }
};

/**
 * Deterministic stand-in: one line per horizontal band of "ink" (pixels far
 * from the corner colour), each reported as "Grab Text". Same contract as the
 * library (lines with source-pixel boxes).
 */
export const mockOcr: OcrImpl = async (image) => {
  const x = image.getContext("2d", { willReadFrequently: true })!;
  const { width: w, height: h } = image;
  const d = x.getImageData(0, 0, w, h).data;
  const [r0, g0, b0] = [d[0], d[1], d[2]];
  const ink = (i: number) => Math.abs(d[i] - r0) + Math.abs(d[i + 1] - g0) + Math.abs(d[i + 2] - b0) > 120;
  const rows: number[] = [];
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let xx = 0; xx < w; xx++) if (ink((y * w + xx) * 4)) n++;
    rows.push(n);
  }
  const lines: OcrLine[] = [];
  let y = 0;
  while (y < h) {
    if (!rows[y]) {
      y++;
      continue;
    }
    const y0 = y;
    while (y < h && rows[y]) y++;
    const y1 = y - 1;
    let x0 = w;
    let x1 = -1;
    for (let yy = y0; yy <= y1; yy++)
      for (let xx = 0; xx < w; xx++)
        if (ink((yy * w + xx) * 4)) {
          if (xx < x0) x0 = xx;
          if (xx > x1) x1 = xx;
        }
    if (y1 - y0 >= 3 && x1 > x0) lines.push({ text: "Grab Text", confidence: 90, bbox: { x0, y0, x1: x1 + 1, y1: y1 + 1 } });
  }
  return lines;
};

/** Batch 10: the mock plus the kind of junk real OCR reports on logos / borders ("® |", low confidence). */
export const noisyMockOcr: OcrImpl = async (image, opts) => {
  const lines = await mockOcr(image, opts);
  const w = image.width;
  const h = image.height;
  return [...lines, { text: "® |", confidence: 41, bbox: { x0: Math.round(w * 0.8), y0: Math.round(h * 0.86), x1: Math.round(w * 0.9), y1: Math.round(h * 0.94) } }];
};

function pickImpl(): OcrImpl {
  if (injected) return injected;
  if (typeof window !== "undefined" && window.__EASEL_OCR__ === "mock") return mockOcr;
  if (typeof window !== "undefined" && window.__EASEL_OCR__ === "mock-noisy") return noisyMockOcr;
  if (typeof window !== "undefined" && window.__EASEL_OCR__ === "offline")
    return async () => {
      throw new OcrUnavailableError("Text recognition is unavailable right now (the OCR model could not load). Check your connection and try again.");
    };
  return libraryImpl;
}

export async function recognizeLines(image: HTMLCanvasElement, opts: { signal?: AbortSignal; onProgress?: (stage: OcrStage, progress: number) => void } = {}): Promise<OcrLine[]> {
  if (opts.signal?.aborted) throw aborted();
  return pickImpl()(image, opts);
}
