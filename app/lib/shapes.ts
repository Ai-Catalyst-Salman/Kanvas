import type { ShapeElement } from "./schema";
import { libraryGeometry, libraryTextBox, polyD, r2, roundedPolyD } from "./shapeLibrary";

/**
 * Pure geometry for shape elements. Everything is computed inside the
 * element box (0..w, 0..h) inset by half the stroke width so strokes stay
 * inside the selection bounds.
 *
 * Batch 6S: library shapes (`shape: "custom"` + `preset`), corner rounding
 * for every polygon, line types (straight / elbow / curved) with draggable
 * endpoints, nine line ends, and the inner text box of every shape.
 */

export type ShapeGeometry =
  | { kind: "rect"; x: number; y: number; width: number; height: number; rx: number }
  | { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number }
  | { kind: "path"; d: string; closed: boolean; evenodd?: boolean; detail?: string };

/** Regular polygon vertices inscribed in the box, first vertex at the top. */
export function polygonPoints(sides: number, w: number, h: number, inset = 0): [number, number][] {
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(0, w / 2 - inset);
  const ry = Math.max(0, h / 2 - inset);
  return Array.from({ length: sides }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / sides;
    return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
  });
}

/** Star vertices alternating outer and inner radius, first point at the top. */
export function starPoints(points: number, innerRatio: number, w: number, h: number, inset = 0): [number, number][] {
  const cx = w / 2;
  const cy = h / 2;
  const rx = Math.max(0, w / 2 - inset);
  const ry = Math.max(0, h / 2 - inset);
  const out: [number, number][] = [];
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const k = i % 2 === 0 ? 1 : innerRatio;
    out.push([cx + rx * k * Math.cos(a), cy + ry * k * Math.sin(a)]);
  }
  return out;
}

/** Rounded rectangle body with a tail on the bottom edge (speech bubble). */
export function speechBubblePath(w: number, h: number, inset: number, radius: number): string {
  const x0 = inset;
  const y0 = inset;
  const x1 = w - inset;
  const bodyBottom = (h - inset) * 0.78;
  const tailTip = h - inset;
  const r = Math.max(0, Math.min(radius, (x1 - x0) / 2, (bodyBottom - y0) / 2));
  const tailL = x0 + (x1 - x0) * 0.18;
  const tailR = x0 + (x1 - x0) * 0.36;
  const tipX = x0 + (x1 - x0) * 0.14;
  return [
    `M${r2(x0 + r)} ${r2(y0)}`,
    `L${r2(x1 - r)} ${r2(y0)}`,
    `Q${r2(x1)} ${r2(y0)} ${r2(x1)} ${r2(y0 + r)}`,
    `L${r2(x1)} ${r2(bodyBottom - r)}`,
    `Q${r2(x1)} ${r2(bodyBottom)} ${r2(x1 - r)} ${r2(bodyBottom)}`,
    `L${r2(tailR)} ${r2(bodyBottom)}`,
    `L${r2(tipX)} ${r2(tailTip)}`,
    `L${r2(tailL)} ${r2(bodyBottom)}`,
    `L${r2(x0 + r)} ${r2(bodyBottom)}`,
    `Q${r2(x0)} ${r2(bodyBottom)} ${r2(x0)} ${r2(bodyBottom - r)}`,
    `L${r2(x0)} ${r2(y0 + r)}`,
    `Q${r2(x0)} ${r2(y0)} ${r2(x0 + r)} ${r2(y0)}`,
    "Z",
  ].join(" ");
}

type GeometryInput = Pick<ShapeElement, "shape" | "width" | "height" | "strokeWidth" | "cornerRadius" | "sides" | "points" | "innerRatio"> & Partial<Pick<ShapeElement, "preset" | "rounding">>;

const poly = (pts: [number, number][], rounding: number | undefined) => (rounding ? roundedPolyD(pts, rounding) : polyD(pts));

