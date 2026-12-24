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
/**
 * Colour-bearing attribute or style declaration. Batch 6B: the value may also be
 * rgb()/rgba() or a CSS colour name; `none`, `transparent`, `currentColor`,
 * `url(#…)` (gradients / patterns) and translucent rgba never become slots.
 */
const COLOUR_CONTEXT = /(\b(?:fill|stroke|stop-color|color)\s*(?:=\s*["']\s*|:\s*))(#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|[a-z]+\b)/gi;

/** Named CSS colours graphics commonly use (others are kept as written, never a slot). */
const NAMED: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00",
  orange: "#ffa500", purple: "#800080", pink: "#ffc0cb", gray: "#808080", grey: "#808080", silver: "#c0c0c0",
  gold: "#ffd700", navy: "#000080", teal: "#008080", maroon: "#800000", olive: "#808000", lime: "#00ff00",
  aqua: "#00ffff", cyan: "#00ffff", fuchsia: "#ff00ff", magenta: "#ff00ff", brown: "#a52a2a", coral: "#ff7f50",
  crimson: "#dc143c", indigo: "#4b0082", violet: "#ee82ee", salmon: "#fa8072", tomato: "#ff6347", turquoise: "#40e0d0",
};

/** Batch 6B: the at most 5 recolour slots the toolbar offers for a graphic. */
export const MAX_GRAPHIC_SLOTS = 5;

/** A colour value → strict #rrggbb, or null when it is not a solid colour (none, transparent, url(), …). */
export function colorValueToHex(v: string): string | null {
  const t = v.trim().toLowerCase();
  if (HEX.test(t)) return normalizeHex(t);
  const m = /^rgba?\(\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(t);
  if (m) {
    if (m[4] !== undefined) {
      const a = m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
      if (!(a >= 1)) return null;
    }
    const ch = (x: string) => Math.max(0, Math.min(255, Math.round(x.endsWith("%") ? (parseFloat(x) * 255) / 100 : parseFloat(x))));
    return `#${[m[1], m[2], m[3]].map((x) => ch(x).toString(16).padStart(2, "0")).join("")}`;
  }
  return NAMED[t] ?? null;
}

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
    const c = colorValueToHex(m[2]);
    if (!c) continue;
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
  // rgb() / named values in a colour context first (written back as strict hex), then every hex token.
  const named = markup.replace(COLOUR_CONTEXT, (all, ctx: string, val: string) => {
    if (HEX.test(val)) return all;
    const c = colorValueToHex(val);
    const next = c && map.get(c);
    return next ? `${ctx}${next}` : all;
  });
  return named.replace(TOKEN, (tok) => map.get(normalizeHex(tok)) ?? tok);
}

/** Batch 6B: the toolbar's colour slots (source palette, at most MAX_GRAPHIC_SLOTS). */
export function graphicSlots(markup: string): string[] {
  return svgPalette(markup).slice(0, MAX_GRAPHIC_SLOTS);
}

/** True when `colors` changes at least one slot (enables "Reset colours"). */
export function hasColorOverrides(markup: string, colors: readonly string[] | undefined): boolean {
  if (!colors?.length) return false;
  return svgPalette(markup).some((c, i) => isHexColor(colors[i]) && normalizeHex(colors[i]) !== c);
}

/**
 * Batch 6B: bake a horizontal / vertical flip into the artwork (a group mirrored
 * about the viewBox centre), so the on-canvas view, the raster exports and the
 * vector SVG export (which copies the rendered <svg>) all carry it. Markup
 * without a viewBox is returned unchanged.
 */
export function flipSvgMarkup(markup: string, flipX?: boolean, flipY?: boolean): string {
  if (!flipX && !flipY) return markup;
  const open = /<svg\b[^>]*>/i.exec(markup);
  const close = markup.toLowerCase().lastIndexOf("</svg>");
  if (!open || close < 0) return markup;
  const vb = /\bviewBox\s*=\s*["']\s*([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([-\d.e]+)[\s,]+([-\d.e]+)\s*["']/i.exec(open[0]);
  if (!vb) return markup;
  const [x, y, w, h] = vb.slice(1).map(Number);
  if (![x, y, w, h].every(Number.isFinite)) return markup;
  const tx = flipX ? 2 * x + w : 0;
  const ty = flipY ? 2 * y + h : 0;
  const start = open.index + open[0].length;
  return `${markup.slice(0, start)}<g transform="translate(${tx} ${ty}) scale(${flipX ? -1 : 1} ${flipY ? -1 : 1})">${markup.slice(start, close)}</g>${markup.slice(close)}`;
}

/** The effective colours shown in the toolbar: overrides on top of the source palette. */
export function effectivePalette(markup: string, colors: readonly string[] | undefined): string[] {
  return svgPalette(markup).map((c, i) => (isHexColor(colors?.[i]) ? normalizeHex(colors![i]) : c));
}

// ---------------------------------------------------------------- Batch 11: id scoping

/** Short stable key for a colour list (FNV-1a, base 36). */
export function colorKey(colors: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const ch of colors.join(",")) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
  return h.toString(36);
}

/**
 * Suffix every id in the markup (and its url(#…) / href="#…" references) so
 * two differently-coloured copies of one graphic on a page never resolve each
 * other's gradients. Ids are matched exactly; nothing else changes.
 */
export function scopeSvgIds(markup: string, suffix: string): string {
  const ids = new Set<string>();
  for (const m of markup.matchAll(/\sid="([^"]+)"/g)) ids.add(m[1]);
  if (!ids.size || !/^[a-z0-9]+$/i.test(suffix)) return markup;
  const re = (id: string) => id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  let out = markup;
  for (const id of ids) {
    const s = `${id}-${suffix}`;
    out = out
      .replace(new RegExp(`(\\sid=")${re(id)}"`, "g"), `$1${s}"`)
      .replace(new RegExp(`url\\(#${re(id)}\\)`, "g"), `url(#${s})`)
      .replace(new RegExp(`((?:xlink:)?href=")#${re(id)}"`, "g"), `$1#${s}"`);
  }
  return out;
}
