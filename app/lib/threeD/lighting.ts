/**
 * Batch 11: the parametric volumetric SVG engine behind the procedural 3D
 * packs (lib/threeD/pack-*.ts). Items are compact descriptors (silhouettes
 * from generators + a finish); this module turns them into lit SVG markup:
 * soft contact shadow, extruded side, a radial key-light gradient and a
 * glossy specular highlight.
 *
 * Recolour contract: the first three palette slots of every item are, in
 * order, LIGHT, BASE, DARK of its main material (see svgPalette), so the
 * toolbar tint (tintSlots) recolours the whole object in one step.
 * Markup is plain SVG (no script, style, foreignObject or external refs) and
 * always passes lib/sanitize.ts before it reaches the DOM.
 */


export interface Pal {
  light: string;
  base: string;
  dark: string;
  /** Secondary material (gold trim, white face…). */
  accent: string;
  accentDark: string;
}

const P = (light: string, base: string, dark: string, accent = "#ffd166", accentDark = "#d69e2e"): Pal => ({ light, base, dark, accent, accentDark });

export const PALETTES = {
  violet: P("#c4b5fd", "#7c5cff", "#4c2fc9"),
  blue: P("#93c5fd", "#3b82f6", "#1d4ed8"),
  sky: P("#bae6fd", "#38bdf8", "#0369a1"),
  teal: P("#99f6e4", "#14b8a6", "#0f766e"),
  green: P("#bbf7d0", "#22c55e", "#15803d"),
  lime: P("#d9f99d", "#84cc16", "#4d7c0f"),
  amber: P("#fde68a", "#f59e0b", "#b45309", "#ffffff", "#e5e7eb"),
  orange: P("#fed7aa", "#f97316", "#c2410c"),
  red: P("#fecaca", "#ef4444", "#b91c1c"),
  rose: P("#fecdd3", "#f43f5e", "#be123c"),
  pink: P("#fbcfe8", "#ec4899", "#be185d"),
  slate: P("#e2e8f0", "#64748b", "#334155"),
  gold: P("#fef3c7", "#eab308", "#a16207", "#ffffff", "#fde68a"),
  marigold: P("#fed7aa", "#fb923c", "#c2410c", "#facc15", "#a16207"),
  white: P("#ffffff", "#e5e7eb", "#9ca3af", "#7c5cff", "#4c2fc9"),
  glass: P("#e0f2fe", "#7dd3fc", "#0284c7", "#ffffff", "#bae6fd"),
} satisfies Record<string, Pal>;

export type PaletteName = keyof typeof PALETTES;
export const PALETTE_NAMES = Object.keys(PALETTES) as PaletteName[];

// ---------------------------------------------------------------- colour maths (tint)

export { shade, tintSlots } from "./tint";

// ---------------------------------------------------------------- silhouettes (200 × 200 box)

const f = (n: number) => Math.round(n * 10) / 10;
const pt = (x: number, y: number) => `${f(x)},${f(y)}`;

/** Closed polygon through points. */
export const poly = (pts: [number, number][]) => `M${pts.map(([x, y]) => pt(x, y)).join("L")}Z`;

export const circle = (cx: number, cy: number, r: number) => `M${pt(cx - r, cy)}A${f(r)},${f(r)} 0 1 0 ${pt(cx + r, cy)}A${f(r)},${f(r)} 0 1 0 ${pt(cx - r, cy)}Z`;
export const ellipse = (cx: number, cy: number, rx: number, ry: number) => `M${pt(cx - rx, cy)}A${f(rx)},${f(ry)} 0 1 0 ${pt(cx + rx, cy)}A${f(rx)},${f(ry)} 0 1 0 ${pt(cx - rx, cy)}Z`;

export function rrect(x: number, y: number, w: number, h: number, r: number): string {
  r = Math.min(r, w / 2, h / 2);
  return `M${pt(x + r, y)}H${f(x + w - r)}A${f(r)},${f(r)} 0 0 1 ${pt(x + w, y + r)}V${f(y + h - r)}A${f(r)},${f(r)} 0 0 1 ${pt(x + w - r, y + h)}H${f(x + r)}A${f(r)},${f(r)} 0 0 1 ${pt(x, y + h - r)}V${f(y + r)}A${f(r)},${f(r)} 0 0 1 ${pt(x + r, y)}Z`;
}

