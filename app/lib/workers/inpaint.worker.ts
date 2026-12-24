/// <reference lib="webworker" />
import { runImageOpSync, type ImageOp } from "../imageTools/ops";

/**
 * Batch 9: on-demand inpainting worker; it also runs Auto Focus, Face Retouch
 * and the Upscale sharpen / denoise pass. Created per job by lib/imageTools/runner.ts
 * and terminated when the job ends or is cancelled. Pure TypeScript: no
 * `eval`, no network, allowed by `worker-src 'self' blob:`.
 */
const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<ImageOp>) => {
  try {
    const out = runImageOpSync(e.data);
    ctx.postMessage({ ok: true, width: out.width, height: out.height, data: out.data }, [out.data.buffer]);
  } catch (err) {
    ctx.postMessage({ ok: false, error: (err as Error)?.message || "Image processing failed." });
  }
};
