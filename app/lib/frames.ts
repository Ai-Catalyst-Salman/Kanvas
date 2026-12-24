import type { FrameChrome, FrameElement, FrameMaskKind } from "./schema";
import { polygonPoints, starPoints } from "./shapes";
import type { Rect } from "./imageFilters";

/**
 * Pure geometry for frame (mask) elements. Everything is in the element's
 * local box (0..w, 0..h). `clip` is the image hole as an SVG path for a
 * <clipPath>; `hole` is its bounding box (the image is cover-fitted to it);
 * `under` / `over` are decorative chrome paths drawn below / above the image.
 */

export interface ChromePath {
  d: string;
  /** "chrome" uses the element's chrome colour; anything else is a literal colour. */
  fill: "chrome" | string;
  opacity?: number;
}

export interface FrameLayout {
  hole: Rect;
  clip: string;
  under: ChromePath[];
  over: ChromePath[];
}

export const FRAME_MASKS: { mask: FrameMaskKind; label: string; width: number; height: number; chrome: string }[] = [
  { mask: "circle", label: "Circle", width: 360, height: 360, chrome: "#111827" },
  { mask: "rounded", label: "Rounded rectangle", width: 400, height: 300, chrome: "#111827" },
  { mask: "arch", label: "Arch", width: 300, height: 400, chrome: "#111827" },
  { mask: "hexagon", label: "Hexagon", width: 360, height: 400, chrome: "#111827" },
  { mask: "star", label: "Star", width: 380, height: 380, chrome: "#111827" },
  { mask: "polaroid", label: "Polaroid", width: 320, height: 380, chrome: "#ffffff" },
  { mask: "laptop", label: "Laptop", width: 560, height: 350, chrome: "#1f2937" },
  { mask: "phone", label: "Phone", width: 230, height: 460, chrome: "#111827" },
];

const r2 = (n: number) => Math.round(n * 100) / 100;

function poly(pts: [number, number][]): string {
  return pts.map(([x, y], i) => `${i ? "L" : "M"}${r2(x)} ${r2(y)}`).join(" ") + " Z";
}

export function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr === 0) return `M${r2(x)} ${r2(y)} H${r2(x + w)} V${r2(y + h)} H${r2(x)} Z`;
  return [
    `M${r2(x + rr)} ${r2(y)}`,
    `H${r2(x + w - rr)}`,
    `A${r2(rr)} ${r2(rr)} 0 0 1 ${r2(x + w)} ${r2(y + rr)}`,
    `V${r2(y + h - rr)}`,
    `A${r2(rr)} ${r2(rr)} 0 0 1 ${r2(x + w - rr)} ${r2(y + h)}`,
    `H${r2(x + rr)}`,
    `A${r2(rr)} ${r2(rr)} 0 0 1 ${r2(x)} ${r2(y + h - rr)}`,
    `V${r2(y + rr)}`,
    `A${r2(rr)} ${r2(rr)} 0 0 1 ${r2(x + rr)} ${r2(y)}`,
    "Z",
  ].join(" ");
}

function ellipsePath(cx: number, cy: number, rx: number, ry: number): string {
  return `M${r2(cx - rx)} ${r2(cy)} A${r2(rx)} ${r2(ry)} 0 1 0 ${r2(cx + rx)} ${r2(cy)} A${r2(rx)} ${r2(ry)} 0 1 0 ${r2(cx - rx)} ${r2(cy)} Z`;
}

/** Arguments each path command takes (relative and absolute alike). */
const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/**
 * Batch 11: scale path data drawn in a 0..100 box to the element box. Every
 * command is handled (x / y arguments scale, arc radii scale, flags and
 * rotation stay), so the same stored silhouette renders crisply at any size.
 * Returns null for malformed data.
 */
export function scalePath(d: string, sx: number, sy: number): string | null {
  const tokens = d.match(/[MLHVCSQTAZmlhvcsqtaz]|-?(?:\d+\.?\d*|\.\d+)/g);
  if (!tokens || !/^[Mm]$/.test(tokens[0])) return null;
  const out: string[] = [];
  let i = 0;
  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (!/^[A-Za-z]$/.test(cmd)) return null;
    const n = ARGS[cmd.toLowerCase()];
    out.push(cmd);
    if (n === 0) continue;
    let first = true;
    while (first || (i < tokens.length && !/^[A-Za-z]$/.test(tokens[i]))) {
      first = false;
      const args = tokens.slice(i, i + n).map(Number);
      if (args.length < n || args.some((v) => !Number.isFinite(v))) return null;
      i += n;
      const lc = cmd.toLowerCase();
      const scaled =
        lc === "h"
          ? [args[0] * sx]
          : lc === "v"
            ? [args[0] * sy]
            : lc === "a"
              ? [args[0] * sx, args[1] * sy, args[2], args[3], args[4], args[5] * sx, args[6] * sy]
              : args.map((v, k) => v * (k % 2 === 0 ? sx : sy));
      out.push(scaled.map((v, k) => (lc === "a" && (k === 2 || k === 3 || k === 4) ? String(v) : String(r2(v)))).join(" "));
    }
  }
  return out.join(" ");
}

