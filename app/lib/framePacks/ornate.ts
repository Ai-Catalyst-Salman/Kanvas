import { P, arcPts, jagged, rect, rrectP, shape, wavy, type FrameShape, type Pt } from "./geom";

/** Batch 11 frame packs: Arch, Ornate & Editorial (24) and Film, Polaroid & Scrapbook (16). */

const A = (id: string, label: string, tags: string, path: string, w = 300, h = 400) => shape("ornate", id, label, `${tags} arch ornate editorial`, path, w, h);
/** Arch: semicircular top of radius 50 (in x) over straight sides. */
const archTop = (ry: number): Pt[] => [[0, 100], ...arcPts(50, ry, 50, ry, 180, 360, 32), [100, 100]];
/** Scalloped (multifoil) arch top: n lobes along the semicircle. */
function scallopArch(n: number, ry: number, depth: number): Pt[] {
  const pts: Pt[] = [[0, 100]];
  const steps = n * 10;
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI + (i / steps) * Math.PI;
    const w = Math.abs(Math.sin((i / steps) * Math.PI * n));
    const k = 1 - (depth / 50) * (1 - w);
    pts.push([50 + Math.cos(a) * 50 * k, ry + Math.sin(a) * ry * k]);
  }
  pts.push([100, 100]);
  return pts;
}
/** Ogee (onion) top: S-curves meeting at a point. */
function ogee(neck: number): Pt[] {
  const left: Pt[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    left.push([t * 50, neck - Math.sin(t * Math.PI * 0.85) * (neck * 0.55) - t * t * neck * 0.45]);
  }
  const right = left.slice(0, -1).reverse().map(([x, y]) => [100 - x, y] as Pt);
  return [[0, 100], ...left, ...right, [100, 100]];
}

export const ORNATE: FrameShape[] = [
  A("arch", "Window arch", "arch window", P(archTop(50))),
  A("arch-tall", "Tall arch", "arch tall door", P(archTop(36)), 260, 420),
  A("arch-wide", "Wide arch", "arch wide", P(archTop(60)), 400, 360),
  A("arch-double", "Double arch", "arch twin double", P([[0, 100], ...arcPts(25, 40, 25, 26, 180, 360, 16), ...arcPts(75, 40, 25, 26, 180, 360, 16), [100, 100]]), 400, 360),
  A("gothic", "Pointed arch", "gothic pointed arch church", P([[0, 100], [0, 48], ...arcPts(100, 48, 100, 48, 180, 240, 16), ...arcPts(0, 48, 100, 48, 300, 360, 16), [100, 100]])),
  A("jharokha", "Jharokha arch", "jharokha scalloped mughal rajasthani window india", P(scallopArch(7, 48, 7))),
  A("multifoil", "Multifoil arch", "multifoil cusped arch", P(scallopArch(5, 50, 10))),
  A("ogee", "Onion arch", "onion ogee mughal dome arch", P(ogee(46))),
  A("keyhole", "Keyhole", "keyhole moroccan", P([[22, 100], ...arcPts(50, 34, 34, 34, 125, 415, 36), [78, 100]])),
  A("dome", "Dome", "dome round top", P([[0, 100], [0, 62], ...arcPts(50, 62, 50, 62, 180, 360, 30), [100, 100]]), 360, 360),
  A("tombstone", "Tombstone", "tombstone rounded top", P([[0, 100], ...arcPts(50, 50, 50, 50, 180, 360, 30), [100, 100]]), 320, 360),
  A("cut-corner", "Cut corners", "cut corner notched editorial", P([[12, 0], [88, 0], [100, 12], [100, 88], [88, 100], [12, 100], [0, 88], [0, 12]])),
  A("notched", "Notched corners", "notched inverted corners", P([...arcPts(0, 0, 12, 12, 90, 0, 6), ...arcPts(100, 0, 12, 12, 180, 90, 6), ...arcPts(100, 100, 12, 12, 270, 180, 6), ...arcPts(0, 100, 12, 12, 360, 270, 6)])),
  A("scallop-rect", "Scalloped rectangle", "scalloped rectangle lace", jagged(8, 3, true)),
  A("ornate-oval", "Ornate oval", "ornate oval mirror vintage", wavy(28, 2.5, 50, 50, 50)),
  A("mirror", "Vanity mirror", "mirror vintage", P([[18, 100], [18, 80], ...arcPts(50, 46, 46, 46, 130, 410, 40), [82, 80], [82, 100]])),
  A("lotus", "Lotus", "lotus flower india", P([[50, 100], [0, 62], [14, 40], [30, 52], [34, 18], [50, 0], [66, 18], [70, 52], [86, 40], [100, 62]]), 380, 340),
  A("quatrefoil", "Quatrefoil", "quatrefoil clover ornament", wavy(4, 16)),
  A("label", "Label plate", "label plate nameplate", P([[8, 0], [92, 0], [100, 50], [92, 100], [8, 100], [0, 50]]), 440, 260),
  A("magazine", "Magazine column", "magazine editorial tall column", rect(0, 0, 100, 100), 240, 420),
  A("editorial-slant", "Slanted panel", "editorial slant cut", P([[0, 0], [100, 12], [100, 100], [0, 88]]), 320, 420),
  A("step", "Stepped frame", "stepped editorial", P([[20, 0], [100, 0], [100, 80], [80, 80], [80, 100], [0, 100], [0, 20], [20, 20]])),
  A("lantern", "Lantern", "lantern lamp moroccan", P([[50, 0], [70, 12], [86, 40], [86, 70], [70, 90], [50, 100], [30, 90], [14, 70], [14, 40], [30, 12]]), 300, 400),
  A("sunburst-arch", "Sunburst arch", "sunburst arch retro scallop", P(scallopArch(14, 50, 3))),
];

