// Batch 6B: builds Easel's original Graphics library as a static manifest + lazy packs.
//
//   node scripts/build-graphics-manifest.mjs
//
// Writes public/graphics/graphics-v1.json (metadata index: names, sections, tags, palette,
// styles, size) and public/graphics/packs/<section>.json (SVG bodies), fetched only when
// Elements › Graphics (or one of its sections) opens, so no artwork sits in the JS bundle.
//
// Every artwork is drawn here procedurally (clean-room: no third-party assets), with 1–5
// plain hex colours (each a recolour slot) and no script, event handler, href or filter.
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public", "graphics");

// ---------------------------------------------------------------- helpers
const r1 = (n) => Math.round(n * 10) / 10;
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const poly = (pts) => `M${pts.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(" L")}Z`;
const line = (pts) => `M${pts.map(([x, y]) => `${r1(x)} ${r1(y)}`).join(" L")}`;
function starPts(cx, cy, R, r, n, rot = -90) {
  const out = [];
  for (let i = 0; i < n * 2; i++) {
    const a = ((rot + (i * 180) / n) * Math.PI) / 180;
    const rad = i % 2 ? r : R;
    out.push([cx + rad * Math.cos(a), cy + rad * Math.sin(a)]);
  }
  return out;
}
/** Smooth closed path through points (Catmull-Rom → cubic). */
function smoothClosed(pts) {
  const n = pts.length;
  let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n], p3 = pts[(i + 2) % n];
    d += ` C${r1(p1[0] + (p2[0] - p0[0]) / 6)} ${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)} ${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return d + "Z";
}
/** Smooth open path through points. */
function smoothOpen(pts) {
  let d = `M${r1(pts[0][0])} ${r1(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    d += ` C${r1(p1[0] + (p2[0] - p0[0]) / 6)} ${r1(p1[1] + (p2[1] - p0[1]) / 6)} ${r1(p2[0] - (p3[0] - p1[0]) / 6)} ${r1(p2[1] - (p3[1] - p1[1]) / 6)} ${r1(p2[0])} ${r1(p2[1])}`;
  }
  return d;
}
function blob(cx, cy, r, seed, k = 7, amp = 0.28) {
  const rand = rng(seed);
  const pts = [];
  for (let i = 0; i < k; i++) {
    const a = (i / k) * Math.PI * 2;
    const rr = r * (1 - amp / 2 + rand() * amp);
    pts.push([cx + rr * Math.cos(a), cy + rr * Math.sin(a)]);
  }
  return smoothClosed(pts);
}
/** Hand-drawn wobble: jitter each point, smooth through them. */
function wobble(pts, amp, seed) {
  const rand = rng(seed);
  return smoothOpen(pts.map(([x, y]) => [x + (rand() - 0.5) * amp, y + (rand() - 0.5) * amp]));
}
const stroke = (c, w, extra = "") => `fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra}`;
const ring = (n, f) => Array.from({ length: n }, (_, i) => f(i, (i * 360) / n));

// 5-colour palettes (slot order: primary, secondary, accent, light, dark)
const PAL = [
  { name: "Violet", c: ["#7c3aed", "#a78bfa", "#f472b6", "#ede9fe", "#2e1065"] },
  { name: "Ocean", c: ["#0284c7", "#38bdf8", "#facc15", "#e0f2fe", "#0c4a6e"] },
  { name: "Leaf", c: ["#16a34a", "#4ade80", "#f59e0b", "#dcfce7", "#14532d"] },
  { name: "Rose", c: ["#e11d48", "#fb7185", "#f59e0b", "#ffe4e6", "#4c0519"] },
  { name: "Sunset", c: ["#ea580c", "#fb923c", "#facc15", "#ffedd5", "#431407"] },
  { name: "Gold", c: ["#b8860b", "#d4af37", "#7a1f2b", "#f8f0d8", "#1c1917"] },
  { name: "Cobalt", c: ["#1d4ed8", "#60a5fa", "#f97316", "#dbeafe", "#111827"] },
  { name: "Teal", c: ["#0f766e", "#2dd4bf", "#f43f5e", "#ccfbf1", "#042f2e"] },
];

// ---------------------------------------------------------------- sections
const SECTIONS = [
  { id: "featured", label: "Featured & Recommended" },
  { id: "lines", label: "Lines & Dividers" },
  { id: "arrows", label: "Arrows & Pointers" },
  { id: "badges", label: "Badges & Ribbons" },
  { id: "abstract", label: "Abstract & Organic Blobs" },
  { id: "geometric", label: "Geometric & Patterns" },
  { id: "floral", label: "Floral & Botanical" },
  { id: "celebration", label: "Event & Celebration" },
  { id: "business", label: "Business & Infographic" },
  { id: "social", label: "Social & UI Elements" },
  { id: "doodles", label: "Hand-drawn & Doodles" },
  { id: "borders", label: "Decorative Borders & Corners + Stickers & Reactions" },
];

/**
 * A motif: (palette, variant index, seed) → { w, h, body }. Each section has 10 motifs
 * drawn in 3 palettes (30 artworks); `hint` adds styles the colour analysis cannot see.
 */