/** Regular n-gon / n-point star (inner = ratio of outer radius; 1 = polygon). */
export function star(cx: number, cy: number, r: number, n: number, inner = 0.48, rot = -Math.PI / 2): string {
  const pts: [number, number][] = [];
  const k = inner >= 1 ? n : n * 2;
  for (let i = 0; i < k; i++) {
    const a = rot + (i / k) * Math.PI * 2;
    const rr = inner >= 1 || i % 2 === 0 ? r : r * inner;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return poly(pts);
}

/** Scalloped / wavy circle (badges, flowers, gears with round teeth). */
export function scallop(cx: number, cy: number, r: number, n: number, depth: number, rot = 0): string {
  const pts: [number, number][] = [];
  const steps = n * 8;
  for (let i = 0; i < steps; i++) {
    const a = rot + (i / steps) * Math.PI * 2;
    const rr = r - depth + depth * Math.abs(Math.cos((a - rot) * (n / 2)));
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return poly(pts);
}

/** Gear with square teeth. */
export function gear(cx: number, cy: number, r: number, teeth: number): string {
  const pts: [number, number][] = [];
  for (let i = 0; i < teeth * 4; i++) {
    const a = (i / (teeth * 4)) * Math.PI * 2;
    const rr = i % 4 < 2 ? r : r * 0.8;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return poly(pts);
}

export const heart = (cx: number, cy: number, s: number) =>
  `M${pt(cx, cy + s * 0.9)}C${pt(cx - s * 1.4, cy - s * 0.1)} ${pt(cx - s * 0.7, cy - s * 1.2)} ${pt(cx, cy - s * 0.45)}C${pt(cx + s * 0.7, cy - s * 1.2)} ${pt(cx + s * 1.4, cy - s * 0.1)} ${pt(cx, cy + s * 0.9)}Z`;

export const drop = (cx: number, cy: number, s: number) => `M${pt(cx, cy - s)}C${pt(cx + s * 0.2, cy - s * 0.55)} ${pt(cx + s * 0.75, cy - s * 0.1)} ${pt(cx + s * 0.75, cy + s * 0.35)}A${f(s * 0.75)},${f(s * 0.75)} 0 0 1 ${pt(cx - s * 0.75, cy + s * 0.35)}C${pt(cx - s * 0.75, cy - s * 0.1)} ${pt(cx - s * 0.2, cy - s * 0.55)} ${pt(cx, cy - s)}Z`;

export const leaf = (cx: number, cy: number, s: number, rot = 0) => {
  const c = Math.cos(rot);
  const sn = Math.sin(rot);
  const R = (x: number, y: number) => pt(cx + x * c - y * sn, cy + x * sn + y * c);
  return `M${R(0, -s)}C${R(s * 0.7, -s * 0.5)} ${R(s * 0.7, s * 0.5)} ${R(0, s)}C${R(-s * 0.7, s * 0.5)} ${R(-s * 0.7, -s * 0.5)} ${R(0, -s)}Z`;
};

export const pin = (cx: number, cy: number, s: number) => `M${pt(cx, cy + s * 1.2)}C${pt(cx - s * 0.3, cy + s * 0.6)} ${pt(cx - s, cy + s * 0.1)} ${pt(cx - s, cy - s * 0.25)}A${f(s)},${f(s)} 0 0 1 ${pt(cx + s, cy - s * 0.25)}C${pt(cx + s, cy + s * 0.1)} ${pt(cx + s * 0.3, cy + s * 0.6)} ${pt(cx, cy + s * 1.2)}Z`;

export const shield = (cx: number, cy: number, s: number) => `M${pt(cx, cy - s)}L${pt(cx + s * 0.85, cy - s * 0.65)}C${pt(cx + s * 0.85, cy + s * 0.2)} ${pt(cx + s * 0.4, cy + s * 0.75)} ${pt(cx, cy + s)}C${pt(cx - s * 0.4, cy + s * 0.75)} ${pt(cx - s * 0.85, cy + s * 0.2)} ${pt(cx - s * 0.85, cy - s * 0.65)}Z`;

export const bubble = (x: number, y: number, w: number, h: number) => `${rrect(x, y, w, h, h * 0.3)}M${pt(x + w * 0.22, y + h - 2)}L${pt(x + w * 0.12, y + h + h * 0.32)}L${pt(x + w * 0.42, y + h - 2)}Z`;

export const crescent = (cx: number, cy: number, r: number) => `M${pt(cx + r * 0.2, cy - r)}A${f(r)},${f(r)} 0 1 0 ${pt(cx + r * 0.2, cy + r)}A${f(r * 0.78)},${f(r * 0.78)} 0 1 1 ${pt(cx + r * 0.2, cy - r)}Z`;

export const bolt = (cx: number, cy: number, s: number) => poly([[cx + s * 0.2, cy - s], [cx - s * 0.55, cy + s * 0.12], [cx - s * 0.05, cy + s * 0.12], [cx - s * 0.2, cy + s], [cx + s * 0.55, cy - s * 0.15], [cx + s * 0.05, cy - s * 0.15]]);

export const arrow = (cx: number, cy: number, s: number, rot = 0) => {
  const c = Math.cos(rot);
  const sn = Math.sin(rot);
  const pts: [number, number][] = [[-s, -s * 0.28], [s * 0.15, -s * 0.28], [s * 0.15, -s * 0.7], [s, 0], [s * 0.15, s * 0.7], [s * 0.15, s * 0.28], [-s, s * 0.28]];
  return poly(pts.map(([x, y]) => [cx + x * c - y * sn, cy + x * sn + y * c]));
};

export const check = (cx: number, cy: number, s: number) => poly([[cx - s, cy], [cx - s * 0.62, cy - s * 0.38], [cx - s * 0.25, cy], [cx + s * 0.62, cy - s * 0.85], [cx + s, cy - s * 0.47], [cx - s * 0.25, cy + s * 0.76]]);
export const plus = (cx: number, cy: number, s: number, t = 0.34) => poly([[cx - s * t, cy - s], [cx + s * t, cy - s], [cx + s * t, cy - s * t], [cx + s, cy - s * t], [cx + s, cy + s * t], [cx + s * t, cy + s * t], [cx + s * t, cy + s], [cx - s * t, cy + s], [cx - s * t, cy + s * t], [cx - s, cy + s * t], [cx - s, cy - s * t], [cx - s * t, cy - s * t]]);

/** Cloud from overlapping circles (one path, nonzero fill). */
export const cloud = (cx: number, cy: number, s: number) => [circle(cx - s * 0.5, cy + s * 0.1, s * 0.42), circle(cx, cy - s * 0.2, s * 0.55), circle(cx + s * 0.55, cy + s * 0.12, s * 0.38), rrect(cx - s * 0.9, cy + s * 0.05, s * 1.8, s * 0.5, s * 0.25)].join("");

/** Petal flower (n petals around a centre), e.g. marigold, daisy. */
export function flower(cx: number, cy: number, r: number, n: number, petal = 0.5): string {
  let d = "";
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    d += leaf(cx + Math.cos(a) * r * 0.55, cy + Math.sin(a) * r * 0.55, r * petal, a + Math.PI / 2);
  }
  return d;
}

/** ₹ glyph as filled geometry (no font dependency). */
export function rupee(cx: number, cy: number, s: number): string {
  const x0 = cx - s * 0.5;
  const x1 = cx + s * 0.5;
  const t = s * 0.14;
  return [
    rrect(x0, cy - s, s, t, t / 3),
    rrect(x0, cy - s * 0.62, s, t, t / 3),
    `M${pt(x0, cy - s * 0.86)}H${f(cx - s * 0.05)}A${f(s * 0.42)},${f(s * 0.36)} 0 0 1 ${pt(cx - s * 0.05, cy - s * 0.14)}H${f(x0 + s * 0.05)}V${f(cy - s * 0.28)}H${f(cx - s * 0.05)}A${f(s * 0.24)},${f(s * 0.22)} 0 0 0 ${pt(cx - s * 0.05, cy - s * 0.72)}H${f(x0)}Z`,
    poly([[x0 + s * 0.05, cy - s * 0.2], [x0 + s * 0.28, cy - s * 0.2], [x1 - s * 0.05, cy + s], [x1 - s * 0.32, cy + s]]),
  ].join("");
}

// ---------------------------------------------------------------- lit rendering

export type Finish = "gloss" | "matte" | "glass" | "metal";

export interface Part {
  d: string;
  /** Material: main (recolourable), accent (secondary), white, or dark (details). */
  tone?: "main" | "accent" | "white" | "dark";
  /** Extrusion depth (px, toward bottom-right); 0 = flat inlay on top of other parts. */
  depth?: number;
  opacity?: number;
}

export interface Volume {
  parts: Part[];
  finish?: Finish;
  /** Contact shadow under the object (centre x, y, half width). */
  shadow?: [number, number, number] | null;
}

const uid = (id: string) => id.replace(/[^a-z0-9-]/gi, "").slice(0, 40) || "o";

/**
 * Lit SVG for a volume. Defs come first and their first gradient's stops
 * are LIGHT, BASE, DARK in that order (the recolour slots 0–2).
 */
export function renderVolume(id: string, v: Volume, pal: Pal): string {
  const k = uid(id);
  const finish = v.finish ?? "gloss";
  const glassy = finish === "glass";
  const defs = [
    `<radialGradient id="${k}-m" cx="0.34" cy="0.28" r="0.85"><stop offset="0" stop-color="${pal.light}"/><stop offset="0.5" stop-color="${pal.base}"/><stop offset="1" stop-color="${pal.dark}"/></radialGradient>`,
    `<radialGradient id="${k}-a" cx="0.34" cy="0.28" r="0.85"><stop offset="0" stop-color="${pal.accent}"/><stop offset="1" stop-color="${pal.accentDark}"/></radialGradient>`,
    `<linearGradient id="${k}-h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity="${finish === "matte" ? 0.35 : 0.85}"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>`,
  ];
  if (finish === "metal") defs.push(`<linearGradient id="${k}-s" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity="0.6"/><stop offset="0.45" stop-color="#ffffff" stop-opacity="0"/><stop offset="0.55" stop-color="#ffffff" stop-opacity="0.35"/><stop offset="1" stop-color="#ffffff" stop-opacity="0"/></linearGradient>`);
  const fillOf = (t: Part["tone"]) => (t === "accent" ? `url(#${k}-a)` : t === "white" ? "#ffffff" : t === "dark" ? pal.dark : `url(#${k}-m)`);
  const sideOf = (t: Part["tone"]) => (t === "accent" ? pal.accentDark : t === "white" ? "#cbd5e1" : pal.dark);
  const out: string[] = [];
  const sh = v.shadow === undefined ? [100, 176, 62] : v.shadow;
  if (sh) out.push(`<ellipse cx="${sh[0]}" cy="${sh[1]}" rx="${sh[2]}" ry="${f(sh[2] * 0.16)}" fill="#0f172a" opacity="0.16"/>`);
  for (const p of v.parts) {
    const depth = p.depth ?? 6;
    const op = glassy ? 0.72 : p.opacity ?? 1;
    if (depth > 0) {
      // Extruded side: a few stacked offset copies read as a solid edge.
      const steps = Math.max(1, Math.round(depth / 2.5));
      for (let i = steps; i >= 1; i--) out.push(`<path d="${p.d}" fill="${sideOf(p.tone)}" transform="translate(${f((depth * i) / steps * 0.5)} ${f((depth * i) / steps)})" opacity="${op}"/>`);
    }
    out.push(`<path d="${p.d}" fill="${fillOf(p.tone)}" opacity="${op}"/>`);
    if (depth > 0 && p.tone !== "dark") out.push(`<path d="${p.d}" fill="url(#${k}-h)" opacity="${glassy ? 0.7 : 0.45}" transform="translate(100 60) scale(0.92 0.6) translate(-100 -60)"/>`);
    if (finish === "metal" && depth > 0) out.push(`<path d="${p.d}" fill="url(#${k}-s)"/>`);
  }
  // Specular glint on the main body.
  if (finish !== "matte") out.push(`<ellipse cx="72" cy="58" rx="${glassy ? 16 : 11}" ry="${glassy ? 8 : 6}" fill="#ffffff" opacity="${glassy ? 0.7 : 0.55}" transform="rotate(-30 72 58)"/>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs>${defs.join("")}</defs>${out.join("")}</svg>`;
}

// ---------------------------------------------------------------- iso solids (true 3-face shading)

/** Cube / box in isometric projection: top LIGHT, left BASE, right DARK. */
export function isoBox(id: string, pal: Pal, w = 90, h = 70, d = 90, opts: { y?: number; glass?: boolean } = {}): string {
  const cx = 100;
  const cy = opts.y ?? 112;
  const a = Math.PI / 6;
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const top = (x: number, z: number) => [cx + (x - z) * dx, cy - h / 2 + (x + z) * dy - (w + d) * dy * 0.5] as [number, number];
  const T = [top(0, 0), top(w, 0), top(w, d), top(0, d)];
  const down = (p: [number, number]) => [p[0], p[1] + h] as [number, number];
  const left = [T[3], T[2], down(T[2]), down(T[3])];
  const right = [T[2], T[1], down(T[1]), down(T[2])];
  const op = opts.glass ? ` opacity="0.78"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="${uid(id)}-t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${pal.light}"/><stop offset="0.85" stop-color="${pal.base}"/><stop offset="1" stop-color="${pal.dark}"/></linearGradient></defs><ellipse cx="100" cy="${f(down(T[2])[1] + 6)}" rx="70" ry="10" fill="#0f172a" opacity="0.14"/><path d="${poly(left)}" fill="${pal.base}"${op}/><path d="${poly(right)}" fill="${pal.dark}"${op}/><path d="${poly(T)}" fill="url(#${uid(id)}-t)"${op}/><path d="${poly([T[0], T[1], T[2], T[3]])}" fill="none" stroke="#ffffff" stroke-opacity="0.45" stroke-width="1.5"/></svg>`;
}

/** Cylinder (and with top < 1 a cone frustum; top 0 = cone). */
export function isoCylinder(id: string, pal: Pal, opts: { rx?: number; h?: number; top?: number; y?: number; glass?: boolean } = {}): string {
  const k = uid(id);
  const rx = opts.rx ?? 52;
  const ry = rx * 0.32;
  const h = opts.h ?? 96;
  const topK = opts.top ?? 1;
  const yb = opts.y ?? 150;
  const yt = yb - h;
  const trx = rx * topK;
  const tr = ry * topK;
  const op = opts.glass ? ` opacity="0.8"` : "";
  const body = `M${pt(100 - trx, yt)}L${pt(100 - rx, yb)}A${f(rx)},${f(ry)} 0 0 0 ${pt(100 + rx, yb)}L${pt(100 + trx, yt)}Z`;
  const cap = topK > 0.02 ? `<path d="${ellipse(100, yt, trx, tr)}" fill="${pal.light}"${op}/>` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="${k}-c" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${pal.light}"/><stop offset="0.35" stop-color="${pal.base}"/><stop offset="1" stop-color="${pal.dark}"/></linearGradient></defs><ellipse cx="100" cy="${f(yb + 8)}" rx="${f(rx * 1.25)}" ry="10" fill="#0f172a" opacity="0.14"/><path d="${body}" fill="url(#${k}-c)"${op}/>${cap}<path d="M${pt(100 - rx * 0.55, yt + 8)}L${pt(100 - rx * 0.62, yb - 6)}" stroke="#ffffff" stroke-opacity="0.45" stroke-width="5" stroke-linecap="round"/></svg>`;
}

/** Shaded sphere. */
export function sphere(id: string, pal: Pal, opts: { r?: number; glass?: boolean } = {}): string {
  const k = uid(id);
  const r = opts.r ?? 64;
  const op = opts.glass ? ` opacity="0.82"` : "";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><radialGradient id="${k}-s" cx="0.35" cy="0.3" r="0.8"><stop offset="0" stop-color="${pal.light}"/><stop offset="0.55" stop-color="${pal.base}"/><stop offset="1" stop-color="${pal.dark}"/></radialGradient></defs><ellipse cx="100" cy="${f(100 + r + 8)}" rx="${f(r * 0.85)}" ry="9" fill="#0f172a" opacity="0.16"/><circle cx="100" cy="100" r="${r}" fill="url(#${k}-s)"${op}/><ellipse cx="${f(100 - r * 0.35)}" cy="${f(100 - r * 0.42)}" rx="${f(r * 0.28)}" ry="${f(r * 0.16)}" fill="#ffffff" opacity="0.6" transform="rotate(-30 ${f(100 - r * 0.35)} ${f(100 - r * 0.42)})"/></svg>`;
}

/** Torus seen at an angle (thick ring). */
export function torus(id: string, pal: Pal): string {
  const k = uid(id);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><defs><linearGradient id="${k}-r" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.light}"/><stop offset="0.5" stop-color="${pal.base}"/><stop offset="1" stop-color="${pal.dark}"/></linearGradient></defs><ellipse cx="100" cy="160" rx="70" ry="10" fill="#0f172a" opacity="0.14"/><ellipse cx="100" cy="104" rx="62" ry="40" fill="none" stroke="url(#${k}-r)" stroke-width="30"/><ellipse cx="86" cy="76" rx="22" ry="6" fill="#ffffff" opacity="0.45"/></svg>`;
}

// ---------------------------------------------------------------- pack items

/** One procedural 3D item (markup is generated once when its pack chunk loads). */
export interface Procedural3D {
  /** Unique across packs: `<pack>-<name>`. */
  id: string;
  n: string;
  /** Search words. */
  t: string;
  pack: string;
  svg: string;
}

export interface Pack3D {
  id: string;
  title: string;
  items: Procedural3D[];
}

/** Pack builder: `add(id, name, tags, svg)` keeps ids unique and prefixed. */
export function packBuilder(pack: string) {
  const items: Procedural3D[] = [];
  const add = (id: string, n: string, t: string, svg: string) => {
    items.push({ id: `${pack}-${id}`, n, t, pack, svg });
  };
  /** A lit volume from parts (renderVolume) under this pack's id space. */
  const vol = (id: string, pal: Pal, parts: Part[], finish?: Finish, shadow?: Volume["shadow"]) => renderVolume(`${pack}-${id}`, { parts, finish, shadow }, pal);
  return { items, add, vol };
}