/** Geometry for closed/filled shapes. Lines, arrows and dividers are drawn by the renderer (see linePath). */
export function shapeGeometry(el: GeometryInput): ShapeGeometry | null {
  const { width: w, height: h } = el;
  const half = el.strokeWidth / 2;
  switch (el.shape) {
    case "rect":
      return {
        kind: "rect",
        x: half,
        y: half,
        width: Math.max(0, w - el.strokeWidth),
        height: Math.max(0, h - el.strokeWidth),
        rx: Math.min(el.cornerRadius, w / 2, h / 2),
      };
    case "ellipse":
      return { kind: "ellipse", cx: w / 2, cy: h / 2, rx: Math.max(0, w / 2 - half), ry: Math.max(0, h / 2 - half) };
    case "triangle":
      return { kind: "path", closed: true, d: poly([[w / 2, half], [w - half, h - half], [half, h - half]], el.rounding) };
    case "diamond":
      return { kind: "path", closed: true, d: poly([[w / 2, half], [w - half, h / 2], [w / 2, h - half], [half, h / 2]], el.rounding) };
    case "polygon":
      return { kind: "path", closed: true, d: poly(polygonPoints(el.sides, w, h, half), el.rounding) };
    case "star":
      return { kind: "path", closed: true, d: poly(starPoints(el.points, el.innerRatio, w, h, half), el.rounding) };
    case "speechBubble":
      return { kind: "path", closed: true, d: speechBubblePath(w, h, half, el.cornerRadius || Math.min(w, h) * 0.12) };
    case "custom": {
      const g = libraryGeometry(el.preset, w, h, half, el.rounding ?? 0);
      return g ? { kind: "path", closed: true, d: g.d, evenodd: g.evenodd, detail: g.detail } : null;
    }
    default:
      return null;
  }
}

export function isLineLike(shape: ShapeElement["shape"]): boolean {
  return shape === "line" || shape === "arrow" || shape === "divider";
}

/** Dash pattern scaled by the stroke weight (long / short dash: Batch 6S border popover). */
export function dashArray(dash: ShapeElement["strokeDash"], sw: number): string | undefined {
  const w = Math.max(1, sw);
  if (dash === "dashed") return `${w * 3} ${w * 2}`;
  if (dash === "long-dash") return `${w * 4} ${w * 2}`;
  if (dash === "short-dash") return `${w * 1.5} ${w * 1.5}`;
  if (dash === "dotted") return `0 ${w * 2}`;
  return undefined;
}

/** SVG gradient vector for a linear angle (0 = left→right, 90 = top→bottom). */
export function linearVector(angle: number) {
  const a = (angle * Math.PI) / 180;
  const dx = Math.cos(a) / 2;
  const dy = Math.sin(a) / 2;
  return { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy };
}

// ---------------------------------------------------------------- rounding

/** Shapes whose corners the rounding control changes. */
export function canRound(el: Pick<ShapeElement, "shape" | "preset">): boolean {
  if (el.shape === "custom") return !!(el.preset && libraryGeometry(el.preset, 10, 10, 0)?.roundable);
  return ["rect", "speechBubble", "triangle", "diamond", "polygon", "star"].includes(el.shape);
}

/** Corner rounding as 0–100 % (rects and bubbles store px in cornerRadius). */
export function roundingPct(el: Pick<ShapeElement, "shape" | "width" | "height" | "cornerRadius" | "rounding">): number {
  if (el.shape === "rect" || el.shape === "speechBubble") {
    const max = Math.min(el.width, el.height) / 2;
    return max > 0 ? Math.round(Math.min(100, (el.cornerRadius / max) * 100) * 10) / 10 : 0;
  }
  return Math.round((el.rounding ?? 0) * 10) / 10;
}

/** The patch that sets rounding to `pct` on this shape. */
export function roundingPatch(el: Pick<ShapeElement, "shape" | "width" | "height">, pct: number): Partial<ShapeElement> {
  const p = Math.min(100, Math.max(0, pct));
  if (el.shape === "rect" || el.shape === "speechBubble") return { cornerRadius: Math.round(((Math.min(el.width, el.height) / 2) * p) / 100 * 10) / 10 };
  return { rounding: p };
}

// ---------------------------------------------------------------- text box

