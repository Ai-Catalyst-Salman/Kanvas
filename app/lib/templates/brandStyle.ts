import type { BrandKit } from "../brand";
import type { EditorElement, Page } from "../schema";
import { fontStack, primaryFamily } from "../fonts";

/**
 * Batch 15: "Apply Brand Kit style" for studio templates. Maps the
 * template's two accent colours to the active kit's colours and its heading
 * / body families to the kit's fonts. Geometry, surfaces and text colours
 * are left alone, so the layout and its contrast survive; it runs before
 * the pages are committed, so applying stays one undo step.
 */

const HEX = /^#[0-9a-f]{6}$/i;

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/** The kit's colours usable as accents (near-black / near-white ones last). */
export function brandAccents(kit: Pick<BrandKit, "colors">): string[] {
  const hexes = kit.colors.map((c) => c.hex).filter((h) => HEX.test(h));
  const mid = hexes.filter((h) => {
    const l = luminance(h);
    return l > 0.03 && l < 0.85;
  });
  return [...mid, ...hexes.filter((h) => !mid.includes(h))];
}

export const canApplyBrandStyle = (kit: Pick<BrandKit, "colors" | "fonts"> | null | undefined) => !!kit && (brandAccents(kit).length > 0 || !!kit.fonts.heading || !!kit.fonts.body);

export interface BrandStyleSource {
  /** Background, surface, accent, second accent, ink. */
  palette: readonly string[];
  /** Heading and body families. */
  fonts: readonly [string, string];
}

function remap(value: unknown, key: string, colors: Map<string, string>, fonts: Map<string, string>): unknown {
  if (typeof value === "string") {
    if (key === "markup") {
      let out = value;
      for (const [from, to] of colors) out = out.replace(new RegExp(from, "gi"), to);
      return out;
    }
    if (key === "fontFamily") return fonts.get(primaryFamily(value).toLowerCase()) ?? value;
    if (key === "html" || key === "src") return value;
    return HEX.test(value) ? colors.get(value.toLowerCase()) ?? value : value;
  }
  if (Array.isArray(value)) return value.map((v) => remap(v, key, colors, fonts));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = remap(v, k, colors, fonts);
    return out;
  }
  return value;
}

/** A restyled copy of the pages (the inputs are not modified). */
export function applyBrandStyle(pages: Page[], src: BrandStyleSource, kit: Pick<BrandKit, "colors" | "fonts">): Page[] {
  const accents = brandAccents(kit);
  const colors = new Map<string, string>();
  const [a1, a2] = [src.palette[2], src.palette[3]];
  if (accents[0] && a1 && HEX.test(a1)) colors.set(a1.toLowerCase(), accents[0]);
  if (a2 && HEX.test(a2) && (accents[1] ?? accents[0])) colors.set(a2.toLowerCase(), accents[1] ?? accents[0]);
  const fonts = new Map<string, string>();
  if (kit.fonts.heading) fonts.set(src.fonts[0].toLowerCase(), fontStack(primaryFamily(kit.fonts.heading)));
  if (kit.fonts.body) fonts.set(src.fonts[1].toLowerCase(), fontStack(primaryFamily(kit.fonts.body)));
  if (!colors.size && !fonts.size) return pages;
  return pages.map((p) => ({
    ...p,
    background: colors.get(p.background.toLowerCase()) ?? p.background,
    elements: p.elements.map((e) => remap(e, "", colors, fonts) as EditorElement),
  }));
}
