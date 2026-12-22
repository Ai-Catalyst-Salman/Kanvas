import type { EditorDocument, ShapeElement, ShapeText } from "./schema";
import { isLineLike } from "./shapes";

/**
 * Batch 6S: shape text defaults and the colour lists the shape fill / border
 * pickers offer (document colours). Pure helpers, shared by the toolbar,
 * the canvas and tests.
 */

const HEX = /^#([0-9a-f]{6})$/i;

/** Relative luminance (0 dark … 1 light) of a #rrggbb colour; null for anything else. */
export function luminance(hex: string): number | null {
  const m = HEX.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** Text colour that reads on this shape: white on dark fills, near-black otherwise. */
export function contrastTextColor(el: Pick<ShapeElement, "fill" | "gradient" | "shape">): string {
  if (isLineLike(el.shape)) return "#111827";
  const base = el.gradient ? el.gradient.stops[0]?.color : el.fill;
  const l = base ? luminance(base) : null;
  return l !== null && l < 0.4 ? "#ffffff" : "#111827";
}

/** The text style a shape starts with when its first text is typed. */
export function defaultShapeText(el: Pick<ShapeElement, "fill" | "gradient" | "shape" | "width" | "height">, html = ""): ShapeText {
  const line = isLineLike(el.shape);
  return {
    html,
    fontFamily: "Inter, system-ui, sans-serif",
    fontSize: line ? 24 : Math.round(Math.min(48, Math.max(16, Math.min(el.width, el.height) * 0.12))),
    fontWeight: 400,
    italic: false,
    underline: false,
    color: contrastTextColor(el),
    align: "center",
    valign: "middle",
  };
}

/** Distinct solid colours used in the document (fills, borders, text), most used first, capped. */
export function documentColors(doc: Pick<EditorDocument, "pages">, max = 12): string[] {
  const count = new Map<string, number>();
  const add = (c: string | undefined) => {
    if (!c || !HEX.test(c)) return;
    const k = c.toLowerCase();
    count.set(k, (count.get(k) ?? 0) + 1);
  };
  for (const p of doc.pages) {
    add(p.background);
    for (const e of p.elements) {
      if (e.type === "shape") {
        if (e.fill !== "transparent") add(e.fill);
        if (e.strokeWidth > 0) add(e.stroke);
        e.gradient?.stops.forEach((s) => add(s.color));
        add(e.text?.color);
      } else if (e.type === "text") add(e.color);
      else if (e.type === "svg" && e.recolor) add(e.color);
      else if (e.type === "path") add(e.stroke);
    }
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, max).map(([c]) => c);
}

/** Canva-like default swatches (original palette). */
export const DEFAULT_SWATCHES = [
  "#000000", "#545454", "#737373", "#a6a6a6", "#d9d9d9", "#ffffff",
  "#ff3131", "#ff5757", "#ff66c4", "#cb6ce6", "#8c52ff", "#5e17eb",
  "#0097b2", "#0cc0df", "#5ce1e6", "#38b6ff", "#5170ff", "#004aad",
  "#00bf63", "#7ed957", "#c1ff72", "#ffde59", "#ffbd59", "#ff914d",
];