/** Where text typed inside the shape sits, as box fractions [u0, v0, u1, v1]. */
export function textBoxOf(el: Pick<ShapeElement, "shape" | "preset" | "innerRatio">): readonly [number, number, number, number] {
  switch (el.shape) {
    case "rect":
      return [0.06, 0.06, 0.94, 0.94];
    case "ellipse":
      return [0.15, 0.15, 0.85, 0.85];
    case "triangle":
      return [0.22, 0.45, 0.78, 0.94];
    case "diamond":
      return [0.22, 0.25, 0.78, 0.75];
    case "polygon":
      return [0.15, 0.15, 0.85, 0.85];
    case "star": {
      const k = 0.5 - el.innerRatio * 0.36;
      return [k, k, 1 - k, 1 - k];
    }
    case "speechBubble":
      return [0.06, 0.06, 0.94, 0.74];
    case "custom":
      return libraryTextBox(el.preset);
    default:
      return [0, 0, 1, 1];
  }
}

// ---------------------------------------------------------------- lines

export type Cap = ShapeElement["startCap"];
export const CAP_KINDS: readonly Cap[] = ["none", "open-arrow", "arrow", "bar", "circle-hollow", "circle", "square-hollow", "square", "diamond"];
export const CAP_LABELS: Record<Cap, string> = {
  none: "None",
  "open-arrow": "Open arrow",
  arrow: "Filled arrow",
  bar: "Bar",
  "circle-hollow": "Hollow circle",
  circle: "Filled circle",
  "square-hollow": "Hollow square",
  square: "Filled square",
  diamond: "Diamond",
};

type LineInput = Pick<ShapeElement, "shape" | "width" | "height" | "strokeWidth" | "startCap" | "endCap"> & Partial<Pick<ShapeElement, "lineType" | "endpoints">>;

/** The caps actually drawn (legacy `arrow` shapes always end in a filled arrow). */
export function lineCaps(el: Pick<ShapeElement, "shape" | "startCap" | "endCap">): { start: Cap; end: Cap } {
  return el.shape === "arrow" ? { start: "none", end: "arrow" } : { start: el.startCap, end: el.endCap };
}

/** Endpoints in px inside the box. */
export function lineEnds(el: Pick<ShapeElement, "width" | "height"> & Partial<Pick<ShapeElement, "endpoints">>) {
  const e = el.endpoints ?? { x1: 0, y1: 0.5, x2: 1, y2: 0.5 };
  return { x1: e.x1 * el.width, y1: e.y1 * el.height, x2: e.x2 * el.width, y2: e.y2 * el.height };
}

/** How far a cap's tip is from where the stroke must stop. */
export function capInset(cap: Cap, size: number, lineW: number): number {
  switch (cap) {
    case "arrow":
      return size * 0.8;
    case "circle":
    case "square":
    case "diamond":
      return size * 0.5;
    case "circle-hollow":
    case "square-hollow":
      return size;
    case "open-arrow":
      return lineW / 2;
    default:
      return 0;
  }
}

export interface CapPlacement {
  cap: Cap;
  x: number;
  y: number;
  /** Degrees; the cap points along +x in its local frame. */
  angle: number;
}

export interface LinePath {
  d: string;
  lineW: number;
  capSize: number;
  start: CapPlacement;
  end: CapPlacement;
  /** Label anchor (path midpoint). */
  mid: { x: number; y: number };
}

const unit = (x: number, y: number) => {
  const l = Math.hypot(x, y);
  return l > 1e-6 ? { x: x / l, y: y / l } : { x: 1, y: 0 };
};