const MOTIFS = {
  lines: [
    ["Solid rule", "rule line minimal divider", (p) => ({ w: 200, h: 20, body: `<rect x="4" y="8" width="192" height="4" rx="2" fill="${p[0]}"/>` })],
    ["Double rule", "double line classic divider", (p) => ({ w: 200, h: 20, body: `<rect x="2" y="5" width="196" height="3.5" fill="${p[0]}"/><rect x="2" y="12" width="196" height="1.6" fill="${p[1]}"/>` })],
    ["Dashed rule", "dashed line divider", (p) => ({ w: 200, h: 20, body: `<path d="M6 10 H194" ${stroke(p[0], 4, ' stroke-dasharray="14 9"')}/>` })],
    ["Dotted rule", "dotted dots line divider", (p) => ({ w: 200, h: 20, body: ring(13, (i) => `<circle cx="${r1(10 + i * 15)}" cy="10" r="${i === 6 ? 5 : 3}" fill="${i === 6 ? p[2] : p[0]}"/>`).join("") })],
    ["Wave line", "wave wavy line divider water", (p) => ({ w: 200, h: 30, body: `<path d="M2 15 C18 3 32 27 50 15 S82 3 100 15 S132 27 150 15 S182 3 198 15" ${stroke(p[0], 4)}/>` })],
    ["Zigzag line", "zigzag zig zag line divider", (p) => ({ w: 200, h: 24, body: `<path d="${line(ring(17, (i) => [4 + i * 12, i % 2 ? 6 : 18]))}" ${stroke(p[0], 3.5)}/>` })],
    ["Scallop edge", "scallop wave edge trim divider", (p) => ({ w: 200, h: 24, body: `<path d="M2 18 ${ring(10, (i) => `Q${r1(12 + i * 20)} 2 ${r1(22 + i * 20)} 18`).join(" ")}" ${stroke(p[0], 3)}/><circle cx="100" cy="20" r="2.5" fill="${p[2]}"/>` })],
    ["Ornate wedding divider", "ornate wedding elegant flourish divider luxury", (p) => ({ w: 200, h: 40, body: `<path d="M8 20 H72 M128 20 H192" ${stroke(p[0], 1.8)}/><path d="M100 20 C88 4 74 8 78 18 C81 26 90 24 88 18 M100 20 C112 4 126 8 122 18 C119 26 110 24 112 18 M100 20 C88 36 74 32 78 22 M100 20 C112 36 126 32 122 22" ${stroke(p[0], 2)}/><path d="M100 10 L106 20 L100 30 L94 20Z" fill="${p[1]}"/><circle cx="8" cy="20" r="2.5" fill="${p[1]}"/><circle cx="192" cy="20" r="2.5" fill="${p[1]}"/>` })],
    ["Leaf vine divider", "leaf vine botanical divider", (p) => ({ w: 200, h: 36, body: `<path d="M4 18 C50 8 150 28 196 18" ${stroke(p[4], 2)}/>${ring(6, (i) => { const x = 22 + i * 30; const y = 14 + (i % 2 ? 6 : -2); return `<path d="M${x} ${y} C${x + 6} ${y - 12} ${x + 16} ${y - 10} ${x + 18} ${y - 4} C${x + 12} ${y + 2} ${x + 4} ${y + 2} ${x} ${y}Z" fill="${i % 2 ? p[1] : p[0]}"/>`; }).join("")}` })],
    ["Art deco divider", "art deco fan gatsby divider vintage", (p) => ({ w: 200, h: 40, body: `<path d="M4 30 H80 M120 30 H196" ${stroke(p[0], 2)}/>${ring(7, (i) => { const a = ((-150 + i * 20) * Math.PI) / 180; return `<path d="M100 32 L${r1(100 + 24 * Math.cos(a))} ${r1(32 + 24 * Math.sin(a))}" ${stroke(i % 2 ? p[1] : p[0], 2.2)}/>`; }).join("")}<circle cx="100" cy="32" r="5" fill="${p[2]}"/>` })],
  ],
  arrows: [
    ["Straight arrow", "arrow straight right direction", (p) => ({ w: 200, h: 60, body: `<path d="M10 30 H170" ${stroke(p[0], 8)}/><path d="M160 10 L192 30 L160 50Z" fill="${p[0]}"/>` })],
    ["Curved arrow", "arrow curved arc bend", (p) => ({ w: 120, h: 100, body: `<path d="M14 88 C14 40 44 20 92 22" ${stroke(p[0], 7)}/><path d="M84 6 L112 22 L84 38Z" fill="${p[1]}"/>` })],
    ["Swoosh arrow", "swoosh sweep arrow dynamic", (p) => ({ w: 160, h: 100, body: `<path d="M8 84 C40 30 96 16 138 28 L132 12 L156 38 L124 52 L130 38 C92 28 46 44 8 84Z" fill="${p[0]}"/><path d="M8 84 C36 50 70 38 100 36" ${stroke(p[1], 3)}/>` })],
    ["Sketch loop arrow", "sketch hand drawn loop arrow doodle", (p, v) => ({ w: 120, h: 100, hint: ["hand-drawn"], body: `<path d="${wobble([[8, 84], [30, 88], [44, 70], [34, 56], [22, 66], [36, 80], [64, 66], [88, 36], [102, 18]], 3, 11 + v)}" ${stroke(p[0], 4)}/><path d="M88 18 L104 16 L104 32" ${stroke(p[0], 4)}/>` })],
    ["Double curve arrow", "double headed curved arrow swap exchange", (p) => ({ w: 200, h: 80, body: `<path d="M24 50 C60 10 140 10 176 50" ${stroke(p[0], 6)}/><path d="M10 40 L30 66 L38 38Z M190 40 L170 66 L162 38Z" fill="${p[1]}"/>` })],
    ["U-turn arrow", "u turn return back arrow", (p) => ({ w: 120, h: 120, body: `<path d="M24 110 V50 A36 36 0 0 1 96 50 V76" ${stroke(p[0], 10)}/><path d="M78 72 L96 102 L114 72Z" fill="${p[2]}"/>` })],
    ["Circular arrow", "circular refresh cycle loop arrow", (p) => ({ w: 100, h: 100, body: `<path d="M80 50 A30 30 0 1 1 64 23" ${stroke(p[0], 8)}/><path d="M54 8 L80 20 L60 40Z" fill="${p[0]}"/><circle cx="50" cy="50" r="7" fill="${p[2]}"/>` })],
    ["Callout pointer", "callout pointer label tag arrow", (p) => ({ w: 160, h: 80, body: `<path d="M8 12 H112 L152 40 L112 68 H8Z" fill="${p[0]}"/><rect x="18" y="30" width="64" height="6" rx="3" fill="${p[3]}"/><rect x="18" y="44" width="44" height="6" rx="3" fill="${p[3]}"/>` })],
    ["Dashed path arrow", "dashed path route journey arrow", (p) => ({ w: 200, h: 100, body: `<path d="M10 86 C50 86 50 20 100 30 S150 80 176 30" ${stroke(p[0], 4, ' stroke-dasharray="10 8"')}/><path d="M164 26 L186 16 L182 40Z" fill="${p[2]}"/><circle cx="10" cy="86" r="7" fill="${p[1]}"/>` })],
    ["Chevron arrows", "chevron fast forward next arrows", (p) => ({ w: 160, h: 60, body: ring(3, (i) => `<path d="M${10 + i * 44} 6 H${30 + i * 44} L${54 + i * 44} 30 L${30 + i * 44} 54 H${10 + i * 44} L${34 + i * 44} 30Z" fill="${p[i]}"/>`).join("") })],
  ],
  badges: [
    ["Starburst seal", "seal starburst sale badge sticker", (p) => ({ w: 100, h: 100, body: `<path d="${poly(starPts(50, 50, 48, 40, 16))}" fill="${p[0]}"/><circle cx="50" cy="50" r="30" fill="${p[3]}"/><circle cx="50" cy="50" r="24" ${stroke(p[0], 2.5, ' stroke-dasharray="3 3"')}/>` })],
    ["Sunburst badge", "sunburst rays badge retro", (p) => ({ w: 100, h: 100, body: `${ring(12, (i, a) => `<path d="M50 50 L${r1(50 + 50 * Math.cos(((a - 7) * Math.PI) / 180))} ${r1(50 + 50 * Math.sin(((a - 7) * Math.PI) / 180))} L${r1(50 + 50 * Math.cos(((a + 7) * Math.PI) / 180))} ${r1(50 + 50 * Math.sin(((a + 7) * Math.PI) / 180))}Z" fill="${p[1]}"/>`).join("")}<circle cx="50" cy="50" r="28" fill="${p[0]}"/><circle cx="50" cy="50" r="20" fill="${p[3]}"/>` })],
    ["Ribbon banner", "ribbon banner title label", (p) => ({ w: 200, h: 70, body: `<path d="M0 24 H32 V62 H0 L12 43Z M200 24 H168 V62 H200 L188 43Z" fill="${p[4]}"/><path d="M32 62 L42 52 V62Z M168 62 L158 52 V62Z" fill="${p[2]}"/><rect x="20" y="10" width="160" height="42" fill="${p[0]}"/>` })],
    ["Laurel wreath", "laurel wreath award winner olive", (p) => ({ w: 100, h: 100, body: `<path d="M30 88 C10 70 10 34 30 14 M70 88 C90 70 90 34 70 14" ${stroke(p[4], 2.5)}/>${ring(5, (i) => { const y = 78 - i * 14; return `<ellipse cx="${18 + Math.abs(2 - i) * 2}" cy="${y}" rx="5" ry="10" transform="rotate(-35 ${18 + Math.abs(2 - i) * 2} ${y})" fill="${p[0]}"/><ellipse cx="${82 - Math.abs(2 - i) * 2}" cy="${y}" rx="5" ry="10" transform="rotate(35 ${82 - Math.abs(2 - i) * 2} ${y})" fill="${p[0]}"/>`; }).join("")}<path d="${poly(starPts(50, 50, 14, 6, 5))}" fill="${p[2]}"/>` })],
    ["Promo tag", "promo sale price tag offer", (p) => ({ w: 120, h: 70, body: `<path d="M4 8 H88 L116 35 L88 62 H4Z" fill="${p[0]}"/><circle cx="90" cy="35" r="6" fill="${p[3]}"/><rect x="16" y="24" width="50" height="8" rx="4" fill="${p[3]}"/><rect x="16" y="38" width="34" height="8" rx="4" fill="${p[1]}"/>` })],
    ["Shield crest", "shield crest security badge emblem", (p) => ({ w: 90, h: 100, body: `<path d="M45 4 L84 16 V46 C84 72 66 88 45 96 C24 88 6 72 6 46 V16Z" fill="${p[0]}"/><path d="M45 14 L74 23 V46 C74 66 61 78 45 85Z" fill="${p[1]}"/><path d="${poly(starPts(45, 46, 16, 7, 5))}" fill="${p[3]}"/>` })],
    ["Rosette", "rosette award prize medal ribbon", (p) => ({ w: 100, h: 100, body: `<path d="M36 56 L24 96 L38 88 L46 98 L52 62Z M64 56 L76 96 L62 88 L54 98 L48 62Z" fill="${p[2]}"/><path d="${poly(starPts(50, 40, 36, 30, 18))}" fill="${p[0]}"/><circle cx="50" cy="40" r="24" fill="${p[1]}"/><circle cx="50" cy="40" r="15" fill="${p[3]}"/>` })],
    ["Stamp circle", "stamp circle seal approved badge", (p) => ({ w: 100, h: 100, body: `<circle cx="50" cy="50" r="46" ${stroke(p[0], 4)}/><circle cx="50" cy="50" r="38" ${stroke(p[0], 1.5, ' stroke-dasharray="2 4"')}/><path d="M30 52 L44 64 L70 36" ${stroke(p[2], 7)}/>` })],
    ["Hexagon badge", "hexagon badge emblem tech", (p) => ({ w: 100, h: 100, body: `<path d="${poly(ring(6, (i, a) => [50 + 46 * Math.cos(((a - 90) * Math.PI) / 180), 50 + 46 * Math.sin(((a - 90) * Math.PI) / 180)]))}" fill="${p[0]}"/><path d="${poly(ring(6, (i, a) => [50 + 34 * Math.cos(((a - 90) * Math.PI) / 180), 50 + 34 * Math.sin(((a - 90) * Math.PI) / 180)]))}" fill="${p[1]}"/><circle cx="50" cy="50" r="12" fill="${p[3]}"/>` })],
    ["Award medal", "medal award first place gold winner", (p) => ({ w: 80, h: 110, body: `<path d="M18 4 H36 L48 44 H30Z M62 4 H44 L32 44 H50Z" fill="${p[2]}"/><circle cx="40" cy="72" r="32" fill="${p[0]}"/><circle cx="40" cy="72" r="23" fill="${p[1]}"/><path d="${poly(starPts(40, 72, 13, 6, 5))}" fill="${p[3]}"/>` })],
  ],
  abstract: [
    ["Liquid blob", "blob organic liquid abstract shape", (p, v) => ({ w: 100, h: 100, body: `<path d="${blob(50, 50, 44, 101 + v)}" fill="${p[0]}"/>` })],
    ["Layered blobs", "layered blobs organic abstract", (p, v) => ({ w: 100, h: 100, body: `<path d="${blob(50, 52, 46, 201 + v)}" fill="${p[3]}"/><path d="${blob(54, 48, 32, 301 + v)}" fill="${p[1]}"/><path d="${blob(46, 54, 16, 401 + v)}" fill="${p[0]}"/>` })],
    ["Stacked arches", "arches arch rainbow boho abstract", (p) => ({ w: 120, h: 70, body: ring(4, (i) => `<path d="M${12 + i * 12} 66 A${48 - i * 12} ${48 - i * 12} 0 0 1 ${108 - i * 12} 66" ${stroke(p[i], 10, "").replace(' stroke-linecap="round"', ' stroke-linecap="butt"')}/>`).join("") })],
    ["Riso circles", "risograph circles overlap abstract print", (p) => ({ w: 120, h: 100, body: `<circle cx="44" cy="50" r="34" fill="${p[0]}"/><circle cx="76" cy="50" r="34" fill="${p[1]}" fill-opacity="0.85"/><circle cx="60" cy="30" r="12" fill="${p[2]}"/>` })],
    ["Gradient orb", "gradient orb sphere glow abstract", (p, v, id) => ({ w: 100, h: 100, hint: ["gradient"], body: `<defs><linearGradient id="g-${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${p[2]}"/><stop offset="1" stop-color="${p[0]}"/></linearGradient></defs><circle cx="50" cy="50" r="44" fill="url(#g-${id})"/>` })],
    ["Gradient blob", "gradient blob organic fluid abstract", (p, v, id) => ({ w: 100, h: 100, hint: ["gradient"], body: `<defs><linearGradient id="g-${id}" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="${p[1]}"/><stop offset="1" stop-color="${p[2]}"/></linearGradient></defs><path d="${blob(50, 50, 44, 501 + v, 6, 0.36)}" fill="url(#g-${id})"/>` })],
    ["Half moons", "half circles semicircle abstract mid century", (p) => ({ w: 100, h: 100, body: `<path d="M10 50 A40 40 0 0 1 90 50Z" fill="${p[0]}"/><path d="M10 54 A40 40 0 0 0 90 54Z" fill="${p[1]}"/><circle cx="50" cy="52" r="8" fill="${p[3]}"/>` })],
    ["Organic wave", "organic wave flow abstract shape", (p) => ({ w: 160, h: 80, body: `<path d="M4 50 C30 10 60 70 90 34 C112 8 140 24 156 40 V76 H4Z" fill="${p[1]}"/><path d="M4 62 C40 30 70 82 104 50 C124 32 144 44 156 56 V76 H4Z" fill="${p[0]}"/>` })],
    ["Pebble cluster", "pebbles stones organic cluster abstract", (p, v) => ({ w: 120, h: 90, body: `<path d="${blob(36, 50, 28, 601 + v)}" fill="${p[0]}"/><path d="${blob(80, 40, 22, 701 + v)}" fill="${p[1]}"/><path d="${blob(88, 72, 12, 801 + v)}" fill="${p[2]}"/>` })],
    ["Abstract squiggle shape", "squiggle shape abstract playful", (p, v) => ({ w: 100, h: 100, body: `<path d="${blob(50, 50, 40, 901 + v, 9, 0.4)}" fill="${p[3]}"/><path d="M18 60 C30 30 44 70 56 40 S78 50 86 30" ${stroke(p[0], 6)}/>` })],
  ],
  geometric: [
    ["Memphis accents", "memphis retro 80s geometric pattern", (p) => ({ w: 120, h: 100, body: `<path d="M10 30 C20 18 30 42 40 30 S60 18 70 30" ${stroke(p[0], 4)}/><path d="M80 60 L104 60 L92 40Z" fill="${p[1]}"/><circle cx="28" cy="74" r="10" fill="${p[2]}"/>${ring(9, (i) => `<circle cx="${70 + (i % 3) * 10}" cy="${78 + Math.floor(i / 3) * 7}" r="2" fill="${p[4]}"/>`).join("")}` })],
    ["Dot grid", "dot grid pattern halftone geometric", (p) => ({ w: 100, h: 100, body: ring(25, (i) => `<circle cx="${10 + (i % 5) * 20}" cy="${10 + Math.floor(i / 5) * 20}" r="${4 + ((i * 7) % 3)}" fill="${i % 4 === 0 ? p[1] : p[0]}"/>`).join("") })],
    ["Chevron pattern", "chevron zigzag pattern stripes geometric", (p) => ({ w: 100, h: 100, body: ring(5, (i) => `<path d="${line(ring(6, (j) => [j * 20, 14 + i * 18 + (j % 2 ? -8 : 8)]))}" ${stroke(p[i % 2], 5)}/>`).join("") })],
    ["Checkerboard", "checker checkerboard grid pattern geometric", (p) => ({ w: 100, h: 100, body: ring(16, (i) => `<rect x="${(i % 4) * 25}" y="${Math.floor(i / 4) * 25}" width="25" height="25" fill="${(i + Math.floor(i / 4)) % 2 ? p[0] : p[3]}"/>`).join("") })],
    ["Concentric squares", "concentric squares geometric optical", (p) => ({ w: 100, h: 100, body: ring(4, (i) => `<rect x="${6 + i * 11}" y="${6 + i * 11}" width="${88 - i * 22}" height="${88 - i * 22}" fill="${p[i % 4]}"/>`).join("") })],
    ["Burst lines", "burst rays lines radial geometric", (p) => ({ w: 100, h: 100, body: ring(16, (i, a) => { const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180); return `<path d="M${r1(50 + 16 * c)} ${r1(50 + 16 * s)} L${r1(50 + 46 * c)} ${r1(50 + 46 * s)}" ${stroke(i % 2 ? p[1] : p[0], 4)}/>`; }).join("") })],
    ["Triangle mosaic", "triangles mosaic pattern geometric", (p) => ({ w: 120, h: 100, body: ring(12, (i) => { const x = (i % 4) * 30, y = Math.floor(i / 4) * 33; return `<path d="M${x} ${y + 33} L${x + 15} ${y} L${x + 30} ${y + 33}Z" fill="${p[i % 3]}"/>`; }).join("") })],
    ["Circle grid", "circles grid pattern geometric bauhaus", (p) => ({ w: 100, h: 100, body: ring(9, (i) => { const x = 17 + (i % 3) * 33, y = 17 + Math.floor(i / 3) * 33; return i % 2 ? `<circle cx="${x}" cy="${y}" r="14" fill="${p[0]}"/>` : `<path d="M${x - 14} ${y} A14 14 0 0 1 ${x + 14} ${y}Z" fill="${p[1]}"/>`; }).join("") })],
    ["Diagonal stripes", "stripes diagonal pattern geometric", (p) => ({ w: 100, h: 100, body: `<rect width="100" height="100" fill="${p[3]}"/>${ring(7, (i) => `<path d="M${-40 + i * 24} 100 L${i * 24 + 10} 0" ${stroke(p[0], 7).replace(' stroke-linecap="round"', "")}/>`).join("")}` })],
    ["Hexagon cluster", "hexagon honeycomb cluster geometric", (p) => ({ w: 110, h: 100, body: [[32, 30], [74, 30], [53, 66], [95, 66], [11, 66]].map(([x, y], i) => `<path d="${poly(ring(6, (j, a) => [x + 20 * Math.cos((a * Math.PI) / 180), y + 20 * Math.sin((a * Math.PI) / 180)]))}" fill="${p[i % 3]}"/>`).join("") })],
  ],
  floral: [
    ["Single leaf", "leaf green nature botanical", (p) => ({ w: 80, h: 100, body: `<path d="M40 96 C8 70 8 30 40 4 C72 30 72 70 40 96Z" fill="${p[0]}"/><path d="M40 92 V12 M40 40 L26 28 M40 56 L56 42 M40 72 L26 60" ${stroke(p[3], 2.5)}/>` })],
    ["Sprig", "sprig branch stem botanical leaves", (p) => ({ w: 100, h: 100, body: `<path d="M20 92 C40 66 58 42 82 12" ${stroke(p[4], 3)}/>${[[36, 70, -1], [50, 52, 1], [64, 34, -1], [44, 62, 1], [58, 44, -1]].map(([x, y, s], i) => `<ellipse cx="${x + s * 8}" cy="${y}" rx="6" ry="12" transform="rotate(${s * 50} ${x + s * 8} ${y})" fill="${i % 2 ? p[1] : p[0]}"/>`).join("")}` })],
    ["Leaf wreath", "wreath circle leaves botanical frame", (p) => ({ w: 100, h: 100, body: `<circle cx="50" cy="50" r="34" ${stroke(p[4], 2)}/>${ring(14, (i, a) => { const x = 50 + 34 * Math.cos((a * Math.PI) / 180), y = 50 + 34 * Math.sin((a * Math.PI) / 180); return `<ellipse cx="${r1(x)}" cy="${r1(y)}" rx="4.5" ry="9" transform="rotate(${r1(a + 45)} ${r1(x)} ${r1(y)})" fill="${i % 2 ? p[1] : p[0]}"/>`; }).join("")}` })],
    ["Bloom", "flower bloom petals floral", (p) => ({ w: 100, h: 100, body: `${ring(8, (i, a) => `<ellipse cx="50" cy="26" rx="11" ry="22" transform="rotate(${a} 50 50)" fill="${i % 2 ? p[1] : p[0]}"/>`).join("")}<circle cx="50" cy="50" r="12" fill="${p[2]}"/>` })],
    ["Tulip", "tulip flower spring floral", (p) => ({ w: 70, h: 110, body: `<path d="M35 104 V54" ${stroke(p[4], 3)}/><path d="M35 80 C20 76 14 64 16 56 C28 60 34 70 35 80Z" fill="${p[1]}"/><path d="M14 20 L24 32 L35 16 L46 32 L56 20 C58 46 50 58 35 58 C20 58 12 46 14 20Z" fill="${p[0]}"/>` })],
    ["Tropical frond", "tropical palm frond monstera leaf jungle", (p) => ({ w: 100, h: 110, body: `<path d="M50 106 C50 70 46 40 50 6" ${stroke(p[4], 3)}/>${ring(6, (i) => { const y = 20 + i * 13; return `<path d="M50 ${y} C30 ${y - 6} 14 ${y + 4} 8 ${y + 14} C24 ${y + 12} 38 ${y + 8} 50 ${y + 6}Z M50 ${y} C70 ${y - 6} 86 ${y + 4} 92 ${y + 14} C76 ${y + 12} 62 ${y + 8} 50 ${y + 6}Z" fill="${i % 2 ? p[1] : p[0]}"/>`; }).join("")}` })],
    ["Trailing vine", "vine trailing ivy botanical", (p) => ({ w: 160, h: 80, body: `<path d="M4 20 C40 70 80 0 120 50 S150 60 156 40" ${stroke(p[4], 2.5)}/>${[[24, 40], [52, 44], [84, 28], [112, 44], [140, 52]].map(([x, y], i) => `<path d="M${x} ${y} C${x - 10} ${y - 14} ${x + 6} ${y - 18} ${x + 8} ${y - 6} C${x + 8} ${y} ${x + 2} ${y + 2} ${x} ${y}Z" fill="${i % 2 ? p[0] : p[1]}"/>`).join("")}` })],
    ["Daisy", "daisy flower simple floral", (p) => ({ w: 100, h: 100, body: `${ring(12, (i, a) => `<ellipse cx="50" cy="24" rx="7" ry="20" transform="rotate(${a} 50 50)" fill="${p[3]}"/>`).join("")}<circle cx="50" cy="50" r="13" fill="${p[2]}"/>` })],
    ["Rose", "rose flower romantic floral love", (p) => ({ w: 100, h: 100, body: `<circle cx="50" cy="46" r="34" fill="${p[0]}"/><path d="M50 46 C50 36 62 36 62 46 C62 58 40 60 38 46 C36 28 66 26 70 46 C74 66 32 72 28 46" ${stroke(p[4], 3)}/><path d="M30 80 C22 92 12 90 10 84 C18 78 26 78 30 80Z M70 80 C78 92 88 90 90 84 C82 78 74 78 70 80Z" fill="${p[1]}"/>` })],
    ["Floral corner", "floral corner flowers botanical ornament", (p) => ({ w: 100, h: 100, body: `<path d="M4 96 C10 50 50 10 96 4" ${stroke(p[4], 2)}/>${[[22, 64], [44, 36], [70, 18]].map(([x, y], i) => `${ring(5, (j, a) => `<ellipse cx="${x}" cy="${y - 7}" rx="4.5" ry="8" transform="rotate(${a} ${x} ${y})" fill="${i === 1 ? p[1] : p[0]}"/>`).join("")}<circle cx="${x}" cy="${y}" r="3.5" fill="${p[2]}"/>`).join("")}` })],
  ],
  celebration: [
    ["Mandala", "mandala festive ornament indian rangoli", (p) => ({ w: 100, h: 100, body: `${ring(12, (i, a) => `<ellipse cx="50" cy="20" rx="7" ry="16" transform="rotate(${a} 50 50)" fill="${p[0]}"/>`).join("")}${ring(8, (i, a) => `<ellipse cx="50" cy="32" rx="6" ry="11" transform="rotate(${a + 22.5} 50 50)" fill="${p[1]}"/>`).join("")}<circle cx="50" cy="50" r="12" fill="${p[2]}"/><circle cx="50" cy="50" r="5" fill="${p[3]}"/>` })],
    ["Corner ornament", "corner ornament luxury wedding flourish", (p) => ({ w: 100, h: 100, body: `<path d="M6 94 V30 C6 14 14 6 30 6 H94" ${stroke(p[0], 2.5)}/><path d="M16 84 V36 C16 24 24 16 36 16 H84" ${stroke(p[0], 1.2)}/><path d="M30 30 C40 20 54 26 48 36 C42 44 34 38 38 32" ${stroke(p[1], 2.5)}/><circle cx="30" cy="30" r="4" fill="${p[2]}"/>` })],
    ["Confetti", "confetti party celebrate festive", (p, v) => { const rand = rng(1300 + v); return { w: 100, h: 100, body: ring(14, (i) => { const x = r1(8 + rand() * 84), y = r1(8 + rand() * 84), c = p[i % 4]; return i % 3 ? `<rect x="${x}" y="${y}" width="9" height="4" rx="2" transform="rotate(${Math.round(rand() * 180)} ${x} ${y})" fill="${c}"/>` : `<circle cx="${x}" cy="${y}" r="3" fill="${c}"/>`; }).join("") }; }],
    ["Balloons", "balloons party birthday celebration", (p) => ({ w: 100, h: 110, body: [[34, 38, 0], [62, 32, 1], [50, 52, 2]].map(([x, y, i]) => `<path d="M${x} ${y + 24} C${x - 4} ${y + 44} ${x + 8} ${y + 56} 50 106" ${stroke(p[4], 1.5)}/><ellipse cx="${x}" cy="${y}" rx="18" ry="22" fill="${p[i]}"/><ellipse cx="${x - 6}" cy="${y - 8}" rx="4" ry="7" fill="${p[3]}"/>`).join("") })],
    ["Crown", "crown king queen royal luxury", (p) => ({ w: 110, h: 80, body: `<path d="M10 66 L6 20 L32 40 L55 8 L78 40 L104 20 L100 66Z" fill="${p[0]}"/><rect x="10" y="62" width="90" height="12" rx="3" fill="${p[1]}"/><circle cx="55" cy="44" r="7" fill="${p[2]}"/><circle cx="30" cy="54" r="4" fill="${p[3]}"/><circle cx="80" cy="54" r="4" fill="${p[3]}"/>` })],
    ["Sparkle trio", "sparkles shine magic twinkle stars", (p) => ({ w: 100, h: 100, body: [[40, 40, 30, 0], [76, 72, 16, 1], [74, 18, 10, 2]].map(([x, y, s, i]) => `<path d="M${x} ${y - s} C${x + s * 0.1} ${y - s * 0.1} ${x + s * 0.1} ${y - s * 0.1} ${x + s} ${y} C${x + s * 0.1} ${y + s * 0.1} ${x + s * 0.1} ${y + s * 0.1} ${x} ${y + s} C${x - s * 0.1} ${y + s * 0.1} ${x - s * 0.1} ${y + s * 0.1} ${x - s} ${y} C${x - s * 0.1} ${y - s * 0.1} ${x - s * 0.1} ${y - s * 0.1} ${x} ${y - s}Z" fill="${p[i]}"/>`).join("") })],
    ["Diya lamp", "diya lamp diwali festival light", (p) => ({ w: 100, h: 90, body: `<path d="M50 6 C60 20 62 30 50 40 C38 30 40 20 50 6Z" fill="${p[2]}"/><path d="M50 18 C55 26 55 32 50 36 C45 32 45 26 50 18Z" fill="${p[3]}"/><path d="M8 50 H92 C88 72 72 84 50 84 C28 84 12 72 8 50Z" fill="${p[0]}"/><path d="M20 58 H80" ${stroke(p[1], 3, ' stroke-dasharray="4 5"')}/>` })],
    ["Fireworks", "fireworks burst celebration new year", (p) => ({ w: 100, h: 100, body: `${ring(12, (i, a) => { const c = Math.cos((a * Math.PI) / 180), s = Math.sin((a * Math.PI) / 180); return `<path d="M${r1(50 + 12 * c)} ${r1(50 + 12 * s)} L${r1(50 + 40 * c)} ${r1(50 + 40 * s)}" ${stroke(p[i % 3], 3.5)}/><circle cx="${r1(50 + 46 * c)}" cy="${r1(50 + 46 * s)}" r="2.5" fill="${p[i % 3]}"/>`; }).join("")}` })],
    ["Wedding rings", "wedding rings engagement marriage love", (p) => ({ w: 110, h: 80, body: `<circle cx="42" cy="46" r="26" ${stroke(p[0], 7)}/><circle cx="68" cy="46" r="26" ${stroke(p[1], 7)}/><path d="M36 14 L42 6 L48 14 L42 22Z" fill="${p[2]}"/>` })],
    ["Gift box", "gift present box birthday surprise", (p) => ({ w: 100, h: 100, body: `<rect x="12" y="40" width="76" height="54" rx="4" fill="${p[0]}"/><rect x="6" y="28" width="88" height="16" rx="3" fill="${p[1]}"/><rect x="44" y="28" width="12" height="66" fill="${p[2]}"/><path d="M50 28 C34 4 18 18 34 28 M50 28 C66 4 82 18 66 28" ${stroke(p[2], 5)}/>` })],
  ],
  business: [
    ["Growth chart", "growth chart bars arrow increase business", (p) => ({ w: 110, h: 100, body: `${[22, 40, 58, 76].map((h, i) => `<rect x="${12 + i * 22}" y="${92 - h}" width="16" height="${h}" rx="2" fill="${i === 3 ? p[0] : p[1]}"/>`).join("")}<path d="M10 64 L40 44 L60 52 L96 18" ${stroke(p[2], 4)}/><path d="M84 14 L100 14 L100 30" ${stroke(p[2], 4)}/>` })],
    ["Target goal", "target goal bullseye aim objective", (p) => ({ w: 100, h: 100, body: `<circle cx="46" cy="54" r="40" fill="${p[0]}"/><circle cx="46" cy="54" r="28" fill="${p[3]}"/><circle cx="46" cy="54" r="16" fill="${p[0]}"/><path d="M46 54 L90 10" ${stroke(p[4], 4)}/><path d="M82 6 L94 6 L94 18" fill="${p[2]}"/>` })],
    ["Milestone flag", "milestone flag goal achievement", (p) => ({ w: 90, h: 100, body: `<path d="M18 96 V8" ${stroke(p[4], 4)}/><path d="M20 10 H76 L64 28 L76 46 H20Z" fill="${p[0]}"/><ellipse cx="18" cy="96" rx="14" ry="3" fill="${p[1]}"/>` })],
    ["Idea bulb", "idea lightbulb creative think innovation", (p) => ({ w: 80, h: 110, body: `<path d="M40 8 A30 30 0 0 1 58 62 V74 H22 V62 A30 30 0 0 1 40 8Z" fill="${p[2]}"/><rect x="24" y="76" width="32" height="8" rx="2" fill="${p[1]}"/><rect x="28" y="88" width="24" height="8" rx="2" fill="${p[4]}"/>${ring(5, (i, a) => `<path d="M${r1(40 + 36 * Math.cos(((a * 0.5 - 180) * Math.PI) / 180))} ${r1(38 + 36 * Math.sin(((a * 0.5 - 180) * Math.PI) / 180))} l${r1(-6 * Math.cos(((a * 0.5) * Math.PI) / 180))} ${r1(-6 * Math.sin(((a * 0.5 - 180) * Math.PI) / 180) * -1)}" ${stroke(p[2], 3)}/>`).join("")}` })],
    ["Checklist", "checklist tasks todo list done", (p) => ({ w: 90, h: 100, body: `<rect x="8" y="6" width="74" height="88" rx="8" fill="${p[3]}"/>${[0, 1, 2].map((i) => `<rect x="18" y="${22 + i * 24}" width="12" height="12" rx="3" fill="${p[0]}"/><path d="M20 ${28 + i * 24} L24 ${32 + i * 24} L30 ${24 + i * 24}" ${stroke(p[3], 2.5)}/><rect x="36" y="${24 + i * 24}" width="${36 - i * 8}" height="7" rx="3.5" fill="${p[1]}"/>`).join("")}` })],
    ["Pie chart", "pie chart data share percentage", (p) => ({ w: 100, h: 100, body: `<circle cx="50" cy="50" r="40" fill="${p[1]}"/><path d="M50 50 V10 A40 40 0 0 1 88 62Z" fill="${p[0]}"/><path d="M54 46 V6 A40 40 0 0 1 92 58Z" fill="${p[2]}" transform="translate(4 -4) scale(0.98)"/>` })],
    ["Gear", "gear settings process cog engineering", (p) => ({ w: 100, h: 100, body: `<path d="${poly(ring(16, (i, a) => { const rr = i % 2 ? 34 : 44; return [50 + rr * Math.cos((a * Math.PI) / 180), 50 + rr * Math.sin((a * Math.PI) / 180)]; }))}" fill="${p[0]}"/><circle cx="50" cy="50" r="16" fill="${p[3]}"/>` })],
    ["Launch rocket", "rocket launch startup growth", (p) => ({ w: 80, h: 110, body: `<path d="M40 4 C58 20 62 48 54 74 H26 C18 48 22 20 40 4Z" fill="${p[3]}"/><circle cx="40" cy="38" r="9" fill="${p[1]}"/><path d="M26 56 L12 76 L26 74Z M54 56 L68 76 L54 74Z" fill="${p[0]}"/><path d="M30 76 Q40 106 50 76Z" fill="${p[2]}"/>` })],
    ["Trophy", "trophy cup winner award success", (p) => ({ w: 90, h: 100, body: `<path d="M22 8 H68 V34 A23 23 0 0 1 22 34Z" fill="${p[0]}"/><path d="M22 16 H8 C8 34 16 40 24 40 M68 16 H82 C82 34 74 40 66 40" ${stroke(p[0], 5)}/><rect x="40" y="56" width="10" height="18" fill="${p[1]}"/><rect x="24" y="74" width="42" height="16" rx="3" fill="${p[4]}"/>` })],
    ["Calendar", "calendar date schedule event plan", (p) => ({ w: 90, h: 100, body: `<rect x="6" y="14" width="78" height="80" rx="8" fill="${p[3]}"/><rect x="6" y="14" width="78" height="22" rx="8" fill="${p[0]}"/><rect x="22" y="6" width="6" height="16" rx="3" fill="${p[4]}"/><rect x="62" y="6" width="6" height="16" rx="3" fill="${p[4]}"/>${ring(9, (i) => `<rect x="${16 + (i % 3) * 22}" y="${44 + Math.floor(i / 3) * 16}" width="14" height="10" rx="2" fill="${i === 4 ? p[2] : p[1]}"/>`).join("")}` })],
  ],
  social: [
    ["Cursor pointer", "cursor pointer mouse click ui", (p) => ({ w: 80, h: 100, body: `<path d="M12 6 L68 58 L42 60 L56 90 L44 96 L30 66 L12 84Z" fill="${p[4]}"/><path d="M18 20 L56 54 L38 56" ${stroke(p[3], 2)}/>` })],
    ["Pill button", "button pill cta ui click", (p) => ({ w: 180, h: 64, body: `<rect x="4" y="6" width="172" height="52" rx="26" fill="${p[0]}"/><rect x="36" y="27" width="80" height="10" rx="5" fill="${p[3]}"/><path d="M134 22 L146 32 L134 42" ${stroke(p[3], 4)}/>` })],
    ["Toggle switch", "toggle switch on off ui setting", (p) => ({ w: 120, h: 64, body: `<rect x="4" y="6" width="112" height="52" rx="26" fill="${p[0]}"/><circle cx="90" cy="32" r="20" fill="${p[3]}"/>` })],
    ["Chat bubble", "speech bubble chat message comment", (p) => ({ w: 110, h: 100, body: `<path d="M10 14 H100 V70 H44 L24 92 V70 H10Z" fill="${p[0]}"/>${[0, 1, 2].map((i) => `<circle cx="${36 + i * 19}" cy="42" r="6" fill="${p[3]}"/>`).join("")}` })],
    ["Star rating", "rating stars review five feedback", (p) => ({ w: 200, h: 44, body: ring(5, (i) => `<path d="${poly(starPts(20 + i * 40, 23, 18, 8, 5))}" fill="${i < 4 ? p[2] : p[3]}"/>`).join("") })],
    ["Like heart", "heart like love favourite social", (p) => ({ w: 100, h: 100, body: `<circle cx="50" cy="50" r="46" fill="${p[0]}"/><path d="M50 74 C24 56 22 38 34 32 C42 28 50 34 50 40 C50 34 58 28 66 32 C78 38 76 56 50 74Z" fill="${p[3]}"/>` })],
    ["Notification bell", "notification bell alert badge", (p) => ({ w: 90, h: 100, body: `<path d="M45 12 C26 12 20 30 20 46 V64 L10 76 H80 L70 64 V46 C70 30 64 12 45 12Z" fill="${p[1]}"/><circle cx="45" cy="84" r="9" fill="${p[4]}"/><circle cx="70" cy="20" r="13" fill="${p[2]}"/>` })],
    ["Play button", "play video button media youtube", (p) => ({ w: 120, h: 90, body: `<rect x="4" y="6" width="112" height="78" rx="22" fill="${p[0]}"/><path d="M48 28 L80 45 L48 62Z" fill="${p[3]}"/>` })],
    ["Contact badge", "contact phone call badge ui", (p) => ({ w: 180, h: 64, body: `<rect x="4" y="6" width="172" height="52" rx="12" fill="${p[3]}"/><circle cx="32" cy="32" r="18" fill="${p[0]}"/><path d="M25 24 C25 34 30 40 40 40 L40 35 L35 33 L33 36 C30 35 29 33 28 30 L31 28 L29 23Z" fill="${p[3]}"/><rect x="60" y="22" width="90" height="8" rx="4" fill="${p[4]}"/><rect x="60" y="36" width="60" height="7" rx="3.5" fill="${p[1]}"/>` })],
    ["Search bar", "search bar input ui magnifier", (p) => ({ w: 200, h: 56, body: `<rect x="4" y="6" width="192" height="44" rx="22" fill="${p[3]}" stroke="${p[1]}" stroke-width="2"/><circle cx="30" cy="27" r="9" ${stroke(p[0], 3.5)}/><path d="M37 34 L44 41" ${stroke(p[0], 3.5)}/><rect x="56" y="23" width="90" height="8" rx="4" fill="${p[1]}"/>` })],
  ],
  doodles: [
    ["Scribble underline", "underline scribble hand drawn doodle marker", (p, v) => ({ w: 200, h: 40, hint: ["hand-drawn"], body: `<path d="${wobble([[6, 22], [60, 18], [120, 24], [194, 16], [70, 30], [150, 28]], 4, 21 + v)}" ${stroke(p[0], 5)}/>` })],
    ["Circled scribble", "circle scribble highlight hand drawn doodle", (p, v) => ({ w: 140, h: 90, hint: ["hand-drawn"], body: `<path d="${wobble(ring(14, (i) => { const a = (i / 12) * Math.PI * 2 - 2.6; return [70 + 62 * Math.cos(a), 45 + 36 * Math.sin(a)]; }), 5, 31 + v)}" ${stroke(p[0], 4)}/>` })],
    ["Doodle star", "star doodle hand drawn sketch", (p, v) => ({ w: 100, h: 100, hint: ["hand-drawn"], body: `<path d="${wobble([...starPts(50, 52, 44, 18, 5), starPts(50, 52, 44, 18, 5)[0]], 4, 41 + v)}" ${stroke(p[0], 4)}/>` })],
    ["Doodle heart", "heart doodle love hand drawn sketch", (p, v) => ({ w: 100, h: 90, hint: ["hand-drawn"], body: `<path d="${wobble([[50, 82], [16, 52], [12, 26], [30, 12], [50, 28], [70, 12], [88, 26], [84, 52], [50, 82], [46, 76]], 4, 51 + v)}" ${stroke(p[0], 4.5)}/>` })],
    ["Squiggle", "squiggle wavy doodle hand drawn", (p, v) => ({ w: 180, h: 50, hint: ["hand-drawn"], body: `<path d="${wobble(ring(10, (i) => [8 + i * 18, i % 2 ? 12 : 38]), 4, 61 + v)}" ${stroke(p[0], 5)}/>` })],
    ["Doodle arrow", "arrow doodle hand drawn sketch pointer", (p, v) => ({ w: 160, h: 80, hint: ["hand-drawn"], body: `<path d="${wobble([[8, 64], [50, 50], [96, 52], [150, 26]], 4, 71 + v)}" ${stroke(p[0], 4.5)}/><path d="${wobble([[128, 18], [152, 24], [142, 46]], 3, 81 + v)}" ${stroke(p[0], 4.5)}/>` })],
    ["Spiral", "spiral swirl doodle hand drawn", (p, v) => ({ w: 100, h: 100, hint: ["hand-drawn"], body: `<path d="${wobble(Array.from({ length: 26 }, (_, i) => { const a = i * 0.55, rr = 4 + i * 1.6; return [50 + rr * Math.cos(a), 50 + rr * Math.sin(a)]; }), 2.5, 91 + v)}" ${stroke(p[0], 4)}/>` })],
    ["Doodle cloud", "cloud doodle sketch hand drawn sky", (p, v) => ({ w: 140, h: 90, hint: ["hand-drawn"], body: `<path d="${wobble([[24, 70], [14, 54], [26, 40], [40, 42], [48, 22], [72, 18], [88, 32], [108, 28], [124, 46], [116, 70], [24, 70]], 3, 101 + v)}" ${stroke(p[0], 4)}/>` })],
    ["Doodle sparkle", "sparkle doodle shine hand drawn", (p, v) => ({ w: 100, h: 100, hint: ["hand-drawn"], body: `<path d="${wobble([[50, 8], [56, 44], [92, 50], [56, 56], [50, 92], [44, 56], [8, 50], [44, 44], [50, 8]], 2.5, 111 + v)}" ${stroke(p[0], 4)}/><path d="M80 14 L80 26 M74 20 L86 20" ${stroke(p[1], 3)}/>` })],
    ["Highlighter marks", "highlight marker emphasis hand drawn strokes", (p, v) => ({ w: 160, h: 60, hint: ["hand-drawn"], body: `<path d="${wobble([[8, 18], [80, 14], [152, 20]], 3, 121 + v)}" ${stroke(p[1], 10)}/><path d="${wobble([[8, 42], [90, 38], [130, 44]], 3, 131 + v)}" ${stroke(p[0], 6)}/>` })],
  ],
  borders: [
    ["Corner frame", "corner frame brackets border", (p) => ({ w: 160, h: 110, body: [[8, 8, 1, 1], [152, 8, -1, 1], [8, 102, 1, -1], [152, 102, -1, -1]].map(([x, y, sx, sy]) => `<path d="M${x} ${y + sy * 26} V${y} H${x + sx * 26}" ${stroke(p[0], 5)}/>`).join("") })],
    ["Vintage frame", "vintage frame border classic ornate", (p) => ({ w: 160, h: 110, body: `<rect x="6" y="6" width="148" height="98" rx="4" ${stroke(p[0], 3)}/><rect x="14" y="14" width="132" height="82" rx="2" ${stroke(p[1], 1.5)}/>${[[6, 6], [154, 6], [6, 104], [154, 104]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="5" fill="${p[2]}"/>`).join("")}` })],
    ["Washi tape", "tape washi sticky scrapbook", (p) => ({ w: 160, h: 50, body: `<path d="M8 10 L14 14 L8 18 L14 22 L8 26 L14 30 L8 34 L14 38 L8 42 H152 L146 38 L152 34 L146 30 L152 26 L146 22 L152 18 L146 14 L152 10Z" fill="${p[1]}"/>${ring(6, (i) => `<rect x="${24 + i * 20}" y="18" width="8" height="16" fill="${p[3]}"/>`).join("")}` })],
    ["Ticket frame", "ticket frame admit event border", (p) => ({ w: 180, h: 90, body: `<path d="M6 8 H174 V34 A11 11 0 0 0 174 56 V82 H6 V56 A11 11 0 0 0 6 34Z" ${stroke(p[0], 3)}/><path d="M132 14 V76" ${stroke(p[1], 2, ' stroke-dasharray="4 5"')}/>` })],
    ["Postage stamp", "stamp postage scalloped border vintage", (p) => ({ w: 100, h: 120, body: `<path d="M${ring(1, () => "").join("")}6 6 ${ring(8, (i) => `Q${r1(11 + i * 11)} 12 ${r1(17 + i * 11)} 6`).join(" ")} V114 ${ring(8, (i) => `Q${r1(89 - i * 11)} 108 ${r1(83 - i * 11)} 114`).join(" ")}Z" fill="${p[3]}"/><rect x="16" y="18" width="62" height="84" fill="${p[0]}"/><circle cx="47" cy="52" r="14" fill="${p[2]}"/>` })],
    ["Wow burst", "wow burst reaction comic sticker", (p) => ({ w: 110, h: 100, body: `<path d="${poly(starPts(55, 50, 50, 30, 12))}" fill="${p[2]}" stroke="${p[4]}" stroke-width="3" stroke-linejoin="round"/><path d="${poly(starPts(55, 50, 32, 20, 12))}" fill="${p[0]}"/>` })],
    ["Laughing face", "laughing face reaction emoji sticker happy", (p) => ({ w: 100, h: 100, body: `<circle cx="50" cy="50" r="44" fill="${p[2]}" stroke="${p[4]}" stroke-width="4"/><path d="M28 38 L38 42 L28 46 M72 38 L62 42 L72 46" ${stroke(p[4], 4)}/><path d="M26 56 H74 C72 76 28 76 26 56Z" fill="${p[4]}"/>` })],
    ["Thumbs up badge", "thumbs up like reaction sticker approve", (p) => ({ w: 100, h: 100, body: `<circle cx="50" cy="50" r="46" fill="${p[0]}" stroke="${p[4]}" stroke-width="4"/><path d="M30 46 H40 V76 H30Z M42 46 L52 24 C58 24 60 30 58 38 H72 C76 38 78 42 76 46 L72 70 C71 74 68 76 64 76 H42Z" fill="${p[3]}"/>` })],
    ["Fire reaction", "fire hot trending lit reaction sticker", (p) => ({ w: 90, h: 110, body: `<path d="M45 6 C62 28 80 44 76 72 C72 96 58 104 45 104 C30 104 14 94 12 72 C10 52 26 42 28 24 C38 34 40 46 38 54 C48 44 50 24 45 6Z" fill="${p[0]}" stroke="${p[4]}" stroke-width="3"/><path d="M45 56 C56 68 62 78 58 88 C54 98 36 98 32 88 C28 78 38 70 45 56Z" fill="${p[2]}"/>` })],
    ["New stamp badge", "new stamp label sticker announcement", (p) => ({ w: 110, h: 110, body: `<path d="${poly(starPts(55, 55, 52, 44, 20))}" fill="${p[1]}" stroke="${p[4]}" stroke-width="3" stroke-linejoin="round"/><circle cx="55" cy="55" r="32" ${stroke(p[3], 3)}/><rect x="32" y="49" width="46" height="12" rx="6" fill="${p[3]}"/>` })],
  ],
};

// ---------------------------------------------------------------- build
const SAFE = (body) => !/<script|\bon[a-z]+\s*=|href\s*=|<filter|<image|<foreignObject|javascript:/i.test(body);
const hexes = (body) => [...new Set([...body.matchAll(/(?:fill|stroke|stop-color)="(#[0-9a-f]{6})"/gi)].map((m) => m[1].toLowerCase()))];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function stylesOf(body, colors, hint = []) {
  const filled = /fill="#/.test(body) || /fill="url\(/.test(body);
  const stroked = /stroke="#/.test(body);
  const out = [];
  if (stroked && !filled) out.push("outline");
  else out.push("flat");
  if (colors.length === 2) out.push("duotone");
  if (colors.length <= 2) out.push("minimal");
  if (/Gradient/.test(body)) out.push("gradient");
  for (const h of hint) if (!out.includes(h)) out.push(h);
  return out;
}

const items = [];
const packs = {};
const PAL_ROT = { lines: [0, 5, 6], arrows: [6, 3, 2], badges: [5, 3, 1], abstract: [0, 7, 4], geometric: [6, 3, 7], floral: [2, 3, 0], celebration: [5, 3, 1], business: [6, 2, 4], social: [0, 1, 3], doodles: [4, 6, 3], borders: [5, 4, 7] };
for (const [section, motifs] of Object.entries(MOTIFS)) {
  packs[section] = {};
  for (const [mi, [name, tags, draw]] of motifs.entries()) {
    PAL_ROT[section].forEach((pi, v) => {
      const pal = PAL[(pi + mi) % PAL.length];
      const id = `${section}-${slug(name)}-${slug(pal.name)}`;
      const art = draw(pal.c, v + mi * 3, id);
      if (!SAFE(art.body)) throw new Error(`unsafe artwork ${id}`);
      const colors = hexes(art.body);
      if (colors.length < 1 || colors.length > 5) throw new Error(`${id}: ${colors.length} colours`);
      packs[section][id] = art.body;
      items.push({
        id,
        n: `${name} – ${pal.name}`,
        s: section,
        t: `${tags} ${pal.name.toLowerCase()}`,
        w: art.w,
        h: art.h,
        c: colors,
        st: stylesOf(art.body, colors, art.hint),
      });
    });
  }
}
// Featured & Recommended: a curated cross-pack mix (the first palette of the signature motifs).
const FEATURED = [
  "lines-ornate-wedding-divider", "celebration-mandala", "badges-starburst-seal", "abstract-layered-blobs", "floral-leaf-wreath", "doodles-scribble-underline",
  "arrows-swoosh-arrow", "business-growth-chart", "social-star-rating", "geometric-memphis-accents", "celebration-crown", "borders-wow-burst",
  "floral-tropical-frond", "abstract-gradient-orb", "badges-laurel-wreath", "celebration-diya-lamp", "doodles-doodle-heart", "lines-art-deco-divider",
  "social-chat-bubble", "business-idea-bulb", "geometric-hexagon-cluster", "borders-corner-frame", "arrows-curved-arrow", "celebration-balloons",
  "floral-bloom", "abstract-stacked-arches", "badges-rosette", "borders-vintage-frame",
];
const featured = FEATURED.map((pre) => items.find((i) => i.id.startsWith(pre + "-"))?.id).filter(Boolean);
if (featured.length !== FEATURED.length) throw new Error("featured id missing");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, "packs"), { recursive: true });
const manifest = {
  version: 1,
  sections: SECTIONS.map((s) => ({ ...s, count: s.id === "featured" ? featured.length : items.filter((i) => i.s === s.id).length })),
  featured,
  items,
};
writeFileSync(join(OUT, "graphics-v1.json"), JSON.stringify(manifest));
for (const [section, bodies] of Object.entries(packs)) writeFileSync(join(OUT, "packs", `${section}.json`), JSON.stringify(bodies));
console.log(`graphics-v1.json: ${items.length} artworks in ${Object.keys(packs).length} packs + ${featured.length} featured`);
