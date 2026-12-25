import { NO_SHADOW, type ChartData, type ChartTypeName, type ChartElement, type EditorElement, type FrameMaskKind, type GridRect, type ImageElement, type ImageFill, type Page, type PageTransition, type ShapeElement, type SvgElement, type TextElement } from "../schema";
import { createChart, createFrame, createGrid, createPage, createShape, elementBase, newId, textDefaults } from "../factory";
import { escapeText } from "../sanitize";
import { fontStack, nearestWeight } from "../fonts";
import type { FormPreset, RichTable, SheetPreset } from "../modulePresets";

type Presets = typeof import("../modulePresets");
let presets: Presets | null = null;
/**
 * lib/modulePresets stays behind a dynamic import (Batch 10 invariant):
 * lib/templates/index.ts loads it next to a builder chunk and hands it over here.
 */
export function providePresets(m: Presets): void {
  presets = m;
}
const mp = (): Presets => {
  if (!presets) throw new Error("Template modules are still loading.");
  return presets;
};
import { ORNATE } from "../framePacks/ornate";

/**
 * Batch 15: the art-direction kit every studio template is built from.
 * Only the lazily imported category builders (lib/templates/builders/*)
 * reach this module, so none of it is in the editor's first chunks.
 *
 * Everything renders offline: photo slots are filled with generated SVG
 * artwork (data: URLs, the same path Elements › 3D uses for frame fills),
 * ornaments are small hand-written SVGs (no scripts, links or foreign
 * objects; still DOMPurify-sanitized when the template is applied), and the
 * only local raster art is the Business 3D pack under /3d/assets/.
 */

export { P, F, swatch, type Pal, type PalName, type Pair } from "./palettes";
import type { Pal, Pair } from "./palettes";

// ---------------------------------------------------------------- base elements

const common = (x: number, y: number, width: number, height: number) => ({
  id: newId("el"),
  x,
  y,
  width: Math.max(1, width),
  height: Math.max(1, height),
  rotation: 0,
  opacity: 1,
  locked: false,
  lockAspect: false,
  shadow: { ...NO_SHADOW },
});

export interface TextOpts {
  font?: string;
  size?: number;
  weight?: number;
  color?: string;
  align?: TextElement["align"];
  ls?: number;
  lh?: number;
  italic?: boolean;
  upper?: boolean;
  opacity?: number;
  rotation?: number;
  list?: TextElement["listType"];
}

/** Text box at (x, y), `w` wide; "\n" breaks lines. Height follows the line count. */
export function T(s: string, x: number, y: number, w: number, o: TextOpts = {}): TextElement {
  const size = o.size ?? 32;
  const lh = o.lh ?? 1.25;
  const family = fontStack(o.font ?? "Inter");
  return {
    ...common(x, y, w, Math.round(size * lh * s.split("\n").length)),
    ...textDefaults(),
    html: escapeText(s).replace(/\n/g, "<br>"),
    fontFamily: family,
    fontSize: size,
    fontWeight: nearestWeight(family, o.weight ?? 400),
    color: o.color ?? "#111827",
    align: o.align ?? "left",
    lineHeight: lh,
    letterSpacing: o.ls ?? 0,
    italic: !!o.italic,
    uppercase: !!o.upper,
    opacity: o.opacity ?? 1,
    rotation: o.rotation ?? 0,
    listType: o.list ?? "none",
  };
}

/** Centred text across the page with a side margin. */
export const TC = (s: string, W: number, y: number, o: TextOpts = {}, margin = 80) => T(s, margin, y, W - margin * 2, { ...o, align: "center" });

export function shape(kind: ShapeElement["shape"], x: number, y: number, w: number, h: number, props: Partial<ShapeElement> = {}): ShapeElement {
  return { ...createShape(kind, 0, 0, props), x, y, width: Math.max(1, w), height: Math.max(1, h), rotation: props.rotation ?? 0, opacity: props.opacity ?? 1 };
}
export const R = (x: number, y: number, w: number, h: number, fill: string, props: Partial<ShapeElement> = {}) => shape("rect", x, y, w, h, { fill, ...props });
export const E = (x: number, y: number, w: number, h: number, fill: string, props: Partial<ShapeElement> = {}) => shape("ellipse", x, y, w, h, { fill, ...props });
export const O = (x: number, y: number, d: number, fill: string, props: Partial<ShapeElement> = {}) => E(x, y, d, d, fill, props);
export const box = (x: number, y: number, w: number, h: number, stroke: string, sw = 2, props: Partial<ShapeElement> = {}) => R(x, y, w, h, "transparent", { stroke, strokeWidth: sw, ...props });
export const HL = (x: number, y: number, w: number, stroke: string, sw = 2, dash: ShapeElement["strokeDash"] = "solid") => shape("line", x, y - 8, w, 16, { stroke, strokeWidth: sw, strokeDash: dash });
export const VL = (x: number, y: number, h: number, stroke: string, sw = 2) => R(x - sw / 2, y, sw, h, stroke);

