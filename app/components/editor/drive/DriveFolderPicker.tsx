"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Folder, FolderPlus, Loader2, X } from "lucide-react";
import type { DriveFile } from "@/lib/drive/client";
import { describeDriveError } from "@/lib/drive/client";
import { MY_DRIVE } from "@/lib/drive/repo";
import { ROOT_FOLDER_LABEL } from "@/lib/drive/config";
import { sanitizeFilename } from "@/lib/security";
import { useDrive } from "@/store/drive";
import { cx } from "../ui";
import { createFolder, getRepo, rememberFolderName, type FolderRef } from "./driveRuntime";

/**
 * Batch 8: reusable Google Drive folder picker (Save to folder, Make a copy,
 * Download › Save to Google Drive).
 *
 * - Breadcrumb from "My Drive"; click a folder to open it, the crumbs / Back to go up.
 * - "New folder" creates a folder inside the open one (name sanitized) and opens it.
 * - The destination is the folder being viewed. "My Drive" itself is never a
 *   destination: nothing is ever saved loose in the Drive root.
 * - With the `drive.file` scope Drive lists the folders Easel created (or was
 *   given); Easel's internal `.easel` / Uploads / templates folders are hidden.
 */

const MY_DRIVE_REF: FolderRef = { id: MY_DRIVE, name: "My Drive" };
const MAX_DEPTH = 12;

/** Breadcrumb for a folder: walk its parents until Drive stops answering (the top of what Easel can see). */
async function pathTo(folder: FolderRef): Promise<FolderRef[]> {
  const chain: FolderRef[] = [folder];
  let cur: DriveFile | null = null;
  try {
    cur = await getRepo().getFolder(folder.id);
  } catch {
    return [MY_DRIVE_REF, folder];
  }
  for (let i = 0; i < MAX_DEPTH; i++) {
    const parent = cur?.parents?.[0];
    if (!parent || parent === MY_DRIVE) break;
    try {
      cur = await getRepo().getFolder(parent);
    } catch {
      break;
    }
    // My Drive's own folder (real Drive returns its real id): it has no parent.
    if (!cur.parents?.length) break;
    chain.unshift({ id: cur.id, name: cur.id === useDrive.getState().rootId ? ROOT_FOLDER_LABEL : cur.name });
  }
  return [MY_DRIVE_REF, ...chain];
}

export interface FolderPickResult {
  folder: FolderRef;
  /** Full path, e.g. "My Drive › Kanvas › Client A". */
  path: string;
}

