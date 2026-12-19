/**
 * Batch 4F: image export quality. PNG/JPG use a fixed 1×/2×/3× size (clamped
 * to the browser canvas limits by render.safeScale), JPG a 10–100 quality, and
 * PNG either lossless ("best") or a smaller file whose pixels are reduced to
 * at most 256 colours (alpha kept) before the browser's PNG encoder runs.
 */

/** Largest canvas area the exporters will allocate. */
export const MAX_CANVAS_PIXELS = 60_000_000;

/** Largest scale ≤ wanted that keeps the canvas under the browser limits. */
export function safeScale(width: number, height: number, wanted: number): number {
  const byArea = Math.sqrt(MAX_CANVAS_PIXELS / (width * height));
  const byEdge = 16_000 / Math.max(width, height);
  return Math.max(0.05, Math.min(wanted, byArea, byEdge));
}

export const EXPORT_SCALES = [1, 2, 3] as const;
export type ExportScale = (typeof EXPORT_SCALES)[number];

export type PngQuality = "best" | "smaller";
export const PNG_QUALITIES: Record<PngQuality, { label: string; hint: string }> = {
  best: { label: "Best", hint: "Lossless, every colour kept" },
  smaller: { label: "Smaller file", hint: "Up to 256 colours; best for flat graphics" },
};

/** Snap any stored/legacy value (1.5, "2") to the nearest allowed scale. */
export function normalizeScale(v: unknown): ExportScale {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return EXPORT_SCALES.reduce((best, s) => (Math.abs(s - n) < Math.abs(best - n) ? s : best), 1 as ExportScale);
}

/** JPG quality slider (10–100) → encoder quality (0.1–1). */
export const jpgQuality = (percent: number) => Math.min(1, Math.max(0.1, Math.round(percent) / 100));

/**
 * Reduce RGBA pixels in place to at most `maxColors` colours (alpha
 * quantized together with colour). Returns the palette size.
 */
export async function reduceColors(data: Uint8ClampedArray, maxColors = 256): Promise<number> {
  const { quantize, applyPalette } = await import("gifenc");
  const palette = quantize(data, maxColors, { format: "rgba4444" });
  const index = applyPalette(data, palette, "rgba4444");
  for (let i = 0; i < index.length; i++) {
    const c = palette[index[i]];
    const o = i * 4;
    data[o] = c[0];
    data[o + 1] = c[1];
    data[o + 2] = c[2];
    if (c.length > 3) data[o + 3] = c[3] as number;
  }
  return palette.length;
}