/** Full-bleed or boxed gradient (linear by angle, or radial). */
export function G(x: number, y: number, w: number, h: number, stops: string[], angle = 90, type: "linear" | "radial" = "linear", props: Partial<ShapeElement> = {}): ShapeElement {
  const n = Math.max(2, stops.length);
  return R(x, y, w, h, stops[0], { ...props, gradient: { type, angle, stops: stops.map((c, i) => ({ offset: i / (n - 1), color: c })) } });
}

/** Rounded label / button: a rect carrying its own text (Batch 6S shape text). */
export function pill(x: number, y: number, w: number, h: number, fill: string, label: string, o: { color?: string; font?: string; size?: number; weight?: number; stroke?: string; radius?: number; ls?: number } = {}): ShapeElement {
  const family = fontStack(o.font ?? "Inter");
  return R(x, y, w, h, fill, {
    cornerRadius: o.radius ?? h / 2,
    ...(o.stroke ? { stroke: o.stroke, strokeWidth: 2 } : {}),
    text: {
      html: escapeText(label),
      fontFamily: family,
      fontSize: o.size ?? Math.round(h * 0.4),
      fontWeight: nearestWeight(family, o.weight ?? 600),
      italic: false,
      underline: false,
      color: o.color ?? "#ffffff",
      align: "center",
      valign: "middle",
    },
  });
}

export const star = (x: number, y: number, d: number, fill: string, points = 5, inner = 0.45) => shape("star", x, y, d, d, { fill, points, innerRatio: inner });
export const poly = (x: number, y: number, w: number, h: number, fill: string, sides = 6) => shape("polygon", x, y, w, h, { fill, sides });

export const page = (background: string, elements: EditorElement[], title = "", extra: Partial<Page> = {}): Page => createPage({ background, elements, title, ...extra });

/** Presentation pages: a tasteful default transition (ignored by static PNG / PDF / PPTX exports). */
export const deckTransition = (color: string, kind: PageTransition["kind"] = "dissolve"): PageTransition => ({ kind, duration: 0.6, direction: "left", color });
export const deck = (pages: Page[], color: string, kind: PageTransition["kind"] = "dissolve"): Page[] => pages.map((p, i) => (i < pages.length - 1 ? { ...p, transition: deckTransition(color, kind) } : p));

// ---------------------------------------------------------------- generated artwork (photo-slot fills)

export type ArtKind = "silk" | "bokeh" | "arches" | "sunset" | "waves" | "petals" | "grid" | "marble" | "rays" | "confetti";

const n2 = (v: number) => Math.round(v * 10) / 10;

