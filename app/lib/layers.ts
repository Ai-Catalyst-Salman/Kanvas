import type { EditorElement } from "./schema";
import { aabb } from "./geometry";

/**
 * Batch 27: pure helpers behind the Layers manager. The page's element array
 * is the stack (index 0 = bottom); the panel lists it top-first.
 */

const TYPE_LABEL: Record<EditorElement["type"], string> = {
  text: "Text",
  shape: "Shape",
  image: "Image",
  svg: "Graphic",
  path: "Drawing",
  frame: "Frame",
  table: "Table",
  grid: "Grid",
  chart: "Chart",
  form: "Form",
};

/** Plain text of a small HTML snippet without touching the DOM (tags dropped, entities for &, <, >, ", ', nbsp). */
function plain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/(p|div|li|h\d)>/gi, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** The name a layer row shows: its own name, else a text snippet, else its type (shape kind for shapes). */
export function layerLabel(el: EditorElement): string {
  if (el.name?.trim()) return el.name.trim();
  if (el.type === "text") {
    const t = plain(el.html);
    return t ? (t.length > 40 ? `${t.slice(0, 40)}…` : t) : "Text";
  }
  if (el.type === "shape") {
    const kind = String(el.shape).replace(/[-_]/g, " ");
    return kind.charAt(0).toUpperCase() + kind.slice(1);
  }
  return TYPE_LABEL[el.type] ?? "Element";
}

/** Top-first display order (the reverse of the stack). */
export const layersTopFirst = <T>(elements: readonly T[]): T[] => [...elements].reverse();

/** Stack index of a top-first display index. */
export const stackIndexOf = (displayIndex: number, count: number) => count - 1 - displayIndex;

/**
 * Elements whose drawn bounds (rotation included) intersect the reference
 * element's bounds, reference included, in stack order. Touching edges do not count.
 */
export function overlappingLayers(elements: readonly EditorElement[], refId: string | null | undefined): EditorElement[] {
  const ref = refId ? elements.find((e) => e.id === refId) : undefined;
  if (!ref) return [];
  const r = aabb(ref);
  return elements.filter((e) => {
    if (e.id === ref.id) return true;
    const b = aabb(e);
    return b.minX < r.maxX && b.maxX > r.minX && b.minY < r.maxY && b.maxY > r.minY;
  });
}

/** Whether a layer can move one step forward / backward in the stack. */
export function arrangeBounds(elements: readonly EditorElement[], id: string | null | undefined): { canForward: boolean; canBackward: boolean } {
  const i = id ? elements.findIndex((e) => e.id === id) : -1;
  return { canForward: i >= 0 && i < elements.length - 1, canBackward: i > 0 };
}
