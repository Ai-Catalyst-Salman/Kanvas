/**
 * Batch 6B: Easel's Graphics library, served as static JSON from
 * public/graphics (built by scripts/build-graphics-manifest.mjs):
 *
 *   graphics-v1.json      metadata index (names, sections, tags, palette, styles, size)
 *   packs/<section>.json  the SVG bodies of one section
 *
 * Nothing here is in the JS bundle's data: the manifest is fetched the first
 * time Elements › Graphics (or a search that needs it) opens, and a pack only
 * when one of its tiles is about to be shown. Every body is re-sanitized on
 * insert and at render (sanitizeSvg), like any other SVG.
 */

export interface GraphicsSection {
  id: string;
  label: string;
  count: number;
}

/** One manifest entry (short keys keep the index small). */
export interface LibGraphic {
  id: string;
  /** Display name. */
  n: string;
  /** Section (= pack) id. */
  s: string;
  /** Space-separated tags. */
  t: string;
  w: number;
  h: number;
  /** Palette: the recolour slots, lower-case #rrggbb, 1–5. */
  c: string[];
  /** Styles (flat, outline, duotone, minimal, gradient, hand-drawn). */
  st: string[];
}

export interface GraphicsManifest {
  version: 1;
  sections: GraphicsSection[];
  /** Ids shown in "Featured & Recommended" (from every pack). */
  featured: string[];
  items: LibGraphic[];
}

export const MANIFEST_URL = "/graphics/graphics-v1.json";
export const packUrl = (section: string) => `/graphics/packs/${encodeURIComponent(section)}.json`;

/** Featured is a curated view over the other packs, not a pack of its own. */
export const FEATURED_SECTION = "featured";

/**
 * The 12 sections (static so chips, labels and the drill-down layout need no
 * fetch; the manifest's counts fill in when it arrives). Must match the build script.
 */
export const GRAPHIC_SECTIONS = [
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
] as const;
export type GraphicSectionId = (typeof GRAPHIC_SECTIONS)[number]["id"];

type Fetcher = (url: string) => Promise<unknown>;
const defaultFetcher: Fetcher = async (url) => {
  const res = await fetch(url, { cache: "force-cache" });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
};
let fetcher: Fetcher = defaultFetcher;

let manifest: GraphicsManifest | null = null;
let manifestPromise: Promise<GraphicsManifest> | null = null;
let byId = new Map<string, LibGraphic>();
const packs = new Map<string, Record<string, string>>();
const packPromises = new Map<string, Promise<Record<string, string>>>();
const listeners = new Set<() => void>();
let version = 0;

const notify = () => {
  version++;
  for (const l of listeners) l();
};

/** Subscribe to "manifest or a pack arrived" (useSyncExternalStore). */
export function subscribeGraphics(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const graphicsVersion = () => version;

function validManifest(m: unknown): m is GraphicsManifest {
  const x = m as GraphicsManifest;
  return !!x && x.version === 1 && Array.isArray(x.sections) && Array.isArray(x.items) && Array.isArray(x.featured);
}

/** The manifest (fetched once; a failed fetch can be retried by calling again). */
export function loadGraphicsManifest(): Promise<GraphicsManifest> {
  if (manifest) return Promise.resolve(manifest);
  if (!manifestPromise) {
    manifestPromise = fetcher(MANIFEST_URL)
      .then((m) => {
        if (!validManifest(m)) throw new Error("Invalid graphics manifest");
        manifest = m;
        byId = new Map(m.items.map((i) => [i.id, i]));
        notify();
        return m;
      })
      .catch((e) => {
        manifestPromise = null;
        throw e;
      });
  }
  return manifestPromise;
}

export const graphicsManifest = (): GraphicsManifest | null => manifest;
export const libGraphic = (id: string): LibGraphic | undefined => byId.get(id);

/** One section's SVG bodies (fetched once per section). */
export function loadGraphicsPack(section: string): Promise<Record<string, string>> {
  const have = packs.get(section);
  if (have) return Promise.resolve(have);
  let p = packPromises.get(section);
  if (!p) {
    p = fetcher(packUrl(section))
      .then((b) => {
        if (!b || typeof b !== "object") throw new Error(`Invalid graphics pack ${section}`);
        const bodies = b as Record<string, string>;
        packs.set(section, bodies);
        notify();
        return bodies;
      })
      .catch((e) => {
        packPromises.delete(section);
        throw e;
      });
    packPromises.set(section, p);
  }
  return p;
}

/** The body of a library graphic if its pack is loaded (sync, for tiles and payloads). */
export function libGraphicBody(id: string): string | undefined {
  const g = byId.get(id);
  return g ? packs.get(g.s)?.[id] : undefined;
}

/** Load the packs holding `ids` (Featured spans several). */
export function loadPacksFor(ids: readonly string[]): Promise<unknown> {
  const sections = new Set(ids.map((id) => byId.get(id)?.s).filter((s): s is string => !!s));
  return Promise.all([...sections].map(loadGraphicsPack));
}

/** Standalone SVG for a library graphic (null until its pack is loaded). */
export function libGraphicMarkup(id: string): string | null {
  const g = byId.get(id);
  const body = libGraphicBody(id);
  return g && body ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g.w} ${g.h}">${body}</svg>` : null;
}

/** Items of one section (Featured: the curated list, in order). */
export function sectionGraphics(section: string): LibGraphic[] {
  if (!manifest) return [];
  if (section === FEATURED_SECTION) return manifest.featured.map((id) => byId.get(id)).filter((g): g is LibGraphic => !!g);
  return manifest.items.filter((i) => i.s === section);
}

/** Tests / tools: serve the library from somewhere other than fetch() (and reset caches). */
export function setGraphicsFetcher(f: Fetcher | null) {
  fetcher = f ?? defaultFetcher;
  manifest = null;
  manifestPromise = null;
  byId = new Map();
  packs.clear();
  packPromises.clear();
  notify();
}