/** A tiny deterministic PRNG so artwork is identical on every build. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Plain SVG artwork (no scripts, links, styles or foreign objects). */
export function artSvg(kind: ArtKind, c: [string, string, string], seed = 7, w = 1200, h = 1200): string {
  const [a, b, d] = c;
  const r = rng(seed);
  const grad = `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient><radialGradient id="r" cx="0.3" cy="0.25" r="0.9"><stop offset="0" stop-color="#ffffff" stop-opacity="0.55"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>`;
  const parts: string[] = [`<rect width="${w}" height="${h}" fill="url(#g)"/>`];
  switch (kind) {
    case "silk":
      for (let i = 0; i < 5; i++) {
        const y = h * (0.15 + i * 0.18);
        parts.push(`<path d="M0 ${n2(y)} C ${n2(w * 0.3)} ${n2(y - h * 0.18)}, ${n2(w * 0.6)} ${n2(y + h * 0.2)}, ${w} ${n2(y - h * 0.05)} L ${w} ${h} L 0 ${h} Z" fill="${i % 2 ? d : "#ffffff"}" opacity="${n2(0.06 + i * 0.03)}"/>`);
      }
      break;
    case "bokeh":
      for (let i = 0; i < 22; i++) parts.push(`<circle cx="${n2(r() * w)}" cy="${n2(r() * h)}" r="${n2(30 + r() * 150)}" fill="${i % 3 ? "#ffffff" : d}" opacity="${n2(0.06 + r() * 0.22)}"/>`);
      break;
    case "arches":
      for (let i = 0; i < 6; i++) {
        const iw = w * (0.9 - i * 0.13);
        const x = (w - iw) / 2;
        const top = h * (0.12 + i * 0.09);
        parts.push(`<path d="M${n2(x)} ${h} V${n2(top + iw / 2)} A${n2(iw / 2)} ${n2(iw / 2)} 0 0 1 ${n2(x + iw)} ${n2(top + iw / 2)} V${h} Z" fill="${i % 2 ? d : "#ffffff"}" opacity="${n2(0.08 + i * 0.05)}"/>`);
      }
      break;
    case "sunset":
      parts.push(`<circle cx="${w / 2}" cy="${n2(h * 0.55)}" r="${n2(w * 0.22)}" fill="#ffffff" opacity="0.55"/>`);
      for (let i = 0; i < 4; i++) {
        const y = h * (0.62 + i * 0.1);
        parts.push(`<path d="M0 ${n2(y)} Q ${n2(w * 0.25)} ${n2(y - h * 0.08)} ${n2(w * 0.5)} ${n2(y)} T ${w} ${n2(y)} V ${h} H 0 Z" fill="${d}" opacity="${n2(0.25 + i * 0.18)}"/>`);
      }
      break;
    case "waves":
      for (let i = 0; i < 9; i++) {
        const y = h * (0.1 + i * 0.1);
        parts.push(`<path d="M0 ${n2(y)} C ${n2(w * 0.25)} ${n2(y - 60)}, ${n2(w * 0.5)} ${n2(y + 60)}, ${w} ${n2(y)}" fill="none" stroke="${i % 2 ? "#ffffff" : d}" stroke-width="${n2(6 + i)}" opacity="${n2(0.12 + i * 0.04)}"/>`);
      }
      break;
    case "petals":
      for (let i = 0; i < 16; i++) {
        const cx = r() * w;
        const cy = r() * h;
        const s = 50 + r() * 120;
        const rot = Math.round(r() * 360);
        parts.push(`<ellipse cx="${n2(cx)}" cy="${n2(cy)}" rx="${n2(s)}" ry="${n2(s * 0.42)}" transform="rotate(${rot} ${n2(cx)} ${n2(cy)})" fill="${i % 2 ? "#ffffff" : d}" opacity="${n2(0.12 + r() * 0.25)}"/>`);
      }
      break;
    case "grid":
      for (let i = 1; i < 12; i++) parts.push(`<path d="M${n2((w * i) / 12)} 0 V${h} M0 ${n2((h * i) / 12)} H${w}" stroke="#ffffff" stroke-width="2" opacity="0.14"/>`);
      parts.push(`<circle cx="${n2(w * 0.68)}" cy="${n2(h * 0.38)}" r="${n2(w * 0.2)}" fill="${d}" opacity="0.5"/>`);
      parts.push(`<rect x="${n2(w * 0.16)}" y="${n2(h * 0.52)}" width="${n2(w * 0.34)}" height="${n2(h * 0.3)}" fill="#ffffff" opacity="0.18"/>`);
      break;
    case "marble":
      for (let i = 0; i < 7; i++) {
        const y0 = r() * h;
        parts.push(`<path d="M0 ${n2(y0)} C ${n2(w * 0.3)} ${n2(y0 + (r() - 0.5) * 500)}, ${n2(w * 0.7)} ${n2(y0 + (r() - 0.5) * 500)}, ${w} ${n2(y0 + (r() - 0.5) * 300)}" fill="none" stroke="${i % 2 ? d : "#ffffff"}" stroke-width="${n2(2 + r() * 6)}" opacity="${n2(0.18 + r() * 0.3)}"/>`);
      }
      break;
    case "rays":
      for (let i = 0; i < 18; i++) {
        const a0 = (i / 18) * Math.PI * 2;
        const a1 = a0 + Math.PI / 36;
        const R0 = w * 1.2;
        parts.push(`<path d="M${w / 2} ${h / 2} L${n2(w / 2 + Math.cos(a0) * R0)} ${n2(h / 2 + Math.sin(a0) * R0)} L${n2(w / 2 + Math.cos(a1) * R0)} ${n2(h / 2 + Math.sin(a1) * R0)} Z" fill="#ffffff" opacity="0.12"/>`);
      }
      parts.push(`<circle cx="${w / 2}" cy="${h / 2}" r="${n2(w * 0.16)}" fill="${d}" opacity="0.6"/>`);
      break;
    case "confetti":
      for (let i = 0; i < 40; i++) {
        const x = r() * w;
        const y = r() * h;
        parts.push(`<rect x="${n2(x)}" y="${n2(y)}" width="${n2(14 + r() * 26)}" height="${n2(8 + r() * 10)}" rx="3" transform="rotate(${Math.round(r() * 180)} ${n2(x)} ${n2(y)})" fill="${i % 3 === 0 ? d : i % 3 === 1 ? "#ffffff" : a}" opacity="${n2(0.5 + r() * 0.45)}"/>`);
      }
      break;
  }
  parts.push(`<rect width="${w}" height="${h}" fill="url(#r)"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">${grad}${parts.join("")}</svg>`;
}

export const artUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

export function artFill(kind: ArtKind, c: [string, string, string], seed = 7, w = 1200, h = 1200): ImageFill {
  return {
    src: artUrl(artSvg(kind, c, seed, w, h)),
    naturalWidth: w,
    naturalHeight: h,
    scale: 1,
    focusX: 0.5,
    focusY: 0.5,
    flipX: false,
    flipY: false,
    adjust: { brightness: 0, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 },
    filter: "none",
  };
}

// ---------------------------------------------------------------- frames, grids, ornate arches

export interface SlotArt {
  kind: ArtKind;
  colors: [string, string, string];
  seed?: number;
}

/** Built-in mask frame, optionally filled with generated artwork (the user replaces it by dropping a photo). */
export function frame(mask: FrameMaskKind, x: number, y: number, w: number, h: number, art?: SlotArt, extra: { placeholder?: string; chrome?: string; rotation?: number; name?: string } = {}) {
  const f = createFrame(mask, 0, 0, { width: w, height: h, placeholder: extra.placeholder ?? art?.colors[1] ?? "#d4d4d8", ...(extra.chrome ? { chrome: extra.chrome } : {}), ...(extra.name ? { name: extra.name } : {}) });
  return { ...f, x, y, rotation: extra.rotation ?? 0, ...(art ? { image: artFill(art.kind, art.colors, art.seed ?? 7) } : {}) };
}

const ORNATE_BY_ID = new Map(ORNATE.map((s) => [s.id, s]));

/** Catalogue silhouette (Jharokha, Mughal onion, multifoil, lotus…) from Elements › Frames, with a gold outline. */
export function arch(id: "jharokha" | "arch" | "arch-tall" | "ogee" | "multifoil" | "lotus" | "keyhole" | "dome" | "sunburst-arch" | "ornate-oval" | "scallop-rect" | "lantern" | "mirror" | "tombstone" | "arch-double", x: number, y: number, w: number, h: number, art?: SlotArt, stroke?: { color: string; width: number }) {
  const s = ORNATE_BY_ID.get(`ornate-${id}`)!;
  const f = createFrame("custom", 0, 0, {
    width: w,
    height: h,
    name: `${s.label} frame`,
    framePath: s.path,
    frameShapeId: s.id,
    frameCategory: s.chip,
    placeholder: art?.colors[1] ?? "#d4d4d8",
    ...(stroke ? { frameStrokeColor: stroke.color, frameStrokeWidth: stroke.width } : {}),
  });
  return { ...f, x, y, rotation: 0, ...(art ? { image: artFill(art.kind, art.colors, art.seed ?? 11) } : {}) };
}

/** Photo grid with its own normalized cells; slots carry generated artwork. */
export function grid(cells: GridRect[], x: number, y: number, w: number, h: number, arts: SlotArt[] = [], o: { gap?: number; radius?: number; slotColor?: string; padding?: number; gapColor?: string; name?: string } = {}) {
  const g = createGrid({ id: "custom", label: o.name ?? "Photo grid", aspect: w / h, cells }, { x, y, width: w, height: h });
  return {
    ...g,
    ...(o.name ? { name: o.name } : {}),
    gap: o.gap ?? 10,
    cornerRadius: o.radius ?? 0,
    slotColor: o.slotColor ?? "#e4e4e7",
    ...(o.padding !== undefined ? { padding: o.padding } : {}),
    ...(o.gapColor ? { gapColor: o.gapColor } : {}),
    slots: cells.map((_, i) => (arts.length ? artFill(arts[i % arts.length].kind, arts[i % arts.length].colors, (arts[i % arts.length].seed ?? 3) + i * 13) : null)),
  };
}
export const cell = (x: number, y: number, w: number, h: number): GridRect => ({ x, y, w, h });

// ---------------------------------------------------------------- ornaments (sanitizer-clean inline SVG)

export type Ornament =
  | "divider"
  | "flourish"
  | "mandala"
  | "corner"
  | "sparkle"
  | "dots"
  | "wave"
  | "laurel"
  | "crescent"
  | "diya"
  | "garland"
  | "paisley"
  | "rays"
  | "ticket"
  | "quote"
  | "arrow"
  | "check"
  | "leaf"
  | "burst"
  | "lotus";

function petalsPath(cx: number, cy: number, r: number, n: number, w: number): string {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const tx = cx + Math.cos(a) * r;
    const ty = cy + Math.sin(a) * r;
    const nx = Math.cos(a + Math.PI / 2) * w;
    const ny = Math.sin(a + Math.PI / 2) * w;
    const mx = cx + Math.cos(a) * r * 0.5;
    const my = cy + Math.sin(a) * r * 0.5;
    out.push(`M${n2(cx)} ${n2(cy)} Q${n2(mx + nx)} ${n2(my + ny)} ${n2(tx)} ${n2(ty)} Q${n2(mx - nx)} ${n2(my - ny)} ${n2(cx)} ${n2(cy)}Z`);
  }
  return out.join("");
}

