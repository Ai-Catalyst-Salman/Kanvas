import type { ImageElement } from "../schema";
import { resizeMask, type Rgba } from "../imageTools/core";
import { encodeRgba, encodeRgbaLossless, loadRgba, type EncodedImage } from "../imageTools/raster";
import { runImageOp } from "../imageTools/runner";
import { subjectMaskProblem } from "../imageTools/geometry";
import { cachedMask, getSubjectMask, putMask } from "../imageMaskCache";
import { runInpaint } from "../imageInpaint";
import { DEFAULT_DECONTAMINATE } from "./bgMatting";
import { guidedRadiusFor } from "./bgCutout";
import { computeMagicGrabLayout, cropRgba, grabDilateFor, grabHoleMask, subjectBounds, visibleSourceBox, type GrabLayout } from "./magicGrab";

/**
 * Batch 29: the Magic Grab pipeline (browser; heavy steps in the image worker).
 *   Finding subject…    → cached / on-device subject mask (BG Remover model)
 *   Cleaning background… → studio matte (edge snap + 75 % decontamination) → tight bbox + 2 px →
 *                          hole = subject (alpha > 4 %) dilated 4–6 px → multi-scale inpainting
 *   Separating layers…  → encode both layers + exact page layout
 * `overrides` are Refine grab brush masks (0..255, native size): keep forces subject, drop removes.
 */

export const GRAB_EDGE = 4096;

export interface GrabResult {
  bg: EncodedImage;
  subject: EncodedImage;
  layout: GrabLayout;
}

export type GrabStage = "Finding subject…" | "Cleaning background…" | "Separating layers…";

export async function loadGrabSource(src: string, signal?: AbortSignal): Promise<{ full: Rgba; alpha: Float32Array }> {
  // Batch 30: the Modal grab-cutout subject when the server has it configured (cached like a BG Remover mask).
  if (!cachedMask(src) && typeof window !== "undefined") {
    const cloud = await (await import("./cloudImages")).grabCutoutAlpha(src, signal);
    if (cloud) putMask(src, cloud);
  }
  const m = await getSubjectMask(src, { signal });
  const problem = subjectMaskProblem(m.alpha);
  if (problem) throw new Error(problem);
  const full = await loadRgba(src, { maxEdge: GRAB_EDGE, signal });
  return { full, alpha: resizeMask(m.alpha, m.width, m.height, full.width, full.height) };
}

export async function runMagicGrab(
  el: ImageElement,
  opts: { signal: AbortSignal; onStage: (stage: GrabStage, f: number) => void; overrides?: { keep: Uint8ClampedArray; drop: Uint8ClampedArray } | null; source?: { full: Rgba; alpha: Float32Array } },
): Promise<GrabResult> {
  const { signal, onStage } = opts;
  onStage("Finding subject…", 0);
  const { full, alpha } = opts.source ?? (await loadGrabSource(el.src, signal));
  onStage("Finding subject…", 0.3);
  const cut = await runImageOp(
    { op: "matte", img: full, alpha, options: { decontaminate: DEFAULT_DECONTAMINATE, guidedRadius: guidedRadiusFor(full.width, full.height) }, keep: opts.overrides?.keep ?? null, drop: opts.overrides?.drop ?? null },
    signal,
  );
  const W = full.width;
  const H = full.height;
  const clip = visibleSourceBox(el, W, H);
  const box = subjectBounds(cut.data.filter((_, i) => (i & 3) === 3), W, H, { scale255: true, pad: 2, clip, threshold: 0.04 });
  if (!box) throw new Error("No subject was found in the visible part of this image.");
  onStage("Cleaning background…", 0.35);
  const a = new Float32Array(W * H);
  for (let p = 0; p < a.length; p++) a[p] = cut.data[p * 4 + 3] / 255;
  const hole = grabHoleMask(a, W, H, grabDilateFor(W, H));
  const bg = await runInpaint(full, hole, { signal, dilate: 0, quality: "high", onProgress: (f) => onStage("Cleaning background…", 0.35 + f * 0.55) });
  onStage("Separating layers…", 0.92);
  const subject = encodeRgba(cropRgba(cut, box));
  const bgEnc = encodeRgbaLossless(bg);
  const layout = computeMagicGrabLayout(el, W, H, box);
  onStage("Separating layers…", 1);
  return { bg: bgEnc, subject, layout };
}
