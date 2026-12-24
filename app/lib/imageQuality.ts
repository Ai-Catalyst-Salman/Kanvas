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

// ---------------------------------------------------------------- Batch 8: exact output size (Download dialog readout + tests)

/** Custom export width bounds (px). */
export const CUSTOM_WIDTH_MIN = 16;
export const CUSTOM_WIDTH_MAX = 16_000;

/** Scale for a custom output width (aspect ratio locked). */
export const scaleForWidth = (pageWidth: number, width: number) => Math.min(CUSTOM_WIDTH_MAX, Math.max(CUSTOM_WIDTH_MIN, Math.round(width))) / pageWidth;

/** Pixel size of a raster export: exact `round(page × scale)`, independent of editor zoom and screen DPR. */
export function rasterOutputSize(width: number, height: number, scale: number): { width: number; height: number; scale: number } {
  const s = safeScale(width, height, scale);
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)), scale: s };
}

const fmt = (n: number, d = 2) => String(Number(n.toFixed(d)));

/**
 * One-line description of what a download will produce, e.g.
 * "Output: 1920 × 1080 px (1× exact canvas size)" or
 * "Page: 1440 × 810 pt (20 × 11.25 in), no margins". Pure: derived from the
 * document size and the chosen scale only.
 */
export function describeOutput(format: string, size: { width: number; height: number }, scale = 1, gifSize?: { width: number; height: number }): string {
  const { width: w, height: h } = size;
  switch (format) {
    case "png":
    case "jpg": {
      const o = rasterOutputSize(w, h, scale);
      const label = Math.abs(o.scale - 1) < 1e-9 ? "1× exact canvas size" : Number.isInteger(o.scale) ? `${o.scale}× canvas size` : `${fmt(o.scale)}× canvas size`;
      return `Output: ${o.width} × ${o.height} px (${label}${o.scale < scale ? ", reduced to fit the browser’s limit" : ""})`;
    }
    case "svg":
      return `Output: ${Math.round(w)} × ${Math.round(h)} px vector (viewBox 0 0 ${fmt(w)} ${fmt(h)})`;
    case "pdf":
      return `Page: ${fmt(w * 0.75)} × ${fmt(h * 0.75)} pt (${fmt(w / 96)} × ${fmt(h / 96)} in), exact canvas size, no margins`;
    case "pptx":
      return `Slide: ${fmt(w / 96)} × ${fmt(h / 96)} in (${fmt((w / 96) * 25.4, 1)} × ${fmt((h / 96) * 25.4, 1)} mm), exact canvas aspect ratio`;
    case "gif":
      return gifSize ? `Output: ${gifSize.width} × ${gifSize.height} px` : "";
    default:
      return "";
  }
}