/** Markup for an ornament (drawn in currentColor so it recolours with the element). Returns [markup, aspect]. */
export function ornamentSvg(kind: Ornament): [string, number] {
  const S = (vb: string, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}" fill="currentColor">${body}</svg>`;
  switch (kind) {
    case "divider":
      return [S("0 0 400 40", `<rect x="0" y="19" width="170" height="2"/><rect x="230" y="19" width="170" height="2"/><path d="M200 6 L214 20 L200 34 L186 20 Z"/><circle cx="178" cy="20" r="4"/><circle cx="222" cy="20" r="4"/>`), 10];
    case "flourish":
      return [S("0 0 400 80", `<path d="M200 40 C160 4 110 4 80 30 C60 48 30 50 4 40 C34 62 70 60 96 44 C124 26 160 30 200 40 Z"/><path d="M200 40 C240 4 290 4 320 30 C340 48 370 50 396 40 C366 62 330 60 304 44 C276 26 240 30 200 40 Z"/><circle cx="200" cy="40" r="7"/>`), 5];
    case "mandala": {
      const rings = [petalsPath(100, 100, 92, 16, 12), petalsPath(100, 100, 64, 12, 10), petalsPath(100, 100, 38, 8, 8)];
      return [S("0 0 200 200", `<path d="${rings[0]}" opacity="0.55"/><path d="${rings[1]}" opacity="0.8"/><path d="${rings[2]}"/><circle cx="100" cy="100" r="10"/><circle cx="100" cy="100" r="96" fill="none" stroke="currentColor" stroke-width="2" opacity="0.6"/>`), 1];
    }
    case "corner":
      return [S("0 0 120 120", `<path d="M4 116 V40 C4 18 18 4 40 4 H116 V10 H42 C24 10 10 24 10 42 V116 Z"/><path d="M22 116 V48 C22 32 32 22 48 22 H116 V26 H50 C36 26 26 36 26 50 V116 Z" opacity="0.6"/><circle cx="40" cy="40" r="6"/>`), 1];
    case "sparkle":
      return [S("0 0 100 100", `<path d="M50 0 C54 34 66 46 100 50 C66 54 54 66 50 100 C46 66 34 54 0 50 C34 46 46 34 50 0 Z"/>`), 1];
    case "dots": {
      const d: string[] = [];
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) d.push(`<circle cx="${10 + x * 20}" cy="${10 + y * 20}" r="3"/>`);
      return [S("0 0 160 160", d.join("")), 1];
    }
    case "wave":
      return [S("0 0 400 60", `<path d="M0 30 C33 0 67 0 100 30 C133 60 167 60 200 30 C233 0 267 0 300 30 C333 60 367 60 400 30 L400 38 C367 68 333 68 300 38 C267 8 233 8 200 38 C167 68 133 68 100 38 C67 8 33 8 0 38 Z"/>`), 400 / 60];
    case "laurel": {
      const leaves: string[] = [];
      for (let i = 0; i < 7; i++) {
        const a = Math.PI * (0.95 - i * 0.11);
        const cx = 100 + Math.cos(a) * 80;
        const cy = 110 - Math.sin(a) * 80;
        const rot = Math.round((-a * 180) / Math.PI + 90);
        leaves.push(`<ellipse cx="${n2(cx)}" cy="${n2(cy)}" rx="7" ry="16" transform="rotate(${rot} ${n2(cx)} ${n2(cy)})"/>`, `<ellipse cx="${n2(200 - cx)}" cy="${n2(cy)}" rx="7" ry="16" transform="rotate(${-rot} ${n2(200 - cx)} ${n2(cy)})"/>`);
      }
      return [S("0 0 200 200", leaves.join("")), 1];
    }
    case "crescent":
      return [S("0 0 200 200", `<path d="M120 20 A80 80 0 1 0 180 150 A64 64 0 1 1 120 20 Z"/><path d="M150 56 L156 72 L172 72 L159 82 L164 98 L150 88 L136 98 L141 82 L128 72 L144 72 Z"/>`), 1];
    case "diya":
      return [S("0 0 200 200", `<path d="M30 120 H170 C164 156 132 172 100 172 C68 172 36 156 30 120 Z"/><path d="M100 34 C116 62 122 82 100 108 C78 82 84 62 100 34 Z" opacity="0.85"/><ellipse cx="100" cy="120" rx="70" ry="8" opacity="0.5"/>`), 1];
    case "garland": {
      const g: string[] = [];
      for (let i = 0; i < 12; i++) {
        const x = 20 + i * 33;
        const y = 20 + Math.sin((i / 11) * Math.PI) * 44;
        g.push(`<circle cx="${n2(x)}" cy="${n2(y)}" r="15"/><circle cx="${n2(x)}" cy="${n2(y)}" r="7" opacity="0.5" fill="#ffffff"/>`);
      }
      return [S("0 0 400 90", g.join("")), 400 / 90];
    }
    case "paisley":
      return [S("0 0 160 200", `<path d="M80 190 C20 190 4 130 30 90 C56 50 120 60 128 20 C150 60 156 120 130 160 C118 178 100 190 80 190 Z"/><path d="M78 168 C44 166 36 128 52 104 C68 82 104 86 112 58 C124 86 124 124 108 148 C100 160 90 168 78 168 Z" fill="#ffffff" opacity="0.35"/><circle cx="76" cy="128" r="14"/>`), 0.8];
    case "rays": {
      const r: string[] = [];
      for (let i = 0; i < 24; i++) {
        const a0 = (i / 24) * Math.PI * 2;
        const a1 = a0 + Math.PI / 48;
        r.push(`M100 100 L${n2(100 + Math.cos(a0) * 100)} ${n2(100 + Math.sin(a0) * 100)} L${n2(100 + Math.cos(a1) * 100)} ${n2(100 + Math.sin(a1) * 100)} Z`);
      }
      return [S("0 0 200 200", `<path d="${r.join("")}"/>`), 1];
    }
    case "ticket":
      return [S("0 0 300 120", `<path d="M0 0 H300 V44 A16 16 0 0 0 300 76 V120 H0 V76 A16 16 0 0 0 0 44 Z"/>`), 2.5];
    case "quote":
      return [S("0 0 120 100", `<path d="M0 100 V60 C0 26 18 6 50 0 L54 14 C36 20 28 32 28 50 H50 V100 Z M68 100 V60 C68 26 86 6 118 0 L122 14 C104 20 96 32 96 50 H118 V100 Z"/>`), 1.2];
    case "arrow":
      return [S("0 0 200 60", `<path d="M0 26 H160 V8 L200 30 L160 52 V34 H0 Z"/>`), 200 / 60];
    case "check":
      return [S("0 0 100 100", `<circle cx="50" cy="50" r="48" opacity="0.18"/><path d="M26 52 L42 68 L76 32 L82 38 L42 80 L20 58 Z"/>`), 1];
    case "leaf":
      return [S("0 0 100 160", `<path d="M50 0 C90 40 96 110 50 160 C4 110 10 40 50 0 Z"/><path d="M49 20 H51 V150 H49 Z" fill="#ffffff" opacity="0.4"/>`), 100 / 160];
    case "burst":
      return [S("0 0 200 200", `<path d="${(() => {
        const pts: string[] = [];
        for (let i = 0; i < 32; i++) {
          const a = (i / 32) * Math.PI * 2;
          const rr = i % 2 ? 78 : 100;
          pts.push(`${n2(100 + Math.cos(a) * rr)} ${n2(100 + Math.sin(a) * rr)}`);
        }
        return `M${pts.join(" L")} Z`;
      })()}"/>`), 1];
    case "lotus":
      return [S("0 0 200 140", `<path d="M100 10 C124 40 126 80 100 130 C74 80 76 40 100 10 Z"/><path d="M100 130 C70 110 46 80 40 44 C72 56 92 86 100 130 Z" opacity="0.8"/><path d="M100 130 C130 110 154 80 160 44 C128 56 108 86 100 130 Z" opacity="0.8"/><path d="M100 132 C64 128 24 110 4 80 C44 80 80 100 100 132 Z" opacity="0.6"/><path d="M100 132 C136 128 176 110 196 80 C156 80 120 100 100 132 Z" opacity="0.6"/>`), 200 / 140];
  }
}

