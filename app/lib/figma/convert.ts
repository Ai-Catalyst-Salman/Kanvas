/**
 * Batch 7T: Figma REST node tree -> Easel page (schemaVersion 1).
 *
 * Pure and import-free at runtime (type imports only), so the CLI importer
 * (scripts/import-figma-templates.mjs, run by Node with type stripping) and
 * the unit tests share it, and nothing here reaches the app bundle.
 *
 * Mapping (each leaf becomes one editable Easel element):
 *   frame fills           SOLID -> page background, gradient / image -> full-bleed bottom layer
 *   TEXT                  text element (font mapped to Easel's Google Fonts catalogue, mixed runs as spans)
 *   RECTANGLE / ELLIPSE   rect / ellipse shapes (fill, gradient, stroke, corner radius, opacity, rotation)
 *   LINE                  line shape
 *   IMAGE fills           image element (rect) or circle frame (ellipse) on a local asset
 *   everything else       VECTOR, BOOLEAN_OPERATION, STAR, REGULAR_POLYGON, partial arcs, masks,
 *                         vector-only groups: a local transparent PNG render (crisp, scale 2)
 *
 * The converter runs twice: a planning pass (ctx lookups return null) lists
 * the image refs and node renders it needs; the CLI downloads them; the
 * second pass emits the page with local URLs.
 */
import type { EditorElement, Gradient, Page } from "../schema";

// ---------------------------------------------------------------- Figma REST shapes (the subset we read)

export interface FColor {
  r: number;
  g: number;
  b: number;
  a: number;
}
export interface FPaint {
  type: string;
  visible?: boolean;
  opacity?: number;
  color?: FColor;
  imageRef?: string;
  scaleMode?: string;
  gradientHandlePositions?: { x: number; y: number }[];
  gradientStops?: { position: number; color: FColor }[];
}
export interface FRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface FTypeStyle {
  fontFamily?: string;
  fontWeight?: number;
  fontSize?: number;
  italic?: boolean;
  textAlignHorizontal?: string;
  letterSpacing?: number;
  lineHeightPx?: number;
  lineHeightUnit?: string;
  lineHeightPercentFontSize?: number;
  textCase?: string;
  textDecoration?: string;
  fills?: FPaint[];
}
export interface FNode {
  id: string;
  name?: string;
  type: string;
  visible?: boolean;
  opacity?: number;
  rotation?: number | null;
  absoluteBoundingBox?: FRect | null;
  absoluteRenderBounds?: FRect | null;
  fills?: FPaint[];
  strokes?: FPaint[];
  strokeWeight?: number;
  strokeDashes?: number[];
  cornerRadius?: number;
  rectangleCornerRadii?: number[];
  characters?: string;
  style?: FTypeStyle;
  characterStyleOverrides?: number[];
  styleOverrideTable?: Record<string, FTypeStyle>;
  children?: FNode[];
  isMask?: boolean;
  clipsContent?: boolean;
  effects?: { type: string; visible?: boolean }[];
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
}

export interface LocalAsset {
  src: string;
  width: number;
  height: number;
}

export interface FontChoice {
  /** CSS stack stored on the element. */
  stack: string;
  weight: number;
  /** True when the Figma family is not in Easel's catalogue and a fallback was used. */
  fallback: boolean;
}

export interface ConvertCtx {
  /** Local asset for an image fill, or null (planning pass / failed download). */
  image(imageRef: string): LocalAsset | null;
  /** Local transparent PNG render of a node, or null. */
  render(nodeId: string): LocalAsset | null;
  font(family: string, weight: number, italic: boolean): FontChoice;
  id(): string;
}

export interface ConvertStats {
  text: number;
  shape: number;
  image: number;
  raster: number;
  skipped: number;
  fontFallbacks: string[];
}

export interface ConvertResult {
  page: Page;
  width: number;
  height: number;
  needs: { images: string[]; renders: string[] };
  stats: ConvertStats;
}

// ---------------------------------------------------------------- helpers

