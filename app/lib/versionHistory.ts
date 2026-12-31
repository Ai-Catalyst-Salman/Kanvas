/**
 * Batch 34: File › Version history. Up to 20 timestamped snapshots per design, kept in this browser
 * (IndexedDB; an in-memory map when IndexedDB is unavailable), never in localStorage, so snapshots can never
 * crowd out the design's own autosave. Pure list logic is exported for the unit tests; restoring is one
 * undoable store update (useEditor.restoreVersion).
 */
import type { EditorDocument } from "./schema";

export const VERSION_LIMIT = 20;

export interface DesignVersion {
  id: string;
  /** ms since epoch */
  at: number;
  label: string;
  title: string;
  pageCount: number;
  /** The serialized document (JSON). */
  json: string;
}

let seq = 0;

/** Newest first; an identical snapshot of the newest one is not stored twice; capped at VERSION_LIMIT. */
export function addVersion(list: readonly DesignVersion[], doc: EditorDocument, label: string, now = Date.now()): DesignVersion[] {
  const json = JSON.stringify(doc);
  if (list[0]?.json === json) return [...list];
  const v: DesignVersion = { id: `v${now.toString(36)}${(seq++).toString(36)}`, at: now, label: label.slice(0, 60) || "Snapshot", title: doc.title, pageCount: doc.pages.length, json };
  return [v, ...list].slice(0, VERSION_LIMIT);
}

/** A stored list, validated (anything malformed is dropped). */
export function parseVersions(raw: unknown): DesignVersion[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is DesignVersion => !!v && typeof v === "object" && typeof v.id === "string" && typeof v.at === "number" && typeof v.json === "string" && typeof v.label === "string")
    .map((v) => ({ id: v.id, at: v.at, label: v.label, title: typeof v.title === "string" ? v.title : "", pageCount: typeof v.pageCount === "number" ? v.pageCount : 1, json: v.json }))
    .sort((a, b) => b.at - a.at)
    .slice(0, VERSION_LIMIT);
}

// ---------------------------------------------------------------- storage

export interface VersionStore {
  get(docId: string): Promise<DesignVersion[]>;
  put(docId: string, list: DesignVersion[]): Promise<void>;
}

export function memoryVersionStore(): VersionStore {
  const m = new Map<string, DesignVersion[]>();
  return {
    get: async (id) => [...(m.get(id) ?? [])],
    put: async (id, list) => void m.set(id, [...list]),
  };
}

const DB = "kanvas-versions";
const STORE = "versions";

function idbStore(): VersionStore | null {
  if (typeof indexedDB === "undefined") return null;
  let db: Promise<IDBDatabase> | null = null;
  const open = () =>
    (db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    }).catch((e) => {
      db = null;
      throw e;
    }));
  const tx = async <T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>) => {
    const d = await open();
    return new Promise<T>((resolve, reject) => {
      const req = fn(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  };
  return {
    get: async (id) => parseVersions(await tx<unknown>("readonly", (s) => s.get(id))),
    put: async (id, list) => void (await tx("readwrite", (s) => s.put(list, id))),
  };
}

let store: VersionStore | null = null;
const fallback = memoryVersionStore();
export function versionStore(): VersionStore {
  store ??= idbStore() ?? fallback;
  return store;
}
/** Tests: swap the backend. */
export const setVersionStore = (s: VersionStore | null) => void (store = s);

export async function listVersions(docId: string): Promise<DesignVersion[]> {
  try {
    return await versionStore().get(docId);
  } catch {
    return fallback.get(docId);
  }
}

export async function saveVersion(doc: EditorDocument, label = "Saved version", now = Date.now()): Promise<DesignVersion[]> {
  const next = addVersion(await listVersions(doc.id), doc, label, now);
  try {
    await versionStore().put(doc.id, next);
  } catch {
    await fallback.put(doc.id, next);
  }
  return next;
}
