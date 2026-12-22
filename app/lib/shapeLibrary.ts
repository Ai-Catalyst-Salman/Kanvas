/**
 * Batch 6S: Easel's procedural shape library. Every shape is computed from
 * the element box (w × h, inset by half the stroke so borders stay inside
 * the selection), so it is crisp at any size, costs no network, and the
 * same path feeds the canvas, the drawer thumbnails and every export.
 *
 * A shape is either a polygon (normalized vertices; "Corner rounding"
 * rounds every vertex) or a path builder (curves, arcs, holes). Optional
 * `detail` strokes (a cylinder's rim, a summing junction's cross) are drawn
 * on top with the border colour. `tb` is the inner box where typed text sits.
 */

export type Pt = readonly [number, number];
type TextBox = readonly [number, number, number, number];

/** Inner box helpers: normalized (0..1) → px inside the inset box. */
export interface Box {
  X: (u: number) => number;
  Y: (v: number) => number;
  /** Inner width / height (px). */
  W: number;
  H: number;
  /** "x y" for a normalized point. */
  p: (u: number, v: number) => string;
}

export interface LibraryShape {
  poly?: readonly Pt[];
  path?: (b: Box) => string;
  detail?: (b: Box) => string;
  evenodd?: boolean;
  tb?: TextBox;
}

export interface LibraryGeometry {
  d: string;
  evenodd: boolean;
  detail?: string;
  /** Polygons honour corner rounding; curved paths do not. */
  roundable: boolean;
}

export const r2 = (n: number) => Math.round(n * 100) / 100;

export function makeBox(w: number, h: number, inset: number): Box {
  const W = Math.max(0, w - inset * 2);
  const H = Math.max(0, h - inset * 2);
  const X = (u: number) => r2(inset + u * W);
  const Y = (v: number) => r2(inset + v * H);
  return { X, Y, W, H, p: (u, v) => `${X(u)} ${Y(v)}` };
}

export function polyD(pts: readonly (readonly [number, number])[]): string {
  return pts.map(([x, y], i) => `${i ? "L" : "M"}${r2(x)} ${r2(y)}`).join(" ") + " Z";
}

/**
 * Polygon with every vertex rounded by a quadratic corner. `pct` 0–100:
 * the radius is that share of half the shorter adjacent edge, so 100 %
 * makes neighbouring corners meet mid-edge (fully soft).
 */
export function roundedPolyD(pts: readonly (readonly [number, number])[], pct: number): string {
  const k = Math.min(100, Math.max(0, pct)) / 100;
  if (k <= 0 || pts.length < 3) return polyD(pts);
  const n = pts.length;
  const parts: string[] = [];
  for (let i = 0; i < n; i++) {
    const [bx, by] = pts[i];
    const [ax, ay] = pts[(i - 1 + n) % n];
    const [cx, cy] = pts[(i + 1) % n];
    const la = Math.hypot(ax - bx, ay - by) || 1;
    const lc = Math.hypot(cx - bx, cy - by) || 1;
    const r = (k * Math.min(la, lc)) / 2;
    const p1 = [bx + ((ax - bx) / la) * r, by + ((ay - by) / la) * r];
    const p2 = [bx + ((cx - bx) / lc) * r, by + ((cy - by) / lc) * r];
    parts.push(`${i ? "L" : "M"}${r2(p1[0])} ${r2(p1[1])} Q${r2(bx)} ${r2(by)} ${r2(p2[0])} ${r2(p2[1])}`);
  }
  return parts.join(" ") + " Z";
}

/** Closed ellipse as two arcs (normalized centre / radii). */
function ellipseD(b: Box, cu: number, cv: number, ru: number, rv: number, reverse = false): string {
  const rx = r2(ru * b.W);
  const ry = r2(rv * b.H);
  const s = reverse ? 1 : 0;
  return `M${b.p(cu - ru, cv)} A${rx} ${ry} 0 1 ${s} ${b.p(cu + ru, cv)} A${rx} ${ry} 0 1 ${s} ${b.p(cu - ru, cv)} Z`;
}