/** Batch 11: stored geometry of a catalogue silhouette or mockup (mask "custom"). */
export interface CustomFrame {
  path?: string;
  chrome?: FrameChrome;
}

function customLayout(w: number, h: number, custom: CustomFrame | undefined): FrameLayout {
  const sx = w / 100;
  const sy = h / 100;
  const full: Rect = { x: 0, y: 0, width: w, height: h };
  const ch = custom?.chrome;
  if (ch) {
    const hole = { x: ch.hole.x * sx, y: ch.hole.y * sy, width: Math.max(1, ch.hole.w * sx), height: Math.max(1, ch.hole.h * sy) };
    const scaled = (ps: FrameChrome["under"]) => ps.flatMap((p) => {
      const d = scalePath(p.d, sx, sy);
      return d ? [{ d, fill: p.fill, opacity: p.opacity }] : [];
    });
    const clip = (custom?.path && scalePath(custom.path, sx, sy)) || roundedRectPath(hole.x, hole.y, hole.width, hole.height, 0);
    return { hole, clip, under: scaled(ch.under), over: scaled(ch.over) };
  }
  const clip = custom?.path ? scalePath(custom.path, sx, sy) : null;
  return { hole: full, clip: clip ?? roundedRectPath(0, 0, w, h, 0), under: [], over: [] };
}

/** A frame element's layout (built-in masks, or the silhouette / chrome it carries). */
export const frameLayoutFor = (el: Pick<FrameElement, "mask" | "width" | "height" | "framePath" | "frameChrome">) =>
  frameLayout(el.mask, el.width, el.height, el.mask === "custom" ? { path: el.framePath, chrome: el.frameChrome } : undefined);

export function frameLayout(mask: FrameMaskKind, w: number, h: number, custom?: CustomFrame): FrameLayout {
  const full: Rect = { x: 0, y: 0, width: w, height: h };
  const m = Math.min(w, h);
  switch (mask) {
    case "custom":
      return customLayout(w, h, custom);
    case "circle":
      return { hole: full, clip: ellipsePath(w / 2, h / 2, w / 2, h / 2), under: [], over: [] };
    case "rounded":
      return { hole: full, clip: roundedRectPath(0, 0, w, h, m * 0.14), under: [], over: [] };
    case "arch": {
      const ry = Math.min(w / 2, h);
      return { hole: full, clip: `M0 ${r2(h)} V${r2(ry)} A${r2(w / 2)} ${r2(ry)} 0 0 1 ${r2(w)} ${r2(ry)} V${r2(h)} Z`, under: [], over: [] };
    }
    case "hexagon":
      return { hole: full, clip: poly(polygonPoints(6, w, h)), under: [], over: [] };
    case "star":
      return { hole: full, clip: poly(starPoints(5, 0.5, w, h)), under: [], over: [] };
    case "polaroid": {
      const pad = w * 0.06;
      const hole = { x: pad, y: pad, width: w - pad * 2, height: Math.max(1, h - pad - h * 0.2) };
      return {
        hole,
        clip: roundedRectPath(hole.x, hole.y, hole.width, hole.height, 0),
        under: [
          { d: roundedRectPath(0, 0, w, h, m * 0.012), fill: "#000000", opacity: 0.08 },
          { d: roundedRectPath(0.5, 0.5, w - 1, h - 1, m * 0.012), fill: "chrome" },
        ],
        over: [],
      };
    }
    case "laptop": {
      const bodyX = w * 0.09;
      const bodyW = w * 0.82;
      const bodyH = h * 0.88;
      const bez = bodyW * 0.03;
      const hole = { x: bodyX + bez, y: bez, width: bodyW - bez * 2, height: Math.max(1, bodyH - bez * 2.4) };
      const baseTop = bodyH;
      const baseH = h - bodyH;
      return {
        hole,
        clip: roundedRectPath(hole.x, hole.y, hole.width, hole.height, 0),
        under: [
          { d: roundedRectPath(bodyX, 0, bodyW, bodyH, w * 0.022), fill: "chrome" },
          { d: poly([[0, baseTop + baseH * 0.25], [w, baseTop + baseH * 0.25], [w * 0.97, h], [w * 0.03, h]]), fill: "chrome" },
          { d: poly([[0, baseTop + baseH * 0.25], [w, baseTop + baseH * 0.25], [w, baseTop + baseH * 0.45], [0, baseTop + baseH * 0.45]]), fill: "#ffffff", opacity: 0.14 },
        ],
        over: [{ d: roundedRectPath(w * 0.43, baseTop + baseH * 0.25, w * 0.14, baseH * 0.3, baseH * 0.15), fill: "#000000", opacity: 0.25 }],
      };
    }
    case "phone": {
      const inset = w * 0.045;
      const hole = { x: inset, y: inset, width: w - inset * 2, height: h - inset * 2 };
      return {
        hole,
        clip: roundedRectPath(hole.x, hole.y, hole.width, hole.height, w * 0.11),
        under: [{ d: roundedRectPath(0, 0, w, h, w * 0.15), fill: "chrome" }],
        over: [{ d: roundedRectPath(w * 0.36, inset + h * 0.012, w * 0.28, h * 0.03, h * 0.015), fill: "chrome" }],
      };
    }
  }
}
