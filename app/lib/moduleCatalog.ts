/**
 * Batch 10: lazy access to the Tables / Sheets / Forms catalogues
 * (lib/modulePresets). Nothing here is data: the catalogue module is a
 * separate chunk fetched the first time Elements › Tables / Sheets / Forms
 * (or a search that needs them) opens, or a preset is inserted (a Recent /
 * Starred entry after a reload, a drag payload…).
 */

export type ModulePresets = typeof import("./modulePresets");

let mod: ModulePresets | null = null;
let loading: Promise<ModulePresets> | null = null;
let version = 0;
const listeners = new Set<() => void>();

export const modulePresets = (): ModulePresets | null => mod;
export const modulePresetsVersion = () => version;
export function subscribeModulePresets(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Install the catalogue (tests, or after the dynamic import). */
export function setModulePresets(m: ModulePresets | null) {
  mod = m;
  version++;
  for (const l of listeners) l();
}

export function loadModulePresets(): Promise<ModulePresets> {
  if (mod) return Promise.resolve(mod);
  loading ??= import("./modulePresets")
    .then((m) => {
      setModulePresets(m);
      return m;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}