/** Ornament element of width `w` at (x, y), tinted `color`. */
export function orn(kind: Ornament, x: number, y: number, w: number, color: string, o: { opacity?: number; rotation?: number; h?: number } = {}): SvgElement {
  const [markup, aspect] = ornamentSvg(kind);
  const h = o.h ?? w / aspect;
  return {
    ...elementBase(x, y, Math.max(1, w), Math.max(1, h)),
    type: "svg",
    name: `${kind[0].toUpperCase()}${kind.slice(1)} ornament`,
    markup,
    color,
    strokeWidth: 0,
    recolor: true,
    lockAspect: true,
    opacity: o.opacity ?? 1,
    rotation: o.rotation ?? 0,
  };
}

/** A procedural 3D graphic (Elements › 3D markup), placed at (x, y) with side `s`. */
export function obj3d(item: { id: string; n: string; svg: string } | undefined, x: number, y: number, s: number, o: { rotation?: number } = {}): SvgElement[] {
  // A missing id is an authoring error: fail loudly (the Batch 15 tests build every template).
  if (!item) throw new Error("Unknown 3D graphic in a template.");
  return [{ ...elementBase(x, y, s, s), type: "svg", name: `${item.n} 3D`, markup: item.svg, color: "#111827", strokeWidth: 0, recolor: false, lockAspect: true, material3d: true, rotation: o.rotation ?? 0 }];
}