const F = (id: string, label: string, tags: string, path: string, w: number, h: number, chrome?: FrameShape["chrome"]) => shape("film", id, label, `${tags} photo film scrapbook`, path, w, h, chrome);
const WHITE = "#ffffff";
const SHADOW = "#0f172a";
const TAPE = "#fde68a";
export const FILM: FrameShape[] = [
  F("polaroid", "Instant photo", "polaroid instant", rect(6, 5, 88, 72), 320, 380, { hole: { x: 6, y: 5, w: 88, h: 72 }, under: [{ d: rect(1, 1.5, 99, 99), fill: SHADOW, opacity: 0.12 }, { d: rect(0, 0, 100, 100), fill: WHITE }], over: [] }),
  F("polaroid-square", "Square instant", "instant square polaroid", rect(7, 7, 86, 70), 340, 400, { hole: { x: 7, y: 7, w: 86, h: 70 }, under: [{ d: rect(0, 0, 100, 100), fill: WHITE }], over: [] }),
  F("polaroid-tape", "Taped polaroid", "tape scrapbook polaroid", rect(6, 8, 88, 70), 320, 390, { hole: { x: 6, y: 8, w: 88, h: 70 }, under: [{ d: rect(0, 3, 100, 97), fill: WHITE }], over: [{ d: P([[34, 0], [68, 2], [66, 10], [32, 8]]), fill: TAPE, opacity: 0.8 }] }),
  F("film-strip", "Film strip", "film strip negative cinema", rect(4, 14, 92, 72), 520, 340, {
    hole: { x: 4, y: 14, w: 92, h: 72 },
    under: [{ d: rect(0, 0, 100, 100), fill: "#111827" }],
    over: [...Array.from({ length: 8 }, (_, i) => ({ d: rrectP(3 + i * 12.5, 3.5, 5, 6, 1), fill: WHITE, opacity: 0.85 })), ...Array.from({ length: 8 }, (_, i) => ({ d: rrectP(3 + i * 12.5, 90.5, 5, 6, 1), fill: WHITE, opacity: 0.85 }))],
  }),
  F("slide-mount", "35mm slide", "slide mount 35mm retro", rrectP(18, 20, 64, 60, 3), 360, 360, { hole: { x: 18, y: 20, w: 64, h: 60 }, under: [{ d: rrectP(0, 0, 100, 100, 6), fill: "#f5f5f4" }], over: [] }),
  F("vintage", "Vintage border", "vintage border white", rrectP(5, 5, 90, 90, 2), 360, 440, { hole: { x: 5, y: 5, w: 90, h: 90 }, under: [{ d: jagged(20, 1.5, true), fill: "#fafaf9" }], over: [] }),
  F("torn", "Torn photo", "torn ripped paper", jagged(14, 3.5), 380, 380),
  F("deckle", "Deckle edge", "deckle edge vintage print", jagged(26, 1.8, true), 380, 460),
  F("stamp", "Postage stamp", "stamp postage perforated", jagged(14, 3, true), 340, 400),
  F("washi", "Washi corners", "washi tape corners scrapbook", rect(4, 4, 92, 92), 400, 320, { hole: { x: 4, y: 4, w: 92, h: 92 }, under: [{ d: rect(0, 0, 100, 100), fill: WHITE }], over: [{ d: P([[0, 10], [10, 0], [22, 0], [0, 22]]), fill: "#f9a8d4", opacity: 0.85 }, { d: P([[78, 100], [100, 78], [100, 90], [90, 100]]), fill: "#93c5fd", opacity: 0.85 }] }),
  F("photo-booth", "Photo booth strip", "photo booth strip", rect(8, 4, 84, 92), 220, 520, { hole: { x: 8, y: 4, w: 84, h: 92 }, under: [{ d: rect(0, 0, 100, 100), fill: WHITE }], over: [rect(8, 34.5, 84, 1.5), rect(8, 64.5, 84, 1.5)].map((d) => ({ d, fill: WHITE })) }),
  F("ripped-top", "Ripped top", "ripped torn top paper", P([...Array.from({ length: 21 }, (_, i) => [i * 5, 4 + ((i * 37) % 7)] as Pt), [100, 100], [0, 100]]), 380, 460),
  F("pinned", "Pinned photo", "pin pushpin board", rect(5, 9, 90, 86), 340, 380, { hole: { x: 5, y: 9, w: 90, h: 86 }, under: [{ d: rect(0, 5, 100, 95), fill: WHITE }], over: [{ d: P(arcPts(50, 5, 4.5, 4, 0, 360, 16).slice(0, -1)), fill: "#ef4444" }] }),
  F("tilted", "Tilted snapshot", "tilted snapshot casual", P([[6, 10], [94, 4], [96, 82], [8, 88]]), 360, 400, { hole: { x: 6, y: 4, w: 90, h: 84 }, under: [{ d: P([[2, 6], [98, 0], [100, 94], [4, 100]]), fill: WHITE }], over: [] }),
  F("contact", "Contact print", "contact sheet print darkroom", rect(6, 6, 88, 80), 360, 380, { hole: { x: 6, y: 6, w: 88, h: 80 }, under: [{ d: rect(0, 0, 100, 100), fill: "#1c1917" }], over: [{ d: rect(6, 90, 40, 3), fill: "#f59e0b" }] }),
  F("sticker", "Sticker cut", "sticker die cut", rrectP(0, 0, 100, 100, 24), 360, 360),
];
