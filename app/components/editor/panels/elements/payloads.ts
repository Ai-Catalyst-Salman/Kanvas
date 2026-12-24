import { GRAPHICS, STICKERS, graphicMarkup, type Graphic, type Sticker } from "@/lib/graphics";
import { libGraphic, libGraphicMarkup } from "@/lib/graphicsLibrary";
import { threeDItem } from "@/lib/threeDLibrary";
import { SHAPE_PRESETS, type ShapePreset } from "@/lib/shapes";
import { sanitizeSvg } from "@/lib/sanitize";
import { CHART_THEMES, chartPreset } from "@/lib/chartCatalog";
import type { ElementItem } from "@/lib/elements";
import type { FrameMaskKind } from "@/lib/schema";
import type { RecentItem } from "@/store/editor";
import type { InsertPayload } from "../../Stage";
import { chartPresetsPack, threeDPacks } from "@/lib/lazyPacks";

/**
 * Insert payloads for catalogue items (Batch 6A: shared by tiles, the
 * Starred strip and the "…" info popover). Every insert path still runs
 * through insertPayloadAt, which re-sanitizes markup.
 */

/** Sanitized once per artwork; thumbnails reuse the exact inserted markup. */
const markupCache = new Map<string, string>();
export function artworkMarkup(a: Graphic | Sticker): string {
  let m = markupCache.get(a.id);
  if (m === undefined) {
    m = sanitizeSvg(graphicMarkup(a)) ?? "";
    markupCache.set(a.id, m);
  }
  return m;
}

export function graphicPayload(g: Graphic): InsertPayload {
  return { kind: "svg", markup: artworkMarkup(g), name: g.name, recolor: false, aspect: g.w / g.h };
}

export function stickerPayload(s: Sticker): InsertPayload {
  return { kind: "svg", markup: artworkMarkup(s), name: s.name, recolor: false, aspect: s.w / s.h, animation: s.animation };
}

/** Batch 6B: a library graphic's sanitized markup (null until its pack is loaded). */
const libCache = new Map<string, string>();
export function libArtworkMarkup(id: string): string | null {
  const hit = libCache.get(id);
  if (hit !== undefined) return hit;
  const raw = libGraphicMarkup(id);
  if (!raw) return null;
  const clean = sanitizeSvg(raw) ?? "";
  if (clean) libCache.set(id, clean);
  return clean || null;
}

export function libGraphicPayload(id: string): InsertPayload | null {
  const g = libGraphic(id);
  const markup = libArtworkMarkup(id);
  return g && markup ? { kind: "svg", markup, name: g.n, recolor: false, aspect: g.w / g.h } : null;
}

/** Batch 11: a procedural 3D item's sanitized markup (null until its pack is loaded). */
const p3Cache = new Map<string, string>();
export function svg3dMarkup(id: string): string | null {
  const hit = p3Cache.get(id);
  if (hit !== undefined) return hit || null;
  const item = threeDPacks.get()?.byId.get(id);
  if (!item) return null;
  const clean = sanitizeSvg(item.svg) ?? "";
  p3Cache.set(id, clean);
  return clean || null;
}

export function svg3dPayload(id: string): InsertPayload | null {
  const item = threeDPacks.get()?.byId.get(id);
  const markup = svg3dMarkup(id);
  return item && markup ? { kind: "svg", markup, name: `${item.n} 3D`, recolor: false, aspect: 1, material3d: true } : null;
}

/** Batch 11: frame payload: built-in masks by name, pack frames / mockups by id (resolved at insert). */
export function framePayload(ref: string): InsertPayload {
  return FRAME_MASK_IDS.has(ref) ? { kind: "frame", mask: ref as FrameMaskKind } : { kind: "frame", mask: "custom", shapeId: ref };
}
const FRAME_MASK_IDS = new Set<string>(["circle", "rounded", "arch", "hexagon", "star", "polaroid", "laptop", "phone"]);

export const presetPayload = (p: ShapePreset): InsertPayload => ({ kind: "shape", shape: p.shape, props: p.props });

export function itemPayload(item: ElementItem): InsertPayload | null {
  switch (item.kind) {
    case "shape": {
      const p = SHAPE_PRESETS.find((x) => x.id === item.ref);
      return p ? presetPayload(p) : null;
    }
    case "graphic": {
      const g = GRAPHICS.find((x) => x.id === item.ref);
      return g ? graphicPayload(g) : null;
    }
    case "sticker": {
      const s = STICKERS.find((x) => x.id === item.ref);
      return s ? stickerPayload(s) : null;
    }
    case "libgraphic":
      return libGraphicPayload(item.ref);
    case "frame":
      return framePayload(item.ref);
    case "table":
      return { kind: "table", preset: item.ref };
    case "grid":
      return { kind: "grid", layout: item.ref };
    case "chart": {
      const p = chartPreset(item.ref) ?? chartPresetsPack.get()?.packChartPreset(item.ref);
      return p ? { kind: "chart", chartType: p.chartType, preset: p.id, theme: CHART_THEMES[0].id } : null;
    }
    case "model3d": {
      const i = threeDItem(item.ref);
      return i ? { kind: "image", src: i.src, width: i.w, height: i.h, name: `${i.n} 3D` } : null;
    }
    case "sheet":
      return { kind: "sheet", preset: item.ref };
    case "form":
      return { kind: "form", preset: item.ref };
    case "svg3d":
      return svg3dPayload(item.ref);
    case "animation":
      // Animations apply to the selection / page (Elements › Animations); they are never inserted.
      return null;
  }
}

/** The entry stored for a star (same shape as Recently used). */
export function starEntry(item: ElementItem): RecentItem | null {
  const payload = itemPayload(item);
  return payload ? { key: item.key, label: item.label, payload } : null;
}
