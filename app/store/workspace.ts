"use client";

import { create } from "zustand";

/**
 * Batch 34: per-browser workspace state that is never part of a document:
 * - stars: designs starred from File › Star, a Home card or the Starred tab (one shared list, so a star set in
 *   one place shows everywhere). Keys: `drive:<fileId>`, `team:<teamId>`, `local:<docId>`.
 * - prefs: guides shown / locked, snap to guides, Drive auto-save, high-contrast focus, reduced motion and the
 *   Home appearance (light by default).
 * Both persist in localStorage (validated on load; storage failures are ignored).
 */

export type StarSource = "drive" | "team" | "local";

export interface StarEntry {
  key: string;
  id: string;
  source: StarSource;
  title: string;
  /** ms since epoch, when it was starred */
  at: number;
  width?: number;
  height?: number;
}

export interface WorkspacePrefs {
  showGuides: boolean;
  lockGuides: boolean;
  snap: boolean;
  autosave: boolean;
  highContrast: boolean;
  reduceMotion: boolean;
  homeTheme: "light" | "dark";
}

export const DEFAULT_PREFS: WorkspacePrefs = { showGuides: true, lockGuides: false, snap: true, autosave: true, highContrast: false, reduceMotion: false, homeTheme: "light" };
export const STARS_KEY = "kanvas:starred:v1";
export const PREFS_KEY = "kanvas:workspace:v1";
export const STARS_MAX = 500;

export const starKey = (source: StarSource, id: string) => `${source}:${id}`;

/** Stored stars, validated (malformed entries dropped, newest first, capped). */
export function parseStars(raw: string | null): StarEntry[] {
  try {
    const v = JSON.parse(raw ?? "[]") as unknown;
    if (!Array.isArray(v)) return [];
    const out: StarEntry[] = [];
    const seen = new Set<string>();
    for (const e of v) {
      if (!e || typeof e !== "object") continue;
      const { id, source, title, at, width, height } = e as Record<string, unknown>;
      if (typeof id !== "string" || !id || id.length > 200 || (source !== "drive" && source !== "team" && source !== "local")) continue;
      const key = starKey(source, id);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, id, source, title: typeof title === "string" ? title.slice(0, 200) : "Untitled design", at: typeof at === "number" ? at : 0, ...(typeof width === "number" ? { width } : {}), ...(typeof height === "number" ? { height } : {}) });
    }
    return out.sort((a, b) => b.at - a.at).slice(0, STARS_MAX);
  } catch {
    return [];
  }
}

/** Star or unstar (pure). */
export function toggleStarIn(list: readonly StarEntry[], e: Omit<StarEntry, "key" | "at">, now = Date.now()): StarEntry[] {
  const key = starKey(e.source, e.id);
  if (list.some((s) => s.key === key)) return list.filter((s) => s.key !== key);
  return [{ ...e, key, at: now }, ...list].slice(0, STARS_MAX);
}

export function parsePrefs(raw: string | null): WorkspacePrefs {
  const p: WorkspacePrefs = { ...DEFAULT_PREFS };
  try {
    const v = JSON.parse(raw ?? "null") as Record<string, unknown> | null;
    if (v && typeof v === "object") {
      for (const k of ["showGuides", "lockGuides", "snap", "autosave", "highContrast", "reduceMotion"] as const) if (typeof v[k] === "boolean") p[k] = v[k] as boolean;
      if (v.homeTheme === "dark" || v.homeTheme === "light") p.homeTheme = v.homeTheme;
    }
  } catch {
    /* corrupt: defaults */
  }
  return p;
}

const read = (k: string) => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(k);
  } catch {
    return null;
  }
};
const write = (k: string, v: unknown) => {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* storage unavailable */
  }
};

interface WorkspaceState {
  stars: StarEntry[];
  prefs: WorkspacePrefs;
  toggleStar: (e: Omit<StarEntry, "key" | "at">) => boolean;
  renameStar: (key: string, title: string) => void;
  setPrefs: (patch: Partial<WorkspacePrefs>) => void;
}

export const useWorkspace = create<WorkspaceState>()((set, get) => ({
  stars: parseStars(read(STARS_KEY)),
  prefs: parsePrefs(read(PREFS_KEY)),
  toggleStar: (e) => {
    const stars = toggleStarIn(get().stars, e);
    set({ stars });
    write(STARS_KEY, stars);
    return stars.some((s) => s.key === starKey(e.source, e.id));
  },
  renameStar: (key, title) => {
    const stars = get().stars.map((s) => (s.key === key ? { ...s, title: title.slice(0, 200) } : s));
    set({ stars });
    write(STARS_KEY, stars);
  },
  setPrefs: (patch) => {
    const prefs = { ...get().prefs, ...patch };
    set({ prefs });
    write(PREFS_KEY, prefs);
  },
}));

export const useIsStarred = (key: string | null) => useWorkspace((s) => !!key && s.stars.some((e) => e.key === key));
export const getPrefs = () => useWorkspace.getState().prefs;

// Another tab starred / changed prefs: follow it.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === STARS_KEY) useWorkspace.setState({ stars: parseStars(e.newValue) });
    if (e.key === PREFS_KEY) useWorkspace.setState({ prefs: parsePrefs(e.newValue) });
  });
}

/**
 * Batch 34: cross-component navigation requests: which Projects tab to show (File › Move › To Kahani Team, Home's
 * search), the team folder to jump to, and the lazy File-menu dialogs (Version history, Keyboard shortcuts).
 */
export type ProjectsTab = "designs" | "shared" | "team" | "trash";
export const useWorkspaceNav = create<{
  projectsTab: ProjectsTab;
  /** Team folder Projects › Team should show (null = the `Kanvas` root); `teamNav` bumps on every request. */
  teamFolderId: string | null;
  teamNav: number;
  versionsOpen: boolean;
  shortcutsOpen: boolean;
  /** Batch 35: the lazy Upload & Import dialog (File › Upload files, Projects › Upload, Uploads › Upload files). */
  uploadImport: UploadImportRequest | null;
  /** Batch 35: bumped after something lands in the Kahani Team library (open team lists reload). */
  teamListTick: number;
}>(() => ({ projectsTab: "designs", teamFolderId: null, teamNav: 0, versionsOpen: false, shortcutsOpen: false, uploadImport: null, teamListTick: 0 }));

/** Batch 35: where the Upload & Import dialog was opened from, and what it should start with. */
export interface UploadImportRequest {
  /** Which entry point (it picks the default destination). */
  source: "file-menu" | "projects" | "projects-team" | "uploads" | "uploads-team" | "launch";
  /** Files already chosen / dropped. */
  files?: File[];
  /** A Kahani Team PDF to import (Projects › Team › Import, `/?importTeamPdf=`). */
  teamPdf?: { id: string; name: string };
  /** The Kahani Team folder open in Projects › Team (uploads land there). */
  teamFolderId?: string | null;
}
export const openUploadImport = (r: UploadImportRequest) => useWorkspaceNav.setState({ uploadImport: r });
export const closeUploadImport = () => useWorkspaceNav.setState({ uploadImport: null });

export const openTeamFolder = (folderId: string | null) => useWorkspaceNav.setState((s) => ({ projectsTab: "team", teamFolderId: folderId, teamNav: s.teamNav + 1 }));
