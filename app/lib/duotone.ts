/**
 * Batch 4F: duotone. Non-destructive: the source image is never rewritten.
 * Rendering is one inline SVG filter per look (feColorMatrix to luminance,
 * feComponentTransfer tables from shadow to highlight, then an arithmetic
 * blend with the original by intensity). It lives in the element's own markup,
 * so the editor, thumbnails, Present, /view and every export (which serialize
 * the same DOM) render it identically.
 */
import type { Duotone } from "./schema";

export interface DuotonePreset {
  id: string;
  label: string;
  highlight: string;
  shadow: string;
}

/** Eight original colour pairs (highlight on light tones, shadow on dark tones). */
export const DUOTONE_PRESETS: DuotonePreset[] = [
  { id: "citrus", label: "Citrus", highlight: "#fde68a", shadow: "#9a3412" },
  { id: "lagoon", label: "Lagoon", highlight: "#a5f3fc", shadow: "#1e3a8a" },
  { id: "orchid", label: "Orchid", highlight: "#f5d0fe", shadow: "#581c87" },
  { id: "forest", label: "Forest", highlight: "#d9f99d", shadow: "#14532d" },
  { id: "ember", label: "Ember", highlight: "#fecaca", shadow: "#7f1d1d" },
  { id: "slate", label: "Slate", highlight: "#e2e8f0", shadow: "#0f172a" },
  { id: "sunset", label: "Sunset", highlight: "#fdba74", shadow: "#4c1d95" },
  { id: "mint", label: "Mint", highlight: "#ccfbf1", shadow: "#134e4a" },
];

export const DEFAULT_CUSTOM_DUOTONE: Duotone = { highlight: "#fde68a", shadow: "#1e3a8a", intensity: 100, preset: "custom" };

export function findDuotonePreset(id: string): DuotonePreset | undefined {
  return DUOTONE_PRESETS.find((p) => p.id === id);
}

export function presetDuotone(id: string, intensity = 100): Duotone | undefined {
  const p = findDuotonePreset(id);
  return p ? { highlight: p.highlight, shadow: p.shadow, intensity, preset: p.id } : undefined;
}

export const isActiveDuotone = (d: Duotone | undefined): d is Duotone => !!d && d.intensity > 0;

const HEX = /^#([0-9a-f]{6})$/i;

/** "#rrggbb" → [r, g, b] in 0..1 (black for anything invalid). */
export function hexToRgb01(hex: string): [number, number, number] {
  const m = HEX.exec(hex);
  if (!m) return [0, 0, 0];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const r4 = (n: number) => String(Math.round(n * 10000) / 10000);

/**
 * Deterministic, CSS-safe filter id: the same look always gets the same id, so
 * two React roots that render it (stage + thumbnails) never disagree.
 */
export function duotoneFilterId(d: Duotone): string {
  const k = Math.round(Math.min(100, Math.max(0, d.intensity)));
  return `easel-duo-${d.shadow.slice(1).toLowerCase()}-${d.highlight.slice(1).toLowerCase()}-${k}`;
}

/** feFuncR/G/B tableValues: luminance 0 → shadow, 1 → highlight. */
export function duotoneTables(d: Duotone): { r: string; g: string; b: string } {
  const s = hexToRgb01(d.shadow);
  const h = hexToRgb01(d.highlight);
  return { r: `${r4(s[0])} ${r4(h[0])}`, g: `${r4(s[1])} ${r4(h[1])}`, b: `${r4(s[2])} ${r4(h[2])}` };
}

/** Rec. 709 luminance weights (sRGB), used by the feColorMatrix rows. */
export const LUMA = [0.2126, 0.7152, 0.0722] as const;
export const LUMA_MATRIX = [...LUMA, 0, 0, ...LUMA, 0, 0, ...LUMA, 0, 0, 0, 0, 0, 1, 0].join(" ");

/** Reference implementation of the filter for one pixel (0..1), used by tests. */
export function duotonePixel(rgb: [number, number, number], d: Duotone): [number, number, number] {
  const l = LUMA[0] * rgb[0] + LUMA[1] * rgb[1] + LUMA[2] * rgb[2];
  const s = hexToRgb01(d.shadow);
  const h = hexToRgb01(d.highlight);
  const k = Math.min(100, Math.max(0, d.intensity)) / 100;
  return [0, 1, 2].map((i) => (1 - k) * rgb[i] + k * (s[i] + (h[i] - s[i]) * l)) as [number, number, number];
}
