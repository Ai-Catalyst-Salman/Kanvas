/**
 * Batch 11: lazy access to the expanded catalogues (animation tiles, 3D
 * procedural packs, chart presets, frame / mockup packs, grid layouts).
 * Nothing here is data: each catalogue is its own chunk, fetched with a
 * dynamic import() the first time its drawer section (or a search / insert
 * that needs it) opens. Same contract as lib/moduleCatalog (Batch 10):
 * getter, version counter, subscribe, set (tests) and load.
 */

export interface LazyPack<T> {
  get: () => T | null;
  version: () => number;
  subscribe: (l: () => void) => () => void;
  set: (m: T | null) => void;
  load: () => Promise<T>;
}

export function lazyPack<T>(importer: () => Promise<T>): LazyPack<T> {
  let mod: T | null = null;
  let loading: Promise<T> | null = null;
  let version = 0;
  const listeners = new Set<() => void>();
  const set = (m: T | null) => {
    mod = m;
    version++;
    for (const l of listeners) l();
  };
  return {
    get: () => mod,
    version: () => version,
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    set,
    load() {
      if (mod) return Promise.resolve(mod);
      loading ??= importer()
        .then((m) => {
          set(m);
          return m;
        })
        .finally(() => {
          loading = null;
        });
      return loading;
    },
  };
}

export type AnimationPresetsModule = typeof import("./animationPresets");
export type ChartPresetsModule = typeof import("./chartPresets");
export type ThreeDPacksModule = Awaited<ReturnType<typeof import("./threeD/index").loadThreeDPacks>>;
export type FramePacksModule = Awaited<ReturnType<typeof import("./framePacks/index").loadFramePacks>>;
export type GridLayoutsModule = typeof import("./gridLayouts");

export const animationPresetsPack = lazyPack<AnimationPresetsModule>(() => import("./animationPresets"));
export const chartPresetsPack = lazyPack<ChartPresetsModule>(() => import("./chartPresets"));
/** The 7 procedural 3D sub-packs, each its own chunk, fetched in parallel. */
export const threeDPacks = lazyPack<ThreeDPacksModule>(() => import("./threeD/index").then((m) => m.loadThreeDPacks()));
/** The frame silhouette packs + mockups, each its own chunk, fetched in parallel. */
export const framePacks = lazyPack<FramePacksModule>(() => import("./framePacks/index").then((m) => m.loadFramePacks()));
export const gridLayoutsPack = lazyPack<GridLayoutsModule>(() => import("./gridLayouts"));

export const ALL_PACKS = [animationPresetsPack, chartPresetsPack, threeDPacks, framePacks, gridLayoutsPack] as const;
