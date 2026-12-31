"use client";

import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { useApp } from "@/store/app";
import type { Page } from "@/lib/schema";
import { materializeTemplate, type Template } from "@/lib/templates";
import { loadDocumentFonts } from "@/lib/fonts";
import { getMediaStore } from "@/lib/media";
import { grantScopes, hasSessionScope, newDesign, openDesign, saveNow, type SharedDesign } from "../editor/drive/driveRuntime";
import { DRIVE_FULL_SCOPE, googleConfig } from "@/lib/drive/config";
import { startRedirectSignIn } from "@/lib/drive/redirect";
import { confirmReplace } from "../editor/docActions";
import { createImage } from "@/lib/factory";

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
export function goEditor(tab?: "projects" | "brand" | "uploads" | "templates" | "ai") {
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
 *   delete), the same as `/?file=<id>` (the editor then keeps that URL, Batch 26).
 *
 * Batch 26: every sign-in now holds `drive`, so a Can edit card opens in one click with no
 * second Google window. A session from before Batch 26 (no `drive`) still gets the consent popup
 * on this click; if the browser blocks it (desktop Chrome: popup_failed_to_open) or Google's
 * script isn't ready, sign-in continues in this tab and returns to `/?file=<id>`. Before this,
 * every refusal was thrown as DriveError("permission") and shown as the generic "Kanvas doesn't
 * have permission for this Drive file" (describeDriveError ignores a permission error's text).
 * `navigate` is the router's push (client navigation keeps the in-memory session).
 */
export function openSharedDesign(s: Pick<SharedDesign, "file" | "role">, navigate: (href: string) => void): Promise<void> {
  const id = s.file.id;
  if (s.role !== "editor") {
    navigate(`/view/${encodeURIComponent(id)}`);
    return Promise.resolve();
  }
  if (hasSessionScope(DRIVE_FULL_SCOPE)) return openCard(id);
  const grant = grantScopes([DRIVE_FULL_SCOPE]); // on the click's tick: nothing awaited before the popup
  return (async () => {
    const refused = await grant;
    if (!refused) return openCard(id);
    if (refused === "popup_blocked" || refused === "unavailable") {
      const { clientId, domain } = googleConfig();
      const next = `/?file=${encodeURIComponent(id)}`;
      if (startRedirectSignIn(next, { clientId, domain, hint: useDrive.getState().user?.emailAddress, scopes: [DRIVE_FULL_SCOPE] })) return new Promise<void>(() => {}); // leaving for Google in this tab
    }
    throw new Error(refused === "popup_closed" ? SHARED_EDIT_CLOSED : SHARED_EDIT_REFUSED);
  })();
}

export const SHARED_EDIT_CLOSED = "The Google window closed before edit access was granted. Click the design again, or open it view-only.";
export const SHARED_EDIT_REFUSED = "Google didn't grant Kanvas edit access for this account. Sign out and sign in again, then allow Google Drive access.";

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

/** Batch 34: the canvas for Home › Photo editor: the photo's own size, at most 4000 px on its long side (min 16). */
export function photoCanvasSize(w: number, h: number): { width: number; height: number } {
  const nw = Math.max(1, Math.round(w) || 1);
  const nh = Math.max(1, Math.round(h) || 1);
  const s = Math.min(1, 4000 / Math.max(nw, nh));
  return { width: Math.max(16, Math.round(nw * s)), height: Math.max(16, Math.round(nh * s)) };
}

/**
 * Batch 34: Home › Photo editor: the picked photo becomes a new design of its size with the photo filling the
 * page, selected, and the image Edit panel open. The upload also lands in Uploads (and Drive › Uploads).
 */
export async function openPhotoEditor(file: File): Promise<boolean> {
  let asset;
  try {
    asset = await getMediaStore().put(file);
  } catch {
    return false;
  }
  useEditor.getState().addUpload(asset);
  const size = photoCanvasSize(asset.width, asset.height);
  if (!(await createDesign(size))) return false;
  const el = { ...createImage(asset.src, asset.width, asset.height, size.width / 2, size.height / 2, size.width, size.height), x: 0, y: 0, width: size.width, height: size.height };
  const st = useEditor.getState();
  st.addElement(el);
  st.setSidePanel("image");
  return true;
}
