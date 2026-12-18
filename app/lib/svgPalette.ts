/**
 * Batch 4E-1: multi-colour tinting for inline SVG graphics.
 *
 * The palette of a graphic is the ordered list of distinct hex colours in its
 * markup (fill / stroke / stop-color attributes and style declarations). An
 * SVG element may carry `colors[i]` to replace palette slot i. Only strict
 * hex values are ever written into markup, and the result is still passed
 * through sanitizeSvg before it reaches the DOM.
 */

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
/** A hex colour token not inside url(#…) / href="#…" (element references). */
const TOKEN = /(?<!url\(\s*|href=["']\s*)#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-z_-])/gi;
/** Colour-bearing attribute or style declaration. */
const COLOUR_CONTEXT = /(?:\b(?:fill|stroke|stop-color|color)\s*=\s*["']\s*|\b(?:fill|stroke|stop-color|color)\s*:\s*)(#[0-9a-f]{3,6})\b/gi;

export const isHexColor = (c: unknown): c is string => typeof c === "string" && HEX.test(c);

/** #abc → #aabbcc, lower case. */
export function normalizeHex(c: string): string {
  const h = c.toLowerCase();
  return h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h;
}

/** Ordered distinct colours a graphic uses (its retintable slots), max 16. */
export function svgPalette(markup: string): string[] {
  const out: string[] = [];
  for (const m of markup.matchAll(COLOUR_CONTEXT)) {
    if (!HEX.test(m[1])) continue;
    const c = normalizeHex(m[1]);
    if (!out.includes(c)) out.push(c);
    if (out.length >= 16) break;
  }
  return out;
}

/** Markup with palette slot i replaced by colors[i] (invalid / empty entries keep the original). */
export function applySvgPalette(markup: string, colors: readonly string[] | undefined): string {
  if (!colors?.length) return markup;
  const source = svgPalette(markup);
  const map = new Map<string, string>();
  source.forEach((c, i) => {
    const next = colors[i];
    if (isHexColor(next) && normalizeHex(next) !== c) map.set(c, normalizeHex(next));
  });
  if (!map.size) return markup;
  return markup.replace(TOKEN, (tok) => map.get(normalizeHex(tok)) ?? tok);
}

/** The effective colours shown in the toolbar: overrides on top of the source palette. */
export function effectivePalette(markup: string, colors: readonly string[] | undefined): string[] {
  return svgPalette(markup).map((c, i) => (isHexColor(colors?.[i]) ? normalizeHex(colors![i]) : c));
}