/** The stroke path, cap placements and midpoint of a line / arrow (straight, elbow or curved). */
export function linePath(el: LineInput, capOverride?: number): LinePath {
  const lineW = el.strokeWidth || 1;
  const { x1, y1, x2, y2 } = lineEnds(el);
  const len = Math.hypot(x2 - x1, y2 - y1);
  const capSize = capOverride ?? Math.min(Math.max(len, 1) * 0.4, Math.max(lineW * 3.5, 16));
  const caps = lineCaps(el);
  const type = el.lineType ?? "straight";
  const dx = x2 - x1;
  const dy = y2 - y1;
  const mx = (x1 + x2) / 2;

  let sDir = unit(-dx, -dy); // outward at the start
  let eDir = unit(dx, dy); // outward at the end
  let build: (a: { x: number; y: number }, b: { x: number; y: number }) => string = (a, b) => `M${r2(a.x)} ${r2(a.y)} L${r2(b.x)} ${r2(b.y)}`;
  let mid = { x: mx, y: (y1 + y2) / 2 };

  if (type === "elbow" && Math.abs(dx) > 1 && Math.abs(dy) > 1) {
    sDir = unit(x1 - mx, 0);
    eDir = unit(x2 - mx, 0);
    build = (a, b) => `M${r2(a.x)} ${r2(a.y)} L${r2(mx)} ${r2(y1)} L${r2(mx)} ${r2(y2)} L${r2(b.x)} ${r2(b.y)}`;
  } else if (type === "curved") {
    if (Math.abs(dx) > 1 && Math.abs(dy) > 1) {
      sDir = unit(x1 - mx, 0);
      eDir = unit(x2 - mx, 0);
      build = (a, b) => `M${r2(a.x)} ${r2(a.y)} C${r2(mx)} ${r2(y1)} ${r2(mx)} ${r2(y2)} ${r2(b.x)} ${r2(b.y)}`;
    } else {
      // Collinear ends: bow to the left of the direction of travel, within the box.
      const n = unit(dy, -dx);
      const bulge = Math.min(len * 0.3, Math.max(el.height / 2 - lineW, 8));
      const c = { x: mx + n.x * bulge * 2, y: (y1 + y2) / 2 + n.y * bulge * 2 };
      sDir = unit(x1 - c.x, y1 - c.y);
      eDir = unit(x2 - c.x, y2 - c.y);
      build = (a, b) => `M${r2(a.x)} ${r2(a.y)} Q${r2(c.x)} ${r2(c.y)} ${r2(b.x)} ${r2(b.y)}`;
      mid = { x: 0.25 * x1 + 0.5 * c.x + 0.25 * x2, y: 0.25 * y1 + 0.5 * c.y + 0.25 * y2 };
    }
  }
  const si = capInset(caps.start, capSize, lineW);
  const ei = capInset(caps.end, capSize, lineW);
  const a = { x: x1 - sDir.x * si, y: y1 - sDir.y * si };
  const b = { x: x2 - eDir.x * ei, y: y2 - eDir.y * ei };
  const deg = (v: { x: number; y: number }) => (Math.atan2(v.y, v.x) * 180) / Math.PI;
  return {
    d: build(a, b),
    lineW,
    capSize,
    start: { cap: caps.start, x: x1, y: y1, angle: deg(sDir) },
    end: { cap: caps.end, x: x2, y: y2, angle: deg(eDir) },
    mid,
  };
}

/**
 * Batch 6S: a line endpoint dragged to page point (px, py). Both ends are
 * resolved to page space (through the rotation), the moved one replaced,
 * and the box refitted around them (rotation 0) with room for the caps.
 */
export function moveLineEndpoint(
  el: Pick<ShapeElement, "x" | "y" | "width" | "height" | "rotation" | "strokeWidth"> & Partial<Pick<ShapeElement, "endpoints">>,
  which: "start" | "end",
  px: number,
  py: number,
): Pick<ShapeElement, "x" | "y" | "width" | "height" | "rotation" | "endpoints"> {
  const { x1, y1, x2, y2 } = lineEnds(el);
  const cx = el.x + el.width / 2;
  const cy = el.y + el.height / 2;
  const a = (el.rotation * Math.PI) / 180;
  const toPage = (x: number, y: number) => {
    const lx = el.x + x - cx;
    const ly = el.y + y - cy;
    return [cx + lx * Math.cos(a) - ly * Math.sin(a), cy + lx * Math.sin(a) + ly * Math.cos(a)];
  };
  let [ax, ay] = toPage(x1, y1);
  let [bx, by] = toPage(x2, y2);
  if (which === "start") [ax, ay] = [px, py];
  else [bx, by] = [px, py];
  const pad = Math.max(16, (el.strokeWidth || 1) * 2.5);
  const minX = Math.min(ax, bx) - pad;
  const minY = Math.min(ay, by) - pad;
  const width = Math.max(1, Math.abs(bx - ax) + pad * 2);
  const height = Math.max(1, Math.abs(by - ay) + pad * 2);
  const f = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 10000) / 10000;
  return {
    x: Math.round(minX * 100) / 100,
    y: Math.round(minY * 100) / 100,
    width: Math.round(width * 100) / 100,
    height: Math.round(height * 100) / 100,
    rotation: 0,
    endpoints: { x1: f((ax - minX) / width), y1: f((ay - minY) / height), x2: f((bx - minX) / width), y2: f((by - minY) / height) },
  };
}

