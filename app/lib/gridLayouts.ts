import type { GridRect } from "./schema";
import type { GridLayout } from "./grid";

/**
 * Batch 11: the expanded photo-grid library (a lazy chunk): 66 layouts in 6
 * chips. Every cell is normalized to the element box (0..1, w, h > 0,
 * x + w ≤ 1, y + h ≤ 1); angled variants add a polygon inside the cell's
 * rect (lib/grid.ts › slotPolygon insets it by the gap). Plain data.
 */

export type GridChip = "2" | "3" | "4" | "5-6" | "7-9" | "editorial";

export const GRID_CHIPS: { id: GridChip; label: string }[] = [
  { id: "2", label: "2 photos" },
  { id: "3", label: "3 photos" },
  { id: "4", label: "4 photos" },
  { id: "5-6", label: "5–6 photos" },
  { id: "7-9", label: "7–9 photos" },
  { id: "editorial", label: "Editorial" },
];

export interface PackGridLayout extends GridLayout {
  chip: GridChip;
}

const R = (x: number, y: number, w: number, h: number): GridRect => ({ x, y, w, h });
/** A cell from a polygon: its rect is the polygon's bounding box. */
function Q(...pts: [number, number][]): GridRect {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y, poly: pts };
}
/** n equal columns (or rows) over a span. */
const cols = (n: number, y = 0, h = 1, x0 = 0, w = 1) => Array.from({ length: n }, (_, i) => R(x0 + (i * w) / n, y, w / n, h));
const rows = (n: number, x = 0, w = 1, y0 = 0, h = 1) => Array.from({ length: n }, (_, i) => R(x, y0 + (i * h) / n, w, h / n));
/** Split widths (fractions summing to 1). */
const colsBy = (ws: number[], y = 0, h = 1) => {
  let x = 0;
  return ws.map((w) => {
    const c = R(x, y, w, h);
    x += w;
    return c;
  });
};
const rowsBy = (hs: number[], x = 0, w = 1) => {
  let y = 0;
  return hs.map((h) => {
    const c = R(x, y, w, h);
    y += h;
    return c;
  });
};
/** Slanted columns: n parallelograms with a shared skew (fraction of the width). */
function slanted(n: number, skew = 0.08): GridRect[] {
  return Array.from({ length: n }, (_, i) => {
    const a = i / n;
    const b = (i + 1) / n;
    const top0 = i === 0 ? 0 : a + skew / 2;
    const top1 = i === n - 1 ? 1 : b + skew / 2;
    const bot0 = i === 0 ? 0 : a - skew / 2;
    const bot1 = i === n - 1 ? 1 : b - skew / 2;
    return Q([top0, 0], [top1, 0], [bot1, 1], [bot0, 1]);
  });
}

const L = (chip: GridChip, id: string, label: string, aspect: number, cells: GridRect[]): PackGridLayout => ({ id: `b11-${id}`, label, aspect, cells, chip });
const t3 = 1 / 3;

