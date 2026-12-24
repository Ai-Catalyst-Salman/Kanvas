import type { Pack3D, Procedural3D } from "./lighting";

/**
 * Batch 11: the procedural 3D library index (a lazy chunk). Each sub-pack is
 * its own chunk, fetched in parallel when Elements › 3D opens.
 */
export const THREE_D_PACKS = [
  { id: "solids", title: "Shapes & Solids" },
  { id: "abstract", title: "Glass, Podiums & Abstract" },
  { id: "business", title: "Business, Finance & Office" },
  { id: "tech", title: "Tech, AI & Creator" },
  { id: "social", title: "Social, UI & Badges" },
  { id: "celebration", title: "Celebration, Events & Wedding" },
  { id: "nature", title: "Nature, Food & Lifestyle" },
] as const;

export async function loadThreeDPacks(): Promise<{ packs: Pack3D[]; byId: Map<string, Procedural3D> }> {
  const mods = await Promise.all([
    import("./pack-solids"),
    import("./pack-abstract"),
    import("./pack-business"),
    import("./pack-tech"),
    import("./pack-social"),
    import("./pack-celebration"),
    import("./pack-nature"),
  ]);
  const packs = mods.map((m) => m.PACK);
  return { packs, byId: new Map(packs.flatMap((p) => p.items.map((i) => [i.id, i] as const))) };
}
