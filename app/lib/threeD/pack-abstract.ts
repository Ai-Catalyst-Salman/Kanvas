import { PALETTES, circle, crescent, ellipse, isoCylinder, packBuilder, rrect, scallop, sphere, star, type PaletteName } from "./lighting";

/** Batch 11 3D pack: Glass, Podiums & Abstract (28). */
const { items, add, vol } = packBuilder("abstract");

const PODIUMS: PaletteName[] = ["white", "violet", "rose", "teal"];
for (const p of PODIUMS) add(`podium-${p}`, `${p[0].toUpperCase()}${p.slice(1)} podium`, `podium stage display pedestal product ${p}`, isoCylinder(`abstract-podium-${p}`, PALETTES[p], { rx: 70, h: 34, y: 140 }));
const STEPS: PaletteName[] = ["white", "amber"];
for (const p of STEPS)
  add(`podium-steps-${p}`, `Stepped podium ${p}`, `podium steps stage display winners ${p}`, vol(`podium-steps-${p}`, PALETTES[p], [
    { d: rrect(30, 120, 140, 40, 6), depth: 10 },
    { d: rrect(54, 92, 92, 30, 6), depth: 8 },
    { d: rrect(76, 68, 48, 26, 6), depth: 6 },
  ], "matte"));
const ORBS: PaletteName[] = ["glass", "pink", "violet", "teal"];
for (const p of ORBS) add(`orb-${p}`, `Glass orb ${p}`, `glass orb bubble sphere transparent ${p}`, sphere(`abstract-orb-${p}`, PALETTES[p], { glass: true, r: 58 }));
add("blob-1", "Soft blob", "blob organic abstract shape", vol("blob-1", PALETTES.pink, [{ d: scallop(100, 100, 70, 5, 12), depth: 10 }]));
add("blob-2", "Wavy blob", "blob wavy organic abstract", vol("blob-2", PALETTES.sky, [{ d: scallop(100, 100, 68, 7, 9, 0.4), depth: 10 }]));
add("blob-3", "Flower blob", "blob flower organic abstract", vol("blob-3", PALETTES.lime, [{ d: scallop(100, 100, 70, 6, 18), depth: 10 }]));
add("pill", "Capsule", "capsule pill rounded abstract", vol("pill", PALETTES.violet, [{ d: rrect(40, 74, 120, 52, 26), depth: 12 }]));
add("pill-split", "Two-tone capsule", "capsule pill two tone medicine", vol("pill-split", PALETTES.red, [{ d: rrect(40, 74, 60, 52, 26), depth: 12 }, { d: rrect(96, 74, 64, 52, 26), depth: 12, tone: "white" }]));
add("arch", "Arch", "arch abstract shape rainbow", vol("arch", PALETTES.orange, [{ d: "M40,160V100A60,60 0 0 1 160,100V160H128V100A28,28 0 0 0 72,100V160Z", depth: 12 }]));
add("half-circle", "Half circle", "semicircle half circle abstract", vol("half-circle", PALETTES.amber, [{ d: "M30,130A70,70 0 0 1 170,130Z", depth: 14 }]));
add("ring", "Glass ring", "ring glass hoop abstract", vol("ring", PALETTES.glass, [{ d: `${circle(100, 100, 66)}${circle(100, 100, 40)}`, depth: 10 }], "glass"));
add("crescent", "Crescent", "crescent moon abstract", vol("crescent", PALETTES.gold, [{ d: crescent(96, 100, 66), depth: 12 }], "metal"));
add("sparkle", "Sparkle", "sparkle shine star four point abstract", vol("sparkle", PALETTES.amber, [{ d: star(100, 100, 74, 4, 0.28), depth: 12 }]));
add("starburst", "Starburst", "starburst burst badge abstract", vol("starburst", PALETTES.rose, [{ d: star(100, 100, 72, 12, 0.72), depth: 12 }]));
add("hexagon", "Hexagon tile", "hexagon tile honeycomb abstract", vol("hexagon", PALETTES.teal, [{ d: star(100, 100, 70, 6, 1), depth: 14 }]));
add("pebbles", "Pebbles", "pebbles stones stack zen abstract", vol("pebbles", PALETTES.slate, [{ d: ellipse(100, 140, 62, 22), depth: 8 }, { d: ellipse(100, 106, 46, 18), depth: 8 }, { d: ellipse(100, 76, 30, 14), depth: 8 }], "matte"));
add("wave", "Wave ribbon", "wave ribbon curve abstract", vol("wave", PALETTES.blue, [{ d: "M20,110C55,60 85,60 100,100S145,140 180,90V124C145,174 115,174 100,134S55,94 20,144Z", depth: 10 }]));
add("cross", "Glass cross", "plus cross glass abstract", vol("cross", PALETTES.glass, [{ d: "M78,30H122V78H170V122H122V170H78V122H30V78H78Z", depth: 14 }], "glass"));
add("diamond", "Diamond", "diamond gem jewel abstract", vol("diamond", PALETTES.sky, [{ d: "M60,52H140L172,88L100,170L28,88Z", depth: 10 }, { d: "M60,52L80,88H120L140,52Z", depth: 0, tone: "white", opacity: 0.35 }], "glass"));
add("triangle", "Triangle", "triangle pyramid abstract", vol("triangle", PALETTES.orange, [{ d: "M100,30L174,160H26Z", depth: 14 }]));
add("squircle", "Squircle", "squircle rounded square app abstract", vol("squircle", PALETTES.violet, [{ d: rrect(40, 40, 120, 120, 44), depth: 14 }]));
export const PACK = { id: "abstract", title: "Glass, Podiums & Abstract", items };
