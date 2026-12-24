import { FRAME_CHIPS, type FrameShape } from "./geom";

/**
 * Batch 11: frame + mockup library index (a lazy chunk). The silhouette
 * packs and the mockups are separate chunks fetched in parallel when
 * Elements › Frames opens (or a search / insert needs them).
 */
export async function loadFramePacks(): Promise<{ shapes: FrameShape[]; byId: Map<string, FrameShape>; chips: typeof FRAME_CHIPS }> {
  const [s, o, g, m] = await Promise.all([import("./shapes"), import("./ornate"), import("./glyphs"), import("./mockups")]);
  const shapes = [...s.BASIC, ...s.BADGES, ...s.ORGANIC, ...o.ORNATE, ...o.FILM, ...g.LETTER_FRAMES, ...g.NUMBER_FRAMES, ...m.MOCKUPS];
  return { shapes, byId: new Map(shapes.map((x) => [x.id, x])), chips: FRAME_CHIPS };
}
