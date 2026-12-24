import type { GridElement, GridRect } from "./schema";

/**
 * Multi-slot photo grids (batch 4B parity §2). Layouts are normalized
 * rectangles; the gap is applied between slots only so the outer edge stays
 * flush with the element box.
 */

export interface GridLayout {
  id: string;
  label: string;
  cells: GridRect[];
  /** Natural aspect of the tile/insert (w / h). */
  aspect: number;
}

const R = (x: number, y: number, w: number, h: number): GridRect => ({ x, y, w, h });
const t3 = 1 / 3;

export const GRID_LAYOUTS: GridLayout[] = [
  { id: "full", label: "1 cell", aspect: 16 / 9, cells: [R(0, 0, 1, 1)] },
  { id: "2-cols", label: "2 cells, side by side", aspect: 16 / 9, cells: [R(0, 0, 0.5, 1), R(0.5, 0, 0.5, 1)] },
  { id: "2-rows", label: "2 cells, stacked", aspect: 1, cells: [R(0, 0, 1, 0.5), R(0, 0.5, 1, 0.5)] },
  { id: "3-cols", label: "3 cells, columns", aspect: 16 / 9, cells: [R(0, 0, t3, 1), R(t3, 0, t3, 1), R(2 * t3, 0, t3, 1)] },
  { id: "3-rows", label: "3 cells, rows", aspect: 16 / 9, cells: [R(0, 0, 1, t3), R(0, t3, 1, t3), R(0, 2 * t3, 1, t3)] },
  { id: "big-left-2", label: "3 cells, one large left", aspect: 16 / 9, cells: [R(0, 0, 0.6, 1), R(0.6, 0, 0.4, 0.5), R(0.6, 0.5, 0.4, 0.5)] },
  { id: "big-top-2", label: "3 cells, one large top", aspect: 1, cells: [R(0, 0, 1, 0.6), R(0, 0.6, 0.5, 0.4), R(0.5, 0.6, 0.5, 0.4)] },
  { id: "2x2", label: "4 cells, 2 × 2", aspect: 1, cells: [R(0, 0, 0.5, 0.5), R(0.5, 0, 0.5, 0.5), R(0, 0.5, 0.5, 0.5), R(0.5, 0.5, 0.5, 0.5)] },
  { id: "big-left-3", label: "4 cells, one large left", aspect: 16 / 9, cells: [R(0, 0, 0.6, 1), R(0.6, 0, 0.4, t3), R(0.6, t3, 0.4, t3), R(0.6, 2 * t3, 0.4, t3)] },
  {
    id: "3x2",
    label: "6 cells, 3 × 2",
    aspect: 3 / 2,
    cells: [R(0, 0, t3, 0.5), R(t3, 0, t3, 0.5), R(2 * t3, 0, t3, 0.5), R(0, 0.5, t3, 0.5), R(t3, 0.5, t3, 0.5), R(2 * t3, 0.5, t3, 0.5)],
  },
  {
    id: "2x3",
    label: "6 cells, 2 × 3",
    aspect: 2 / 3,
    cells: [R(0, 0, 0.5, t3), R(0.5, 0, 0.5, t3), R(0, t3, 0.5, t3), R(0.5, t3, 0.5, t3), R(0, 2 * t3, 0.5, t3), R(0.5, 2 * t3, 0.5, t3)],
  },
  {
    id: "big-4",
    label: "5 cells, one large and four small",
    aspect: 16 / 9,
    cells: [R(0, 0, 0.5, 1), R(0.5, 0, 0.25, 0.5), R(0.75, 0, 0.25, 0.5), R(0.5, 0.5, 0.25, 0.5), R(0.75, 0.5, 0.25, 0.5)],
  },
];

export const gridLayout = (id: string) => GRID_LAYOUTS.find((l) => l.id === id);

const EPS = 1e-6;

export interface SlotBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

type GridGeometry = Pick<GridElement, "cells" | "gap" | "width" | "height"> & { padding?: number };

/** Batch 11: the area slots fill (the element box minus the optional outer padding). */
function inner(el: GridGeometry) {
  const p = Math.max(0, Math.min(el.padding ?? 0, el.width / 4, el.height / 4));
  return { x: p, y: p, w: Math.max(1, el.width - p * 2), h: Math.max(1, el.height - p * 2) };
}

/** Slot rectangles in element px: inner edges are inset by gap / 2, outer edges stay flush (with the padding). */
export function slotBoxes(el: GridGeometry): SlotBox[] {
  const half = el.gap / 2;
  const a = inner(el);
  return el.cells.map((c) => {
    const l = a.x + c.x * a.w + (c.x > EPS ? half : 0);
    const t = a.y + c.y * a.h + (c.y > EPS ? half : 0);
    const r = a.x + (c.x + c.w) * a.w - (c.x + c.w < 1 - EPS ? half : 0);
    const b = a.y + (c.y + c.h) * a.h - (c.y + c.h < 1 - EPS ? half : 0);
    return { x: l, y: t, width: Math.max(1, r - l), height: Math.max(1, b - t) };
  });
}