/** One of the 20 local Business 3D renders (/3d/assets/business-3d-icon-pack, 512 px PNG). */
export function png3d(name: "rocket" | "target" | "coin-bag" | "money-coin" | "brief-case-bag" | "calender" | "clock" | "credit-card" | "desktop-computer-graph" | "folder" | "magnifying-glass" | "smartphone" | "speaker" | "safe-box" | "projector" | "note-calculator" | "mail-bill-payment" | "draf-note" | "bill-printers" | "rolls-of-paper", x: number, y: number, s: number): ImageElement {
  return {
    ...elementBase(x, y, s, s),
    type: "image",
    name: `${name.replace(/-/g, " ")} 3D`,
    src: `/3d/assets/business-3d-icon-pack/${name}.png`,
    fit: "contain",
    naturalWidth: 512,
    naturalHeight: 512,
    lockAspect: true,
    flipX: false,
    flipY: false,
    crop: { x: 0, y: 0, width: 1, height: 1 },
    cornerRadius: 0,
    borderWidth: 0,
    borderColor: "#111827",
    borderStyle: "solid",
    adjust: { brightness: 0, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 },
    filter: "none",
  };
}

// ---------------------------------------------------------------- data elements

export type ChartStyle = Partial<Omit<ChartElement, "type" | "data" | "id" | "x" | "y" | "width" | "height">>;

