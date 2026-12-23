/**
 * Batch 7T: Elements › 3D, served as static files built by
 * scripts/import-figma-templates.mjs (Figma "elements_3d" sources):
 *
 *   /3d/3d-v1.json          metadata index (packs + items)
 *   /3d/assets/<pack>/*.png 512 px transparent PNGs (same origin: offline, export-safe)
 *
 * Nothing is in the JS bundle's data: the index is fetched the first time
 * Elements › 3D (or a search that needs it) opens; each PNG loads lazily.
 */

export interface ThreeDPack {
  id: string;
  title: string;
  category: string;
  count: number;
  source?: { fileKey: string; name: string; url: string };
}

/** One manifest entry (short keys keep the index small). */
export interface ThreeDItem {
  id: string;
  /** Display name. */
  n: string;
  /** Space-separated tags. */
  t: string;
  src: string;
  w: number;
  h: number;
  pack: string;
}

export interface ThreeDManifest {
  version: 1;
  packs: ThreeDPack[];
  items: ThreeDItem[];
}

export const THREE_D_MANIFEST_URL = "/3d/3d-v1.json";
const SRC = /^\/3d\/assets\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\.(png|webp)$/;
const ID = /^[a-z0-9-]{1,120}$/;

/** Validate the index; malformed entries are dropped. */
export function parseThreeDManifest(data: unknown): ThreeDManifest | null {
  if (!data || typeof data !== "object" || (data as { version?: unknown }).version !== 1) return null;
  const d = data as { packs?: unknown; items?: unknown };
  const packs = (Array.isArray(d.packs) ? d.packs : []).filter((p): p is ThreeDPack => !!p && typeof p.id === "string" && ID.test(p.id) && typeof p.title === "string");
  const items = (Array.isArray(d.items) ? d.items : [])
    .filter((i): i is ThreeDItem => !!i && typeof i.id === "string" && ID.test(i.id) && typeof i.n === "string" && typeof i.src === "string" && SRC.test(i.src) && i.w > 0 && i.h > 0)
    .map((i) => ({ id: i.id, n: i.n.slice(0, 80), t: typeof i.t === "string" ? i.t.slice(0, 300) : "", src: i.src, w: i.w, h: i.h, pack: String(i.pack ?? "") }));
  return { version: 1, packs, items };
}

let manifest: ThreeDManifest | null = null;
let byId = new Map<string, ThreeDItem>();
let version = 0;
let loading: Promise<ThreeDManifest> | null = null;
const listeners = new Set<() => void>();

export function subscribeThreeD(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const threeDVersion = () => version;
export const threeDManifest = (): ThreeDManifest | null => manifest;
export const threeDItem = (id: string): ThreeDItem | undefined => byId.get(id);

/** Install a manifest (tests, or after the fetch). */
export function setThreeDManifest(m: ThreeDManifest | null) {
  manifest = m;
  byId = new Map((m?.items ?? []).map((i) => [i.id, i]));
  version++;
  for (const l of listeners) l();
}

/** Fetch the index once (retries after a failure). */
export function loadThreeDManifest(): Promise<ThreeDManifest> {
  if (manifest) return Promise.resolve(manifest);
  loading ??= fetch(THREE_D_MANIFEST_URL)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`3D library unavailable (${r.status})`))))
    .then((j) => {
      const m = parseThreeDManifest(j);
      if (!m) throw new Error("3D library index is invalid");
      setThreeDManifest(m);
      return m;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}
