/**
 * Batch 11: 3D material tint maths, kept tiny and separate from the lazy 3D
 * packs so the toolbar can tint without loading any catalogue.
 */

const hex2 = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, "0");
function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const f = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)];
}
/** Mix a colour toward white (t > 0) or black (t < 0). */
export function shade(hex: string, t: number): string {
  const [r, g, b] = rgb(hex);
  const to = t > 0 ? 255 : 0;
  const k = Math.abs(t);
  return `#${hex2(r + (to - r) * k)}${hex2(g + (to - g) * k)}${hex2(b + (to - b) * k)}`;
}
/** The three main-material slots (LIGHT, BASE, DARK) for a tint colour. */
export function tintSlots(hex: string): [string, string, string] {
  return [shade(hex, 0.5), hex.toLowerCase(), shade(hex, -0.38)];
}
/** A 3D graphic's colour overrides after tinting: slots 0..2 are its light / base / dark material. */
export function tint3DColors(palette: readonly string[], hex: string): string[] {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return [...palette];
  const t = tintSlots(hex);
  return palette.map((c, i) => (i < 3 ? t[i] : c));
}
