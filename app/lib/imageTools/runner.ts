import type { Rgba } from "./core";
import { runImageOpSync, type ImageOp } from "./ops";

/**
 * Batch 9: run an image op off the main thread. One dedicated worker per job:
 * it is terminated as soon as the job settles or the signal aborts, so no
 * worker outlives its tool. Without Worker support (tests) the same pure code
 * runs synchronously.
 */
export const aborted = () => new DOMException("Cancelled", "AbortError");

let forceSync = false;
/** Test hook: run on the calling thread. */
export function setImageOpsSync(v: boolean) {
  forceSync = v;
}

/** Live workers (for tests / teardown checks). */
export const liveWorkers = new Set<Worker>();

export function runImageOp(job: ImageOp, signal?: AbortSignal, onProgress?: (f: number) => void): Promise<Rgba> {
  if (signal?.aborted) return Promise.reject(aborted());
  if (forceSync || typeof Worker === "undefined") {
    return new Promise((ok, fail) => {
      setTimeout(() => {
        if (signal?.aborted) return fail(aborted());
        try {
          ok(runImageOpSync(job, onProgress));
        } catch (e) {
          fail(e);
        }
      }, 0);
    });
  }
  return new Promise((ok, fail) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("../workers/inpaint.worker.ts", import.meta.url), { type: "module" });
    } catch {
      // Worker creation refused (e.g. an embedding policy): same result on this thread.
      try {
        return ok(runImageOpSync(job, onProgress));
      } catch (e) {
        return fail(e);
      }
    }
    liveWorkers.add(worker);
    const done = () => {
      worker.terminate();
      liveWorkers.delete(worker);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => {
      done();
      fail(aborted());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    worker.onmessage = (e: MessageEvent<{ ok: true; width: number; height: number; data: Uint8ClampedArray } | { ok: false; error: string } | { progress: number }>) => {
      const m = e.data;
      // Batch 28: progress reports (long studio ops) keep the job running.
      if ("progress" in m) {
        if (!signal?.aborted) onProgress?.(m.progress);
        return;
      }
      done();
      if (m.ok) ok({ width: m.width, height: m.height, data: m.data });
      else fail(new Error(m.error));
    };
    worker.onerror = (e) => {
      e.preventDefault();
      done();
      fail(new Error("Image processing failed in the background worker."));
    };
    const transfer: Transferable[] = [];
    const copy = { ...job, img: { ...job.img, data: new Uint8ClampedArray(job.img.data) } } as ImageOp;
    transfer.push(copy.img.data.buffer);
    worker.postMessage(copy, transfer);
  });
}