/** Smooth closed curve through radial points (Catmull-Rom as cubic Béziers). */
function blobD(b: Box, radii: readonly number[], rot = 0): string {
  const n = radii.length;
  const P = radii.map((r, i) => {
    const a = rot - Math.PI / 2 + (i * 2 * Math.PI) / n;
    return [0.5 + 0.5 * r * Math.cos(a), 0.5 + 0.5 * r * Math.sin(a)] as const;
  });
  const at = (i: number) => P[(i + n) % n];
  let d = `M${b.p(P[0][0], P[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = at(i - 1);
    const p1 = at(i);
    const p2 = at(i + 1);
    const p3 = at(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${b.p(c1[0], c1[1])} ${b.p(c2[0], c2[1])} ${b.p(p2[0], p2[1])}`;
  }
  return d + " Z";
}

/** Scalloped circle: `n` outward bumps (seals, rosettes). */
function scallopD(b: Box, n: number, base: number, cu = 0.5, cv = 0.5, scale = 1): string {
  const pt = (a: number, r: number) => [cu + r * scale * Math.cos(a), cv + r * scale * Math.sin(a)] as const;
  const step = (2 * Math.PI) / n;
  // A quadratic's peak is ¼·P0 + ½·C + ¼·P1: place C so the bumps touch radius 0.5.
  const rc = 1 - base * Math.cos(step / 2);
  let d = "";
  for (let i = 0; i < n; i++) {
    const a0 = -Math.PI / 2 + i * step;
    const s = pt(a0, base);
    const c = pt(a0 + step / 2, rc);
    const e = pt(a0 + step, base);
    d += i === 0 ? `M${b.p(s[0], s[1])}` : "";
    d += ` Q${b.p(c[0], c[1])} ${b.p(e[0], e[1])}`;
  }
  return d + " Z";
}

/** Ellipse sampled as points with a tail spliced in (round speech bubble). */
function ellipseWithTail(b: Box, tip: Pt, from: number, to: number): string {
  const pts: [number, number][] = [];
  const N = 96;
  let spliced = false;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2; // 0 = right, clockwise on screen
    const deg = (a * 180) / Math.PI;
    if (deg > from && deg < to) {
      if (!spliced) {
        pts.push([b.X(tip[0]), b.Y(tip[1])]);
        spliced = true;
      }
      continue;
    }
    pts.push([b.X(0.5 + 0.5 * Math.cos(a)), b.Y(0.42 + 0.42 * Math.sin(a))]);
  }
  return polyD(pts);
}

/** Irregular burst (shout bubble): alternating radii in a fixed rhythm. */
function burstPts(n: number, rhythm: readonly number[]): Pt[] {
  return Array.from({ length: n * 2 }, (_, i) => {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const r = i % 2 === 0 ? rhythm[(i / 2) % rhythm.length] : 0.62 * rhythm[((i - 1) / 2 + 1) % rhythm.length];
    return [0.5 + 0.5 * r * Math.cos(a), 0.5 + 0.5 * r * Math.sin(a)] as const;
  });
}

const mirrorX = (pts: readonly Pt[]): Pt[] => pts.map(([u, v]) => [1 - u, v] as const);
const swapXY = (pts: readonly Pt[]): Pt[] => pts.map(([u, v]) => [v, u] as const);
const mirrorY = (pts: readonly Pt[]): Pt[] => pts.map(([u, v]) => [u, 1 - v] as const);

const ARROW_R: Pt[] = [[0, 0.3], [0.6, 0.3], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.7], [0, 0.7]];
const ARROW_H2: Pt[] = [[0, 0.5], [0.25, 0], [0.25, 0.3], [0.75, 0.3], [0.75, 0], [1, 0.5], [0.75, 1], [0.75, 0.7], [0.25, 0.7], [0.25, 1]];

