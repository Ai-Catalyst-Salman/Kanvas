import { PALETTES, isoBox, isoCylinder, packBuilder, sphere, torus, renderVolume, star, type Pal } from "./lighting";

/** Batch 11 3D pack: Shapes & Solids (32). Eight solids in four finishes. */
const { items, add } = packBuilder("solids");
const FINISHES: [string, Pal, boolean][] = [
  ["violet", PALETTES.violet, false],
  ["blue", PALETTES.blue, false],
  ["glass", PALETTES.glass, true],
  ["gold", PALETTES.gold, false],
];
for (const [fin, pal, glass] of FINISHES) {
  const L = fin === "glass" ? "Glass" : fin === "gold" ? "Gold" : fin === "blue" ? "Blue" : "Violet";
  add(`cube-${fin}`, `${L} cube`, `cube box block solid ${fin}`, isoBox(`solids-cube-${fin}`, pal, 80, 80, 80, { glass }));
  add(`slab-${fin}`, `${L} slab`, `slab tile flat box ${fin}`, isoBox(`solids-slab-${fin}`, pal, 100, 26, 100, { glass, y: 120 }));
  add(`tower-${fin}`, `${L} tower`, `cuboid tall box pillar ${fin}`, isoBox(`solids-tower-${fin}`, pal, 54, 110, 54, { glass, y: 106 }));
  add(`cylinder-${fin}`, `${L} cylinder`, `cylinder can tube ${fin}`, isoCylinder(`solids-cylinder-${fin}`, pal, { glass }));
  add(`cone-${fin}`, `${L} cone`, `cone ${fin}`, isoCylinder(`solids-cone-${fin}`, pal, { top: 0, h: 110, glass }));
  add(`sphere-${fin}`, `${L} sphere`, `sphere ball orb ${fin}`, sphere(`solids-sphere-${fin}`, pal, { glass }));
  add(`torus-${fin}`, `${L} torus`, `torus ring donut ${fin}`, torus(`solids-torus-${fin}`, pal));
  add(`star-${fin}`, `${L} star`, `star solid ${fin}`, renderVolume(`solids-star-${fin}`, { parts: [{ d: star(100, 98, 70, 5), depth: 12 }], finish: glass ? "glass" : fin === "gold" ? "metal" : "gloss" }, pal));
}
export const PACK = { id: "solids", title: "Shapes & Solids", items };
