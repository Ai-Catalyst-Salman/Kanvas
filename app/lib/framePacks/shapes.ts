import { P, arcPts, blob, ellipseP, jagged, rect, rrectP, shape, starP, wavy, type FrameShape, type Pt } from "./geom";

/** Batch 11 frame packs: Basic & Geometric (23), Stars & Badges (18), Organic & Nature (18). */

const B = (id: string, label: string, tags: string, path: string, w?: number, h?: number) => shape("basic", id, label, `${tags} geometric basic`, path, w, h);
export const BASIC: FrameShape[] = [
  B("oval", "Oval", "oval ellipse", ellipseP(50, 50, 50, 50), 300, 400),
  B("square", "Square", "square", rect(0, 0, 100, 100)),
  B("rounded-square", "Rounded square", "rounded square", rrectP(0, 0, 100, 100, 14)),
  B("squircle", "Squircle", "squircle app icon", rrectP(0, 0, 100, 100, 32)),
  B("pill", "Pill", "pill capsule", rrectP(0, 0, 100, 100, 50), 480, 240),
  B("portrait", "Portrait", "rectangle portrait", rrectP(0, 0, 100, 100, 4), 300, 400),
  B("landscape", "Landscape", "rectangle landscape wide", rrectP(0, 0, 100, 100, 4), 480, 300),
  B("triangle", "Triangle", "triangle", P([[50, 0], [100, 100], [0, 100]])),
  B("triangle-down", "Inverted triangle", "triangle down", P([[0, 0], [100, 0], [50, 100]])),
  B("diamond", "Diamond", "diamond rhombus", P([[50, 0], [100, 50], [50, 100], [0, 50]])),
  B("pentagon", "Pentagon", "pentagon", starP(5)),
  B("hexagon", "Tall hexagon", "hexagon pointy tall", starP(6, 1, -90), 340, 380),
  B("hexagon-flat", "Flat hexagon", "hexagon flat", starP(6, 1, 0), 400, 350),
  B("heptagon", "Heptagon", "heptagon", starP(7)),
  B("octagon", "Octagon", "octagon stop", starP(8, 1, -67.5)),
  B("decagon", "Decagon", "decagon", starP(10)),
  B("parallelogram", "Parallelogram", "parallelogram slant", P([[25, 0], [100, 0], [75, 100], [0, 100]]), 440, 300),
  B("trapezoid", "Trapezoid", "trapezoid", P([[18, 0], [82, 0], [100, 100], [0, 100]]), 400, 300),
  B("cross", "Cross", "cross plus", P([[32, 0], [68, 0], [68, 32], [100, 32], [100, 68], [68, 68], [68, 100], [32, 100], [32, 68], [0, 68], [0, 32], [32, 32]])),
  B("semicircle", "Semicircle", "semicircle half", P(arcPts(50, 100, 50, 100, 180, 360, 40)), 400, 200),
  B("quarter", "Quarter circle", "quarter circle", P([[0, 100], ...arcPts(0, 100, 100, 100, -90, 0, 32)])),
  B("chevron", "Chevron", "chevron arrow", P([[0, 0], [70, 0], [100, 50], [70, 100], [0, 100], [30, 50]]), 400, 300),
  B("shield", "Shield", "shield crest", P([[0, 0], [100, 0], [100, 55], ...arcPts(50, 55, 50, 45, 0, 180, 24).slice(1)]), 320, 380),
];