/** Chart of `type` filling the box, with its own data and styling. */
export function chart(type: ChartTypeName, x: number, y: number, w: number, h: number, data: ChartData, style: ChartStyle = {}): ChartElement {
  const base = createChart(type, 0, 0);
  return { ...base, ...style, x, y, width: w, height: h, data, name: style.name ?? `${style.title || type} chart` };
}

export const series = (...s: [string, string][]) => s.map(([name, color]) => ({ name, color }));
export const rows = (...r: [string, ...(number | null)[]][]) => r.map(([label, ...values]) => ({ label, values }));

/**
 * Fill the box width, top-anchored: type and padding scale with the preset's natural
 * size, never taller than the box (column / row sizes are fractions, so cells stretch).
 */
function fillBox<E extends { width: number; height: number; fontSize: number; padding: number }>(el: E, x: number, y: number, w: number, h: number): E {
  const k = Math.min(w / el.width, h / el.height);
  return { ...el, x, y, width: w, height: Math.min(h, (el.height * w) / el.width), fontSize: Math.max(10, Math.round(el.fontSize * k)), padding: Math.min(40, Math.max(4, Math.round(el.padding * k))) };
}
/** Live sheet (formulas) filling the box width. */
export function sheet(p: SheetPreset, x: number, y: number, w: number, h: number) {
  return fillBox(mp().createSheet(p, x + w / 2, y + h / 2, w, h), x, y, w, h);
}
/** Styled table filling the box width. */
export function table(t: RichTable, x: number, y: number, w: number, h: number, font?: string) {
  const el = fillBox(mp().createRichTable(t, x + w / 2, y + h / 2, w, h), x, y, w, h);
  return font ? { ...el, fontFamily: fontStack(font) } : el;
}
/** Interactive form fitted inside the box. */
export function form(p: FormPreset, x: number, y: number, w: number, h: number) {
  return mp().createForm(p, x + w / 2, y + h / 2, w / 0.9, h / 0.92);
}

// ---------------------------------------------------------------- composition helpers

