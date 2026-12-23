"use client";

import { create } from "zustand";
import type { EditorDocument } from "@/lib/schema";
import {
  TemplateStorageError,
  makeSavedTemplate,
  readLocalTemplates,
  sortSavedTemplates,
  writeLocalTemplates,
  type SavedTemplate,
  type SavedTemplateEntry,
} from "@/lib/savedTemplates";
import type { DriveRepo } from "@/lib/drive/repo";

/**
 * Batch 7T: Brand / Saved templates.
 *
 * The browser keeps the list (localStorage, quota-guarded) so it shows at
 * once and works signed out. Signed in, every template is also one file in
 * Drive `.easel/templates/`: templates saved while signed out are uploaded on
 * the next load, and templates saved elsewhere are pulled in. Nothing is
 * written to Drive until there is a template to store.
 */

export interface SaveTemplateDialog {
  /** Save a Drive design that isn't open (Projects › …); the open design otherwise. */
  fileId?: string;
  name?: string;
}

interface SavedTemplatesState {
  items: SavedTemplateEntry[];
  loaded: boolean;
  loading: boolean;
  error: string | null;
  dialog: SaveTemplateDialog | null;
  set: (patch: Partial<SavedTemplatesState>) => void;
}

export const useSavedTemplates = create<SavedTemplatesState>()((set) => ({
  items: [],
  loaded: false,
  loading: false,
  error: null,
  dialog: null,
  set: (patch) => set(patch),
}));

/** Replaceable seam so the store never imports the Drive runtime (and its auth code) itself. */
export const templateDrive: { repo: () => DriveRepo | null } = { repo: () => null };

const strip = (t: SavedTemplateEntry): SavedTemplate => {
  const { driveId, ...rest } = t;
  void driveId;
  return rest;
};

function persistLocal(items: SavedTemplateEntry[]): string | null {
  try {
    writeLocalTemplates(items.map(strip));
    return null;
  } catch (e) {
    return e instanceof TemplateStorageError ? e.message : "Couldn't save templates in this browser.";
  }
}

let loadSeq = 0;

/** Load (and, signed in, sync) the saved templates. Safe to call repeatedly. */
export async function loadSavedTemplates(): Promise<void> {
  const seq = ++loadSeq;
  const st = useSavedTemplates.getState();
  const local: SavedTemplateEntry[] = readLocalTemplates();
  st.set({ items: sortSavedTemplates(mergeById(st.items, local)), loading: true, error: null });
  const repo = templateDrive.repo();
  if (!repo) {
    if (seq === loadSeq) useSavedTemplates.getState().set({ loaded: true, loading: false });
    return;
  }
  try {
    const remote = await repo.listTemplates();
    const remoteIds = new Set(remote.map((r) => r.template.id));
    const merged: SavedTemplateEntry[] = remote.map((r) => ({ ...r.template, driveId: r.file.id }));
    // Templates saved while signed out reach Drive now.
    for (const t of local) {
      if (remoteIds.has(t.id)) continue;
      const f = await repo.saveTemplate(t);
      merged.push({ ...t, driveId: f.id });
    }
    if (seq !== loadSeq) return;
    const items = sortSavedTemplates(merged);
    useSavedTemplates.getState().set({ items, loaded: true, loading: false, error: persistLocal(items) });
  } catch (e) {
    if (seq === loadSeq) useSavedTemplates.getState().set({ loaded: true, loading: false, error: e instanceof Error ? e.message : "Couldn't load templates from Google Drive." });
  }
}

function mergeById(a: SavedTemplateEntry[], b: SavedTemplateEntry[]): SavedTemplateEntry[] {
  const m = new Map<string, SavedTemplateEntry>();
  for (const t of [...a, ...b]) {
    const prev = m.get(t.id);
    if (!prev || t.updatedAt >= prev.updatedAt) m.set(t.id, { ...t, driveId: t.driveId ?? prev?.driveId });
  }
  return [...m.values()];
}

/**
 * Freeze `doc` as a new template. Signed out it must fit in browser storage;
 * signed in it goes to Drive (the browser copy is a best-effort cache).
 */
export async function saveAsTemplate(doc: EditorDocument, o: { title: string; category: string; brand: boolean; thumb?: string | null }): Promise<SavedTemplateEntry> {
  const t: SavedTemplateEntry = makeSavedTemplate(doc, o);
  const repo = templateDrive.repo();
  const st = useSavedTemplates.getState();
  const items = sortSavedTemplates([t, ...st.items]);
  if (!repo) {
    const err = persistLocal(items);
    if (err) throw new TemplateStorageError(err);
    st.set({ items, error: null });
    return t;
  }
  const f = await repo.saveTemplate(t);
  t.driveId = f.id;
  const next = sortSavedTemplates([t, ...useSavedTemplates.getState().items.filter((x) => x.id !== t.id)]);
  persistLocal(next); // cache only: a full browser storage doesn't fail a Drive save
  useSavedTemplates.getState().set({ items: next, error: null });
  return t;
}

export async function deleteSavedTemplate(id: string): Promise<void> {
  const st = useSavedTemplates.getState();
  const t = st.items.find((x) => x.id === id);
  if (!t) return;
  const repo = templateDrive.repo();
  if (t.driveId && repo) await repo.deleteTemplate(t.driveId);
  const items = useSavedTemplates.getState().items.filter((x) => x.id !== id);
  useSavedTemplates.getState().set({ items, error: persistLocal(items) });
}

export const openSaveTemplateDialog = (d: SaveTemplateDialog = {}) => useSavedTemplates.getState().set({ dialog: d });