// ---------------------------------------------------------------- catalogue

export const SHAPE_SECTIONS = [
  { id: "lines", label: "Lines & Connectors" },
  { id: "basic-shapes", label: "Basic Geometric" },
  { id: "polygons", label: "Polygons" },
  { id: "stars", label: "Stars & Bursts" },
  { id: "arrows", label: "Arrows & Pointers" },
  { id: "flowchart", label: "Flowchart" },
  { id: "speech-bubbles", label: "Speech Bubbles & Callouts" },
  { id: "banners", label: "Banners, Ribbons & Badges" },
  { id: "organic", label: "Organic, Clouds, Hearts & Symbols" },
] as const;

export type ShapeSectionId = (typeof SHAPE_SECTIONS)[number]["id"];
export type ShapeSectionLabel = (typeof SHAPE_SECTIONS)[number]["label"];
export type ShapeVariant = "filled" | "outline" | "line";

export type ShapePreset = {
  id: string;
  name: string;
  /** Section label (the drawer's sub-category title). */
  section: ShapeSectionLabel;
  sectionId: ShapeSectionId;
  variant: ShapeVariant;
  shape: ShapeElement["shape"];
  props?: Partial<ShapeElement>;
  keywords?: string;
};

export const sectionLabel = (id: ShapeSectionId) => SHAPE_SECTIONS.find((s) => s.id === id)!.label;

const OUTLINE: Partial<ShapeElement> = { fill: "transparent", stroke: "#111827", strokeWidth: 8 };
const size = (width: number, height: number): Partial<ShapeElement> => ({ width, height });

type Def = [id: string, name: string, shape: ShapeElement["shape"], props?: Partial<ShapeElement>, keywords?: string];
/** Library shape: geometry from lib/shapeLibrary under the same id. */
const lib = (id: string, name: string, w = 320, h = 320, keywords?: string): Def => [id, name, "custom", { preset: id, ...(w !== 320 || h !== 320 ? size(w, h) : {}) }, keywords];

