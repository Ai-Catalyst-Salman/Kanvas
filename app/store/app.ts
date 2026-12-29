"use client";

import { create } from "zustand";

/**
 * Batch 5B: app-level UI state (not part of the document, not tracked by
 * zundo): Home dashboard vs editor, the canvas context menu and toasts.
 */
export type AppView = "editor" | "home";
export type HomeMode = "home" | "templates";

export interface Toast {
  id: number;
  text: string;
}

interface AppState {
  view: AppView;
  homeMode: HomeMode;
  /** Open canvas context menu (client coordinates of the right-click). */
  /** Batch 32: `kind: "page"` = the empty-canvas / pasteboard menu; otherwise the element menu. */
  ctxMenu: { x: number; y: number; kind?: "page" } | null;
  toast: Toast | null;
  set: (patch: Partial<Omit<AppState, "set">>) => void;
}

export const useApp = create<AppState>()((set) => ({
  view: "editor",
  homeMode: "home",
  ctxMenu: null,
  toast: null,
  set: (patch) => set(patch),
}));

let toastSeq = 0;
/** Short confirmation (copied, saved…) announced politely to screen readers. */
export function showToast(text: string) {
  useApp.getState().set({ toast: { id: ++toastSeq, text } });
}

/** True while the editor canvas must not react to keys (Home shown or a context menu open). */
export const editorKeysBlocked = () => {
  const a = useApp.getState();
  return a.view === "home" || a.ctxMenu !== null;
};
