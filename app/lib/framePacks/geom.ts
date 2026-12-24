import type { FrameChrome } from "../schema";

/**
 * Batch 11: geometry helpers for the frame / mockup packs. Every path lives
 * in a 0..100 box (scaled to the element by lib/frames.ts › scalePath),
 * uses only M / L / A / Z, closes every sub-path, and winds outer contours
 * clockwise and holes counter-clockwise, so the default non-zero clip rule
 * unions overlapping strokes and keeps letter counters open.
 */

export type Pt = [number, number];

export interface FrameShape {
  /** Unique across packs, `<chip>-<name>`. */
  id: string;
  label: string;
  /** Elements › Frames chip. */
  chip: FrameChip;
  tags: string;
  width: number;
  height: number;
  /** Photo clip (0..100 box). */
  path: string;
  /** Mockups: chrome around the hole. */
  chrome?: FrameChrome;
}

export type FrameChip = "basic" | "badges" | "organic" | "ornate" | "film" | "letters" | "numbers" | "mockups";

export const FRAME_CHIPS: { id: FrameChip; label: string }[] = [
  { id: "basic", label: "Basic & Geometric" },
  { id: "badges", label: "Stars & Badges" },
  { id: "organic", label: "Organic & Nature" },
  { id: "ornate", label: "Arch, Ornate & Editorial" },
  { id: "film", label: "Film, Polaroid & Scrapbook" },
  { id: "letters", label: "Letters A–Z" },
  { id: "numbers", label: "Numbers 0–9" },
  { id: "mockups", label: "Mockups" },
];

const f = (n: number) => Math.round(Math.max(0, Math.min(100, n)) * 100) / 100;
const area = (pts: Pt[]) => pts.reduce((a, [x, y], i) => {
  const [x2, y2] = pts[(i + 1) % pts.length];
  return a + (x * y2 - x2 * y);
}, 0);

/** Closed polygon, wound clockwise on screen (`hole` = counter-clockwise). */
export function P(pts: Pt[], hole = false): string {
  const cw = area(pts) >= 0;
  const list = cw !== hole ? pts : [...pts].reverse();
  return `M${list.map(([x, y]) => `${f(x)},${f(y)}`).join("L")}Z`;
}

export const rect = (x: number, y: number, w: number, h: number) => P([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);

/** A straight stroke of thickness t from (x1, y1) to (x2, y2) (square ends). */
export function bar(x1: number, y1: number, x2: number, y2: number, t = 18): string {
  const len = Math.hypot(x2 - x1, y2 - y1) || 1;
  const nx = (-(y2 - y1) / len) * (t / 2);
  const ny = ((x2 - x1) / len) * (t / 2);
  return P([[x1 + nx, y1 + ny], [x2 + nx, y2 + ny], [x2 - nx, y2 - ny], [x1 - nx, y1 - ny]]);
}

const rad = (deg: number) => (deg * Math.PI) / 180;

/** Points on an ellipse arc from a0 to a1 degrees (0 = right, 90 = down). */
export function arcPts(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, steps = 24): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = rad(a0 + ((a1 - a0) * i) / steps);
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry]);
  }
  return out;
}

/** A band of a ring between radii ri..ro, from a0 to a1 degrees. */
export function arcBand(cx: number, cy: number, ro: number, ri: number, a0: number, a1: number, steps = 28): string {
  return P([...arcPts(cx, cy, ro, ro, a0, a1, steps), ...arcPts(cx, cy, ri, ri, a1, a0, steps)]);
}

/** Full ring (outer clockwise + counter-clockwise hole). rx / ry allow ovals. */
export function ring(cx: number, cy: number, rx: number, ry: number, t = 18): string {
  return `${P(arcPts(cx, cy, rx, ry, 0, 360, 48).slice(0, -1))}${P(arcPts(cx, cy, rx - t, ry - t, 0, 360, 48).slice(0, -1), true)}`;
}