const DEFS: Record<ShapeSectionId, Def[]> = {
  lines: [
    ["line", "Line", "line", undefined, "straight solid"],
    ["line-dashed", "Dashed Line", "line", { strokeDash: "dashed" }],
    ["line-dotted", "Dotted Line", "line", { strokeDash: "dotted", strokeWidth: 10 }],
    ["arrow", "Arrow", "line", { endCap: "arrow" }, "single arrow pointer"],
    ["double-arrow", "Double Arrow", "line", { startCap: "arrow", endCap: "arrow" }],
    ["line-open-arrow", "Open Arrow Line", "line", { endCap: "open-arrow" }, "arrow chevron end"],
    ["line-circles", "Line with Circle Ends", "line", { startCap: "circle", endCap: "circle" }, "connector circle-end"],
    ["line-hollow-circles", "Line with Hollow Circle Ends", "line", { startCap: "circle-hollow", endCap: "circle-hollow" }, "connector circle-end"],
    ["line-squares", "Line with Square Ends", "line", { startCap: "square", endCap: "square" }, "connector square-end"],
    ["line-bars", "Line with Bar Ends", "line", { startCap: "bar", endCap: "bar" }, "connector bar-end dimension"],
    ["line-diamond", "Line with Diamond Ends", "line", { startCap: "diamond", endCap: "diamond" }, "connector diamond-end"],
    ["connector-elbow", "Elbow Connector", "line", { lineType: "elbow", endCap: "arrow", endpoints: { x1: 0.02, y1: 0.15, x2: 0.98, y2: 0.85 }, ...size(400, 200) }, "connector step flowchart"],
    ["connector-curved", "Curved Connector", "line", { lineType: "curved", endCap: "arrow", endpoints: { x1: 0.02, y1: 0.15, x2: 0.98, y2: 0.85 }, ...size(400, 200) }, "connector curve flowchart"],
    ["line-thick", "Thick Divider Line", "line", { strokeWidth: 20 }, "divider rule bold"],
    ["divider", "Divider", "divider", undefined, "separator rule ornament"],
  ],
  "basic-shapes": [
    ["square", "Square", "rect", undefined, "rectangle box"],
    ["rounded-square", "Rounded Square", "rect", { cornerRadius: 48 }, "rounded rectangle"],
    ["circle", "Circle", "ellipse", undefined, "ellipse oval round"],
    ["oval", "Oval", "ellipse", size(400, 260), "ellipse"],
    ["triangle", "Triangle", "triangle"],
    lib("triangle-inverted", "Inverted Triangle", 320, 320, "down"),
    lib("triangle-right", "Right Triangle", 320, 320, "angle"),
    ["diamond", "Diamond", "diamond", undefined, "rhombus"],
    lib("parallelogram", "Parallelogram", 400, 260, "slanted"),
    lib("trapezoid", "Trapezoid", 400, 260, "trapezium"),
    lib("semicircle", "Semicircle", 400, 200, "half circle dome"),
    lib("quarter-circle", "Quarter Circle", 320, 320, "pie wedge"),
    lib("arch", "Arch", 400, 200, "rainbow half ring"),
    ["pill", "Pill", "rect", { cornerRadius: 9999, ...size(400, 180) }, "capsule rounded button"],
    lib("ring", "Ring", 320, 320, "donut circle hole"),
    lib("plus", "Plus", 320, 320, "cross add"),
    ["gradient-square", "Linear Gradient Square", "rect", { cornerRadius: 24, gradient: { type: "linear", angle: 45, stops: [{ offset: 0, color: "#7c3aed" }, { offset: 1, color: "#06b6d4" }] } }],
    ["gradient-circle", "Radial Gradient Circle", "ellipse", { gradient: { type: "radial", angle: 90, stops: [{ offset: 0, color: "#fde68a" }, { offset: 1, color: "#f43f5e" }] } }],
  ],
  polygons: [
    ["pentagon", "Pentagon", "polygon", { sides: 5 }],
    ["hexagon", "Hexagon", "polygon", { sides: 6 }, "honeycomb"],
    ["heptagon", "Heptagon", "polygon", { sides: 7 }],
    ["octagon", "Octagon", "polygon", { sides: 8 }, "stop"],
    ["decagon", "Decagon", "polygon", { sides: 10 }],
    ["dodecagon", "Dodecagon", "polygon", { sides: 12 }],
    lib("shield", "Shield", 300, 340, "badge security"),
    lib("chevron", "Chevron", 400, 260, "arrow step"),
    lib("house", "House", 320, 320, "home"),
  ],
  stars: [
    ["star-4", "4-Point Star", "star", { points: 4, innerRatio: 0.4 }, "sparkle"],
    ["star-5", "5-Point Star", "star", { points: 5, innerRatio: 0.45 }],
    ["star-6", "6-Point Star", "star", { points: 6, innerRatio: 0.55 }],
    ["star-8", "8-Point Star", "star", { points: 8, innerRatio: 0.6 }],
    ["star-10", "10-Point Star", "star", { points: 10, innerRatio: 0.7 }],
    ["star-12", "12-Point Star", "star", { points: 12, innerRatio: 0.72 }],
    ["star-16", "16-Point Star", "star", { points: 16, innerRatio: 0.6 }],
    ["starburst", "Starburst", "star", { points: 16, innerRatio: 0.78 }, "badge seal burst"],
    ["sunburst", "24-Point Sunburst", "star", { points: 24, innerRatio: 0.82 }, "burst badge"],
    lib("seal", "Scalloped Seal", 320, 320, "badge rosette stamp"),
    lib("sparkle", "Curved Sparkle", 320, 320, "4-point twinkle shine"),
    ["gradient-star", "Gradient Star", "star", { points: 5, innerRatio: 0.45, gradient: { type: "linear", angle: 90, stops: [{ offset: 0, color: "#facc15" }, { offset: 1, color: "#f97316" }] } }],
  ],
  arrows: [
    lib("arrow-right", "Right Arrow", 400, 240, "block next"),
    lib("arrow-left", "Left Arrow", 400, 240, "block back"),
    lib("arrow-up", "Up Arrow", 240, 400, "block"),
    lib("arrow-down", "Down Arrow", 240, 400, "block"),
    lib("arrow-double-h", "Left-Right Arrow", 400, 240, "double horizontal"),
    lib("arrow-double-v", "Up-Down Arrow", 240, 400, "double vertical"),
    lib("block-chevron", "Block Chevron", 360, 260, "next step"),
    lib("arrow-notched", "Notched Arrow", 400, 240, "block"),
    lib("arrow-bent", "Bent Arrow", 360, 300, "turn corner"),
    lib("arrow-uturn", "U-Turn Arrow", 320, 320, "return back"),
    lib("tag-pointer", "Pentagon Pointer", 400, 220, "tag label step"),
    lib("arrow-ribbon", "Ribbon Arrow", 360, 300, "curved swoosh"),
  ],
  flowchart: [
    ["fc-process", "Process", "rect", size(360, 220), "flowchart step"],
    ["fc-decision", "Decision", "diamond", size(360, 260), "flowchart if"],
    ["fc-terminator", "Terminator", "rect", { cornerRadius: 9999, ...size(360, 160) }, "flowchart start end"],
    lib("fc-data", "Data", 360, 220, "flowchart input output io"),
    lib("fc-document", "Document", 360, 240, "flowchart page"),
    lib("fc-multi-document", "Multi-Document", 360, 260, "flowchart pages"),
    lib("fc-predefined", "Predefined Process", 360, 220, "flowchart subroutine"),
    lib("fc-database", "Database", 280, 320, "flowchart cylinder storage"),
    lib("fc-delay", "Delay", 360, 240, "flowchart wait"),
    lib("fc-manual-input", "Manual Input", 360, 240, "flowchart keyboard"),
    lib("fc-preparation", "Preparation", 360, 220, "flowchart hexagon"),
    lib("fc-merge", "Merge", 320, 280, "flowchart"),
    ["fc-connector", "Connector Circle", "ellipse", size(200, 200), "flowchart on-page"],
    lib("fc-summing", "Summing Junction", 220, 220, "flowchart or"),
  ],
  "speech-bubbles": [
    ["bubble-rounded", "Rounded Speech Bubble", "speechBubble", undefined, "callout chat comment"],
    ["bubble-square", "Square Speech Bubble", "speechBubble", { cornerRadius: 4 }, "callout chat comment"],
    lib("bubble-round", "Round Speech Bubble", 360, 300, "callout chat oval"),
    lib("thought-cloud", "Thought Cloud", 380, 320, "callout think dream"),
    lib("shout-burst", "Explosion Burst", 360, 320, "callout shout pow"),
    lib("callout-bottom", "Bottom Pointer Callout", 360, 260, "tooltip label"),
    lib("callout-top", "Top Pointer Callout", 360, 260, "tooltip label"),
    lib("callout-left", "Left Pointer Callout", 400, 240, "tooltip label"),
    lib("callout-right", "Right Pointer Callout", 400, 240, "tooltip label"),
  ],
  banners: [
    lib("ribbon-banner", "Horizontal Ribbon", 440, 200, "banner title"),
    lib("swallowtail", "Swallowtail Flag", 400, 220, "banner pennant"),
    lib("ribbon-curved", "Curved Ribbon", 440, 220, "banner arc"),
    lib("bookmark", "Bookmark", 220, 320, "ribbon tag"),
    lib("ticket", "Ticket Stub", 400, 200, "coupon admit"),
    lib("price-tag", "Price Tag", 400, 220, "label sale"),
    lib("shield-crest", "Shield Crest", 300, 340, "badge emblem"),
    lib("wavy-badge", "Wavy Badge", 320, 360, "rosette award seal"),
    lib("corner-note", "Corner-Fold Note", 320, 320, "sticky paper"),
  ],
  organic: [
    lib("heart", "Heart", 340, 300, "love valentine"),
    lib("cloud", "Cloud", 400, 280, "weather sky"),
    lib("teardrop", "Teardrop", 260, 340, "drop water"),
    lib("blob-1", "Organic Blob 1", 320, 320, "abstract organic"),
    lib("blob-2", "Organic Blob 2", 320, 320, "abstract organic"),
    lib("blob-3", "Organic Blob 3", 320, 320, "abstract organic"),
    lib("blob-4", "Organic Blob 4", 320, 320, "abstract organic"),
    lib("arch-window", "Arch Window", 280, 340, "doorway arch"),
    lib("moon", "Crescent Moon", 320, 320, "night"),
    lib("lightning", "Lightning Bolt", 260, 360, "flash energy"),
    lib("sun", "Sun", 320, 320, "rays weather"),
    lib("clover", "Clover", 320, 320, "luck four-leaf"),
    lib("leaf", "Leaf", 260, 340, "nature plant"),
  ],
};