export function DriveFolderPicker({
  title,
  initial,
  confirmLabel,
  busy,
  error,
  onCancel,
  onConfirm,
  children,
}: {
  title: string;
  initial?: FolderRef | null;
  confirmLabel: string;
  busy?: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: (r: FolderPickResult) => void;
  /** Extra fields (file name, "make default", output size) shown above the buttons. */
  children?: React.ReactNode;
}) {
  const rootId = useDrive((s) => s.rootId);
  const [path, setPath] = useState<FolderRef[] | null>(null);
  // Listing / error keyed by folder id: a stale answer never shows under another folder.
  const [listing, setListing] = useState<{ id: string; folders: DriveFile[] } | null>(null);
  const [listErr, setListErr] = useState<{ id: string | null; message: string } | null>(null);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const current = path?.at(-1) ?? null;
  const folders = listing && listing.id === current?.id ? listing.folders : null;
  const listError = listErr && (listErr.id === null || listErr.id === current?.id) ? listErr.message : null;
  const setListError = (message: string | null) => setListErr(message ? { id: null, message } : null);

  // Start in the given folder (else Easel Designs).
  useEffect(() => {
    let alive = true;
    const start: FolderRef | null = initial ?? (rootId ? { id: rootId, name: ROOT_FOLDER_LABEL } : null);
    (start ? pathTo(start) : Promise.resolve([MY_DRIVE_REF])).then((p) => alive && setPath(p));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the starting folder is read once
  }, []);

  useEffect(() => {
    if (!current) return;
    let alive = true;
    const id = current.id;
    getRepo()
      .listSubfolders(id)
      .then((f) => {
        if (!alive) return;
        for (const x of f) rememberFolderName(x.id, x.name);
        setListing({ id, folders: f });
      })
      .catch((e) => alive && setListErr({ id, message: describeDriveError(e) }));
    return () => {
      alive = false;
    };
  }, [current]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, []);

  const open = (f: FolderRef) => setPath((p) => [...(p ?? [MY_DRIVE_REF]), f]);
  const goTo = (i: number) => setPath((p) => (p ? p.slice(0, i + 1) : p));

  async function addFolder() {
    if (!current || !newName.trim()) return;
    setCreating(true);
    setListError(null);
    try {
      const f = await createFolder(sanitizeFilename(newName, "New folder", 120), current.id);
      setNewName("");
      open({ id: f.id, name: f.name });
    } catch (e) {
      setListError(describeDriveError(e));
    } finally {
      setCreating(false);
    }
  }

  const atMyDrive = current?.id === MY_DRIVE;
  const pathText = (path ?? []).map((p) => p.name).join(" › ");

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/30"
      onPointerDown={(e) => e.target === e.currentTarget && !busy && onCancel()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" && !busy) onCancel();
      }}
    >
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} data-folder-picker="" className="w-[440px] max-w-[calc(100vw-24px)] rounded-xl bg-white p-4 text-neutral-900 shadow-2xl">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-base font-semibold">{title}</h2>
          <button type="button" aria-label="Close" disabled={busy} onClick={onCancel} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100 disabled:opacity-40">
            <X size={16} />
          </button>
        </div>

        <nav aria-label="Folder path" className="mb-2 flex h-8 min-w-0 items-center gap-0.5 overflow-hidden text-sm">
          <button
            type="button"
            aria-label="Up one folder"
            disabled={!path || path.length < 2 || busy}
            onClick={() => goTo((path?.length ?? 2) - 2)}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md hover:bg-neutral-100 disabled:opacity-30"
          >
            <ChevronLeft size={16} />
          </button>
          {(path ?? [MY_DRIVE_REF]).map((p, i, all) => (
            <span key={`${p.id}-${i}`} className="flex min-w-0 items-center">
              {i > 0 && <ChevronRight size={13} className="shrink-0 text-neutral-400" aria-hidden />}
              <button
                type="button"
                disabled={busy || i === all.length - 1}
                aria-current={i === all.length - 1 ? "location" : undefined}
                onClick={() => goTo(i)}
                className={cx("truncate rounded px-1 py-0.5", i === all.length - 1 ? "font-semibold text-neutral-900" : "text-neutral-600 hover:bg-neutral-100")}
              >
                {p.name}
              </button>
            </span>
          ))}
        </nav>

        <div role="list" aria-label="Folders" className="h-52 overflow-y-auto rounded-lg border border-neutral-200 p-1">
          {!folders && !listError && (
            <p className="flex items-center gap-2 px-2 py-2 text-sm text-neutral-500">
              <Loader2 size={14} className="animate-spin" /> Loading folders…
            </p>
          )}
          {folders && !folders.length && <p className="px-2 py-2 text-sm text-neutral-500">No folders here yet. Create one below{atMyDrive ? "" : ", or save in this folder"}.</p>}
          {folders?.map((f) => (
            <div role="listitem" key={f.id}>
              <button
                type="button"
                disabled={busy}
                aria-label={`Open folder ${f.name}`}
                onClick={() => open({ id: f.id, name: f.name })}
                className="flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-neutral-100 disabled:opacity-40"
              >
                <Folder size={16} className="shrink-0 text-neutral-500" />
                <span className="truncate">{f.name}</span>
                <ChevronRight size={14} className="ml-auto shrink-0 text-neutral-400" aria-hidden />
              </button>
            </div>
          ))}
        </div>

        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void addFolder();
          }}
        >
          <input
            aria-label="New folder name"
            placeholder={`New folder in ${current?.name ?? "this folder"}`}
            value={newName}
            maxLength={120}
            disabled={busy || !current}
            onChange={(e) => setNewName(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-md border border-neutral-300 px-2 text-sm outline-none focus:border-violet-500"
          />
          <button type="submit" disabled={busy || creating || !newName.trim() || !current} className="inline-flex items-center gap-1 rounded-md border border-neutral-300 px-2.5 text-sm hover:bg-neutral-50 disabled:opacity-40">
            {creating ? <Loader2 size={15} className="animate-spin" /> : <FolderPlus size={15} />} New folder
          </button>
        </form>

        {children && <div className="mt-3 space-y-2">{children}</div>}

        <p className="mt-2 truncate text-xs text-neutral-600" data-picker-destination={current?.id ?? ""}>
          {atMyDrive ? "Open or create a folder: Kanvas never saves loose files in My Drive." : `Saving to ${pathText}`}
        </p>
        <p role="alert" className="min-h-4 text-xs text-red-600">
          {error ?? listError}
        </p>
        <div className="mt-1 flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onCancel} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-50 disabled:opacity-40">
            Cancel
          </button>
          <button
            type="button"
            data-autofocus
            disabled={busy || !current || atMyDrive}
            onClick={() => current && onConfirm({ folder: current, path: pathText })}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-40"
          >
            {busy && <Loader2 size={14} className="animate-spin" />} {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