export const PACK_GRID_LAYOUTS: PackGridLayout[] = [
  // 2 photos (10)
  L("2", "2-halves", "2 halves", 16 / 9, cols(2)),
  L("2", "2-stack", "2 stacked", 3 / 4, rows(2)),
  L("2", "2-60-40", "2, 60 / 40", 16 / 9, colsBy([0.6, 0.4])),
  L("2", "2-40-60", "2, 40 / 60", 16 / 9, colsBy([0.4, 0.6])),
  L("2", "2-70-30", "2, 70 / 30", 16 / 9, colsBy([0.7, 0.3])),
  L("2", "2-rows-60", "2 rows, 60 / 40", 1, rowsBy([0.6, 0.4])),
  L("2", "2-rows-70", "2 rows, 70 / 30", 4 / 5, rowsBy([0.7, 0.3])),
  L("2", "2-angled", "2, angled split", 16 / 9, slanted(2, 0.2)),
  L("2", "2-diagonal", "2, diagonal", 1, [Q([0, 0], [1, 0], [0, 1]), Q([1, 0], [1, 1], [0, 1])]),
  L("2", "2-portrait", "2 portraits", 4 / 3, cols(2)),
  // 3 photos (12)
  L("3", "3-cols", "3 columns", 16 / 9, cols(3)),
  L("3", "3-rows", "3 rows", 3 / 4, rows(3)),
  L("3", "3-big-left", "3, large left", 16 / 9, [R(0, 0, 0.6, 1), ...rows(2, 0.6, 0.4)]),
  L("3", "3-big-right", "3, large right", 16 / 9, [...rows(2, 0, 0.4), R(0.4, 0, 0.6, 1)]),
  L("3", "3-big-top", "3, large top", 1, [R(0, 0, 1, 0.6), ...cols(2, 0.6, 0.4)]),
  L("3", "3-big-bottom", "3, large bottom", 1, [...cols(2, 0, 0.4), R(0, 0.4, 1, 0.6)]),
  L("3", "3-50-25-25", "3, half and quarters", 16 / 9, colsBy([0.5, 0.25, 0.25])),
  L("3", "3-wide-center", "3, wide centre", 16 / 9, colsBy([0.25, 0.5, 0.25])),
  L("3", "3-stair", "3, staircase", 1, [R(0, 0, 0.5, 0.5), R(0.5, 0, 0.5, 1), R(0, 0.5, 0.5, 0.5)]),
  L("3", "3-slanted", "3, slanted", 16 / 9, slanted(3)),
  L("3", "3-diagonal", "3, diagonal bands", 1, [Q([0, 0], [0.6, 0], [0, 0.6]), Q([0.6, 0], [1, 0], [1, 0.4], [0.4, 1], [0, 1], [0, 0.6]), Q([1, 0.4], [1, 1], [0.4, 1])]),
  L("3", "3-tall-trio", "3 tall panels", 4 / 3, cols(3)),
  // 4 photos (14)
  L("4", "4-grid", "4, 2 × 2", 1, [...cols(2, 0, 0.5), ...cols(2, 0.5, 0.5)]),
  L("4", "4-cols", "4 columns", 2, cols(4)),
  L("4", "4-rows", "4 rows", 3 / 4, rows(4)),
  L("4", "4-big-left", "4, large left", 16 / 9, [R(0, 0, 0.6, 1), ...rows(3, 0.6, 0.4)]),
  L("4", "4-big-right", "4, large right", 16 / 9, [...rows(3, 0, 0.4), R(0.4, 0, 0.6, 1)]),
  L("4", "4-big-top", "4, large top", 1, [R(0, 0, 1, 0.6), ...cols(3, 0.6, 0.4)]),
  L("4", "4-big-bottom", "4, large bottom", 1, [...cols(3, 0, 0.4), R(0, 0.4, 1, 0.6)]),
  L("4", "4-t", "4, T layout", 1, [R(0, 0, 1, 0.5), ...cols(3, 0.5, 0.5)].slice(0, 4)),
  L("4", "4-tall-square", "4, 2 tall + 2 square", 16 / 9, [R(0, 0, 0.25, 1), R(0.25, 0, 0.25, 1), R(0.5, 0, 0.5, 0.5), R(0.5, 0.5, 0.5, 0.5)]),
  L("4", "4-pinwheel", "4, pinwheel", 1, [R(0, 0, 0.65, 0.35), R(0.65, 0, 0.35, 0.65), R(0.35, 0.65, 0.65, 0.35), R(0, 0.35, 0.35, 0.65)]),
  L("4", "4-checker", "4, uneven checker", 1, [R(0, 0, 0.6, 0.4), R(0.6, 0, 0.4, 0.4), R(0, 0.4, 0.4, 0.6), R(0.4, 0.4, 0.6, 0.6)]),
  L("4", "4-stagger", "4, staggered", 16 / 9, [R(0, 0, 0.5, 0.6), R(0.5, 0, 0.5, 0.4), R(0, 0.6, 0.5, 0.4), R(0.5, 0.4, 0.5, 0.6)]),
  L("4", "4-x", "4, X split", 1, [Q([0, 0], [1, 0], [0.5, 0.5]), Q([1, 0], [1, 1], [0.5, 0.5]), Q([1, 1], [0, 1], [0.5, 0.5]), Q([0, 1], [0, 0], [0.5, 0.5])]),
  L("4", "4-slanted", "4, slanted", 2, slanted(4)),
  // 5–6 photos (14)
  L("5-6", "5-cols", "5 columns", 2, cols(5)),
  L("5-6", "5-big-left", "5, large left + 2 × 2", 16 / 9, [R(0, 0, 0.5, 1), R(0.5, 0, 0.25, 0.5), R(0.75, 0, 0.25, 0.5), R(0.5, 0.5, 0.25, 0.5), R(0.75, 0.5, 0.25, 0.5)]),
  L("5-6", "5-big-top", "5, large top + 4", 1, [R(0, 0, 1, 0.55), ...cols(4, 0.55, 0.45)]),
  L("5-6", "5-2-3", "5, 2 over 3", 16 / 9, [...cols(2, 0, 0.5), ...cols(3, 0.5, 0.5)]),
  L("5-6", "5-3-2", "5, 3 over 2", 16 / 9, [...cols(3, 0, 0.5), ...cols(2, 0.5, 0.5)]),
  L("5-6", "5-center", "5, centre + 4", 1, [R(0, 0, 0.3, 0.5), R(0, 0.5, 0.3, 0.5), R(0.3, 0, 0.4, 1), R(0.7, 0, 0.3, 0.5), R(0.7, 0.5, 0.3, 0.5)]),
  L("5-6", "5-slanted", "5, slanted", 2, slanted(5, 0.06)),
  L("5-6", "6-3x2", "6, 3 × 2", 16 / 9, [...cols(3, 0, 0.5), ...cols(3, 0.5, 0.5)]),
  L("5-6", "6-2x3", "6, 2 × 3", 3 / 4, [...cols(2, 0, t3), ...cols(2, t3, t3), ...cols(2, 2 * t3, t3)]),
  L("5-6", "6-big-left", "6, large left + 5", 16 / 9, [R(0, 0, 0.5, 1), ...rows(2, 0.5, 0.25), R(0.75, 0, 0.25, t3), R(0.75, t3, 0.25, t3), R(0.75, 2 * t3, 0.25, t3)]),
  L("5-6", "6-big-top", "6, large top + 5", 1, [R(0, 0, 1, 0.55), ...cols(5, 0.55, 0.45)]),
  L("5-6", "6-mosaic", "6, mosaic", 1, [R(0, 0, 0.5, 0.5), R(0.5, 0, 0.5, 0.25), R(0.5, 0.25, 0.5, 0.25), R(0, 0.5, 0.25, 0.5), R(0.25, 0.5, 0.25, 0.5), R(0.5, 0.5, 0.5, 0.5)]),
  L("5-6", "6-strip", "6, hero + strip", 16 / 9, [R(0, 0, 1, 0.7), ...cols(5, 0.7, 0.3)]),
  L("5-6", "6-rows", "6 rows", 1 / 2, rows(6)),
  // 7–9 photos (8)
  L("7-9", "9-3x3", "9, 3 × 3", 1, [0, 1, 2].flatMap((r) => cols(3, r * t3, t3))),
  L("7-9", "7-4-3", "7, 4 over 3", 16 / 9, [...cols(4, 0, 0.5), ...cols(3, 0.5, 0.5)]),
  L("7-9", "7-3-4", "7, 3 over 4", 16 / 9, [...cols(3, 0, 0.5), ...cols(4, 0.5, 0.5)]),
  L("7-9", "7-big-left", "7, large left + 2 × 3", 16 / 9, [R(0, 0, 0.4, 1), ...[0, 1, 2].flatMap((r) => cols(2, r * t3, t3, 0.4, 0.6))]),
  L("7-9", "8-4x2", "8, 4 × 2", 2, [...cols(4, 0, 0.5), ...cols(4, 0.5, 0.5)]),
  L("7-9", "8-mosaic", "8, mosaic", 1, [R(0, 0, 0.5, 0.5), ...cols(2, 0, 0.25, 0.5, 0.5), ...cols(2, 0.25, 0.25, 0.5, 0.5), ...cols(2, 0.5, 0.5, 0, 0.5), R(0.5, 0.5, 0.5, 0.5)]),
  L("7-9", "9-big-top", "9, large top + 2 × 4", 3 / 4, [R(0, 0, 1, 0.4), ...cols(4, 0.4, 0.3), ...cols(4, 0.7, 0.3)]),
  L("7-9", "7-columns", "7 columns", 3, cols(7)),
  // Editorial (8)
  L("editorial", "magazine", "Magazine spread", 16 / 9, [R(0, 0, 0.62, 1), R(0.62, 0, 0.38, 0.62), R(0.62, 0.62, 0.38, 0.38)]),
  L("editorial", "film-strip", "Film strip", 3, cols(4)),
  L("editorial", "golden", "Golden ratio", 1.618, [R(0, 0, 0.618, 1), R(0.618, 0, 0.382, 0.618), R(0.764, 0.618, 0.236, 0.382), R(0.618, 0.618 + 0.236, 0.146, 0.146), R(0.618, 0.618, 0.146, 0.236)]),
  L("editorial", "hero-thumbs", "Hero + 4 thumbnails", 16 / 9, [R(0, 0, 0.75, 1), ...rows(4, 0.75, 0.25)]),
  L("editorial", "split-angled", "Angled split screen", 16 / 9, [Q([0, 0], [0.62, 0], [0.42, 1], [0, 1]), Q([0.62, 0], [1, 0], [1, 1], [0.42, 1])]),
  L("editorial", "asym-3", "Asymmetric trio", 4 / 3, [R(0, 0, 0.45, 0.65), R(0.45, 0, 0.55, 0.4), R(0, 0.65, 1, 0.35)]),
  L("editorial", "column-story", "Column story", 3 / 4, [R(0, 0, 1, 0.45), R(0, 0.45, 0.5, 0.55), R(0.5, 0.45, 0.5, 0.55)]),
  L("editorial", "lookbook", "Lookbook", 16 / 9, [R(0, 0, 0.3, 1), R(0.3, 0, 0.4, 0.5), R(0.3, 0.5, 0.4, 0.5), R(0.7, 0, 0.3, 1)]),
];

export const packGridLayout = (id: string) => PACK_GRID_LAYOUTS.find((l) => l.id === id);