const S = (id: string, label: string, tags: string, path: string) => shape("badges", id, label, `${tags} badge star`, path);
export const BADGES: FrameShape[] = [
  S("star-4", "4-point star", "sparkle", starP(4, 0.42)),
  S("star-5", "5-point star", "star", starP(5, 0.48)),
  S("star-5-fat", "Rounded star", "star chunky", starP(5, 0.62)),
  S("star-6", "6-point star", "hexagram", starP(6, 0.55)),
  S("star-7", "7-point star", "star", starP(7, 0.6)),
  S("star-8", "8-point star", "star compass", starP(8, 0.6)),
  S("star-10", "10-point star", "star", starP(10, 0.7)),
  S("star-12", "12-point star", "star sun", starP(12, 0.75)),
  S("burst-16", "Burst", "burst sale explosion", starP(16, 0.78)),
  S("burst-24", "Seal burst", "burst seal sticker", starP(24, 0.86)),
  S("burst-36", "Fine burst", "burst sunburst", starP(36, 0.9)),
  S("scallop", "Scalloped badge", "scallop rosette", wavy(16, 6)),
  S("seal", "Wavy seal", "seal wavy stamp", wavy(12, 4)),
  S("cog", "Cog badge", "cog gear", wavy(10, 10, 50, 50, 50, true)),
  S("flower-badge", "Flower badge", "flower rosette", wavy(8, 14)),
  S("ticket", "Ticket badge", "ticket stub", P([[0, 0], [100, 0], ...arcPts(100, 50, 12, 12, 270, 90, 12), [100, 100], [0, 100], ...arcPts(0, 50, 12, 12, 90, -90, 12)])),
  S("ribbon-tag", "Ribbon tag", "ribbon banner tag", P([[0, 0], [100, 0], [88, 50], [100, 100], [0, 100], [12, 50]])),
  S("price-tag", "Price tag", "price tag label", P([[24, 0], [100, 0], [100, 100], [24, 100], [0, 50]])),
];

const O = (id: string, label: string, tags: string, path: string, w?: number, h?: number) => shape("organic", id, label, `${tags} organic nature`, path, w, h);
export const ORGANIC: FrameShape[] = [
  O("blob-1", "Blob", "blob", blob(1)),
  O("blob-2", "Soft blob", "blob soft", blob(2, 0.1)),
  O("blob-3", "Wobbly blob", "blob wobbly", blob(3, 0.16)),
  O("blob-4", "Pebble blob", "blob pebble", blob(4, 0.08)),
  O("blob-5", "Splash blob", "blob splash", blob(5, 0.2)),
  O("blob-6", "Cloud blob", "blob cloud", blob(6, 0.14)),
  O("heart", "Heart", "heart love", P([[50, 100], ...arcPts(27, 30, 27, 28, 135, 330, 20), ...arcPts(73, 30, 27, 28, 210, 405, 20)])),
  O("leaf", "Leaf", "leaf", P([...arcPts(100, 100, 100, 100, 180, 270, 24), ...arcPts(0, 0, 100, 100, 0, 90, 24)])),
  O("drop", "Drop", "water drop", P([[50, 0], ...arcPts(50, 64, 36, 36, -50, 230, 30)]), 300, 380),
  O("egg", "Egg", "egg oval", P([...arcPts(50, 58, 46, 42, 0, 180, 24), ...arcPts(50, 58, 46, 58, 180, 360, 24)]), 320, 400),
  O("cloud", "Cloud", "cloud sky", P([[10, 80], ...arcPts(22, 64, 18, 18, 110, 250, 10), ...arcPts(44, 38, 26, 26, 200, 330, 12), ...arcPts(72, 44, 22, 22, 230, 360, 12), ...arcPts(84, 68, 16, 16, 280, 450, 10), [86, 84], [14, 84]]), 440, 300),
  O("flower-5", "Five-petal flower", "flower petal", wavy(5, 22)),
  O("flower-8", "Daisy", "daisy flower", wavy(8, 18)),
  O("sun", "Sun", "sun rays", starP(14, 0.82)),
  O("moon", "Moon", "moon crescent", P([...arcPts(50, 50, 50, 50, 60, 300, 32), ...arcPts(70, 50, 40, 44, 245, 115, 28)])),
  O("petal", "Petal", "petal rounded", P([...arcPts(50, 100, 50, 100, 180, 360, 30)]), 300, 360),
  O("torn", "Torn paper", "torn paper ripped", jagged(10, 4)),
  O("wave-edge", "Wavy edge", "wave edge water", P([...Array.from({ length: 21 }, (_, i) => [i * 5, 6 + Math.sin(i * 0.9) * 5] as Pt), [100, 100], [0, 100]]), 440, 320),
];
