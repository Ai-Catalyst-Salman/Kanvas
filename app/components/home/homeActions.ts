"use client";

import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { useApp } from "@/store/app";
import type { Page } from "@/lib/schema";
import { materializeTemplate, type Template } from "@/lib/templates";
import { loadDocumentFonts } from "@/lib/fonts";
import { getMediaStore } from "@/lib/media";
import { grantScopes, hasSessionScope, newDesign, openDesign, saveNow, type SharedDesign } from "../editor/drive/driveRuntime";
import { DRIVE_FULL_SCOPE } from "@/lib/drive/config";
import { DriveError } from "@/lib/drive/client";
import { confirmReplace } from "../editor/docActions";

/**
 * Batch 5B: Home ↔ editor navigation and the Home dashboard's actions. None of
 * these add undo steps: a new or opened design starts with a fresh history.
 */

/** Leave the editor for Home: end in-canvas modes and flush the Drive save (the browser copy is always kept). */
export function goHome(mode: "home" | "templates" = "home") {
  const s = useEditor.getState();
  (document.activeElement as HTMLElement | null)?.blur();
  if (s.crop) s.setCrop(null);
  if (s.drawing) s.setDrawing(false);
  if (s.editingId) s.setEditing(null);
  if (s.styleSource) s.cancelCopyStyle();
  if (useDrive.getState().status === "signedIn") void saveNow();
  useApp.getState().set({ view: "home", homeMode: mode, ctxMenu: null });
}

/** Back to the editor; optionally with a left-rail drawer open. */
export function goEditor(tab?: "projects" | "brand" | "uploads" | "templates") {
  useApp.getState().set({ view: "editor", ctxMenu: null });
  if (tab) useEditor.setState({ railTab: tab, drawerOpen: true, sidePanel: null, crop: null, drawing: false });
}

/**
 * Start a design of this size (optionally from template pages) and open the
 * editor. Signed in: a new Drive file in the current folder. Signed out: it
 * replaces the browser's single design (after a confirm when it has content).
 */
export async function createDesign(o: { width: number; height: number; pages?: Page[]; title?: string }): Promise<boolean> {
  const from = o.pages?.length ? { pages: o.pages, title: o.title } : undefined;
  if (useDrive.getState().status === "signedIn") {
    goEditor();
    await newDesign(useDrive.getState().folderId, o.width, o.height, from);
    return true;
  }
  if (!confirmReplace()) return false;
  const st = useEditor.getState();
  st.newDocument(o.width, o.height);
  if (from) {
    const d = useEditor.getState().doc;
    st.loadDocument({ ...d, title: from.title ?? d.title, pages: from.pages });
  }
  goEditor();
  return true;
}

/** "Use template": a new design at the template's size with all its pages. */
export async function startFromTemplate(t: Template): Promise<boolean> {
  const pages = materializeTemplate(t, { width: t.width, height: t.height });
  await loadDocumentFonts(pages);
  return createDesign({ width: t.width, height: t.height, pages, title: t.name });
}

/** Open a "Continue designing" card ("local" = the design kept in this browser). */
export async function openCard(id: string) {
  if (id === "local" || id === useDrive.getState().fileId) {
    goEditor();
    return;
  }
  await openDesign(id);
  goEditor();
}

/**
 * Batch 25: open a card from "Shared with me" (Home or Projects), Batch 21 roles:
 * - Can view → `/view/<id>`, the read-only viewer (never the editor);
 * - Can edit → the editor on that file, role "editor" (edits and autosaves; no sharing admin, no
 *   delete), the same as `/?file=<id>`. Writing a teammate's file needs `drive`: when this tab
 *   doesn't hold it, the consent popup opens on this click (nothing is awaited before it).
 * `navigate` is the router's push (client navigation keeps the in-memory session).
 */
export function openSharedDesign(s: Pick<SharedDesign, "file" | "role">, navigate: (href: string) => void): Promise<void> {
  const id = s.file.id;
  if (s.role !== "editor") {
    navigate(`/view/${encodeURIComponent(id)}`);
    return Promise.resolve();
  }
  const grant = hasSessionScope(DRIVE_FULL_SCOPE) ? null : grantScopes([DRIVE_FULL_SCOPE]);
  return (async () => {
    const refused = grant ? await grant : null;
    if (refused) throw new DriveError("permission", "Kanvas needs permission to edit this shared design. Allow it in the Google window, or open it view-only.");
    await openCard(id);
  })();
}

/** Home › Upload: files go to the upload library (and Drive › Uploads when signed in), then the Uploads drawer opens. */
export async function uploadFromHome(files: FileList | File[]): Promise<number> {
  let n = 0;
  for (const f of Array.from(files)) {
    try {
      const asset = await getMediaStore().put(f);
      useEditor.getState().addUpload(asset);
      n++;
    } catch {
      /* unreadable / unsupported file: skipped like the Uploads panel does */
    }
  }
  goEditor("uploads");
  return n;
}