function buildPresets(): ShapePreset[] {
  const out: ShapePreset[] = [];
  for (const { id: sectionId, label } of SHAPE_SECTIONS) {
    const filled: ShapePreset[] = DEFS[sectionId].map(([id, name, shape, props, keywords]) => ({
      id,
      name,
      section: label,
      sectionId,
      variant: isLineLike(shape) ? "line" : "filled",
      shape,
      props,
      keywords,
    }));
    out.push(...filled);
    // Outline twins of every solid-colour closed shape ("Outline" chip).
    for (const p of filled)
      if (p.variant === "filled" && !p.props?.gradient)
        out.push({ ...p, id: `${p.id}-outline`, name: `${p.name} Outline`, variant: "outline", props: { ...p.props, ...OUTLINE }, keywords: `${p.keywords ?? ""} outline stroke`.trim() });
  }
  return out;
}

export const SHAPE_PRESETS: ShapePreset[] = buildPresets();

export const isLinePreset = (p: ShapePreset) => p.variant === "line";

export function searchPresets(query: string, presets = SHAPE_PRESETS): ShapePreset[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return presets;
  return presets.filter((p) => {
    const hay = `${p.name} ${p.section} ${p.shape} ${p.keywords ?? ""}`.toLowerCase();
    return terms.every((t) => hay.includes(t));
  });
}

/** Geometry fields that define which shape an element is (the switcher swaps only these). */
export function geometryOf(p: ShapePreset): Pick<ShapeElement, "shape" | "sides" | "points" | "innerRatio"> & { preset: string | undefined } {
  return {
    shape: p.shape,
    preset: p.props?.preset,
    sides: p.props?.sides ?? 6,
    points: p.props?.points ?? 5,
    innerRatio: p.props?.innerRatio ?? 0.5,
  };
}

/** The preset an element was made from (by geometry), for the switcher's current mark. */
export function presetOfElement(el: Pick<ShapeElement, "shape" | "preset" | "sides" | "points" | "innerRatio">): ShapePreset | undefined {
  return SHAPE_PRESETS.find((p) => {
    if (p.variant !== "filled" || p.shape !== el.shape) return false;
    if (el.shape === "custom") return p.props?.preset === el.preset;
    if (el.shape === "polygon") return (p.props?.sides ?? 6) === el.sides;
    if (el.shape === "star") return (p.props?.points ?? 5) === el.points && Math.abs((p.props?.innerRatio ?? 0.5) - el.innerRatio) < 0.01;
    return true;
  });
}