/** Kicker / headline / body block. Returns the elements and the y below it. */
export function stack(x: number, y: number, w: number, parts: { kicker?: string; title?: string; body?: string }, o: { pal: Pal; pair: Pair; titleSize?: number; bodySize?: number; align?: TextElement["align"]; titleColor?: string; kickerColor?: string; bodyColor?: string; titleWeight?: number }): { els: EditorElement[]; y: number } {
  const els: EditorElement[] = [];
  const ts = o.titleSize ?? 72;
  const bs = o.bodySize ?? 26;
  let cy = y;
  if (parts.kicker) {
    els.push(T(parts.kicker, x, cy, w, { font: o.pair.body, size: Math.max(14, Math.round(bs * 0.8)), weight: 700, ls: 5, upper: true, color: o.kickerColor ?? o.pal.accent, align: o.align }));
    cy += Math.round(bs * 0.8 * 1.25) + 18;
  }
  if (parts.title) {
    const lines = parts.title.split("\n").length;
    els.push(T(parts.title, x, cy, w, { font: o.pair.head, size: ts, weight: o.titleWeight ?? 700, lh: 1.08, color: o.titleColor ?? o.pal.ink, align: o.align }));
    cy += Math.round(ts * 1.08 * lines) + 22;
  }
  if (parts.body) {
    const lines = parts.body.split("\n").length;
    els.push(T(parts.body, x, cy, w, { font: o.pair.body, size: bs, lh: 1.5, color: o.bodyColor ?? o.pal.muted, align: o.align }));
    cy += Math.round(bs * 1.5 * lines);
  }
  return { els, y: cy };
}

/** Slide chrome shared by deck pages: kicker + title, slide number and a brand line. */
export function slideHead(W: number, kicker: string, title: string, pal: Pal, pair: Pair, n: number, brand: string, o: { x?: number; titleSize?: number } = {}): EditorElement[] {
  const x = o.x ?? 120;
  return [
    T(kicker, x, 96, 1000, { font: pair.body, size: 20, weight: 700, ls: 6, upper: true, color: pal.accent }),
    T(title, x, 136, W - x * 2, { font: pair.head, size: o.titleSize ?? 64, weight: 700, lh: 1.08, color: pal.ink }),
    T(String(n).padStart(2, "0"), W - x - 80, 96, 80, { font: pair.body, size: 20, weight: 600, align: "right", color: pal.muted }),
    T(brand, x, 1080 - 72, 800, { font: pair.body, size: 16, weight: 600, ls: 4, upper: true, color: pal.muted }),
    HL(W - x - 220, 1080 - 62, 220, pal.line, 2),
  ];
}

/** A titled card: panel + kicker number + heading + body. */
export function card(x: number, y: number, w: number, h: number, pal: Pal, pair: Pair, head: string, body: string, o: { num?: string; fill?: string; radius?: number; headSize?: number; bodySize?: number; accent?: string; border?: string; ink?: string; muted?: string } = {}): EditorElement[] {
  const pad = Math.round(Math.min(w, h) * 0.12) || 24;
  const els: EditorElement[] = [R(x, y, w, h, o.fill ?? pal.surface, { cornerRadius: o.radius ?? 18, ...(o.border ? { stroke: o.border, strokeWidth: 2 } : {}) })];
  let cy = y + pad;
  if (o.num) {
    els.push(T(o.num, x + pad, cy, w - pad * 2, { font: pair.head, size: 40, weight: 700, color: o.accent ?? pal.accent }));
    cy += 60;
  }
  els.push(T(head, x + pad, cy, w - pad * 2, { font: pair.head, size: o.headSize ?? 30, weight: 700, lh: 1.15, color: o.ink ?? pal.ink }));
  cy += Math.round((o.headSize ?? 30) * 1.15 * head.split("\n").length) + 14;
  els.push(T(body, x + pad, cy, w - pad * 2, { font: pair.body, size: o.bodySize ?? 20, lh: 1.5, color: o.muted ?? pal.muted }));
  return els;
}

/** Big number + label stat. */
export function stat(x: number, y: number, w: number, value: string, label: string, pal: Pal, pair: Pair, o: { size?: number; color?: string; labelColor?: string; align?: TextElement["align"] } = {}): EditorElement[] {
  const s = o.size ?? 72;
  return [
    T(value, x, y, w, { font: pair.head, size: s, weight: 700, lh: 1, color: o.color ?? pal.accent, align: o.align }),
    T(label, x, y + s + 12, w, { font: pair.body, size: Math.max(16, Math.round(s * 0.28)), weight: 500, lh: 1.35, color: o.labelColor ?? pal.muted, align: o.align }),
  ];
}

/** Bulleted list (one text element with a bullet list). */
export const bullets = (items: string[], x: number, y: number, w: number, pal: Pal, pair: Pair, size = 24, color?: string) => T(items.join("\n"), x, y, w, { font: pair.body, size, lh: 1.6, color: color ?? pal.ink, list: "bullet" });

