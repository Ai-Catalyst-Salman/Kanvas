import type { Page } from "./schema";
import { buildTimeline, timelineLength } from "./animation";

/**
 * Animated GIF export (batch 4D §4). Each selected page plays its enter
 * animations (sampled at a fixed frame rate), then holds its final frame.
 * Pages without animations become a single held frame, so a static deck
 * exports as a slideshow GIF. Frames are rendered one at a time and encoded
 * straight into the GIF stream (gifenc), so memory stays at one canvas plus
 * the compressed output; nothing is written to disk until the download.
 *
 * `planGif` is pure (unit-tested); `exportGif` lives in lib/export.ts.
 */

export const GIF_WIDTHS = [320, 480, 640, 800] as const;
export const GIF_FPS = [8, 12, 15] as const;
export const GIF_MAX_FRAMES = 150;
export const GIF_MIN_FPS = 4;
export const GIF_HOLD_MIN = 0.5;
export const GIF_HOLD_MAX = 5;
/** Hard cap on encoded output (bytes) so a GIF never bloats memory or disk. */
export const GIF_MAX_BYTES = 40 * 1024 * 1024;

export interface GifSettings {
  /** Output width in px (height follows the page ratio). */
  width: number;
  fps: number;
  /** Seconds each page's last frame is held. */
  hold: number;
  loop: boolean;
}

export const DEFAULT_GIF: GifSettings = { width: 640, fps: 12, hold: 2, loop: true };

export interface GifPagePlan {
  /** Sample times in ms (0 = start of the page's enter animations). */
  times: number[];
  /** Delay after each sample, ms (the last one includes the hold). */
  delays: number[];
}

export interface GifPlan {
  pages: GifPagePlan[];
  fps: number;
  frames: number;
  /** Output size. */
  width: number;
  height: number;
  /** True when the frame rate was lowered (or animations shortened) to stay under the frame cap. */
  reduced: boolean;
  /** Total running time of one loop, ms. */
  durationMs: number;
}

/** Output size for a page at the requested width (never upscaled past the page, even sides). */
export function gifSize(pageW: number, pageH: number, wanted: number): { width: number; height: number } {
  const w = Math.max(16, Math.min(Math.round(wanted), Math.round(pageW)));
  const h = Math.max(16, Math.round((w * pageH) / pageW));
  return { width: w, height: h };
}

/** Seconds of enter animation on a page (0 when nothing animates in). */
export const pageAnimationSeconds = (page: Page) => timelineLength(buildTimeline(page, "enter"));

export function planGif(pages: Page[], size: { width: number; height: number }, settings: GifSettings, maxFrames = GIF_MAX_FRAMES): GifPlan {
  const hold = Math.min(GIF_HOLD_MAX, Math.max(GIF_HOLD_MIN, settings.hold));
  const lengths = pages.map(pageAnimationSeconds);
  const framesAt = (fps: number) => lengths.reduce((n, s) => n + (s > 0 ? Math.ceil(s * fps) + 1 : 1), 0);
  let fps = Math.max(GIF_MIN_FPS, Math.min(30, Math.round(settings.fps)));
  let reduced = false;
  while (fps > GIF_MIN_FPS && framesAt(fps) > maxFrames) {
    fps--;
    reduced = true;
  }
  // Still too many (very long animations): share the remaining budget between animated pages.
  const animated = lengths.filter((s) => s > 0).length;
  const budget = Math.max(2, Math.floor((maxFrames - (pages.length - animated)) / Math.max(1, animated)));
  const step = 1000 / fps;
  const plans: GifPagePlan[] = lengths.map((s) => {
    if (s <= 0) return { times: [0], delays: [hold * 1000] };
    let n = Math.ceil(s * fps) + 1;
    let dt = step;
    if (framesAt(fps) > maxFrames && n > budget) {
      reduced = true;
      n = budget;
      dt = (s * 1000) / (n - 1);
    }
    const times = Array.from({ length: n }, (_, i) => Math.min(s * 1000, Math.round(i * dt)));
    const delays = times.map((_, i) => (i === n - 1 ? hold * 1000 : dt));
    return { times, delays };
  });
  const frames = plans.reduce((n, p) => n + p.times.length, 0);
  const durationMs = plans.reduce((n, p) => n + p.delays.reduce((a, b) => a + Math.max(20, Math.round(b / 10) * 10), 0), 0);
  return { pages: plans, fps, frames, ...gifSize(size.width, size.height, settings.width), reduced, durationMs };
}
