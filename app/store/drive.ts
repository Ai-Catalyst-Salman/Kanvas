"use client";

import { create } from "zustand";
import type { DriveFile, DriveUser } from "@/lib/drive/client";
import type { AccountHint } from "@/lib/drive/auth";
import type { FileRole } from "@/lib/drive/rbac";

/**
 * Batch 5: Google Drive session + sync state. A separate store with no zundo
 * history: signing in, saving, listing and sharing never create undo steps
 * and never touch the document. The access token is NOT kept here (see
 * lib/drive/auth and the runtime in components/editor/drive/driveRuntime).
 */

/** unconfigured: no OAuth client id. expired: had a session, the token lapsed (reconnect needed). */
export type DriveStatus = "unconfigured" | "signedOut" | "connecting" | "signedIn" | "expired";

/** local: not bound to Drive (browser autosave only). */
export type SyncStatus = "local" | "saving" | "saved" | "offline" | "error";

export type DriveDialog =
  | { kind: "rename"; fileId: string; name: string; isFolder?: boolean }
  | { kind: "saveAs"; name: string }
  | { kind: "newFolder"; parentId: string }
  | { kind: "move"; fileId: string; name: string; isFolder?: boolean; fromFolderId?: string | null }
  /** Batch 5B: rename the design kept in this browser (signed out / offline Home card). */
  | { kind: "renameLocal"; name: string }
  /** Batch 8: choose the Drive folder the open design is saved in (File › Save to folder…). */
  | { kind: "saveTo" }
  | null;

export interface DriveState {
  status: DriveStatus;
  user: DriveUser | null;
  hint: AccountHint | null;
  /** Last sign-in problem (shown by the badge / Projects panel). */
  authError: string | null;
  /** Workspace domain sign-in is meant for (from config; UX hint only), e.g. "example.com". */
  domain: string | null;

  /** Drive file the open design is saved to (null = not saved to Drive yet). */
  fileId: string | null;
  /** Batch 21: the resolved role for `access.fileId` (owner / editor / viewer); see lib/drive/rbac activeRoleOf. */
  access: { fileId: string; role: FileRole } | null;
  /** Batch 21: a Drive design being opened (role not confirmed yet: fail-closed "viewer"). */
  opening: string | null;
  /** Batch 21: a view-only design someone tried to open in the editor; the editor sends them to /view/<id>. */
  viewOnly: string | null;
  /** Folder that holds it (Batch 8: or the folder the next save goes to). */
  folderId: string | null;
  /** Batch 8: that folder's name ("Saved to <name>"). */
  folderName: string | null;
  /** Batch 8: the Drive session ended while editing (401 / revoked): show "Session expired — Re-authenticate". */
  sessionLost: boolean;
  rootId: string | null;
  sync: SyncStatus;
  syncError: string | null;
  lastSavedAt: string | null;
  /**
   * Batch 26: the native copy (`<Title>.pptx` / `.pdf` / `.png`) of the open design in its Drive
   * folder: "syncing", "synced", "retrying" (with the reason) or "failed". Null when none applies
   * (signed out, not owner, nothing saved yet). Shown next to "Saved to Drive".
   */
  native: { state: "syncing" | "synced" | "retrying" | "failed"; ext: string; fileId?: string; error?: string } | null;

  /** Bumped after any create / rename / move / trash so open lists reload. */
  listVersion: number;
  media: DriveFile[];
  mediaError: string | null;
  dialog: DriveDialog;

  set: (p: Partial<DriveState>) => void;
  bumpLists: () => void;
}

export const useDrive = create<DriveState>()((set) => ({
  status: "signedOut",
  user: null,
  hint: null,
  authError: null,
  domain: null,
  fileId: null,
  access: null,
  opening: null,
  viewOnly: null,
  folderId: null,
  folderName: null,
  sessionLost: false,
  rootId: null,
  sync: "local",
  syncError: null,
  lastSavedAt: null,
  native: null,
  listVersion: 0,
  media: [],
  mediaError: null,
  dialog: null,
  set: (p) => set(p),
  bumpLists: () => set((s) => ({ listVersion: s.listVersion + 1 })),
}));

export const isSignedIn = () => useDrive.getState().status === "signedIn";