const VECTORISH = new Set(["VECTOR", "BOOLEAN_OPERATION", "STAR", "REGULAR_POLYGON"]);
const CONTAINERS = new Set(["FRAME", "GROUP", "COMPONENT", "COMPONENT_SET", "INSTANCE", "SECTION"]);
const r2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
const hex2 = (v: number) => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, "0");

export function colorHex(c: FColor): string {
  return `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
}

/** Visible paints, bottom to top. */
export const visiblePaints = (p: FPaint[] | undefined) => (p ?? []).filter((x) => x.visible !== false && (x.opacity ?? 1) > 0.001);

/** A paint's colour and total alpha (paint opacity x colour alpha). */
function solid(p: FPaint): { hex: string; alpha: number } | null {
  if (p.type !== "SOLID" || !p.color) return null;
  return { hex: colorHex(p.color), alpha: (p.opacity ?? 1) * (p.color.a ?? 1) };
}

/** Blend a translucent colour over white (page backgrounds are opaque). */
function overWhite(c: FColor, alpha: number): string {
  const m = (v: number) => v * alpha + (1 - alpha);
  return colorHex({ r: m(c.r), g: m(c.g), b: m(c.b), a: 1 });
}

/** Figma gradient paint -> Easel gradient (angle: 0 = left to right, 90 = top to bottom). */
export function gradientOf(p: FPaint, w: number, h: number): Gradient | null {
  if ((p.type !== "GRADIENT_LINEAR" && p.type !== "GRADIENT_RADIAL") || !p.gradientStops?.length) return null;
  const stops = p.gradientStops.slice(0, 8).map((s) => ({ offset: clamp(s.position, 0, 1), color: colorHex(s.color) }));
  if (stops.length < 2) return null;
  const [a, b] = p.gradientHandlePositions ?? [];
  const angle = a && b ? r2((Math.atan2((b.y - a.y) * h, (b.x - a.x) * w) * 180) / Math.PI) : 90;
  return { type: p.type === "GRADIENT_RADIAL" ? "radial" : "linear", angle, stops };
}

/**
 * Unrotated width / height from an axis-aligned bounding box and a rotation
 * (the REST API only sends `size` with geometry=paths).
 */
export function unrotatedSize(W: number, H: number, deg: number): { w: number; h: number } {
  const t = (deg * Math.PI) / 180;
  const c = Math.abs(Math.cos(t));
  const s = Math.abs(Math.sin(t));
  if (s < 1e-6) return { w: W, h: H };
  if (c < 1e-6) return { w: H, h: W };
  const det = c * c - s * s;
  if (Math.abs(det) < 0.05) {
    const side = W / (c + s);
    return { w: side, h: side };
  }
  const w = (W * c - H * s) / det;
  const h = (H * c - W * s) / det;
  if (w <= 0 || h <= 0) return { w: W, h: H };
  return { w, h };
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function textHtml(chars: string, overrides: number[] | undefined, table: Record<string, FTypeStyle> | undefined, base: FTypeStyle, baseColor: string): string {
  const lines = (s: string) => escapeHtml(s).replace(/\r?\n/g, "<br>");
  if (!overrides?.length || !table) return lines(chars);
  // Group consecutive characters that share one override id (missing entries mean "base").
  const cps = [...chars];
  let out = "";
  let i = 0;
  while (i < cps.length) {
    const key = overrides[i] ?? 0;
    let j = i + 1;
    while (j < cps.length && (overrides[j] ?? 0) === key) j++;
    const seg = lines(cps.slice(i, j).join(""));
    const o = key ? table[String(key)] : undefined;
    const css: string[] = [];
    if (o) {
      const fill = visiblePaints(o.fills).map(solid).find(Boolean);
      if (fill && fill.hex !== baseColor) css.push(`color: ${fill.hex}`);
      if (o.fontWeight && o.fontWeight !== base.fontWeight) css.push(`font-weight: ${Math.round(o.fontWeight / 100) * 100}`);
      if (o.italic !== undefined && o.italic !== !!base.italic) css.push(`font-style: ${o.italic ? "italic" : "normal"}`);
      if (o.textDecoration && o.textDecoration !== base.textDecoration) css.push(`text-decoration: ${o.textDecoration === "UNDERLINE" ? "underline" : o.textDecoration === "STRIKETHROUGH" ? "line-through" : "none"}`);
    }
    out += css.length ? `<span style="${css.join("; ")}">${seg}</span>` : seg;
    i = j;
  }
  return out;
}

const NO_SHADOW = { kind: "none", size: 50, blur: 20, angle: 62, distance: 50, intensity: 50, color: "#000000" } as const;
const ADJUST = { brightness: 0, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 };

// ---------------------------------------------------------------- converter

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
  rot: number;
}

export function convertFrame(frame: FNode, ctx: ConvertCtx): ConvertResult {
  const origin = frame.absoluteBoundingBox ?? { x: 0, y: 0, width: 1, height: 1 };
  const W = Math.max(16, Math.round(origin.width));
  const H = Math.max(16, Math.round(origin.height));
  const els: EditorElement[] = [];
  const needs = { images: new Set<string>(), renders: new Set<string>() };
  const stats: ConvertStats = { text: 0, shape: 0, image: 0, raster: 0, skipped: 0, fontFallbacks: [] };
  const fallbacks = new Set<string>();

  const base = (n: FNode, b: Box, opacity: number) => ({
    id: ctx.id(),
    name: (n.name ?? "").slice(0, 80) || undefined,
    x: r2(b.x),
    y: r2(b.y),
    width: Math.max(1, r2(b.w)),
    height: Math.max(1, r2(b.h)),
    rotation: r2(b.rot),
    opacity: r2(clamp(opacity, 0, 1)),
    locked: false,
    lockAspect: false,
    shadow: { ...NO_SHADOW },
  });

  /** Page-space box of a node (unrotated size, centred on the bounding box). */
  function boxOf(n: FNode, parentRot: number): Box | null {
    const bb = n.absoluteBoundingBox;
    if (!bb) return null;
    // Figma rotation: radians, counter-clockwise; Easel: degrees, clockwise.
    const rot = parentRot + (n.rotation ? (-n.rotation * 180) / Math.PI : 0);
    const norm = ((((rot + 180) % 360) + 360) % 360) - 180;
    const { w, h } = unrotatedSize(bb.width, bb.height, norm);
    const cx = bb.x - origin.x + bb.width / 2;
    const cy = bb.y - origin.y + bb.height / 2;
    return { x: cx - w / 2, y: cy - h / 2, w, h, rot: Math.abs(norm) < 0.01 ? 0 : norm };
  }

  function raster(n: FNode, opacity: number) {
    const rb = n.absoluteRenderBounds ?? n.absoluteBoundingBox;
    if (!rb || rb.width < 0.5 || rb.height < 0.5) return void stats.skipped++;
    const a = ctx.render(n.id);
    needs.renders.add(n.id);
    if (!a) return;
    els.push({
      ...base(n, { x: rb.x - origin.x, y: rb.y - origin.y, w: rb.width, h: rb.height, rot: 0 }, opacity),
      type: "image",
      src: a.src,
      fit: "fill",
      cornerRadius: 0,
      naturalWidth: a.width,
      naturalHeight: a.height,
      flipX: false,
      flipY: false,
      crop: { x: 0, y: 0, width: 1, height: 1 },
      adjust: { ...ADJUST },
      filter: "none",
      borderWidth: 0,
      borderColor: "#111827",
      borderStyle: "solid",
    });
    stats.raster++;
  }

  function cornerOf(n: FNode): number {
    if (n.cornerRadius) return n.cornerRadius;
    if (n.rectangleCornerRadii?.length) return n.rectangleCornerRadii.reduce((a, b) => a + b, 0) / n.rectangleCornerRadii.length;
    return 0;
  }

  function strokeOf(n: FNode) {
    const s = visiblePaints(n.strokes).map(solid).find(Boolean);
    if (!s || !n.strokeWeight) return { stroke: "transparent", strokeWidth: 0, strokeDash: "solid" as const };
    return { stroke: s.hex, strokeWidth: r2(n.strokeWeight), strokeDash: n.strokeDashes?.length ? ("dashed" as const) : ("solid" as const) };
  }

  /** Fills of a rect / ellipse / frame background as one or more elements. False = needs a render. */
  function paintBox(n: FNode, b: Box, opacity: number, kind: "rect" | "ellipse"): boolean {
    const paints = visiblePaints(n.fills);
    const stroke = strokeOf(n);
    if (paints.some((p) => p.type === "IMAGE" && p.scaleMode === "TILE") || paints.some((p) => p.type.startsWith("GRADIENT_") && p.type !== "GRADIENT_LINEAR" && p.type !== "GRADIENT_RADIAL")) return false;
    if (!paints.length && !stroke.strokeWidth) return true; // invisible box: nothing to draw
    let first = true;
    for (const p of paints.length ? paints : [null]) {
      const strokeHere = first && paints.length <= 1 ? stroke : { stroke: "transparent", strokeWidth: 0, strokeDash: "solid" as const };
      if (p?.type === "IMAGE" && p.imageRef) {
        needs.images.add(p.imageRef);
        const a = ctx.image(p.imageRef);
        first = false;
        if (!a) continue;
        const op = opacity * (p.opacity ?? 1);
        if (kind === "ellipse") {
          els.push({
            ...base(n, b, op),
            type: "frame",
            mask: "circle",
            image: { src: a.src, naturalWidth: a.width, naturalHeight: a.height, scale: 1, focusX: 0.5, focusY: 0.5, flipX: false, flipY: false, adjust: { ...ADJUST }, filter: "none" },
            placeholder: "#d4d4d8",
            chrome: "#111827",
          });
        } else {
          els.push({
            ...base(n, b, op),
            type: "image",
            src: a.src,
            fit: p.scaleMode === "FIT" ? "contain" : "cover",
            cornerRadius: r2(cornerOf(n)),
            naturalWidth: a.width,
            naturalHeight: a.height,
            flipX: false,
            flipY: false,
            crop: { x: 0, y: 0, width: 1, height: 1 },
            adjust: { ...ADJUST },
            filter: "none",
            borderWidth: stroke.strokeWidth ? stroke.strokeWidth : 0,
            borderColor: stroke.strokeWidth ? stroke.stroke : "#111827",
            borderStyle: "solid",
          });
        }
        stats.image++;
        continue;
      }
      const sol = p ? solid(p) : null;
      const grad = p ? gradientOf(p, b.w, b.h) : null;
      if (p && !sol && !grad) continue;
      els.push({
        ...base(n, b, opacity * (sol ? sol.alpha : p ? (p.opacity ?? 1) : 1)),
        type: "shape",
        shape: kind,
        fill: sol ? sol.hex : grad ? grad.stops[0].color : "transparent",
        ...(grad ? { gradient: grad } : {}),
        ...strokeHere,
        cornerRadius: kind === "rect" ? r2(cornerOf(n)) : 0,
        sides: 6,
        points: 5,
        innerRatio: 0.5,
        startCap: "none",
        endCap: "none",
      });
      stats.shape++;
      first = false;
    }
    if (paints.length > 1 && stroke.strokeWidth) {
      els.push({ ...base(n, b, opacity), type: "shape", shape: kind, fill: "transparent", ...stroke, cornerRadius: kind === "rect" ? r2(cornerOf(n)) : 0, sides: 6, points: 5, innerRatio: 0.5, startCap: "none", endCap: "none" });
      stats.shape++;
    }
    return true;
  }

  function text(n: FNode, b: Box, opacity: number) {
    const st = n.style ?? {};
    const fill = visiblePaints(n.fills).map(solid).find(Boolean);
    const family = st.fontFamily || "Inter";
    const f = ctx.font(family, st.fontWeight ?? 400, !!st.italic);
    if (f.fallback) fallbacks.add(family);
    const size = st.fontSize ?? 16;
    const lh = st.lineHeightUnit === "INTRINSIC_%" || !st.lineHeightPx ? 1.2 : st.lineHeightPx / size;
    const align = st.textAlignHorizontal === "CENTER" ? "center" : st.textAlignHorizontal === "RIGHT" ? "right" : st.textAlignHorizontal === "JUSTIFIED" ? "justify" : "left";
    const color = fill?.hex ?? "#111827";
    // A little slack so a fallback face with wider metrics does not re-wrap; grow around the anchor.
    const extra = Math.max(2, b.w * 0.04);
    const x = align === "center" ? b.x - extra / 2 : align === "right" ? b.x - extra : b.x;
    els.push({
      ...base(n, { ...b, x, w: b.w + extra }, opacity * (fill?.alpha ?? 1)),
      type: "text",
      html: textHtml(n.characters ?? "", n.characterStyleOverrides, n.styleOverrideTable, st, color),
      fontFamily: f.stack,
      fontSize: r2(Math.max(1, size)),
      fontWeight: f.weight,
      italic: !!st.italic,
      underline: st.textDecoration === "UNDERLINE",
      strike: st.textDecoration === "STRIKETHROUGH",
      uppercase: st.textCase === "UPPER",
      color,
      align,
      lineHeight: r2(clamp(lh, 0.5, 4)),
      letterSpacing: r2(st.letterSpacing ?? 0),
      listType: "none",
      effect: { kind: "none" },
      curve: 0,
    });
    stats.text++;
  }

  function line(n: FNode, b: Box, opacity: number) {
    const s = strokeOf(n);
    if (!s.strokeWidth) return void stats.skipped++;
    const bb = n.absoluteBoundingBox!;
    const len = Math.max(1, Math.hypot(bb.width, bb.height));
    const h = Math.max(16, s.strokeWidth * 2);
    const cx = bb.x - origin.x + bb.width / 2;
    const cy = bb.y - origin.y + bb.height / 2;
    const rot = bb.width < 0.01 ? 90 : r2((Math.atan2(bb.height, bb.width) * 180) / Math.PI) * (b.rot < 0 ? -1 : 1);
    els.push({ ...base(n, { x: cx - len / 2, y: cy - h / 2, w: len, h, rot: Math.abs(rot) < 0.01 ? 0 : rot }, opacity), type: "shape", shape: "line", fill: "transparent", ...s, cornerRadius: 0, sides: 6, points: 5, innerRatio: 0.5, startCap: "none", endCap: "none" });
    stats.shape++;
  }

  const hasText = (n: FNode): boolean => n.type === "TEXT" || (n.children ?? []).some((c) => c.visible !== false && hasText(c));
  const needsRaster = (n: FNode): boolean =>
    VECTORISH.has(n.type) || !!n.isMask || (n.effects ?? []).some((e) => e.visible !== false && /BLUR/.test(e.type)) || (n.children ?? []).some((c) => c.visible !== false && needsRaster(c));

  function walk(n: FNode, opacity: number, parentRot: number, isRoot = false) {
    if (n.visible === false) return;
    const op = opacity * (n.opacity ?? 1);
    if (op < 0.005) return;
    if (n.type === "SLICE" || n.type === "STICKY" || n.type === "CONNECTOR") return;
    const b = boxOf(n, parentRot);
    if (!b) return void stats.skipped++;

    if (n.type === "TEXT") return text(n, b, op);
    if (n.type === "LINE") return line(n, b, op);
    if (VECTORISH.has(n.type) || n.isMask) return raster(n, op);
    if (n.type === "ELLIPSE") {
      const arc = n.arcData;
      if (arc && (arc.endingAngle - arc.startingAngle < Math.PI * 2 - 0.01 || arc.innerRadius > 0)) return raster(n, op);
      if (!paintBox(n, b, op, "ellipse")) raster(n, op);
      return;
    }
    if (n.type === "RECTANGLE") {
      if (!paintBox(n, b, op, "rect")) raster(n, op);
      return;
    }
    if (CONTAINERS.has(n.type)) {
      // Vector artwork with no text: one crisp render keeps it faithful and light.
      if (!isRoot && !hasText(n) && needsRaster(n)) return raster(n, op);
      // An unsupported container paint is dropped (rendering it would bake the text into pixels).
      if (!isRoot && n.type !== "GROUP" && n.type !== "SECTION" && n.type !== "COMPONENT_SET" && !paintBox(n, b, op, "rect")) stats.skipped++;
      const rot = n.type === "GROUP" ? parentRot : b.rot;
      for (const c of n.children ?? []) if (!c.isMask) walk(c, isRoot ? 1 : op, rot);
      return;
    }
    stats.skipped++;
  }

  // Root background: an opaque solid becomes the page colour; anything else a full-bleed bottom layer.
  const bg = visiblePaints(frame.fills);
  let background = "#ffffff";
  const rootBox: Box = { x: 0, y: 0, w: W, h: H, rot: 0 };
  if (bg.length === 1 && bg[0].type === "SOLID" && bg[0].color) background = overWhite(bg[0].color, (bg[0].opacity ?? 1) * bg[0].color.a);
  else if (bg.length) {
    const sole = bg.length === 1 && bg[0].type === "SOLID";
    if (!sole && !paintBox({ ...frame, strokes: [], cornerRadius: 0, rectangleCornerRadii: undefined }, rootBox, 1, "rect")) {
      const c = bg.find((p) => p.color)?.color ?? bg.find((p) => p.gradientStops?.length)?.gradientStops?.[0].color;
      if (c) background = overWhite(c, 1);
    } else if (sole && bg[0].color) background = overWhite(bg[0].color, (bg[0].opacity ?? 1) * bg[0].color.a);
  }
  walk(frame, 1, 0, true);

  stats.fontFallbacks = [...fallbacks];
  const page: Page = {
    id: ctx.id(),
    title: (frame.name ?? "").slice(0, 120),
    background,
    notes: "",
    elements: els,
    guides: [],
    comments: [],
  };
  return { page, width: W, height: H, needs: { images: [...needs.images], renders: [...needs.renders] }, stats };
}

/** Text / shape / image layers that stay editable (renders excluded). */
export const editableLayers = (s: ConvertStats) => s.text + s.shape + s.image;

// ---------------------------------------------------------------- fonts

export interface FontCatalog {
  findFont(family: string): { family: string; weights: number[]; italic: boolean } | undefined;
  fontStack(family: string): string;
  nearestWeight(stack: string, wanted: number): number;
}

const VARIANT_WORDS = /\b(thin|hairline|extra ?light|ultra ?light|light|book|regular|normal|medium|semi ?bold|demi ?bold|bold|extra ?bold|ultra ?bold|black|heavy|italic|oblique|condensed|expanded|narrow|wide|pro|std|display|text|variable|vf|\d{3})\b/gi;

/**
 * Closest Easel (Google Fonts) family for a Figma font: exact match, then the
 * name without weight / width / "Pro" suffixes, then a style-aware fallback
 * (serif, script, mono, display or Inter).
 */
export function resolveFigmaFont(family: string, weight: number, italic: boolean, cat: FontCatalog): FontChoice {
  const pick = (f: string, fallback: boolean): FontChoice => {
    const stack = cat.fontStack(f);
    return { stack, weight: cat.nearestWeight(stack, Math.round((weight || 400) / 100) * 100), fallback };
  };
  const clean = family.trim();
  const hit = cat.findFont(clean);
  if (hit) return pick(hit.family, false);
  const stripped = clean.replace(VARIANT_WORDS, " ").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  const hit2 = stripped && cat.findFont(stripped);
  if (hit2) return pick(hit2.family, false);
  const n = clean.toLowerCase();
  const first = (...names: string[]) => names.find((x) => cat.findFont(x)) ?? "Inter";
  void italic;
  if (/mono|code|courier|consol/.test(n)) return pick(first("Roboto Mono", "Space Mono"), true);
  if (/script|hand|brush|signature|callig|vibes|marker|scrawl|ink|love|wedding|romance/.test(n)) return pick(first("Great Vibes", "Dancing Script", "Parisienne"), true);
  if (/(?<!sans[ -]?)serif|garamond|caslon|didot|bodoni|baskerville|times|georgia|playfair|roman|antiqua|old ?style|editorial|elegan/.test(n) && !/sans/.test(n)) return pick(first("Playfair Display", "Cormorant Garamond", "Lora"), true);
  if (/display|poster|headline|grotesk|grotesque|condensed|block|impact|bebas/.test(n)) return pick(first("Oswald", "Bebas Neue", "Archivo"), true);
  return pick("Inter", true);
}