export const ellipseP = (cx: number, cy: number, rx: number, ry: number, steps = 64) => P(arcPts(cx, cy, rx, ry, 0, 360, steps).slice(0, -1));

/** Regular polygon / star in the box (inner < 1 → star). */
export function starP(n: number, inner = 1, rot = -90, cx = 50, cy = 50, r = 50, ry = r): string {
  const pts: Pt[] = [];
  const k = inner >= 1 ? n : n * 2;
  for (let i = 0; i < k; i++) {
    const a = rad(rot + (i * 360) / k);
    const s = inner >= 1 || i % 2 === 0 ? 1 : inner;
    pts.push([cx + Math.cos(a) * r * s, cy + Math.sin(a) * ry * s]);
  }
  return P(pts);
}

/** Wavy / scalloped outline: radius r ± depth with n lobes. */
export function wavy(n: number, depth: number, cx = 50, cy = 50, r = 50, sharp = false, rot = 0): string {
  const pts: Pt[] = [];
  const steps = n * 10;
  for (let i = 0; i < steps; i++) {
    const a = rad(rot) + (i / steps) * Math.PI * 2;
    const w = sharp ? Math.abs(Math.cos((a - rad(rot)) * (n / 2))) : (Math.cos((a - rad(rot)) * n) + 1) / 2;
    const rr = r - depth + depth * w;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return P(pts);
}

/** Smooth blob from a few harmonics (deterministic by seed). */
export function blob(seed: number, amp = 0.12, cx = 50, cy = 50, r = 46): string {
  const pts: Pt[] = [];
  const h = [1 + (seed % 3), 2 + (seed % 2), 3 + ((seed * 7) % 3)];
  const ph = [seed * 1.3, seed * 2.1, seed * 0.7];
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    const k = 1 + amp * (Math.sin(a * h[0] + ph[0]) * 0.6 + Math.sin(a * h[1] + ph[1]) * 0.3 + Math.sin(a * h[2] + ph[2]) * 0.1);
    pts.push([cx + Math.cos(a) * r * k, cy + Math.sin(a) * r * k]);
  }
  return P(pts);
}

/** Rounded rectangle as a polygon (no arc flags to get wrong). */
export function rrectP(x: number, y: number, w: number, h: number, r: number, steps = 8): string {
  r = Math.min(r, w / 2, h / 2);
  return P([
    ...arcPts(x + w - r, y + r, r, r, -90, 0, steps),
    ...arcPts(x + w - r, y + h - r, r, r, 0, 90, steps),
    ...arcPts(x + r, y + h - r, r, r, 90, 180, steps),
    ...arcPts(x + r, y + r, r, r, 180, 270, steps),
  ]);
}

/** Jagged (torn / perforated) rectangle edge: `teeth` per side. */
export function jagged(teeth: number, depth: number, round = false, inset = 0): string {
  const pts: Pt[] = [];
  const side = (ax: number, ay: number, bx: number, by: number, ox: number, oy: number) => {
    for (let i = 0; i < teeth; i++) {
      const t0 = i / teeth;
      const tm = (i + 0.5) / teeth;
      pts.push([ax + (bx - ax) * t0, ay + (by - ay) * t0]);
      const d = round ? depth : depth * (0.5 + 0.5 * Math.sin(i * 2.7));
      pts.push([ax + (bx - ax) * tm + ox * d, ay + (by - ay) * tm + oy * d]);
    }
  };
  const a = inset;
  const b = 100 - inset;
  side(a, a, b, a, 0, 1);
  side(b, a, b, b, -1, 0);
  side(b, b, a, b, 0, -1);
  side(a, b, a, a, 1, 0);
  return P(pts);
}

export const shape = (chip: FrameChip, id: string, label: string, tags: string, path: string, width = 360, height = 360, chrome?: FrameChrome): FrameShape => ({
  id: `${chip}-${id}`,
  label,
  chip,
  tags,
  width,
  height,
  path,
  ...(chrome ? { chrome } : {}),
});