/**
 * Batch 11: an angled slot's outline in element px. Each edge moves inward by
 * gap / 2 unless it lies on the outer boundary (so diagonal seams show the
 * same gap as straight ones and the outside stays flush). Null for rect slots.
 */
export function slotPolygon(el: GridGeometry, i: number): [number, number][] | null {
  const poly = el.cells[i]?.poly;
  if (!poly || poly.length < 3) return null;
  const a = inner(el);
  const pts = poly.map(([x, y]) => [a.x + x * a.w, a.y + y * a.h] as [number, number]);
  const half = el.gap / 2;
  if (half <= 0) return pts;
  const n = pts.length;
  // Orientation (shoelace) decides which side is "inside".
  const area = pts.reduce((s, p, k) => s + p[0] * pts[(k + 1) % n][1] - pts[(k + 1) % n][0] * p[1], 0);
  const sign = area > 0 ? 1 : -1;
  const onEdge = (p: [number, number], q: [number, number]) => {
    const e = 0.5;
    return (Math.abs(p[0] - a.x) < e && Math.abs(q[0] - a.x) < e) || (Math.abs(p[0] - a.x - a.w) < e && Math.abs(q[0] - a.x - a.w) < e) ||
      (Math.abs(p[1] - a.y) < e && Math.abs(q[1] - a.y) < e) || (Math.abs(p[1] - a.y - a.h) < e && Math.abs(q[1] - a.y - a.h) < e);
  };
  // Offset every edge line, then intersect neighbours.
  const lines = pts.map((p, k) => {
    const q = pts[(k + 1) % n];
    const dx = q[0] - p[0];
    const dy = q[1] - p[1];
    const len = Math.hypot(dx, dy) || 1;
    const off = onEdge(p, q) ? 0 : half;
    const nx = (-dy / len) * sign * off;
    const ny = (dx / len) * sign * off;
    return { p: [p[0] + nx, p[1] + ny] as [number, number], d: [dx, dy] as [number, number] };
  });
  return lines.map((L1, k) => {
    const L0 = lines[(k - 1 + n) % n];
    const den = L0.d[0] * L1.d[1] - L0.d[1] * L1.d[0];
    if (Math.abs(den) < 1e-9) return L1.p;
    const t = ((L1.p[0] - L0.p[0]) * L1.d[1] - (L1.p[1] - L0.p[1]) * L1.d[0]) / den;
    return [L0.p[0] + L0.d[0] * t, L0.p[1] + L0.d[1] * t] as [number, number];
  });
}

/** Clip path of slot i (rounded rect, or the angled outline). */
export function slotClipPath(el: GridGeometry & Pick<GridElement, "cornerRadius">, i: number, box: SlotBox): string {
  const poly = slotPolygon(el, i);
  if (poly) return poly.map(([x, y], k) => `${k ? "L" : "M"}${Math.round(x * 100) / 100},${Math.round(y * 100) / 100}`).join("") + "Z";
  return roundedRectPath(box, slotRadius(el, box));
}

/** Batch 11: true when every slot is a valid normalized rect (0..1, w, h > 0, inside the box) with a valid polygon if any. */
export function validLayoutCells(cells: GridRect[]): boolean {
  const E = 1e-6;
  return cells.every(
    (c) =>
      c.x >= -E && c.y >= -E && c.w > 0 && c.h > 0 && c.x + c.w <= 1 + E && c.y + c.h <= 1 + E &&
      (!c.poly || (c.poly.length >= 3 && c.poly.every(([x, y]) => x >= c.x - E && x <= c.x + c.w + E && y >= c.y - E && y <= c.y + c.h + E))),
  );
}

/** Slot index under an element-local point (gaps return null). */
export function slotAt(el: Pick<GridElement, "cells" | "gap" | "width" | "height">, x: number, y: number): number | null {
  const boxes = slotBoxes(el);
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    if (x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height) return i;
  }
  return null;
}

/** Corner radius clamped to half the smaller side of the slot. */
export const slotRadius = (el: Pick<GridElement, "cornerRadius">, b: SlotBox) => Math.max(0, Math.min(el.cornerRadius, b.width / 2, b.height / 2));

/** Rounded-rect path for clipping. */
export function roundedRectPath(b: SlotBox, r: number): string {
  if (r <= 0) return `M${b.x},${b.y}h${b.width}v${b.height}h${-b.width}Z`;
  const { x, y, width: w, height: h } = b;
  return `M${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + h - r}A${r},${r} 0 0 1 ${x + w - r},${y + h}H${x + r}A${r},${r} 0 0 1 ${x},${y + h - r}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}Z`;
}

/** Accessible description, mirroring "Grid, N cells". */
export const gridLabel = (n: number) => `Grid, ${n} ${n === 1 ? "cell" : "cells"}`;

/** Gap names as announced ("Spacing thin" for the default). */
export function spacingName(gap: number): string {
  if (gap <= 0) return "none";
  if (gap <= 12) return "thin";
  if (gap <= 32) return "medium";
  return "wide";
}
