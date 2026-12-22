import { GRAPHICS, STICKERS, graphicMarkup, type Graphic, type Sticker } from "@/lib/graphics";
import { SHAPE_PRESETS, type ShapePreset } from "@/lib/shapes";
import { sanitizeSvg } from "@/lib/sanitize";
import { CHART_THEMES, chartPreset } from "@/lib/chartCatalog";
import type { ElementItem } from "@/lib/elements";
import type { FrameMaskKind } from "@/lib/schema";
import type { RecentItem } from "@/store/editor";
import type { InsertPayload } from "../../Stage";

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
    case "frame":
      return { kind: "frame", mask: item.ref as FrameMaskKind };
    case "table":
      return { kind: "table", preset: item.ref };
    case "grid":
      return { kind: "grid", layout: item.ref };
    case "chart": {
      const p = chartPreset(item.ref);
      return p ? { kind: "chart", chartType: p.chartType, preset: p.id, theme: CHART_THEMES[0].id } : null;
    }
  }
}

/** The entry stored for a star (same shape as Recently used). */
export function starEntry(item: ElementItem): RecentItem | null {
  const payload = itemPayload(item);
  return payload ? { key: item.key, label: item.label, payload } : null;
}