export const LIBRARY: Record<string, LibraryShape> = {
  // ---- Basic geometric
  "triangle-inverted": { poly: [[0, 0], [1, 0], [0.5, 1]], tb: [0.22, 0.08, 0.78, 0.55] },
  "triangle-right": { poly: [[0, 0], [1, 1], [0, 1]], tb: [0.06, 0.5, 0.5, 0.94] },
  parallelogram: { poly: [[0.25, 0], [1, 0], [0.75, 1], [0, 1]], tb: [0.22, 0.08, 0.78, 0.92] },
  trapezoid: { poly: [[0.2, 0], [0.8, 0], [1, 1], [0, 1]], tb: [0.18, 0.08, 0.82, 0.92] },
  semicircle: { path: (b) => `M${b.p(0, 1)} A${r2(b.W / 2)} ${r2(b.H)} 0 0 1 ${b.p(1, 1)} Z`, tb: [0.2, 0.35, 0.8, 0.95] },
  "quarter-circle": { path: (b) => `M${b.p(0, 1)} L${b.p(0, 0)} A${r2(b.W)} ${r2(b.H)} 0 0 1 ${b.p(1, 1)} Z`, tb: [0.06, 0.4, 0.62, 0.94] },
  arch: {
    path: (b) => `M${b.p(0, 1)} A${r2(b.W / 2)} ${r2(b.H)} 0 0 1 ${b.p(1, 1)} L${b.p(0.72, 1)} A${r2(b.W * 0.22)} ${r2(b.H * 0.44)} 0 0 0 ${b.p(0.28, 1)} Z`,
    tb: [0.3, 0.12, 0.7, 0.5],
  },
  ring: { path: (b) => `${ellipseD(b, 0.5, 0.5, 0.5, 0.5)} ${ellipseD(b, 0.5, 0.5, 0.28, 0.28, true)}`, evenodd: true, tb: [0.3, 0.3, 0.7, 0.7] },
  plus: {
    poly: [[0.33, 0], [0.67, 0], [0.67, 0.33], [1, 0.33], [1, 0.67], [0.67, 0.67], [0.67, 1], [0.33, 1], [0.33, 0.67], [0, 0.67], [0, 0.33], [0.33, 0.33]],
    tb: [0.33, 0.33, 0.67, 0.67],
  },

  // ---- Polygons
  shield: {
    path: (b) => `M${b.p(0, 0)} L${b.p(1, 0)} L${b.p(1, 0.45)} C${b.p(1, 0.75)} ${b.p(0.75, 0.92)} ${b.p(0.5, 1)} C${b.p(0.25, 0.92)} ${b.p(0, 0.75)} ${b.p(0, 0.45)} Z`,
    tb: [0.12, 0.08, 0.88, 0.7],
  },
  chevron: { poly: [[0, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0, 1], [0.25, 0.5]], tb: [0.3, 0.12, 0.72, 0.88] },
  house: { poly: [[0.5, 0], [1, 0.45], [1, 1], [0, 1], [0, 0.45]], tb: [0.1, 0.48, 0.9, 0.94] },

  // ---- Stars & bursts
  seal: { path: (b) => scallopD(b, 16, 0.43), tb: [0.2, 0.2, 0.8, 0.8] },
  sparkle: {
    path: (b) => `M${b.p(0.5, 0)} Q${b.p(0.56, 0.44)} ${b.p(1, 0.5)} Q${b.p(0.56, 0.56)} ${b.p(0.5, 1)} Q${b.p(0.44, 0.56)} ${b.p(0, 0.5)} Q${b.p(0.44, 0.44)} ${b.p(0.5, 0)} Z`,
    tb: [0.4, 0.4, 0.6, 0.6],
  },

  // ---- Arrows & pointers
  "arrow-right": { poly: ARROW_R, tb: [0.04, 0.3, 0.7, 0.7] },
  "arrow-left": { poly: mirrorX(ARROW_R), tb: [0.3, 0.3, 0.96, 0.7] },
  "arrow-up": { poly: mirrorY(swapXY(ARROW_R)), tb: [0.3, 0.3, 0.7, 0.96] },
  "arrow-down": { poly: swapXY(ARROW_R), tb: [0.3, 0.04, 0.7, 0.7] },
  "arrow-double-h": { poly: ARROW_H2, tb: [0.2, 0.3, 0.8, 0.7] },
  "arrow-double-v": { poly: swapXY(ARROW_H2), tb: [0.3, 0.2, 0.7, 0.8] },
  "block-chevron": { poly: [[0, 0], [0.5, 0], [1, 0.5], [0.5, 1], [0, 1], [0.5, 0.5]], tb: [0.45, 0.3, 0.8, 0.7] },
  "arrow-notched": { poly: [[0, 0.3], [0.6, 0.3], [0.6, 0], [1, 0.5], [0.6, 1], [0.6, 0.7], [0, 0.7], [0.12, 0.5]], tb: [0.14, 0.3, 0.7, 0.7] },
  "arrow-bent": { poly: [[0, 1], [0, 0.3], [0.65, 0.3], [0.65, 0], [1, 0.42], [0.65, 0.84], [0.65, 0.55], [0.25, 0.55], [0.25, 1]], tb: [0.04, 0.3, 0.65, 0.55] },
  "arrow-uturn": {
    path: (b) =>
      `M${b.p(0, 1)} L${b.p(0, 0.42)} A${r2(b.W * 0.35)} ${r2(b.H * 0.42)} 0 0 1 ${b.p(0.7, 0.42)} L${b.p(0.7, 0.62)} L${b.p(0.84, 0.62)} L${b.p(0.59, 1)} L${b.p(0.34, 0.62)} L${b.p(0.48, 0.62)} L${b.p(0.48, 0.42)} A${r2(b.W * 0.13)} ${r2(b.H * 0.2)} 0 0 0 ${b.p(0.22, 0.42)} L${b.p(0.22, 1)} Z`,
    tb: [0.05, 0.05, 0.65, 0.3],
  },
  "tag-pointer": { poly: [[0, 0], [0.75, 0], [1, 0.5], [0.75, 1], [0, 1]], tb: [0.06, 0.1, 0.78, 0.9] },
  "arrow-ribbon": {
    path: (b) =>
      `M${b.p(0, 1)} A${r2(b.W * 0.7)} ${r2(b.H * 0.9)} 0 0 1 ${b.p(0.62, 0.22)} L${b.p(0.6, 0)} L${b.p(1, 0.3)} L${b.p(0.66, 0.62)} L${b.p(0.64, 0.44)} A${r2(b.W * 0.5)} ${r2(b.H * 0.7)} 0 0 0 ${b.p(0.24, 1)} Z`,
    tb: [0.25, 0.45, 0.6, 0.75],
  },

  // ---- Flowchart
  "fc-data": { poly: [[0.2, 0], [1, 0], [0.8, 1], [0, 1]], tb: [0.2, 0.1, 0.8, 0.9] },
  "fc-document": {
    path: (b) => `M${b.p(0, 0)} L${b.p(1, 0)} L${b.p(1, 0.82)} Q${b.p(0.75, 0.64)} ${b.p(0.5, 0.82)} T${b.p(0, 0.82)} Z`,
    tb: [0.06, 0.06, 0.94, 0.72],
  },
  "fc-multi-document": {
    path: (b) =>
      `M${b.p(0.12, 0)} L${b.p(1, 0)} L${b.p(1, 0.68)} L${b.p(0.94, 0.68)} L${b.p(0.94, 0.06)} L${b.p(0.12, 0.06)} Z ` +
      `M${b.p(0.06, 0.08)} L${b.p(0.94, 0.08)} L${b.p(0.94, 0.76)} L${b.p(0.88, 0.76)} L${b.p(0.88, 0.14)} L${b.p(0.06, 0.14)} Z ` +
      `M${b.p(0, 0.16)} L${b.p(0.88, 0.16)} L${b.p(0.88, 0.86)} Q${b.p(0.66, 0.72)} ${b.p(0.44, 0.86)} T${b.p(0, 0.86)} Z`,
    tb: [0.05, 0.2, 0.83, 0.78],
  },
  "fc-predefined": {
    poly: [[0, 0], [1, 0], [1, 1], [0, 1]],
    detail: (b) => `M${b.p(0.12, 0)} L${b.p(0.12, 1)} M${b.p(0.88, 0)} L${b.p(0.88, 1)}`,
    tb: [0.14, 0.06, 0.86, 0.94],
  },
  "fc-database": {
    path: (b) => `M${b.p(0, 0.12)} A${r2(b.W / 2)} ${r2(b.H * 0.12)} 0 0 1 ${b.p(1, 0.12)} L${b.p(1, 0.88)} A${r2(b.W / 2)} ${r2(b.H * 0.12)} 0 0 1 ${b.p(0, 0.88)} Z`,
    detail: (b) => `M${b.p(0, 0.12)} A${r2(b.W / 2)} ${r2(b.H * 0.12)} 0 0 0 ${b.p(1, 0.12)}`,
    tb: [0.06, 0.3, 0.94, 0.9],
  },
  "fc-delay": { path: (b) => `M${b.p(0, 0)} L${b.p(0.6, 0)} A${r2(b.W * 0.4)} ${r2(b.H / 2)} 0 0 1 ${b.p(0.6, 1)} L${b.p(0, 1)} Z`, tb: [0.06, 0.1, 0.84, 0.9] },
  "fc-manual-input": { poly: [[0, 0.25], [1, 0], [1, 1], [0, 1]], tb: [0.06, 0.32, 0.94, 0.94] },
  "fc-preparation": { poly: [[0.2, 0], [0.8, 0], [1, 0.5], [0.8, 1], [0.2, 1], [0, 0.5]], tb: [0.18, 0.08, 0.82, 0.92] },
  "fc-merge": { poly: [[0, 0], [1, 0], [0.5, 1]], tb: [0.22, 0.06, 0.78, 0.5] },
  "fc-summing": {
    path: (b) => ellipseD(b, 0.5, 0.5, 0.5, 0.5),
    detail: (b) => `M${b.p(0.146, 0.146)} L${b.p(0.854, 0.854)} M${b.p(0.854, 0.146)} L${b.p(0.146, 0.854)}`,
    tb: [0.25, 0.25, 0.75, 0.75],
  },

  // ---- Speech bubbles & callouts
  "bubble-round": { path: (b) => ellipseWithTail(b, [0.14, 1], 112, 128), tb: [0.15, 0.1, 0.85, 0.74] },
  "thought-cloud": {
    path: (b) => `${scallopD(b, 10, 0.38, 0.55, 0.42, 0.84)} ${ellipseD(b, 0.2, 0.86, 0.07, 0.07)} ${ellipseD(b, 0.08, 0.96, 0.035, 0.035)}`,
    tb: [0.24, 0.16, 0.86, 0.66],
  },
  "shout-burst": { poly: burstPts(12, [1, 0.86, 0.96, 0.8, 1, 0.9, 0.84, 0.98, 0.82, 0.94, 0.88, 1]), tb: [0.25, 0.3, 0.75, 0.7] },
  "callout-bottom": { poly: [[0, 0], [1, 0], [1, 0.78], [0.6, 0.78], [0.5, 1], [0.4, 0.78], [0, 0.78]], tb: [0.05, 0.05, 0.95, 0.73] },
  "callout-top": { poly: [[0, 0.22], [0.4, 0.22], [0.5, 0], [0.6, 0.22], [1, 0.22], [1, 1], [0, 1]], tb: [0.05, 0.27, 0.95, 0.95] },
  "callout-left": { poly: [[0.18, 0], [1, 0], [1, 1], [0.18, 1], [0.18, 0.62], [0, 0.5], [0.18, 0.38]], tb: [0.22, 0.06, 0.95, 0.94] },
  "callout-right": { poly: mirrorX([[0.18, 0], [1, 0], [1, 1], [0.18, 1], [0.18, 0.62], [0, 0.5], [0.18, 0.38]]), tb: [0.05, 0.06, 0.78, 0.94] },

  // ---- Banners, ribbons & badges
  "ribbon-banner": {
    path: (b) =>
      `${polyD([[b.X(0), b.Y(0.28)], [b.X(0.22), b.Y(0.28)], [b.X(0.22), b.Y(0.92)], [b.X(0), b.Y(0.92)], [b.X(0.08), b.Y(0.6)]])} ` +
      `${polyD([[b.X(1), b.Y(0.28)], [b.X(0.78), b.Y(0.28)], [b.X(0.78), b.Y(0.92)], [b.X(1), b.Y(0.92)], [b.X(0.92), b.Y(0.6)]])} ` +
      `${polyD([[b.X(0.12), b.Y(0.08)], [b.X(0.88), b.Y(0.08)], [b.X(0.88), b.Y(0.76)], [b.X(0.12), b.Y(0.76)]])}`,
    detail: (b) => `M${b.p(0.12, 0.76)} L${b.p(0.22, 0.92)} M${b.p(0.88, 0.76)} L${b.p(0.78, 0.92)}`,
    tb: [0.14, 0.1, 0.86, 0.74],
  },
  swallowtail: { poly: [[0, 0], [1, 0], [0.82, 0.5], [1, 1], [0, 1]], tb: [0.06, 0.1, 0.8, 0.9] },
  "ribbon-curved": { path: (b) => `M${b.p(0, 0.35)} Q${b.p(0.5, 0.02)} ${b.p(1, 0.35)} L${b.p(1, 0.78)} Q${b.p(0.5, 0.45)} ${b.p(0, 0.78)} Z`, tb: [0.12, 0.3, 0.88, 0.66] },
  bookmark: { poly: [[0, 0], [1, 0], [1, 1], [0.5, 0.75], [0, 1]], tb: [0.1, 0.06, 0.9, 0.66] },
  ticket: {
    path: (b) => {
      const rx = r2(b.W * 0.06);
      const ry = r2(b.H * 0.12);
      return `M${b.p(0, 0)} L${b.p(1, 0)} L${b.p(1, 0.38)} A${rx} ${ry} 0 0 0 ${b.p(1, 0.62)} L${b.p(1, 1)} L${b.p(0, 1)} L${b.p(0, 0.62)} A${rx} ${ry} 0 0 0 ${b.p(0, 0.38)} Z`;
    },
    detail: (b) => `M${b.p(0.74, 0.1)} L${b.p(0.74, 0.9)}`,
    tb: [0.08, 0.08, 0.7, 0.92],
  },
  "price-tag": { path: (b) => `${polyD([[b.X(0.25), b.Y(0)], [b.X(1), b.Y(0)], [b.X(1), b.Y(1)], [b.X(0.25), b.Y(1)], [b.X(0), b.Y(0.5)]])} ${ellipseD(b, 0.2, 0.5, 0.05, 0.1, true)}`, evenodd: true, tb: [0.3, 0.1, 0.96, 0.9] },
  "shield-crest": {
    path: (b) =>
      `M${b.p(0.5, 0)} Q${b.p(0.75, 0.12)} ${b.p(1, 0.08)} L${b.p(1, 0.5)} C${b.p(1, 0.78)} ${b.p(0.72, 0.92)} ${b.p(0.5, 1)} C${b.p(0.28, 0.92)} ${b.p(0, 0.78)} ${b.p(0, 0.5)} L${b.p(0, 0.08)} Q${b.p(0.25, 0.12)} ${b.p(0.5, 0)} Z`,
    tb: [0.12, 0.16, 0.88, 0.72],
  },
  "wavy-badge": {
    path: (b) =>
      `${polyD([[b.X(0.3), b.Y(0.62)], [b.X(0.46), b.Y(0.7)], [b.X(0.4), b.Y(1)], [b.X(0.32), b.Y(0.9)], [b.X(0.2), b.Y(0.94)]])} ` +
      `${polyD([[b.X(0.7), b.Y(0.62)], [b.X(0.54), b.Y(0.7)], [b.X(0.6), b.Y(1)], [b.X(0.68), b.Y(0.9)], [b.X(0.8), b.Y(0.94)]])} ` +
      scallopD(b, 20, 0.44, 0.5, 0.39, 0.78),
    tb: [0.27, 0.16, 0.73, 0.62],
  },
  "corner-note": { poly: [[0, 0], [1, 0], [1, 0.75], [0.75, 1], [0, 1]], detail: (b) => `M${b.p(1, 0.75)} L${b.p(0.75, 0.75)} L${b.p(0.75, 1)}`, tb: [0.08, 0.08, 0.92, 0.72] },

  // ---- Organic, clouds, hearts & symbols
  heart: {
    path: (b) =>
      `M${b.p(0.5, 0.3)} C${b.p(0.5, 0.1)} ${b.p(0.25, 0)} ${b.p(0.12, 0.08)} C${b.p(-0.02, 0.17)} ${b.p(0, 0.42)} ${b.p(0.12, 0.55)} L${b.p(0.5, 1)} L${b.p(0.88, 0.55)} C${b.p(1, 0.42)} ${b.p(1.02, 0.17)} ${b.p(0.88, 0.08)} C${b.p(0.75, 0)} ${b.p(0.5, 0.1)} ${b.p(0.5, 0.3)} Z`,
    tb: [0.2, 0.22, 0.8, 0.64],
  },
  cloud: {
    path: (b) =>
      `M${b.p(0.2, 0.92)} C${b.p(0.05, 0.92)} ${b.p(0, 0.75)} ${b.p(0.08, 0.62)} C${b.p(0.02, 0.45)} ${b.p(0.15, 0.3)} ${b.p(0.32, 0.36)} C${b.p(0.36, 0.14)} ${b.p(0.6, 0.08)} ${b.p(0.72, 0.26)} C${b.p(0.88, 0.2)} ${b.p(1, 0.36)} ${b.p(0.95, 0.52)} C${b.p(1.02, 0.66)} ${b.p(0.95, 0.9)} ${b.p(0.78, 0.92)} Z`,
    tb: [0.14, 0.42, 0.86, 0.86],
  },
  teardrop: {
    path: (b) =>
      `M${b.p(0.5, 0)} C${b.p(0.62, 0.2)} ${b.p(0.95, 0.45)} ${b.p(0.95, 0.68)} C${b.p(0.95, 0.88)} ${b.p(0.74, 1)} ${b.p(0.5, 1)} C${b.p(0.26, 1)} ${b.p(0.05, 0.88)} ${b.p(0.05, 0.68)} C${b.p(0.05, 0.45)} ${b.p(0.38, 0.2)} ${b.p(0.5, 0)} Z`,
    tb: [0.2, 0.48, 0.8, 0.9],
  },
  "blob-1": { path: (b) => blobD(b, [1, 0.82, 0.94, 0.78, 0.98, 0.84]), tb: [0.2, 0.2, 0.8, 0.8] },
  "blob-2": { path: (b) => blobD(b, [0.9, 1, 0.76, 0.96, 0.84, 0.98, 0.8], 0.4), tb: [0.2, 0.2, 0.8, 0.8] },
  "blob-3": { path: (b) => blobD(b, [0.98, 0.74, 1, 0.8, 0.92], 1.1), tb: [0.2, 0.2, 0.8, 0.8] },
  "blob-4": { path: (b) => blobD(b, [0.86, 0.98, 0.9, 0.72, 1, 0.88, 0.8, 0.96], 0.2), tb: [0.2, 0.2, 0.8, 0.8] },
  "arch-window": { path: (b) => `M${b.p(0, 1)} L${b.p(0, 0.5)} A${r2(b.W / 2)} ${r2(b.H / 2)} 0 0 1 ${b.p(1, 0.5)} L${b.p(1, 1)} Z`, tb: [0.08, 0.3, 0.92, 0.94] },
  moon: {
    path: (b) => `M${b.p(0.75, 0.067)} A${r2(b.W * 0.5)} ${r2(b.H * 0.5)} 0 1 0 ${b.p(0.933, 0.75)} A${r2(b.W * 0.4)} ${r2(b.H * 0.4)} 0 0 1 ${b.p(0.75, 0.067)} Z`,
    tb: [0.12, 0.3, 0.5, 0.7],
  },
  lightning: { poly: [[0.62, 0], [0.14, 0.58], [0.46, 0.58], [0.34, 1], [0.86, 0.38], [0.54, 0.38], [0.74, 0]], tb: [0.36, 0.4, 0.62, 0.6] },
  sun: {
    path: (b) => {
      const rays: string[] = [];
      for (let i = 0; i < 12; i++) {
        const a = -Math.PI / 2 + (i * Math.PI) / 6;
        const w = 0.16;
        const pt = (ang: number, r: number) => [b.X(0.5 + r * Math.cos(ang)), b.Y(0.5 + r * Math.sin(ang))] as const;
        rays.push(polyD([pt(a - w, 0.34), pt(a, 0.5), pt(a + w, 0.34)]));
      }
      return `${ellipseD(b, 0.5, 0.5, 0.3, 0.3)} ${rays.join(" ")}`;
    },
    tb: [0.3, 0.3, 0.7, 0.7],
  },
  clover: {
    path: (b) => [ellipseD(b, 0.5, 0.26, 0.24, 0.24), ellipseD(b, 0.74, 0.5, 0.24, 0.24), ellipseD(b, 0.5, 0.74, 0.24, 0.24), ellipseD(b, 0.26, 0.5, 0.24, 0.24), ellipseD(b, 0.5, 0.5, 0.2, 0.2)].join(" "),
    tb: [0.3, 0.3, 0.7, 0.7],
  },
  leaf: {
    path: (b) => `M${b.p(0.5, 1)} C${b.p(0.1, 0.75)} ${b.p(0.05, 0.3)} ${b.p(0.5, 0)} C${b.p(0.95, 0.3)} ${b.p(0.9, 0.75)} ${b.p(0.5, 1)} Z`,
    detail: (b) => `M${b.p(0.5, 0.94)} L${b.p(0.5, 0.12)}`,
    tb: [0.22, 0.25, 0.78, 0.75],
  },
};

export const LIBRARY_IDS = Object.keys(LIBRARY);

/** Geometry of a library shape inside a w × h box (null for an unknown id). */
export function libraryGeometry(preset: string | undefined, w: number, h: number, inset: number, rounding = 0): LibraryGeometry | null {
  const s = preset ? LIBRARY[preset] : undefined;
  if (!s) return null;
  const b = makeBox(w, h, inset);
  const detail = s.detail?.(b);
  if (s.poly) {
    const pts = s.poly.map(([u, v]) => [b.X(u), b.Y(v)] as const);
    return { d: roundedPolyD(pts, rounding), evenodd: !!s.evenodd, detail, roundable: true };
  }
  return { d: s.path!(b), evenodd: !!s.evenodd, detail, roundable: false };
}

export const libraryTextBox = (preset: string | undefined): TextBox => (preset && LIBRARY[preset]?.tb) || [0.1, 0.1, 0.9, 0.9];
